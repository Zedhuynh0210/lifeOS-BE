const mongoose = require('mongoose');

const meetingParticipantSchema = new mongoose.Schema({
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  role: {
    type: String,
    enum: ['HOST', 'MEMBER'],
    default: 'MEMBER'
  },
  inviteStatus: {
    type: String,
    enum: ['INVITED', 'ACCEPTED', 'DECLINED'],
    default: 'INVITED'
  },
  joinedAt: {
    type: Date,
    default: null
  },
  leftAt: {
    type: Date,
    default: null
  },
  isKicked: {
    type: Boolean,
    default: false
  },
  kickedAt: {
    type: Date,
    default: null
  },
  isHandRaised: {
    type: Boolean,
    default: false
  },
  handRaisedAt: {
    type: Date,
    default: null
  }
}, { _id: false });

const meetingSchema = new mongoose.Schema({
  title: {
    type: String,
    required: true,
    trim: true
  },
  description: {
    type: String,
    trim: true,
    default: ''
  },
  agenda: {
    type: String,
    trim: true,
    default: ''
  },
  hostId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  participants: {
    type: [meetingParticipantSchema],
    default: []
  },
  conversationId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Conversation',
    default: null
  },
  livekitRoomName: {
    type: String,
    required: true,
    unique: true
  },
  scheduledAt: {
    type: Date,
    default: Date.now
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
  status: {
    type: String,
    enum: ['SCHEDULED', 'ONGOING', 'ENDED', 'CANCELLED'],
    default: 'SCHEDULED'
  },
  // Phase 4: Host room controls & spotlight
  controls: {
    isLocked: {
      type: Boolean,
      default: false
    },
    allowMemberMic: {
      type: Boolean,
      default: true
    },
    allowMemberCamera: {
      type: Boolean,
      default: true
    },
    allowMemberScreenShare: {
      type: Boolean,
      default: true
    },
    pinnedUserId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null
    }
  },
  // Phase 5 AI Face Attendance & 10-minute absence alert
  attendanceSettings: {
    enabled: {
      type: Boolean,
      default: true
    },
    absenceThresholdMinutes: {
      type: Number,
      default: 10,
      min: 1,
      max: 60
    },
    requireApprovedFace: {
      type: Boolean,
      default: false
    }
  }
}, {
  timestamps: true
});

meetingSchema.index({ 'participants.userId': 1, scheduledAt: -1 });
meetingSchema.index({ hostId: 1, status: 1 });

module.exports = mongoose.model('Meeting', meetingSchema);
