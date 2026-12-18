const mongoose = require('mongoose');

const participantSchema = new mongoose.Schema({
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  role: {
    type: String,
    enum: ['ADMIN', 'MEMBER'],
    default: 'MEMBER'
  },
  joinedAt: {
    type: Date,
    default: Date.now
  },
  lastReadAt: {
    type: Date,
    default: Date.now
  }
}, { _id: false });

const lastMessageSchema = new mongoose.Schema({
  messageId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Message',
    default: null
  },
  senderId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    default: null
  },
  content: {
    type: String,
    default: ''
  },
  messageType: {
    type: String,
    enum: ['TEXT', 'IMAGE', 'FILE', 'SYSTEM', 'CALL'],
    default: 'TEXT'
  },
  createdAt: {
    type: Date,
    default: null
  }
}, { _id: false });

const conversationSchema = new mongoose.Schema({
  type: {
    type: String,
    enum: ['DIRECT', 'GROUP'],
    default: 'DIRECT'
  },
  // Only set for DIRECT conversations: "<smallerId>_<largerId>"
  directKey: {
    type: String,
    default: undefined
  },
  name: {
    type: String,
    trim: true,
    default: ''
  },
  avatar: {
    type: String,
    default: ''
  },
  adminId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    default: null
  },
  participants: {
    type: [participantSchema],
    validate: {
      validator: (arr) => Array.isArray(arr) && arr.length >= 2,
      message: 'A conversation must have at least 2 participants.'
    }
  },
  lastMessage: {
    type: lastMessageSchema,
    default: null
  },
  status: {
    type: String,
    enum: ['ACTIVE', 'DELETED', 'PURGED'],
    default: 'ACTIVE'
  }
}, {
  timestamps: true
});

conversationSchema.index({ directKey: 1 }, { unique: true, sparse: true });
conversationSchema.index({ 'participants.userId': 1, updatedAt: -1 });

conversationSchema.statics.buildDirectKey = function (userIdA, userIdB) {
  const sorted = [String(userIdA), String(userIdB)].sort();
  return `${sorted[0]}_${sorted[1]}`;
};

module.exports = mongoose.model('Conversation', conversationSchema);
