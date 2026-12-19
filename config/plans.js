const mongoose = require('mongoose');
const Plan = require('../models/Plan');

/**
 * Default LifeOS Subscription Tiers & Pricing Configuration
 * Automatically seeded into MongoDB `plans` collection on first access so Admin can edit live without code changes.
 * Note: `null` in limits means UNLIMITED.
 */

const TIER_ENTITLEMENTS = {
  FREE: {
    tier: 'FREE',
    name: 'Free',
    description: 'Gói miễn phí đầy đủ tính năng cá nhân cơ bản, kết bạn và chat/call 1-1.',
    sortOrder: 1,
    isActive: true,
    limits: {
      maxActiveHabits: 5,
      maxNoteFolders: 5,
      maxCategories: 5,
      maxGroupChats: 0,
      maxChatFilesPerMessage: 1
    },
    features: {
      canCreateGroupChat: false,
      canHostMeeting: false,
      canUseAiTaskAnalysis: false,
      canUseFaceAttendance: false
    },
    billingOptions: []
  },
  PLUS: {
    tier: 'PLUS',
    name: 'Plus',
    description: 'Nâng cấp không gian cá nhân lên giới hạn 50, hỗ trợ tạo nhóm chat và gửi nhiều file.',
    sortOrder: 2,
    isActive: true,
    limits: {
      maxActiveHabits: 50,
      maxNoteFolders: 50,
      maxCategories: 50,
      maxGroupChats: 5,
      maxChatFilesPerMessage: 5
    },
    features: {
      canCreateGroupChat: true,
      canHostMeeting: false,
      canUseAiTaskAnalysis: false,
      canUseFaceAttendance: false
    },
    billingOptions: [
      {
        code: 'PLUS_MONTHLY',
        name: 'LifeOS Plus (Tháng)',
        billingCycle: 'MONTHLY',
        price: 49000,
        currency: 'VND',
        durationDays: 30,
        discountPercent: 0,
        isActive: true
      },
      {
        code: 'PLUS_YEARLY',
        name: 'LifeOS Plus (Năm - Tiết kiệm 20%)',
        billingCycle: 'YEARLY',
        price: 470000,
        currency: 'VND',
        durationDays: 365,
        discountPercent: 20,
        isActive: true
      }
    ]
  },
  PRO: {
    tier: 'PRO',
    name: 'Pro',
    description: 'Mở khóa không giới hạn toàn bộ tính năng, quyền Host phòng họp nhóm, AI phân tích Task và điểm danh quét mặt AI.',
    sortOrder: 3,
    isActive: true,
    limits: {
      maxActiveHabits: null,
      maxNoteFolders: null,
      maxCategories: null,
      maxGroupChats: null,
      maxChatFilesPerMessage: 5
    },
    features: {
      canCreateGroupChat: true,
      canHostMeeting: true,
      canUseAiTaskAnalysis: true,
      canUseFaceAttendance: true
    },
    billingOptions: [
      {
        code: 'PRO_MONTHLY',
        name: 'LifeOS Pro (Tháng)',
        billingCycle: 'MONTHLY',
        price: 149000,
        currency: 'VND',
        durationDays: 30,
        discountPercent: 0,
        isActive: true
      },
      {
        code: 'PRO_YEARLY',
        name: 'LifeOS Pro (Năm - Tiết kiệm 20%)',
        billingCycle: 'YEARLY',
        price: 1430000,
        currency: 'VND',
        durationDays: 365,
        discountPercent: 20,
        isActive: true
      }
    ]
  }
};

const BILLING_PLANS = {};
Object.values(TIER_ENTITLEMENTS).forEach((t) => {
  (t.billingOptions || []).forEach((opt) => {
    BILLING_PLANS[opt.code] = { ...opt, tier: t.tier };
  });
});

// Lightweight in-memory cache (60s TTL, invalidated immediately when Admin updates any plan)
let cachedPlans = null;
let cacheExpiresAt = 0;
const CACHE_TTL_MS = 60 * 1000;

const invalidatePlansCache = () => {
  cachedPlans = null;
  cacheExpiresAt = 0;
};

const getDefaultPlansArray = () => Object.values(TIER_ENTITLEMENTS).sort((a, b) => a.sortOrder - b.sortOrder);

/**
 * Load all plans from MongoDB (auto-seeding default FREE/PLUS/PRO if collection is empty).
 * Falls back to static defaults when MongoDB is not connected (e.g. unit/smoke tests).
 */
const getAllPlansFromDB = async ({ includeInactive = false } = {}) => {
  if (mongoose.connection.readyState !== 1) {
    const defaults = getDefaultPlansArray();
    return includeInactive ? defaults : defaults.filter((p) => p.isActive);
  }

  const now = Date.now();
  if (!cachedPlans || now >= cacheExpiresAt) {
    let docs = await Plan.find({}).sort({ sortOrder: 1 }).lean();
    if (docs.length === 0) {
      await Plan.insertMany(getDefaultPlansArray());
      docs = await Plan.find({}).sort({ sortOrder: 1 }).lean();
    }
    cachedPlans = docs;
    cacheExpiresAt = now + CACHE_TTL_MS;
  }

  return includeInactive ? cachedPlans : cachedPlans.filter((p) => p.isActive);
};

const getTierEntitlements = (tier = 'FREE') => {
  return TIER_ENTITLEMENTS[tier] || TIER_ENTITLEMENTS.FREE;
};

const getTierEntitlementsAsync = async (tier = 'FREE') => {
  const normalized = String(tier || 'FREE').toUpperCase();
  const plans = await getAllPlansFromDB({ includeInactive: true });
  const found = plans.find((p) => p.tier === normalized);
  if (found) return found;
  return TIER_ENTITLEMENTS[normalized] || TIER_ENTITLEMENTS.FREE;
};

const getBillingPlan = (planCode) => {
  if (!planCode) return null;
  return BILLING_PLANS[String(planCode).toUpperCase()] || null;
};

const getBillingPlanAsync = async (planCode, { includeInactive = false } = {}) => {
  if (!planCode) return null;
  const codeUpper = String(planCode).toUpperCase();
  const plans = await getAllPlansFromDB({ includeInactive });

  for (const plan of plans) {
    const opt = (plan.billingOptions || []).find(
      (b) => b.code === codeUpper && (includeInactive || b.isActive !== false)
    );
    if (opt) {
      return {
        ...opt,
        tier: plan.tier
      };
    }
  }
  return null;
};

module.exports = {
  TIER_ENTITLEMENTS,
  BILLING_PLANS,
  invalidatePlansCache,
  getAllPlansFromDB,
  getTierEntitlements,
  getTierEntitlementsAsync,
  getBillingPlan,
  getBillingPlanAsync
};
