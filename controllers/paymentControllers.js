const Plan = require('../models/Plan');
const Subscription = require('../models/Subscription');
const PaymentTransaction = require('../models/PaymentTransaction');
const Notification = require('../models/Notification');
const Habit = require('../models/Habit');
const NoteFolder = require('../models/NoteFolder');
const Category = require('../models/Category');
const Conversation = require('../models/Conversation');
const {
  getAllPlansFromDB,
  getBillingPlanAsync,
  invalidatePlansCache
} = require('../config/plans');
const { getUserEntitlements } = require('../middleware/subscription');
const {
  isPayOSConfigured,
  createPayOSPaymentLink,
  getPayOSPaymentInfo,
  cancelPayOSPaymentLink,
  verifyPayOSWebhookSignature
} = require('../utils/payos');
const { clearUserCache } = require('../utils/cache');
const { emitToUser, emitNewNotification } = require('../utils/socket');

const DEFAULT_FE_URL = (process.env.FRONTEND_URL || 'https://lifeos-personaldashboard.vercel.app').replace(/\/+$/, '');

const generateOrderCode = () => {
  // Positive integer <= 9007199254740991 required by PayOS
  const timestampPart = Math.floor(Date.now() / 100); // 12 digits
  const randomPart = Math.floor(10 + Math.random() * 90); // 2 digits
  return Number(`${timestampPart}${randomPart}`);
};

/**
 * Idempotently mark a transaction as PAID and activate/extend the user's Subscription.
 */
const activateSubscriptionFromTransaction = async (tx, webhookData = null) => {
  if (!tx) return null;
  if (tx.status === 'PAID') {
    return Subscription.findOne({ userId: tx.userId });
  }

  const plan = await getBillingPlanAsync(tx.planCode, { includeInactive: true });
  if (!plan) return null;

  const now = new Date();
  tx.status = 'PAID';
  tx.paidAt = now;
  if (webhookData) {
    tx.webhookData = webhookData;
  }
  await tx.save();

  let sub = await Subscription.findOne({ userId: tx.userId });
  const durationMs = plan.durationDays * 24 * 60 * 60 * 1000;

  if (!sub) {
    sub = new Subscription({
      userId: tx.userId,
      tier: plan.tier,
      planCode: plan.code,
      status: 'ACTIVE',
      startDate: now,
      endDate: new Date(now.getTime() + durationMs),
      lastPaymentId: tx._id
    });
  } else {
    // Extend from current endDate if renewing same active tier; otherwise start fresh from now
    const canExtend =
      sub.status === 'ACTIVE' &&
      sub.tier === plan.tier &&
      sub.endDate &&
      sub.endDate > now;

    const baseDate = canExtend ? sub.endDate : now;
    sub.tier = plan.tier;
    sub.planCode = plan.code;
    sub.status = 'ACTIVE';
    if (!canExtend) {
      sub.startDate = now;
    }
    sub.endDate = new Date(baseDate.getTime() + durationMs);
    sub.lastPaymentId = tx._id;
  }
  await sub.save();

  // Create notification + emit realtime Socket.IO events
  const notification = new Notification({
    userId: tx.userId,
    title: `Kích hoạt gói ${plan.name} thành công`,
    message: `Thanh toán ${tx.amount.toLocaleString('vi-VN')}₫ thành công. Gói ${plan.tier} của bạn có hiệu lực đến ${sub.endDate.toLocaleDateString('vi-VN')}.`,
    type: 'PAYMENT',
    metadata: {
      orderCode: tx.orderCode,
      planCode: plan.code,
      tier: plan.tier,
      endDate: sub.endDate
    }
  });
  await notification.save();
  await clearUserCache('notifications', tx.userId);
  await emitNewNotification(tx.userId, notification);

  const entitlements = await getUserEntitlements(tx.userId);
  emitToUser(tx.userId, 'payment:success', {
    orderCode: tx.orderCode,
    planCode: plan.code,
    tier: plan.tier,
    amount: tx.amount,
    subscription: entitlements
  });

  return sub;
};

