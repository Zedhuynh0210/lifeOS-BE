const mongoose = require('mongoose');

const noteFolderSchema = new mongoose.Schema({
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  name: {
    type: String,
    required: true,
    trim: true
  },
  color: {
    type: String,
    default: '#9CA3AF'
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
  timestamps: { createdAt: true, updatedAt: false }
});

module.exports = mongoose.model('NoteFolder', noteFolderSchema);
