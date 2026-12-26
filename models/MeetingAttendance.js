const mongoose = require('mongoose');

const attendanceCheckLogSchema = new mongoose.Schema({
  checkedAt: {
    type: Date,
    default: Date.now
  },
  status: {
    type: String,
    enum: ['PRESENT', 'ABSENT', 'CAMERA_OFF', 'WRONG_PERSON'],
    required: true
  },
  faceDetected: {
    type: Boolean,
    default: false
  },
  identityMatched: {
    type: Boolean,
    default: null
  },
  similarity: {
    type: Number,
    default: null
  },
  cameraOff: {
    type: Boolean,
    default: false
  }
}, { _id: false });

const meetingAttendanceSchema = new mongoose.Schema({
  meetingId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Meeting',
    required: true
  },
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  status: {
    type: String,
    enum: ['PRESENT', 'ABSENT', 'CAMERA_OFF', 'WRONG_PERSON', 'LEFT'],
    default: 'PRESENT'
  },
  firstSeenAt: {
    type: Date,
    default: null
  },
  lastSeenAt: {
    type: Date,
    default: null
  },
  lastHeartbeatAt: {
    type: Date,
    default: null
  },
  absentSince: {
    type: Date,
    default: null
  },
  totalPresentSeconds: {
    type: Number,
    default: 0
  },
  totalAbsentSeconds: {
    type: Number,
    default: 0
  },
  warningSentAt: {
    type: Date,
    default: null
  },
  absenceAlertSentAt: {
    type: Date,
    default: null
  },
  absenceAlertsCount: {
    type: Number,
    default: 0
  },
  consecutiveMismatchCount: {
    type: Number,
    default: 0
  },
  mismatchAlertsCount: {
    type: Number,
    default: 0
  },
  lastMismatchAlertAt: {
    type: Date,
    default: null
  },
  checkLogs: {
    type: [attendanceCheckLogSchema],
    default: []
  },
  finalAttendanceRate: {
    type: Number,
    default: null
  },
  finalStatus: {
    type: String,
    enum: ['PRESENT', 'LATE', 'ABSENT', null],
    default: null
  }
}, {
  timestamps: true
});

meetingAttendanceSchema.index({ meetingId: 1, userId: 1 }, { unique: true });
meetingAttendanceSchema.index({ meetingId: 1, status: 1 });

module.exports = mongoose.model('MeetingAttendance', meetingAttendanceSchema);