// GET /payments/plans (Public — reads live plans from MongoDB)
exports.getPlans = async (req, res) => {
  try {
    const tiers = await getAllPlansFromDB({ includeInactive: false });
    const billingPlans = [];
    tiers.forEach((t) => {
      (t.billingOptions || [])
        .filter((opt) => opt.isActive !== false)
        .forEach((opt) => {
          billingPlans.push({
            ...opt,
            tier: t.tier
          });
        });
    });

    return res.status(200).json({
      success: true,
      data: {
        provider: isPayOSConfigured() ? 'PAYOS' : 'MOCK',
        tiers,
        billingPlans
      }
    });
  } catch (error) {
    console.error('Get plans error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while fetching plans.',
      error: error.message
    });
  }
};

// GET /payments/my-subscription
exports.getMySubscription = async (req, res) => {
  try {
    const userId = req.user._id;
    const [entitlements, activeHabits, noteFolders, categories, groupChatsCreated] = await Promise.all([
      getUserEntitlements(userId),
      Habit.countDocuments({ userId, isActive: true, status: { $nin: ['DELETED', 'PURGED'] } }),
      NoteFolder.countDocuments({ userId, status: { $nin: ['DELETED', 'PURGED'] } }),
      Category.countDocuments({ userId, status: { $nin: ['DELETED', 'PURGED'] } }),
      Conversation.countDocuments({ type: 'GROUP', adminId: userId, status: 'ACTIVE' })
    ]);

    return res.status(200).json({
      success: true,
      data: {
        ...entitlements,
        usage: {
          activeHabits,
          noteFolders,
          categories,
          groupChatsCreated
        }
      }
    });
  } catch (error) {
    console.error('Get my subscription error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while fetching subscription.',
      error: error.message
    });
  }
};

// POST /payments/checkout
exports.createCheckout = async (req, res) => {
  try {
    const userId = req.user._id;
    const { planCode, returnUrl, cancelUrl } = req.body;

    const plan = await getBillingPlanAsync(planCode);
    if (!plan) {
      return res.status(400).json({
        success: false,
        message: 'Invalid or inactive planCode. Choose an active PLUS or PRO billing plan.'
      });
    }

    const orderCode = generateOrderCode();
    const description = `LifeOS ${plan.tier}`;
    const finalReturnUrl = returnUrl || `${DEFAULT_FE_URL}/billing?status=success&orderCode=${orderCode}`;
    const finalCancelUrl = cancelUrl || `${DEFAULT_FE_URL}/billing?status=cancelled&orderCode=${orderCode}`;

    // 15-minute checkout link expiry
    const expiredAt = Math.floor(Date.now() / 1000) + 15 * 60;

    if (isPayOSConfigured()) {
      const payosData = await createPayOSPaymentLink({
        orderCode,
        amount: plan.price,
        description,
        returnUrl: finalReturnUrl,
        cancelUrl: finalCancelUrl,
        buyerName: req.user.name,
        buyerEmail: req.user.email,
        items: [
          {
            name: plan.name,
            quantity: 1,
            price: plan.price
          }
        ],
        expiredAt
      });

      const tx = new PaymentTransaction({
        userId,
        orderCode,
        planCode: plan.code,
        tier: plan.tier,
        amount: plan.price,
        currency: plan.currency,
        provider: 'PAYOS',
        status: 'PENDING',
        description,
        paymentLinkId: payosData.paymentLinkId || null,
        checkoutUrl: payosData.checkoutUrl || null,
        qrCode: payosData.qrCode || null
      });
      await tx.save();

      return res.status(201).json({
        success: true,
        message: 'PayOS payment link created successfully.',
        data: {
          orderCode: tx.orderCode,
          planCode: tx.planCode,
          tier: tx.tier,
          amount: tx.amount,
          currency: tx.currency,
          provider: tx.provider,
          status: tx.status,
          checkoutUrl: tx.checkoutUrl,
          qrCode: tx.qrCode,
          accountNumber: payosData.accountNumber || null,
          accountName: payosData.accountName || null,
          bin: payosData.bin || null
        }
      });
    }

    // Fallback MOCK mode when PayOS keys are not yet set (for local/Swagger testing)
    const tx = new PaymentTransaction({
      userId,
      orderCode,
      planCode: plan.code,
      tier: plan.tier,
      amount: plan.price,
      currency: plan.currency,
      provider: 'MOCK',
      status: 'PENDING',
      description,
      checkoutUrl: finalReturnUrl,
      qrCode: `MOCK_VIETQR_${orderCode}`
    });
    await tx.save();

    return res.status(201).json({
      success: true,
      message: 'Mock checkout created (PayOS keys not configured yet). Call POST /payments/mock-confirm/:orderCode to simulate payment.',
      data: {
        orderCode: tx.orderCode,
        planCode: tx.planCode,
        tier: tx.tier,
        amount: tx.amount,
        currency: tx.currency,
        provider: tx.provider,
        status: tx.status,
        checkoutUrl: tx.checkoutUrl,
        qrCode: tx.qrCode
      }
    });
  } catch (error) {
    console.error('Create checkout error:', error);
    return res.status(error.status || 500).json({
      success: false,
      message: error.message || 'Server error while creating checkout.',
      ...(error.payosResponse ? { details: error.payosResponse } : {})
    });
  }
};

