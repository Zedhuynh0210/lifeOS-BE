const mongoose = require('mongoose');

const notificationSchema = new mongoose.Schema({
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  taskId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Task',
    default: null
  },
  title: {
    type: String,
    required: true,
    trim: true
  },
  message: {
    type: String,
    required: true,
    trim: true
  },
  type: {
    type: String,
    enum: [
      'OVERDUE',
      'APPROACHING',
      'GENERAL',
      'FRIEND_REQUEST',
      'FRIEND_ACCEPTED',
      'CHAT_MESSAGE',
      'PAYMENT',
      'MEETING_INVITE',
      'MEETING_UPDATE',
      'MEETING_TASK',
      'MEETING_ATTENDANCE_ALERT',
      'FACE_PROFILE_UPDATE',
      'FACE_CHANGE_REQUEST'
    ],
    default: 'GENERAL'
  },
  metadata: {
    type: mongoose.Schema.Types.Mixed,
    default: null
  },
  isRead: {
    type: Boolean,
    default: false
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
}, {
  timestamps: true
});

module.exports = mongoose.model('Notification', notificationSchema);
