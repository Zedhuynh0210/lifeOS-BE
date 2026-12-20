const mongoose = require('mongoose');

const subtaskSchema = new mongoose.Schema({
  title: {
    type: String,
    required: true,
    trim: true
  },
  isCompleted: {
    type: Boolean,
    default: false
  }
});

const taskSchema = new mongoose.Schema({
  title: {
    type: String,
    required: true,
    trim: true
  },
  description: {
    type: String,
    default: ''
  },
  priority: {
    type: String,
    enum: ['LOW', 'MEDIUM', 'HIGH'],
    default: 'MEDIUM'
  },
  status: {
    type: String,
    enum: ['TODO', 'IN_PROGRESS', 'IN_REVIEW', 'DONE', 'DELETED', 'PURGED'],
    default: 'TODO'
  },
  deletedAt: {
    type: Date,
    default: null
  },
  purgedAt: {
    type: Date,
    default: null
  },
  deadline: {
    type: Date,
    default: null
  },
  tags: {
    type: [String],
    default: []
  },
  subtasks: {
    type: [subtaskSchema],
    default: []
  },
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  // Optional fields for tasks assigned inside a PRO Team Meeting (null = personal task)
  meetingId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Meeting',
    default: null
  },
  assignedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    default: null
  },
  rawRequirement: {
    type: String,
    trim: true,
    default: ''
  },
  aiAnalysis: {
    type: {
      summary: { type: String, default: '' },
      detailedDescription: { type: String, default: '' },
      suggestedPriority: { type: String, enum: ['LOW', 'MEDIUM', 'HIGH', null], default: null },
      estimatedHours: { type: Number, default: null },
      risksAndTips: { type: [String], default: [] },
      analyzedAt: { type: Date, default: null },
      model: { type: String, default: '' }
    },
    default: null
  },
  completedAt: {
    type: Date,
    default: null
  },
  createdAt: {
    type: Date
  },
  updatedAt: {
    type: Date
  }
}, {
  timestamps: true
});

taskSchema.index({ meetingId: 1, status: 1 });

module.exports = mongoose.model('Task', taskSchema);