// POST /payments/webhook (Public — called by PayOS)
exports.handlePayOSWebhook = async (req, res) => {
  try {
    const body = req.body || {};

    // PayOS sends a test ping with orderCode 123 when confirming webhook URL in dashboard
    if (body?.data?.orderCode === 123 || body?.data?.description === 'Ma giao dich thu nghiem') {
      return res.status(200).json({
        success: true,
        message: 'PayOS webhook endpoint verified.'
      });
    }

    if (!verifyPayOSWebhookSignature(body)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid PayOS webhook signature.'
      });
    }

    const { orderCode } = body.data || {};
    if (!orderCode) {
      return res.status(400).json({
        success: false,
        message: 'Missing orderCode in webhook payload.'
      });
    }

    const tx = await PaymentTransaction.findOne({ orderCode: Number(orderCode) });
    if (!tx) {
      return res.status(200).json({
        success: true,
        message: 'Transaction not found; acknowledged.'
      });
    }

    const isSuccess = body.code === '00' && body.success !== false;
    if (isSuccess) {
      await activateSubscriptionFromTransaction(tx, body);
    } else if (tx.status === 'PENDING') {
      tx.status = 'FAILED';
      tx.webhookData = body;
      await tx.save();
    }

    return res.status(200).json({
      success: true,
      message: 'Webhook processed successfully.'
    });
  } catch (error) {
    console.error('PayOS webhook error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while processing PayOS webhook.'
    });
  }
};

// GET /payments/status/:orderCode
exports.getPaymentStatus = async (req, res) => {
  try {
    const userId = req.user._id;
    const orderCode = Number(req.params.orderCode);

    if (!orderCode || isNaN(orderCode)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid orderCode.'
      });
    }

    const tx = await PaymentTransaction.findOne({ orderCode, userId });
    if (!tx) {
      return res.status(404).json({
        success: false,
        message: 'Payment transaction not found.'
      });
    }

    // Live sync with PayOS if still PENDING (handles delayed webhooks smoothly)
    if (tx.status === 'PENDING' && tx.provider === 'PAYOS' && isPayOSConfigured()) {
      const payosInfo = await getPayOSPaymentInfo(orderCode);
      if (payosInfo) {
        if (payosInfo.status === 'PAID') {
          await activateSubscriptionFromTransaction(tx, payosInfo);
        } else if (['CANCELLED', 'EXPIRED'].includes(payosInfo.status)) {
          tx.status = payosInfo.status;
          await tx.save();
        }
      }
    }

    const subscription = await getUserEntitlements(userId);

    return res.status(200).json({
      success: true,
      data: {
        transaction: tx,
        subscription
      }
    });
  } catch (error) {
    console.error('Get payment status error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while checking payment status.',
      error: error.message
    });
  }
};

// POST /payments/cancel/:orderCode
exports.cancelPayment = async (req, res) => {
  try {
    const userId = req.user._id;
    const orderCode = Number(req.params.orderCode);

    if (!orderCode || isNaN(orderCode)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid orderCode.'
      });
    }

    const tx = await PaymentTransaction.findOne({ orderCode, userId });
    if (!tx) {
      return res.status(404).json({
        success: false,
        message: 'Payment transaction not found.'
      });
    }

    if (tx.status !== 'PENDING') {
      return res.status(400).json({
        success: false,
        message: `Cannot cancel transaction with status ${tx.status}.`
      });
    }

    if (tx.provider === 'PAYOS' && isPayOSConfigured()) {
      await cancelPayOSPaymentLink(orderCode, req.body?.reason || 'Cancelled by user');
    }

    tx.status = 'CANCELLED';
    await tx.save();

    return res.status(200).json({
      success: true,
      message: 'Payment cancelled successfully.',
      data: tx
    });
  } catch (error) {
    console.error('Cancel payment error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while cancelling payment.',
      error: error.message
    });
  }
};

