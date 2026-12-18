const mongoose = require('mongoose');

const attachmentSchema = new mongoose.Schema({
  url: {
    type: String,
    required: true
  },
  filename: {
    type: String,
    default: ''
  },
  mimetype: {
    type: String,
    default: ''
  },
  size: {
    type: Number,
    default: 0
  }
}, { _id: false });

const messageSchema = new mongoose.Schema({
  conversationId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Conversation',
    required: true
  },
  senderId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  messageType: {
    type: String,
    enum: ['TEXT', 'IMAGE', 'FILE', 'SYSTEM', 'CALL'],
    default: 'TEXT'
  },
  content: {
    type: String,
    trim: true,
    default: ''
  },
  attachments: {
    type: [attachmentSchema],
    default: []
  },
  replyTo: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Message',
    default: null
  },
  callInfo: {
    callSessionId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'CallSession',
      default: null
    },
    callType: {
      type: String,
      enum: ['AUDIO', 'VIDEO', null],
      default: null
    },
    callStatus: {
      type: String,
      enum: ['ENDED', 'MISSED', 'REJECTED', 'CANCELLED', null],
      default: null
    },
    durationSeconds: {
      type: Number,
      default: 0
    }
  },
  status: {
    type: String,
    enum: ['ACTIVE', 'DELETED', 'PURGED'],
    default: 'ACTIVE'
  },
  deletedFor: {
    type: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User'
      }
    ],
    default: []
  },
  deletedAt: {
    type: Date,
    default: null
  }
}, {
  timestamps: true
});

messageSchema.index({ conversationId: 1, createdAt: -1 });
messageSchema.index({ conversationId: 1, _id: -1 });

module.exports = mongoose.model('Message', messageSchema);
