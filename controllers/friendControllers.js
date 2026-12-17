const mongoose = require('mongoose');
const User = require('../models/User');
const Friendship = require('../models/Friendship');
const Conversation = require('../models/Conversation');
const Notification = require('../models/Notification');
const { clearUserCache } = require('../utils/cache');
const { isUserOnline, emitToUser, emitNewNotification } = require('../utils/socket');

const escapeRegex = (str) => String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// GET /friends/search?q=keyword
exports.searchUsers = async (req, res) => {
  try {
    const myId = req.user._id;
    const q = req.query.q ? String(req.query.q).trim() : '';

    if (q.length < 2) {
      return res.status(400).json({
        success: false,
        message: 'Search query must be at least 2 characters.'
      });
    }

    const regex = new RegExp(escapeRegex(q), 'i');
    const users = await User.find({
      _id: { $ne: myId },
      isVerified: true,
      status: { $ne: 'DELETED' },
      $or: [{ name: regex }, { email: regex }]
    })
      .select('_id name email avatar')
      .limit(20)
      .lean();

    if (users.length === 0) {
      return res.status(200).json({ success: true, data: [] });
    }

    const pairKeys = users.map((u) => Friendship.buildPairKey(myId, u._id));
    const friendships = await Friendship.find({ pairKey: { $in: pairKeys } }).lean();
    const pairMap = new Map();
    friendships.forEach((f) => pairMap.set(f.pairKey, f));

    const results = [];
    for (const u of users) {
      const pairKey = Friendship.buildPairKey(myId, u._id);
      const rel = pairMap.get(pairKey);

      let relationshipStatus = 'NONE';
      let friendshipId = null;

      if (rel) {
        friendshipId = rel._id;
        if (rel.status === 'BLOCKED') {
          // Hide user if they blocked me
          if (String(rel.blockedBy) !== String(myId)) {
            continue;
          }
          relationshipStatus = 'BLOCKED_BY_ME';
        } else if (rel.status === 'ACCEPTED') {
          relationshipStatus = 'ACCEPTED';
        } else if (rel.status === 'PENDING') {
          relationshipStatus = String(rel.requester) === String(myId)
            ? 'PENDING_SENT'
            : 'PENDING_RECEIVED';
        }
      }

      results.push({
        _id: u._id,
        name: u.name,
        email: u.email,
        avatar: u.avatar || '',
        isOnline: isUserOnline(u._id),
        relationshipStatus,
        friendshipId
      });
    }

    return res.status(200).json({
      success: true,
      data: results
    });
  } catch (error) {
    console.error('Search users error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while searching users.',
      error: error.message
    });
  }
};

// POST /friends/request
exports.sendFriendRequest = async (req, res) => {
  try {
    const myId = req.user._id;
    const { recipientId } = req.body;

    if (!recipientId || !mongoose.Types.ObjectId.isValid(recipientId)) {
      return res.status(400).json({
        success: false,
        message: 'Valid recipientId is required.'
      });
    }

    if (String(myId) === String(recipientId)) {
      return res.status(400).json({
        success: false,
        message: 'You cannot send a friend request to yourself.'
      });
    }

    const targetUser = await User.findOne({
      _id: recipientId,
      isVerified: true,
      status: { $ne: 'DELETED' }
    }).select('_id name email avatar');

    if (!targetUser) {
      return res.status(404).json({
        success: false,
        message: 'Target user not found.'
      });
    }

    const pairKey = Friendship.buildPairKey(myId, recipientId);
    let friendship = await Friendship.findOne({ pairKey });

    if (friendship) {
      if (friendship.status === 'BLOCKED') {
        return res.status(403).json({
          success: false,
          message: 'Cannot send friend request due to block status.'
        });
      }
      if (friendship.status === 'ACCEPTED') {
        return res.status(400).json({
          success: false,
          message: 'You are already friends with this user.'
        });
      }
      if (friendship.status === 'PENDING') {
        if (String(friendship.requester) === String(myId)) {
          return res.status(400).json({
            success: false,
            message: 'Friend request has already been sent.'
          });
        }
        return res.status(409).json({
          success: false,
          message: 'This user has already sent you a friend request. Please accept it instead.'
        });
      }

      // Reuse REJECTED record
      friendship.requester = myId;
      friendship.recipient = recipientId;
      friendship.status = 'PENDING';
      friendship.blockedBy = null;
      friendship.acceptedAt = null;
      await friendship.save();
    } else {
      friendship = new Friendship({
        requester: myId,
        recipient: recipientId,
        pairKey,
        status: 'PENDING'
      });
      await friendship.save();
    }

    const populated = await Friendship.findById(friendship._id)
      .populate('requester', '_id name email avatar')
      .populate('recipient', '_id name email avatar');

    // Create notification + emit realtime socket events
    const notification = new Notification({
      userId: recipientId,
      title: 'Lời mời kết bạn mới',
      message: `${req.user.name} đã gửi cho bạn một lời mời kết bạn.`,
      type: 'FRIEND_REQUEST',
      metadata: {
        friendshipId: friendship._id,
        requesterId: myId
      }
    });
    await notification.save();
    await clearUserCache('notifications', recipientId);
    await emitNewNotification(recipientId, notification);
    emitToUser(recipientId, 'friend:request:new', populated);

    return res.status(201).json({
      success: true,
      message: 'Friend request sent successfully.',
      data: populated
    });
  } catch (error) {
    console.error('Send friend request error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while sending friend request.',
      error: error.message
    });
  }
};

