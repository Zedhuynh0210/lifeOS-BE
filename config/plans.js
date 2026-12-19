/**
 * LifeOS Subscription Tiers & Pricing Configuration
 * - FREE: 0 VND (limits: 5 habits, 5 note folders, 5 categories, no group chat creation, no Meeting Host & AI)
 * - PLUS: 49,000 VND/month or 470,000 VND/year (limits: 20 habits, 20 note folders, 20 categories, 5 group chats, no Meeting Host & AI)
 * - PRO:  149,000 VND/month or 1,430,000 VND/year (Unlimited everything + Meeting Host, AI Task Analysis, AI Face Attendance)
 *
 * Note: `null` in limits means UNLIMITED.
 */

const TIER_ENTITLEMENTS = {
  FREE: {
    tier: 'FREE',
    name: 'Free',
    description: 'Gói miễn phí đầy đủ tính năng cá nhân cơ bản, kết bạn và chat/call 1-1.',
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
    }
  },
  PLUS: {
    tier: 'PLUS',
    name: 'Plus',
    description: 'Nâng cấp không gian cá nhân lên giới hạn 20, hỗ trợ tạo nhóm chat và gửi nhiều file.',
    limits: {
      maxActiveHabits: 20,
      maxNoteFolders: 20,
      maxCategories: 20,
      maxGroupChats: 5,
      maxChatFilesPerMessage: 5
    },
    features: {
      canCreateGroupChat: true,
      canHostMeeting: false,
      canUseAiTaskAnalysis: false,
      canUseFaceAttendance: false
    }
  },
  PRO: {
    tier: 'PRO',
    name: 'Pro',
    description: 'Mở khóa không giới hạn toàn bộ tính năng, quyền Host phòng họp nhóm, AI phân tích Task và điểm danh quét mặt AI.',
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
    }
  }
};

const BILLING_PLANS = {
  PLUS_MONTHLY: {
    code: 'PLUS_MONTHLY',
    tier: 'PLUS',
    name: 'LifeOS Plus (Tháng)',
    billingCycle: 'MONTHLY',
    price: 49000,
    currency: 'VND',
    durationDays: 30,
    discountPercent: 0
  },
  PLUS_YEARLY: {
    code: 'PLUS_YEARLY',
    tier: 'PLUS',
    name: 'LifeOS Plus (Năm - Tiết kiệm 20%)',
    billingCycle: 'YEARLY',
    price: 470000,
    currency: 'VND',
    durationDays: 365,
    discountPercent: 20
  },
  PRO_MONTHLY: {
    code: 'PRO_MONTHLY',
    tier: 'PRO',
    name: 'LifeOS Pro (Tháng)',
    billingCycle: 'MONTHLY',
    price: 149000,
    currency: 'VND',
    durationDays: 30,
    discountPercent: 0
  },
  PRO_YEARLY: {
    code: 'PRO_YEARLY',
    tier: 'PRO',
    name: 'LifeOS Pro (Năm - Tiết kiệm 20%)',
    billingCycle: 'YEARLY',
    price: 1430000,
    currency: 'VND',
    durationDays: 365,
    discountPercent: 20
  }
};

const getTierEntitlements = (tier = 'FREE') => {
  return TIER_ENTITLEMENTS[tier] || TIER_ENTITLEMENTS.FREE;
};

const getBillingPlan = (planCode) => {
  if (!planCode) return null;
  return BILLING_PLANS[String(planCode).toUpperCase()] || null;
};

module.exports = {
  TIER_ENTITLEMENTS,
  BILLING_PLANS,
  getTierEntitlements,
  getBillingPlan
};
