const mongoose = require('mongoose');

const expenseSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true
    },
    amount: {
      type: Number,
      required: true
    },
    type: {
      type: String,
      required: true,
      enum: ['INCOME', 'EXPENSE']
    },
    categoryId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Category',
      required: true
    },
    note: {
      type: String,
      default: ''
    },
    paymentMethod: {
      type: String,
      default: 'CASH'
    },
    transactionDate: {
      type: Date,
      required: true,
      default: Date.now
    },
    status: {
      type: String,
      enum: ['ACTIVE', 'DELETED', 'PURGED'],
      default: 'ACTIVE'
    },
    deletedAt: {
      type: Date,
      default: null
    },
    purgedAt: {
      type: Date,
      default: null
    }
  },
  {
    timestamps: { createdAt: true, updatedAt: false }
  }
);

module.exports = mongoose.model('Expense', expenseSchema);