// GET /friends/requests?type=received|sent
exports.getFriendRequests = async (req, res) => {
  try {
    const myId = req.user._id;
    const type = req.query.type ? String(req.query.type).toLowerCase() : 'received';

    if (!['received', 'sent'].includes(type)) {
      return res.status(400).json({
        success: false,
        message: 'Query parameter type must be either received or sent.'
      });
    }

    const query = type === 'received'
      ? { recipient: myId, status: 'PENDING' }
      : { requester: myId, status: 'PENDING' };

    const requests = await Friendship.find(query)
      .populate('requester', '_id name email avatar')
      .populate('recipient', '_id name email avatar')
      .sort({ createdAt: -1 });

    return res.status(200).json({
      success: true,
      data: requests
    });
  } catch (error) {
    console.error('Get friend requests error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while fetching friend requests.',
      error: error.message
    });
  }
};

// PATCH /friends/requests/:id/respond
exports.respondFriendRequest = async (req, res) => {
  try {
    const myId = req.user._id;
    const { id } = req.params;
    const action = req.body.action ? String(req.body.action).toUpperCase() : '';

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid friend request ID.'
      });
    }

    if (!['ACCEPT', 'REJECT'].includes(action)) {
      return res.status(400).json({
        success: false,
        message: 'Action must be either ACCEPT or REJECT.'
      });
    }

    const friendship = await Friendship.findById(id);
    if (!friendship || friendship.status !== 'PENDING') {
      return res.status(404).json({
        success: false,
        message: 'Pending friend request not found.'
      });
    }

    if (String(friendship.recipient) !== String(myId)) {
      return res.status(403).json({
        success: false,
        message: 'Only the recipient can respond to this friend request.'
      });
    }

    if (action === 'REJECT') {
      friendship.status = 'REJECTED';
      await friendship.save();

      return res.status(200).json({
        success: true,
        message: 'Friend request rejected.',
        data: friendship
      });
    }

    // ACCEPT
    friendship.status = 'ACCEPTED';
    friendship.acceptedAt = new Date();
    await friendship.save();

    // Ensure a DIRECT conversation exists between the two friends
    const directKey = Conversation.buildDirectKey(friendship.requester, friendship.recipient);
    let conversation = await Conversation.findOne({ directKey });
    if (!conversation) {
      conversation = new Conversation({
        type: 'DIRECT',
        directKey,
        participants: [
          { userId: friendship.requester, role: 'MEMBER', lastReadAt: new Date() },
          { userId: friendship.recipient, role: 'MEMBER', lastReadAt: new Date() }
        ]
      });
      await conversation.save();
    } else if (conversation.status !== 'ACTIVE') {
      conversation.status = 'ACTIVE';
      await conversation.save();
    }

    const populated = await Friendship.findById(friendship._id)
      .populate('requester', '_id name email avatar')
      .populate('recipient', '_id name email avatar');

    // Notify requester
    const notification = new Notification({
      userId: friendship.requester,
      title: 'Lời mời kết bạn được chấp nhận',
      message: `${req.user.name} đã chấp nhận lời mời kết bạn của bạn.`,
      type: 'FRIEND_ACCEPTED',
      metadata: {
        friendshipId: friendship._id,
        conversationId: conversation._id,
        accepterId: myId
      }
    });
    await notification.save();
    await clearUserCache('notifications', friendship.requester);
    await emitNewNotification(friendship.requester, notification);
    emitToUser(friendship.requester, 'friend:request:accepted', {
      friendship: populated,
      conversationId: conversation._id
    });

    return res.status(200).json({
      success: true,
      message: 'Friend request accepted.',
      data: {
        friendship: populated,
        conversationId: conversation._id
      }
    });
  } catch (error) {
    console.error('Respond friend request error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while responding to friend request.',
      error: error.message
    });
  }
};

