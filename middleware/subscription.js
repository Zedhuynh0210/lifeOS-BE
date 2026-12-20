const Subscription = require('../models/Subscription');
const { getTierEntitlementsAsync } = require('../config/plans');

/**
 * Resolve a user's current active subscription tier, limits, and feature flags.
 * Automatically downgrades expired paid subscriptions back to FREE.
 */
const getUserEntitlements = async (userId) => {
  const now = new Date();
  let sub = await Subscription.findOne({ userId });

  if (!sub) {
    const freeInfo = await getTierEntitlementsAsync('FREE');
    return {
      tier: 'FREE',
      planCode: 'FREE',
      status: 'ACTIVE',
      startDate: null,
      endDate: null,
      limits: freeInfo.limits,
      features: freeInfo.features
    };
  }

  // Auto-expire paid plan if endDate has passed
  if (sub.tier !== 'FREE' && sub.endDate && sub.endDate <= now) {
    const previousTier = sub.tier;
    const previousPlanCode = sub.planCode;
    const expiredAt = sub.endDate;

    sub.status = 'EXPIRED';
    sub.tier = 'FREE';
    sub.planCode = 'FREE';
    await sub.save();

    // Notify connected tabs/devices via Socket.IO (non-blocking)
    try {
      const { emitToUser } = require('../utils/socket');
      emitToUser(userId, 'subscription:expired', {
        event: 'EXPIRED',
        previousTier,
        previousPlanCode,
        currentTier: 'FREE',
        expiredAt,
        message: `Gói ${previousTier} của bạn đã hết hạn. Tài khoản đã chuyển về gói FREE.`
      });
    } catch (_) {
      // Ignore socket errors during REST middleware check
    }
  }

  const effectiveTier = sub.status === 'ACTIVE' ? sub.tier : 'FREE';
  const tierInfo = await getTierEntitlementsAsync(effectiveTier);

  return {
    tier: effectiveTier,
    planCode: effectiveTier === 'FREE' ? 'FREE' : sub.planCode,
    status: sub.status,
    startDate: sub.startDate,
    endDate: sub.endDate,
    limits: tierInfo.limits,
    features: tierInfo.features
  };
};

/**
 * Check if a user has room under a numeric resource limit (null = unlimited).
 */
const checkResourceLimit = async (userId, limitKey, currentCount) => {
  const entitlements = await getUserEntitlements(userId);
  const limit = entitlements.limits[limitKey];

  if (limit === null || limit === undefined) {
    return {
      allowed: true,
      limit: null,
      current: currentCount,
      tier: entitlements.tier
    };
  }

  return {
    allowed: currentCount < limit,
    limit,
    current: currentCount,
    tier: entitlements.tier
  };
};

/**
 * Express middleware to guard endpoints requiring a specific plan feature flag
 * (e.g., requirePlanFeature('canHostMeeting', 'PRO')).
 */
const requirePlanFeature = (featureKey, requiredTier = 'PRO') => {
  return async (req, res, next) => {
    try {
      const entitlements = await getUserEntitlements(req.user._id);
      if (!entitlements.features[featureKey]) {
        return res.status(403).json({
          success: false,
          code: 'UPGRADE_REQUIRED',
          message: `This feature requires the ${requiredTier} plan. Please upgrade your subscription.`,
          data: {
            currentTier: entitlements.tier,
            requiredTier,
            feature: featureKey
          }
        });
      }
      req.subscription = entitlements;
      return next();
    } catch (error) {
      console.error('Subscription feature check error:', error);
      return res.status(500).json({
        success: false,
        message: 'Server error while verifying subscription plan.'
      });
    }
  };
};

module.exports = {
  getUserEntitlements,
  checkResourceLimit,
  requirePlanFeature
};
