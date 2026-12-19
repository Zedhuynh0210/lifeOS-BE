const mongoose = require('mongoose');

const billingOptionSchema = new mongoose.Schema({
  code: {
    type: String,
    required: true,
    uppercase: true,
    trim: true
  },
  name: {
    type: String,
    required: true,
    trim: true
  },
  billingCycle: {
    type: String,
    enum: ['MONTHLY', 'YEARLY'],
    required: true
  },
  price: {
    type: Number,
    required: true,
    min: 0
  },
  currency: {
    type: String,
    default: 'VND'
  },
  durationDays: {
    type: Number,
    required: true,
    min: 1
  },
  discountPercent: {
    type: Number,
    default: 0,
    min: 0,
    max: 100
  },
  isActive: {
    type: Boolean,
    default: true
  }
}, { _id: false });

const planSchema = new mongoose.Schema({
  tier: {
    type: String,
    enum: ['FREE', 'PLUS', 'PRO'],
    required: true,
    unique: true,
    uppercase: true
  },
  name: {
    type: String,
    required: true,
    trim: true
  },
  description: {
    type: String,
    default: '',
    trim: true
  },
  sortOrder: {
    type: Number,
    default: 0
  },
  isActive: {
    type: Boolean,
    default: true
  },
  limits: {
    maxActiveHabits: { type: Number, default: null },
    maxNoteFolders: { type: Number, default: null },
    maxCategories: { type: Number, default: null },
    maxGroupChats: { type: Number, default: null },
    maxChatFilesPerMessage: { type: Number, default: 5 }
  },
  features: {
    canCreateGroupChat: { type: Boolean, default: false },
    canHostMeeting: { type: Boolean, default: false },
    canUseAiTaskAnalysis: { type: Boolean, default: false },
    canUseFaceAttendance: { type: Boolean, default: false }
  },
  billingOptions: {
    type: [billingOptionSchema],
    default: []
  }
}, {
  timestamps: true
});

planSchema.index({ sortOrder: 1 });

module.exports = mongoose.model('Plan', planSchema);
