const mongoose = require('mongoose');

const paymentTransactionSchema = new mongoose.Schema({
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  // PayOS requires a positive integer orderCode (max 9007199254740991)
  orderCode: {
    type: Number,
    required: true,
    unique: true
  },
  planCode: {
    type: String,
    enum: ['PLUS_MONTHLY', 'PLUS_YEARLY', 'PRO_MONTHLY', 'PRO_YEARLY'],
    required: true
  },
  tier: {
    type: String,
    enum: ['PLUS', 'PRO'],
    required: true
  },
  amount: {
    type: Number,
    required: true
  },
  currency: {
    type: String,
    default: 'VND'
  },
  provider: {
    type: String,
    enum: ['PAYOS', 'MOCK'],
    default: 'PAYOS'
  },
  status: {
    type: String,
    enum: ['PENDING', 'PAID', 'CANCELLED', 'EXPIRED', 'FAILED'],
    default: 'PENDING'
  },
  description: {
    type: String,
    default: ''
  },
  paymentLinkId: {
    type: String,
    default: null
  },
  checkoutUrl: {
    type: String,
    default: null
  },
  qrCode: {
    type: String,
    default: null
  },
  paidAt: {
    type: Date,
    default: null
  },
  webhookData: {
    type: mongoose.Schema.Types.Mixed,
    default: null
  }
}, {
  timestamps: true
});

paymentTransactionSchema.index({ userId: 1, createdAt: -1 });
paymentTransactionSchema.index({ status: 1, createdAt: -1 });

module.exports = mongoose.model('PaymentTransaction', paymentTransactionSchema);