// GET /friends
exports.getFriends = async (req, res) => {
  try {
    const myId = req.user._id;
    const friendships = await Friendship.find({
      status: 'ACCEPTED',
      $or: [{ requester: myId }, { recipient: myId }]
    })
      .populate('requester', '_id name email avatar')
      .populate('recipient', '_id name email avatar')
      .sort({ acceptedAt: -1, updatedAt: -1 });

    const friends = friendships
      .map((f) => {
        const isRequester = String(f.requester._id) === String(myId);
        const friendUser = isRequester ? f.recipient : f.requester;
        if (!friendUser) return null;
        return {
          _id: friendUser._id,
          name: friendUser.name,
          email: friendUser.email,
          avatar: friendUser.avatar || '',
          isOnline: isUserOnline(friendUser._id),
          friendshipId: f._id,
          friendsSince: f.acceptedAt || f.updatedAt
        };
      })
      .filter(Boolean);

    return res.status(200).json({
      success: true,
      data: friends
    });
  } catch (error) {
    console.error('Get friends error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while fetching friends list.',
      error: error.message
    });
  }
};

// DELETE /friends/:friendUserId (Unfriend)
exports.unfriend = async (req, res) => {
  try {
    const myId = req.user._id;
    const { friendUserId } = req.params;

    if (!mongoose.Types.ObjectId.isValid(friendUserId)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid friendUserId.'
      });
    }

    const pairKey = Friendship.buildPairKey(myId, friendUserId);
    const friendship = await Friendship.findOne({ pairKey, status: 'ACCEPTED' });
    if (!friendship) {
      return res.status(404).json({
        success: false,
        message: 'Friendship not found.'
      });
    }

    friendship.status = 'REJECTED';
    friendship.acceptedAt = null;
    await friendship.save();

    emitToUser(friendUserId, 'friend:removed', { userId: String(myId) });

    return res.status(200).json({
      success: true,
      message: 'Unfriended successfully.'
    });
  } catch (error) {
    console.error('Unfriend error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while unfriending.',
      error: error.message
    });
  }
};

// POST /friends/:targetUserId/block
exports.blockUser = async (req, res) => {
  try {
    const myId = req.user._id;
    const { targetUserId } = req.params;

    if (!mongoose.Types.ObjectId.isValid(targetUserId)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid targetUserId.'
      });
    }

    if (String(myId) === String(targetUserId)) {
      return res.status(400).json({
        success: false,
        message: 'You cannot block yourself.'
      });
    }

    const pairKey = Friendship.buildPairKey(myId, targetUserId);
    let friendship = await Friendship.findOne({ pairKey });

    if (friendship) {
      friendship.status = 'BLOCKED';
      friendship.blockedBy = myId;
      friendship.acceptedAt = null;
      await friendship.save();
    } else {
      friendship = new Friendship({
        requester: myId,
        recipient: targetUserId,
        pairKey,
        status: 'BLOCKED',
        blockedBy: myId
      });
      await friendship.save();
    }

    return res.status(200).json({
      success: true,
      message: 'User blocked successfully.',
      data: friendship
    });
  } catch (error) {
    console.error('Block user error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while blocking user.',
      error: error.message
    });
  }
};

// DELETE /friends/:targetUserId/block
exports.unblockUser = async (req, res) => {
  try {
    const myId = req.user._id;
    const { targetUserId } = req.params;

    if (!mongoose.Types.ObjectId.isValid(targetUserId)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid targetUserId.'
      });
    }

    const pairKey = Friendship.buildPairKey(myId, targetUserId);
    const friendship = await Friendship.findOne({ pairKey, status: 'BLOCKED' });
    if (!friendship) {
      return res.status(404).json({
        success: false,
        message: 'Block record not found.'
      });
    }

    if (String(friendship.blockedBy) !== String(myId)) {
      return res.status(403).json({
        success: false,
        message: 'You can only unblock users that you blocked.'
      });
    }

    friendship.status = 'REJECTED';
    friendship.blockedBy = null;
    await friendship.save();

    return res.status(200).json({
      success: true,
      message: 'User unblocked successfully.'
    });
  } catch (error) {
    console.error('Unblock user error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while unblocking user.',
      error: error.message
    });
  }
};
