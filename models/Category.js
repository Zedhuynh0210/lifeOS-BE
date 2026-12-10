const mongoose = require('mongoose');

const categorySchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true
    },
    name: {
      type: String,
      required: true
    },
    icon: {
      type: String,
      default: ''
    },
    color: {
      type: String,
      default: '#9CA3AF'
    },
    type: {
      type: String,
      required: true,
      enum: ['INCOME', 'EXPENSE']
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

module.exports = mongoose.model('Category', categorySchema);
