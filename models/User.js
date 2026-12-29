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
  otpAttempts: {
    type: Number,
    default: 0
  },
  otpSendCount: {
    type: Number,
    default: 0
  },
  otpSendWindowAt: {
    type: Date,
    default: null
  },
  otpLastSentAt: {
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
  resetPasswordOtpAttempts: {
    type: Number,
    default: 0
  },
  resetPasswordOtpSendCount: {
    type: Number,
    default: 0
  },
  resetPasswordOtpSendWindowAt: {
    type: Date,
    default: null
  },
  resetPasswordOtpLastSentAt: {
    type: Date,
    default: null
  },
  loginAttempts: {
    type: Number,
    default: 0,
    select: false
  },
  loginWindowAt: {
    type: Date,
    default: null,
    select: false
  },
  age: {
    type: Number,
    default: null
  },
  phone: {
    type: String,
    default: null
  },
  // Phase 5: Anti-cheat Face Profile (Admin approval & lock before meetings)
  faceProfile: {
    status: {
      type: String,
      enum: ['NONE', 'PENDING', 'APPROVED', 'REJECTED'],
      default: 'NONE'
    },
    facePhotoUrl: {
      type: String,
      default: ''
    },
    pendingPhotoUrl: {
      type: String,
      default: ''
    },
    descriptor: {
      type: [Number],
      default: [],
      select: false
    },
    pendingDescriptor: {
      type: [Number],
      default: [],
      select: false
    },
    canChangeFace: {
      type: Boolean,
      default: false
    },
    changeRequested: {
      type: Boolean,
      default: false
    },
    changeRequestReason: {
      type: String,
      default: ''
    },
    changeRequestedAt: {
      type: Date,
      default: null
    },
    submittedAt: {
      type: Date,
      default: null
    },
    reviewedAt: {
      type: Date,
      default: null
    },
    reviewedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null
    },
    rejectionReason: {
      type: String,
      default: ''
    }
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

