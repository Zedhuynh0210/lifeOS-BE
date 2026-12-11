const mongoose = require('mongoose');

const habitLogSchema = new mongoose.Schema({
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  habitId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Habit',
    required: true
  },
  checkinDate: {
    type: Date,
    required: true
  },
  count: {
    type: Number,
    default: 1,
    min: 1
  },
  completedAt: {
    type: Date,
    default: Date.now
  }
}, {
  timestamps: true
});

// Ensure a user can check in only once per habit per day
habitLogSchema.index({ habitId: 1, checkinDate: 1 }, { unique: true });

module.exports = mongoose.model('HabitLog', habitLogSchema);