// POST /payments/mock-confirm/:orderCode (Only allowed for MOCK provider transactions)
exports.mockConfirmPayment = async (req, res) => {
  try {
    const userId = req.user._id;
    const orderCode = Number(req.params.orderCode);

    if (!orderCode || isNaN(orderCode)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid orderCode.'
      });
    }

    const tx = await PaymentTransaction.findOne({ orderCode, userId });
    if (!tx) {
      return res.status(404).json({
        success: false,
        message: 'Payment transaction not found.'
      });
    }

    if (tx.provider !== 'MOCK') {
      return res.status(403).json({
        success: false,
        message: 'Mock confirmation is only allowed for MOCK transactions when PayOS is not configured.'
      });
    }

    if (tx.status !== 'PENDING') {
      return res.status(400).json({
        success: false,
        message: `Transaction is already ${tx.status}.`
      });
    }

    await activateSubscriptionFromTransaction(tx, { mockConfirmed: true });
    const subscription = await getUserEntitlements(userId);

    return res.status(200).json({
      success: true,
      message: 'Mock payment confirmed and subscription activated.',
      data: {
        transaction: tx,
        subscription
      }
    });
  } catch (error) {
    console.error('Mock confirm payment error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while confirming mock payment.',
      error: error.message
    });
  }
};

// GET /payments/history?page=1&limit=20
exports.getPaymentHistory = async (req, res) => {
  try {
    const userId = req.user._id;
    const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 20, 1), 50);
    const skip = (page - 1) * limit;

    const filter = { userId };
    const [transactions, total] = await Promise.all([
      PaymentTransaction.find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit),
      PaymentTransaction.countDocuments(filter)
    ]);

    return res.status(200).json({
      success: true,
      data: transactions,
      pagination: {
        total,
        page,
        limit,
        pages: Math.ceil(total / limit) || 1
      }
    });
  } catch (error) {
    console.error('Get payment history error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while fetching payment history.',
      error: error.message
    });
  }
};

// ======================== ADMIN PLAN MANAGEMENT ========================

// GET /payments/admin/plans (ADMIN only — includes inactive plans)
exports.adminGetPlans = async (req, res) => {
  try {
    const plans = await getAllPlansFromDB({ includeInactive: true });
    return res.status(200).json({
      success: true,
      data: plans
    });
  } catch (error) {
    console.error('Admin get plans error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while fetching plans for admin.',
      error: error.message
    });
  }
};

