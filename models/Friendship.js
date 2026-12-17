const mongoose = require('mongoose');

const friendshipSchema = new mongoose.Schema({
  requester: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  recipient: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  // Deterministic pair key "<smallerId>_<largerId>" guarantees at most 1 relationship doc per user pair
  pairKey: {
    type: String,
    required: true,
    unique: true
  },
  status: {
    type: String,
    enum: ['PENDING', 'ACCEPTED', 'REJECTED', 'BLOCKED'],
    default: 'PENDING'
  },
  blockedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    default: null
  },
  acceptedAt: {
    type: Date,
    default: null
  }
}, {
  timestamps: true
});

friendshipSchema.index({ requester: 1, status: 1 });
friendshipSchema.index({ recipient: 1, status: 1 });

friendshipSchema.statics.buildPairKey = function (userIdA, userIdB) {
  const sorted = [String(userIdA), String(userIdB)].sort();
  return `${sorted[0]}_${sorted[1]}`;
};

module.exports = mongoose.model('Friendship', friendshipSchema);
