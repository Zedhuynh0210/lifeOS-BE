const mongoose = require('mongoose');

const subscriptionSchema = new mongoose.Schema({
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
    unique: true
  },
  tier: {
    type: String,
    enum: ['FREE', 'PLUS', 'PRO'],
    default: 'FREE'
  },
  planCode: {
    type: String,
    enum: ['FREE', 'PLUS_MONTHLY', 'PLUS_YEARLY', 'PRO_MONTHLY', 'PRO_YEARLY'],
    default: 'FREE'
  },
  status: {
    type: String,
    enum: ['ACTIVE', 'EXPIRED', 'CANCELLED'],
    default: 'ACTIVE'
  },
  startDate: {
    type: Date,
    default: Date.now
  },
  endDate: {
    type: Date,
    default: null
  },
  lastPaymentId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'PaymentTransaction',
    default: null
  }
}, {
  timestamps: true
});

subscriptionSchema.index({ status: 1, endDate: 1 });

module.exports = mongoose.model('Subscription', subscriptionSchema);
