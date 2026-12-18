const mongoose = require('mongoose');

const callParticipantSchema = new mongoose.Schema({
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  status: {
    type: String,
    enum: ['RINGING', 'JOINED', 'REJECTED', 'MISSED', 'LEFT'],
    default: 'RINGING'
  },
  joinedAt: {
    type: Date,
    default: null
  },
  leftAt: {
    type: Date,
    default: null
  }
}, { _id: false });

const callSessionSchema = new mongoose.Schema({
  conversationId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Conversation',
    required: true
  },
  roomName: {
    type: String,
    required: true,
    unique: true
  },
  callType: {
    type: String,
    enum: ['AUDIO', 'VIDEO'],
    required: true
  },
  initiatorId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  participants: {
    type: [callParticipantSchema],
    default: []
  },
  status: {
    type: String,
    enum: ['RINGING', 'ONGOING', 'ENDED', 'MISSED', 'REJECTED', 'CANCELLED'],
    default: 'RINGING'
  },
  startedAt: {
    type: Date,
    default: null
  },
  endedAt: {
    type: Date,
    default: null
  },
  durationSeconds: {
    type: Number,
    default: 0
  },
  messageId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Message',
    default: null
  }
}, {
  timestamps: true
});

callSessionSchema.index({ conversationId: 1, status: 1 });
callSessionSchema.index({ 'participants.userId': 1, createdAt: -1 });

module.exports = mongoose.model('CallSession', callSessionSchema);
