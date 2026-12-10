const mongoose = require('mongoose');

const userSchema = new mongoose.Schema({
  name: {
    type: String,
    required: true,
    trim: true
  },
  email: {
    type: String,
    required: true,
    unique: true,
    trim: true,
    lowercase: true
  },
  password: {
    type: String,
    required: false
  },
  googleId: {
    type: String,
    default: null
  },
  avatar: {
    type: String,
    default: ''
  },
  role: {
    type: String,
    enum: ['USER', 'ADMIN'],
    default: 'USER'
  },
  settings: {
    type: Map,
    of: mongoose.Schema.Types.Mixed,
    default: {}
  },
  isVerified: {
    type: Boolean,
    default: false
  },
  status: {
    type: String,
    enum: ['ACTIVE', 'DELETED'],
    default: 'ACTIVE'
  },
  deletedAt: {
    type: Date,
    default: null
  },
  otpCode: {
    type: String,
    default: null
  },
  otpExpiresAt: {
    type: Date,
    default: null
  },
  resetPasswordOtpCode: {
    type: String,
    default: null
  },
  resetPasswordOtpExpiresAt: {
    type: Date,
    default: null
  },
  age: {
    type: Number,
    default: null
  },
  phone: {
    type: String,
    default: null
  },
  refreshTokens: {
    type: [
      {
        tokenHash: {
          type: String,
          required: true
        },
        expiresAt: {
          type: Date,
          required: true
        },
        createdAt: {
          type: Date,
          default: Date.now
        }
      }
    ],
    default: [],
    select: false
  }
}, {
  timestamps: true
});

module.exports = mongoose.model('User', userSchema);