// PUT /payments/admin/plans/:tier (ADMIN only — live update name, description, limits, features, billingOptions)
exports.adminUpdatePlan = async (req, res) => {
  try {
    const tier = String(req.params.tier || '').toUpperCase();
    if (!['FREE', 'PLUS', 'PRO'].includes(tier)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid tier. Must be FREE, PLUS, or PRO.'
      });
    }

    // Ensure defaults are seeded first
    await getAllPlansFromDB({ includeInactive: true });

    const plan = await Plan.findOne({ tier });
    if (!plan) {
      return res.status(404).json({
        success: false,
        message: `Plan ${tier} not found.`
      });
    }

    const { name, description, sortOrder, isActive, limits, features, billingOptions } = req.body;

    if (name !== undefined) {
      if (String(name).trim() === '') {
        return res.status(400).json({ success: false, message: 'Plan name cannot be empty.' });
      }
      plan.name = String(name).trim();
    }

    if (description !== undefined) {
      plan.description = String(description).trim();
    }

    if (sortOrder !== undefined) {
      const parsedOrder = Number(sortOrder);
      if (isNaN(parsedOrder)) {
        return res.status(400).json({ success: false, message: 'sortOrder must be a number.' });
      }
      plan.sortOrder = parsedOrder;
    }

    if (isActive !== undefined) {
      if (tier === 'FREE' && isActive === false) {
        return res.status(400).json({
          success: false,
          message: 'Cannot deactivate the FREE default tier.'
        });
      }
      plan.isActive = Boolean(isActive);
    }

    if (limits && typeof limits === 'object') {
      const allowedLimitKeys = [
        'maxActiveHabits',
        'maxNoteFolders',
        'maxCategories',
        'maxGroupChats',
        'maxChatFilesPerMessage'
      ];
      for (const key of allowedLimitKeys) {
        if (limits[key] !== undefined) {
          if (limits[key] === null) {
            plan.limits[key] = null; // Unlimited
          } else {
            const val = Number(limits[key]);
            if (isNaN(val) || val < 0 || !Number.isInteger(val)) {
              return res.status(400).json({
                success: false,
                message: `Limit "${key}" must be a non-negative integer or null (unlimited).`
              });
            }
            plan.limits[key] = val;
          }
        }
      }
    }

    if (features && typeof features === 'object') {
      const allowedFeatureKeys = [
        'canCreateGroupChat',
        'canHostMeeting',
        'canUseAiTaskAnalysis',
        'canUseFaceAttendance'
      ];
      for (const key of allowedFeatureKeys) {
        if (features[key] !== undefined) {
          plan.features[key] = Boolean(features[key]);
        }
      }
    }

    if (billingOptions !== undefined) {
      if (!Array.isArray(billingOptions)) {
        return res.status(400).json({
          success: false,
          message: 'billingOptions must be an array.'
        });
      }
      for (const opt of billingOptions) {
        if (!opt.code || !opt.name || !['MONTHLY', 'YEARLY'].includes(String(opt.billingCycle || '').toUpperCase())) {
          return res.status(400).json({
            success: false,
            message: 'Each billingOption requires code, name, and billingCycle (MONTHLY or YEARLY).'
          });
        }
        if (typeof opt.price !== 'number' || opt.price <= 0) {
          return res.status(400).json({
            success: false,
            message: `Price for ${opt.code} must be a positive number.`
          });
        }
        if (typeof opt.durationDays !== 'number' || opt.durationDays < 1) {
          return res.status(400).json({
            success: false,
            message: `durationDays for ${opt.code} must be >= 1.`
          });
        }
      }
      plan.billingOptions = billingOptions.map((opt) => ({
        code: String(opt.code).toUpperCase().trim(),
        name: String(opt.name).trim(),
        billingCycle: String(opt.billingCycle).toUpperCase(),
        price: opt.price,
        currency: opt.currency || 'VND',
        durationDays: opt.durationDays,
        discountPercent: opt.discountPercent || 0,
        isActive: opt.isActive !== false
      }));
    }

    await plan.save();
    invalidatePlansCache();

    return res.status(200).json({
      success: true,
      message: `Plan ${tier} updated successfully.`,
      data: plan
    });
  } catch (error) {
    console.error('Admin update plan error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while updating plan.',
      error: error.message
    });
  }
};

// PATCH /payments/admin/plans/:tier/toggle (ADMIN only — quick enable/disable)
exports.adminTogglePlan = async (req, res) => {
  try {
    const tier = String(req.params.tier || '').toUpperCase();
    if (!['FREE', 'PLUS', 'PRO'].includes(tier)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid tier. Must be FREE, PLUS, or PRO.'
      });
    }

    if (tier === 'FREE') {
      return res.status(400).json({
        success: false,
        message: 'Cannot toggle off the FREE default tier.'
      });
    }

    await getAllPlansFromDB({ includeInactive: true });
    const plan = await Plan.findOne({ tier });
    if (!plan) {
      return res.status(404).json({
        success: false,
        message: `Plan ${tier} not found.`
      });
    }

    plan.isActive = req.body?.isActive !== undefined ? Boolean(req.body.isActive) : !plan.isActive;
    await plan.save();
    invalidatePlansCache();

    return res.status(200).json({
      success: true,
      message: `Plan ${tier} is now ${plan.isActive ? 'active' : 'inactive'}.`,
      data: plan
    });
  } catch (error) {
    console.error('Admin toggle plan error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while toggling plan.',
      error: error.message
    });
  }
};
