const mongoose = require('mongoose');
const fs = require('fs');
const Conversation = require('../models/Conversation');
const Message = require('../models/Message');
const Friendship = require('../models/Friendship');
const User = require('../models/User');
const { cloudinary, isCloudinaryConfigured } = require('../config/cloudinary');
const { isUserOnline, emitToUser, emitToConversation, emitToUsers } = require('../utils/socket');
const { checkResourceLimit, getUserEntitlements } = require('../middleware/subscription');

const formatMessageForClient = (msg) => {
  const obj = typeof msg.toObject === 'function' ? msg.toObject() : { ...msg };
  if (obj.status === 'DELETED') {
    return {
      ...obj,
      content: '',
      attachments: [],
      isDeleted: true
    };
  }
  return {
    ...obj,
    isDeleted: false
  };
};

const formatConversationForUser = (conv, myId, unreadCount = 0) => {
  const obj = typeof conv.toObject === 'function' ? conv.toObject() : { ...conv };
  const participants = (obj.participants || []).map((p) => {
    const userDoc = p.userId && typeof p.userId === 'object' ? p.userId : null;
    const uid = userDoc ? userDoc._id : p.userId;
    return {
      userId: uid,
      name: userDoc?.name || '',
      email: userDoc?.email || '',
      avatar: userDoc?.avatar || '',
      role: p.role,
      joinedAt: p.joinedAt,
      lastReadAt: p.lastReadAt,
      isOnline: uid ? isUserOnline(uid) : false
    };
  });

  const peer = obj.type === 'DIRECT'
    ? participants.find((p) => String(p.userId) !== String(myId)) || null
    : null;

  return {
    _id: obj._id,
    type: obj.type,
    name: obj.type === 'DIRECT' ? (peer?.name || '') : obj.name,
    avatar: obj.type === 'DIRECT' ? (peer?.avatar || '') : obj.avatar,
    adminId: obj.adminId,
    peer,
    participants,
    lastMessage: obj.lastMessage || null,
    unreadCount,
    createdAt: obj.createdAt,
    updatedAt: obj.updatedAt
  };
};

// GET /chat/conversations
exports.getConversations = async (req, res) => {
  try {
    const myId = req.user._id;
    const conversations = await Conversation.find({
      status: 'ACTIVE',
      'participants.userId': myId
    })
      .populate('participants.userId', '_id name email avatar')
      .populate('lastMessage.senderId', '_id name avatar')
      .sort({ updatedAt: -1 });

    const formatted = await Promise.all(
      conversations.map(async (conv) => {
        const myParticipant = conv.participants.find(
          (p) => String(p.userId?._id || p.userId) === String(myId)
        );
        const lastReadAt = myParticipant?.lastReadAt || new Date(0);

        const unreadCount = await Message.countDocuments({
          conversationId: conv._id,
          status: 'ACTIVE',
          senderId: { $ne: myId },
          deletedFor: { $ne: myId },
          createdAt: { $gt: lastReadAt }
        });

        // If user deleted the conversation's lastMessage for themselves, show their latest visible message instead
        let effectiveLastMessage = conv.lastMessage || null;
        if (effectiveLastMessage?.messageId) {
          const isHiddenForMe = await Message.exists({
            _id: effectiveLastMessage.messageId,
            deletedFor: myId
          });
          if (isHiddenForMe) {
            const latestVisible = await Message.findOne({
              conversationId: conv._id,
              status: { $ne: 'PURGED' },
              deletedFor: { $ne: myId }
            })
              .sort({ _id: -1 })
              .populate('senderId', '_id name avatar');

            if (latestVisible) {
              effectiveLastMessage = {
                messageId: latestVisible._id,
                senderId: latestVisible.senderId,
                content: latestVisible.status === 'DELETED'
                  ? 'Tin nhắn đã được thu hồi'
                  : (latestVisible.content || (latestVisible.messageType === 'IMAGE' ? '[Hình ảnh]' : '[Tệp đính kèm]')),
                messageType: latestVisible.messageType,
                createdAt: latestVisible.createdAt
              };
            } else {
              effectiveLastMessage = null;
            }
          }
        }

        const formattedConv = formatConversationForUser(conv, myId, unreadCount);
        formattedConv.lastMessage = effectiveLastMessage;
        return formattedConv;
      })
    );

    return res.status(200).json({
      success: true,
      data: formatted
    });
  } catch (error) {
    console.error('Get conversations error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while fetching conversations.',
      error: error.message
    });
  }
};

// POST /chat/conversations/direct
exports.openDirectConversation = async (req, res) => {
  try {
    const myId = req.user._id;
    const { participantId } = req.body;

    if (!participantId || !mongoose.Types.ObjectId.isValid(participantId)) {
      return res.status(400).json({
        success: false,
        message: 'Valid participantId is required.'
      });
    }

    if (String(myId) === String(participantId)) {
      return res.status(400).json({
        success: false,
        message: 'Cannot open a direct conversation with yourself.'
      });
    }

    const pairKey = Friendship.buildPairKey(myId, participantId);
    const friendship = await Friendship.findOne({ pairKey });

    if (!friendship || friendship.status === 'BLOCKED') {
      return res.status(403).json({
        success: false,
        message: friendship?.status === 'BLOCKED'
          ? 'Cannot chat due to block status.'
          : 'You must be friends with this user to start a direct chat.'
      });
    }

    if (friendship.status !== 'ACCEPTED') {
      return res.status(403).json({
        success: false,
        message: 'You must be friends with this user to start a direct chat.'
      });
    }

    const directKey = Conversation.buildDirectKey(myId, participantId);
    let conversation = await Conversation.findOne({ directKey });

    if (!conversation) {
      conversation = new Conversation({
        type: 'DIRECT',
        directKey,
        participants: [
          { userId: myId, role: 'MEMBER', lastReadAt: new Date() },
          { userId: participantId, role: 'MEMBER', lastReadAt: new Date() }
        ]
      });
      await conversation.save();
    } else if (conversation.status !== 'ACTIVE') {
      conversation.status = 'ACTIVE';
      await conversation.save();
    }

    const populated = await Conversation.findById(conversation._id)
      .populate('participants.userId', '_id name email avatar')
      .populate('lastMessage.senderId', '_id name avatar');

    return res.status(200).json({
      success: true,
      data: formatConversationForUser(populated, myId, 0)
    });
  } catch (error) {
    console.error('Open direct conversation error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while opening direct conversation.',
      error: error.message
    });
  }
};

// POST /chat/conversations/group
exports.createGroupConversation = async (req, res) => {
  try {
    const myId = req.user._id;
    const { name, participantIds } = req.body;

    if (!name || String(name).trim() === '') {
      return res.status(400).json({
        success: false,
        message: 'Group name is required.'
      });
    }

    // Check subscription plan limit for creating group chats (FREE: 0, PLUS: 5, PRO: Unlimited)
    const groupCount = await Conversation.countDocuments({
      type: 'GROUP',
      adminId: myId,
      status: 'ACTIVE'
    });
    const limitCheck = await checkResourceLimit(myId, 'maxGroupChats', groupCount);
    if (!limitCheck.allowed) {
      return res.status(403).json({
        success: false,
        code: limitCheck.limit === 0 ? 'UPGRADE_REQUIRED' : 'PLAN_LIMIT_REACHED',
        message: limitCheck.limit === 0
          ? 'Creating group chats requires the PLUS or PRO plan. Please upgrade your subscription.'
          : `Your ${limitCheck.tier} plan allows creating up to ${limitCheck.limit} group chats. Please upgrade to PRO for unlimited groups.`,
        data: {
          resource: 'groupChats',
          current: limitCheck.current,
          limit: limitCheck.limit,
          currentTier: limitCheck.tier
        }
      });
    }

    if (!Array.isArray(participantIds) || participantIds.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'At least 1 other participantId is required.'
      });
    }

    const uniqueOtherIds = [...new Set(participantIds.map(String))].filter(
      (id) => id !== String(myId) && mongoose.Types.ObjectId.isValid(id)
    );

    if (uniqueOtherIds.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'Please provide at least 1 valid participant other than yourself.'
      });
    }

    const validUsers = await User.find({
      _id: { $in: uniqueOtherIds },
      isVerified: true,
      status: { $ne: 'DELETED' }
    }).select('_id name');

    if (validUsers.length !== uniqueOtherIds.length) {
      return res.status(404).json({
        success: false,
        message: 'One or more participants were not found or are inactive.'
      });
    }

    const now = new Date();
    const participants = [
      { userId: myId, role: 'ADMIN', joinedAt: now, lastReadAt: now },
      ...uniqueOtherIds.map((uid) => ({
        userId: uid,
        role: 'MEMBER',
        joinedAt: now,
        lastReadAt: now
      }))
    ];

    const conversation = new Conversation({
      type: 'GROUP',
      name: String(name).trim(),
      adminId: myId,
      participants
    });
    await conversation.save();

    // Initial English system messages
    const createdSystemMsg = new Message({
      conversationId: conversation._id,
      senderId: myId,
      messageType: 'SYSTEM',
      content: `${req.user.name} created the group "${conversation.name}".`
    });
    await createdSystemMsg.save();

    const addedNames = validUsers.map((u) => u.name).join(', ');
    const joinedSystemMsg = new Message({
      conversationId: conversation._id,
      senderId: myId,
      messageType: 'SYSTEM',
      content: `${req.user.name} added ${addedNames} to the group.`
    });
    await joinedSystemMsg.save();

    conversation.lastMessage = {
      messageId: joinedSystemMsg._id,
      senderId: myId,
      content: joinedSystemMsg.content,
      messageType: 'SYSTEM',
      createdAt: joinedSystemMsg.createdAt
    };
    await conversation.save();

    const populated = await Conversation.findById(conversation._id)
      .populate('participants.userId', '_id name email avatar')
      .populate('lastMessage.senderId', '_id name avatar');

    const allParticipantIds = participants.map((p) => String(p.userId));
    emitToUsers(allParticipantIds, 'chat:conversation:new', formatConversationForUser(populated, myId, 0));

    return res.status(201).json({
      success: true,
      message: 'Group conversation created successfully.',
      data: formatConversationForUser(populated, myId, 0)
    });
  } catch (error) {
    console.error('Create group conversation error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while creating group conversation.',
      error: error.message
    });
  }
};

// POST /chat/conversations/:id/members (Add new members to an existing group chat)
exports.addGroupMembers = async (req, res) => {
  try {
    const myId = req.user._id;
    const { id } = req.params;
    const { participantIds } = req.body;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid conversation ID.'
      });
    }

    if (!Array.isArray(participantIds) || participantIds.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'participantIds array is required.'
      });
    }

    const conversation = await Conversation.findOne({
      _id: id,
      type: 'GROUP',
      status: 'ACTIVE',
      'participants.userId': myId
    });

    if (!conversation) {
      return res.status(404).json({
        success: false,
        message: 'Group conversation not found or access denied.'
      });
    }

    const existingIdSet = new Set(conversation.participants.map((p) => String(p.userId)));
    const newMemberIds = [...new Set(participantIds.map(String))].filter(
      (uid) => mongoose.Types.ObjectId.isValid(uid) && !existingIdSet.has(uid)
    );

    if (newMemberIds.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'All specified users are already in the group or invalid.'
      });
    }

    const validNewUsers = await User.find({
      _id: { $in: newMemberIds },
      isVerified: true,
      status: { $ne: 'DELETED' }
    }).select('_id name');

    if (validNewUsers.length === 0) {
      return res.status(404).json({
        success: false,
        message: 'No valid active users found to add.'
      });
    }

    const now = new Date();
    validNewUsers.forEach((u) => {
      conversation.participants.push({
        userId: u._id,
        role: 'MEMBER',
        joinedAt: now,
        lastReadAt: now
      });
    });

    const addedNames = validNewUsers.map((u) => u.name).join(', ');
    const systemMsg = new Message({
      conversationId: conversation._id,
      senderId: myId,
      messageType: 'SYSTEM',
      content: `${req.user.name} added ${addedNames} to the group.`
    });
    await systemMsg.save();

    conversation.lastMessage = {
      messageId: systemMsg._id,
      senderId: myId,
      content: systemMsg.content,
      messageType: 'SYSTEM',
      createdAt: systemMsg.createdAt
    };
    await conversation.save();

    const populatedConv = await Conversation.findById(conversation._id)
      .populate('participants.userId', '_id name email avatar')
      .populate('lastMessage.senderId', '_id name avatar');

    const populatedMsg = await Message.findById(systemMsg._id)
      .populate('senderId', '_id name email avatar');
    const clientMessage = formatMessageForClient(populatedMsg);

    const formattedConv = formatConversationForUser(populatedConv, myId, 0);
    const allParticipantIds = conversation.participants.map((p) => String(p.userId));
    const addedUserIds = validNewUsers.map((u) => String(u._id));

    emitToConversation(conversation._id, 'chat:message:new', clientMessage);
    emitToUsers(addedUserIds, 'chat:conversation:new', formattedConv);
    emitToUsers(allParticipantIds, 'chat:conversation:updated', {
      conversationId: conversation._id,
      lastMessage: conversation.lastMessage,
      updatedAt: conversation.updatedAt,
      message: clientMessage
    });

    return res.status(200).json({
      success: true,
      message: 'Members added to group successfully.',
      data: formattedConv
    });
  } catch (error) {
    console.error('Add group members error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while adding members to group.',
      error: error.message
    });
  }
};

// DELETE /chat/conversations/:id/members/:userId (Leave group or admin removes a member)
exports.removeGroupMember = async (req, res) => {
  try {
    const myId = req.user._id;
    const { id, userId: targetUserId } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id) || !mongoose.Types.ObjectId.isValid(targetUserId)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid conversation ID or user ID.'
      });
    }

    const conversation = await Conversation.findOne({
      _id: id,
      type: 'GROUP',
      status: 'ACTIVE',
      'participants.userId': myId
    }).populate('participants.userId', '_id name email avatar');

    if (!conversation) {
      return res.status(404).json({
        success: false,
        message: 'Group conversation not found or access denied.'
      });
    }

    const isSelf = String(myId) === String(targetUserId);
    const isAdmin = String(conversation.adminId) === String(myId);

    if (!isSelf && !isAdmin) {
      return res.status(403).json({
        success: false,
        message: 'Only the group admin can remove other members.'
      });
    }

    const targetParticipant = conversation.participants.find(
      (p) => String(p.userId?._id || p.userId) === String(targetUserId)
    );
    if (!targetParticipant) {
      return res.status(404).json({
        success: false,
        message: 'Target user is not a member of this group.'
      });
    }

    const targetName = targetParticipant.userId?.name || 'A member';
    const remaining = conversation.participants.filter(
      (p) => String(p.userId?._id || p.userId) !== String(targetUserId)
    );

    if (remaining.length < 2) {
      // Keep conversation record in DB, mark as DELETED if fewer than 2 members remain
      conversation.status = 'DELETED';
      await conversation.save();
      return res.status(200).json({
        success: true,
        message: 'Member removed and group closed because fewer than 2 members remained.'
      });
    }

    conversation.participants = remaining.map((p) => ({
      userId: p.userId?._id || p.userId,
      role: p.role,
      joinedAt: p.joinedAt,
      lastReadAt: p.lastReadAt
    }));

    // Promote next member if admin left
    if (String(conversation.adminId) === String(targetUserId)) {
      conversation.adminId = conversation.participants[0].userId;
      conversation.participants[0].role = 'ADMIN';
    }

    const systemMsg = new Message({
      conversationId: conversation._id,
      senderId: myId,
      messageType: 'SYSTEM',
      content: isSelf
        ? `${targetName} left the group.`
        : `${req.user.name} removed ${targetName} from the group.`
    });
    await systemMsg.save();

    conversation.lastMessage = {
      messageId: systemMsg._id,
      senderId: myId,
      content: systemMsg.content,
      messageType: 'SYSTEM',
      createdAt: systemMsg.createdAt
    };
    await conversation.save();

    const populatedMsg = await Message.findById(systemMsg._id)
      .populate('senderId', '_id name email avatar');
    const clientMessage = formatMessageForClient(populatedMsg);

    const remainingUserIds = conversation.participants.map((p) => String(p.userId));
    emitToConversation(conversation._id, 'chat:message:new', clientMessage);
    emitToUsers(remainingUserIds, 'chat:conversation:updated', {
      conversationId: conversation._id,
      lastMessage: conversation.lastMessage,
      updatedAt: conversation.updatedAt,
      message: clientMessage
    });

    // Notify the kicked user realtime so FE removes the group from their sidebar immediately
    if (!isSelf) {
      emitToUser(targetUserId, 'chat:member:removed', {
        conversationId: String(conversation._id),
        groupName: conversation.name,
        removedBy: {
          _id: req.user._id,
          name: req.user.name
        },
        message: `${req.user.name} removed you from the group "${conversation.name}".`
      });
    }

    return res.status(200).json({
      success: true,
      message: isSelf ? 'Left the group successfully.' : 'Member removed from group successfully.'
    });
  } catch (error) {
    console.error('Remove group member error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while removing group member.',
      error: error.message
    });
  }
};

// DELETE /chat/conversations/:id (Admin / creator only — disband group chat)
exports.disbandGroupConversation = async (req, res) => {
  try {
    const myId = req.user._id;
    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid conversation ID.'
      });
    }

    const conversation = await Conversation.findOne({
      _id: id,
      status: 'ACTIVE'
    });

    if (!conversation) {
      return res.status(404).json({
        success: false,
        message: 'Conversation not found.'
      });
    }

    if (conversation.type !== 'GROUP') {
      return res.status(400).json({
        success: false,
        message: 'Only group conversations can be disbanded.'
      });
    }

    if (String(conversation.adminId) !== String(myId)) {
      return res.status(403).json({
        success: false,
        message: 'Only the group creator/admin can disband this group.'
      });
    }

    const systemMsg = new Message({
      conversationId: conversation._id,
      senderId: myId,
      messageType: 'SYSTEM',
      content: `${req.user.name} disbanded the group.`
    });
    await systemMsg.save();

    conversation.lastMessage = {
      messageId: systemMsg._id,
      senderId: myId,
      content: systemMsg.content,
      messageType: 'SYSTEM',
      createdAt: systemMsg.createdAt
    };
    conversation.status = 'DELETED';
    await conversation.save();

    const allParticipantIds = conversation.participants.map((p) => String(p.userId));
    emitToUsers(allParticipantIds, 'chat:conversation:disbanded', {
      conversationId: String(conversation._id),
      groupName: conversation.name,
      disbandedBy: {
        _id: req.user._id,
        name: req.user.name
      },
      message: `${req.user.name} disbanded the group "${conversation.name}".`
    });

    return res.status(200).json({
      success: true,
      message: 'Group disbanded successfully.'
    });
  } catch (error) {
    console.error('Disband group conversation error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while disbanding group.',
      error: error.message
    });
  }
};

// GET /chat/conversations/:id/messages?before=<messageId>&limit=30
exports.getMessages = async (req, res) => {
  try {
    const myId = req.user._id;
    const { id } = req.params;
    const { before } = req.query;
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 30, 1), 100);

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid conversation ID.'
      });
    }

    const conversation = await Conversation.findOne({
      _id: id,
      status: 'ACTIVE',
      'participants.userId': myId
    }).select('_id');

    if (!conversation) {
      return res.status(404).json({
        success: false,
        message: 'Conversation not found or access denied.'
      });
    }

    const filter = {
      conversationId: id,
      status: { $ne: 'PURGED' },
      deletedFor: { $ne: myId }
    };

    if (before) {
      if (!mongoose.Types.ObjectId.isValid(before)) {
        return res.status(400).json({
          success: false,
          message: 'Invalid cursor (before) message ID.'
        });
      }
      filter._id = { $lt: new mongoose.Types.ObjectId(before) };
    }

    const rows = await Message.find(filter)
      .sort({ _id: -1 })
      .limit(limit + 1)
      .populate('senderId', '_id name email avatar')
      .populate({
        path: 'replyTo',
        select: '_id senderId content messageType status createdAt',
        populate: { path: 'senderId', select: '_id name avatar' }
      });

    const hasMore = rows.length > limit;
    const sliced = hasMore ? rows.slice(0, limit) : rows;
    // Reverse to chronological order (oldest -> newest)
    const messages = sliced.reverse().map(formatMessageForClient);
    const nextCursor = hasMore && messages.length > 0 ? messages[0]._id : null;

    return res.status(200).json({
      success: true,
      data: messages,
      pagination: {
        limit,
        hasMore,
        nextCursor
      }
    });
  } catch (error) {
    console.error('Get messages error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while fetching messages.',
      error: error.message
    });
  }
};

const URL_REGEX = /https?:\/\/[^\s<>()]+/gi;

const cleanupUploadedFiles = (req) => {
  const files = [];
  if (req.file) files.push(req.file);
  if (Array.isArray(req.files)) {
    files.push(...req.files);
  } else if (req.files && typeof req.files === 'object') {
    Object.values(req.files).forEach((arr) => {
      if (Array.isArray(arr)) files.push(...arr);
    });
  }
  files.forEach((f) => {
    if (f?.path && fs.existsSync(f.path)) {
      fs.unlinkSync(f.path);
    }
  });
};

const extractUploadedFiles = (req) => {
  const files = [];
  if (req.file) files.push(req.file);
  if (Array.isArray(req.files)) {
    files.push(...req.files);
  } else if (req.files && typeof req.files === 'object') {
    if (Array.isArray(req.files.file)) files.push(...req.files.file);
    if (Array.isArray(req.files.files)) files.push(...req.files.files);
  }
  return files;
};

// POST /chat/conversations/:id/messages
exports.sendMessage = async (req, res) => {
  try {
    const myId = req.user._id;
    const { id } = req.params;
    const rawContent = req.body.content !== undefined ? String(req.body.content).trim() : '';
    const { replyTo, clientTempId } = req.body;
    const uploadedFiles = extractUploadedFiles(req);

    if (!mongoose.Types.ObjectId.isValid(id)) {
      cleanupUploadedFiles(req);
      return res.status(400).json({
        success: false,
        message: 'Invalid conversation ID.'
      });
    }

    const conversation = await Conversation.findOne({
      _id: id,
      status: 'ACTIVE',
      'participants.userId': myId
    });

    if (!conversation) {
      cleanupUploadedFiles(req);
      return res.status(404).json({
        success: false,
        message: 'Conversation not found or access denied.'
      });
    }

    // For DIRECT chats, prevent messaging if either user blocked the other
    if (conversation.type === 'DIRECT') {
      const otherParticipant = conversation.participants.find(
        (p) => String(p.userId) !== String(myId)
      );
      if (otherParticipant) {
        const pairKey = Friendship.buildPairKey(myId, otherParticipant.userId);
        const rel = await Friendship.findOne({ pairKey, status: 'BLOCKED' }).select('_id');
        if (rel) {
          cleanupUploadedFiles(req);
          return res.status(403).json({
            success: false,
            message: 'Cannot send messages due to block status.'
          });
        }
      }
    }

    if (!rawContent && uploadedFiles.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'Message content or file attachment is required.'
      });
    }

    // Enforce plan limit: maxChatFilesPerMessage (FREE: 1, PLUS/PRO: 5, or Admin-configured limit)
    if (uploadedFiles.length > 0) {
      const entitlements = await getUserEntitlements(myId);
      const maxFiles = entitlements?.limits?.maxChatFilesPerMessage;
      if (maxFiles !== null && maxFiles !== undefined && uploadedFiles.length > maxFiles) {
        cleanupUploadedFiles(req);
        return res.status(403).json({
          success: false,
          code: 'PLAN_LIMIT_REACHED',
          limitKey: 'maxChatFilesPerMessage',
          limit: maxFiles,
          current: uploadedFiles.length,
          tier: entitlements.tier,
          requiredTier: entitlements.tier === 'FREE' ? 'PLUS' : 'PRO',
          message: `Your ${entitlements.tier} plan allows up to ${maxFiles} file(s) per message. Please upgrade to send more files at once.`
        });
      }
    }

    let replyToId = null;
    if (replyTo) {
      if (!mongoose.Types.ObjectId.isValid(replyTo)) {
        cleanupUploadedFiles(req);
        return res.status(400).json({
          success: false,
          message: 'Invalid replyTo message ID.'
        });
      }
      replyToId = replyTo;
    }

    const attachments = [];
    let messageType = 'TEXT';

    if (uploadedFiles.length > 0) {
      for (const file of uploadedFiles) {
        let fileUrl = '';
        if (isCloudinaryConfigured) {
          try {
            const uploadResult = await cloudinary.uploader.upload(file.path, {
              folder: 'lifeos/chat',
              resource_type: 'auto'
            });
            fileUrl = uploadResult.secure_url;
            if (fs.existsSync(file.path)) fs.unlinkSync(file.path);
          } catch (uploadError) {
            console.error('Cloudinary chat upload error, falling back to local storage:', uploadError);
            fileUrl = `/uploads/attachments/${file.filename}`;
          }
        } else {
          fileUrl = `/uploads/attachments/${file.filename}`;
        }

        attachments.push({
          url: fileUrl,
          filename: file.originalname,
          mimetype: file.mimetype,
          size: file.size
        });
      }

      const allImages = attachments.every((a) => a.mimetype && a.mimetype.startsWith('image/'));
      messageType = allImages ? 'IMAGE' : 'FILE';
    }

    const message = new Message({
      conversationId: conversation._id,
      senderId: myId,
      messageType,
      content: rawContent,
      attachments,
      replyTo: replyToId
    });
    await message.save();

    // Update conversation lastMessage and sender's lastReadAt
    let previewContent = rawContent;
    if (!previewContent) {
      if (attachments.length > 1) {
        previewContent = messageType === 'IMAGE'
          ? `[${attachments.length} hình ảnh]`
          : `[${attachments.length} tệp đính kèm]`;
      } else {
        previewContent = messageType === 'IMAGE' ? '[Hình ảnh]' : '[Tệp đính kèm]';
      }
    }
    conversation.lastMessage = {
      messageId: message._id,
      senderId: myId,
      content: previewContent,
      messageType,
      createdAt: message.createdAt
    };
    const senderParticipant = conversation.participants.find(
      (p) => String(p.userId) === String(myId)
    );
    if (senderParticipant) {
      senderParticipant.lastReadAt = message.createdAt;
    }
    await conversation.save();

    const populatedMessage = await Message.findById(message._id)
      .populate('senderId', '_id name email avatar')
      .populate({
        path: 'replyTo',
        select: '_id senderId content messageType status createdAt',
        populate: { path: 'senderId', select: '_id name avatar' }
      });

    const clientMessage = {
      ...formatMessageForClient(populatedMessage),
      clientTempId: clientTempId || null
    };

    // Emit realtime to room + update sidebar conversation list for all participants
    emitToConversation(conversation._id, 'chat:message:new', clientMessage);
    const participantUserIds = conversation.participants.map((p) => String(p.userId));
    emitToUsers(participantUserIds, 'chat:conversation:updated', {
      conversationId: conversation._id,
      lastMessage: conversation.lastMessage,
      updatedAt: conversation.updatedAt,
      message: clientMessage
    });

    return res.status(201).json({
      success: true,
      message: 'Message sent successfully.',
      data: clientMessage
    });
  } catch (error) {
    cleanupUploadedFiles(req);
    console.error('Send message error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while sending message.',
      error: error.message
    });
  }
};

// GET /chat/conversations/:id/media?type=MEDIA|FILES|LINKS&page=1&limit=30
exports.getConversationMedia = async (req, res) => {
  try {
    const myId = req.user._id;
    const { id } = req.params;
    const type = req.query.type ? String(req.query.type).toUpperCase() : 'MEDIA';
    const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 30, 1), 100);

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid conversation ID.'
      });
    }

    if (!['MEDIA', 'FILES', 'LINKS'].includes(type)) {
      return res.status(400).json({
        success: false,
        message: 'Query parameter type must be MEDIA, FILES, or LINKS.'
      });
    }

    const conversation = await Conversation.findOne({
      _id: id,
      status: 'ACTIVE',
      'participants.userId': myId
    }).select('_id');

    if (!conversation) {
      return res.status(404).json({
        success: false,
        message: 'Conversation not found or access denied.'
      });
    }

    const baseFilter = {
      conversationId: id,
      status: 'ACTIVE',
      deletedFor: { $ne: myId }
    };

    const mediaQuery = {
      ...baseFilter,
      'attachments.mimetype': { $regex: /^(image|video)\//i }
    };

    const filesQuery = {
      ...baseFilter,
      attachments: {
        $elemMatch: {
          mimetype: { $not: /^(image|video)\//i }
        }
      }
    };

    const linksQuery = {
      ...baseFilter,
      content: { $regex: /https?:\/\/[^\s<>()]+/i }
    };

    const [mediaMessages, fileMessages, linkMessages] = await Promise.all([
      Message.find(mediaQuery)
        .sort({ _id: -1 })
        .populate('senderId', '_id name avatar')
        .lean(),
      Message.find(filesQuery)
        .sort({ _id: -1 })
        .populate('senderId', '_id name avatar')
        .lean(),
      Message.find(linksQuery)
        .sort({ _id: -1 })
        .populate('senderId', '_id name avatar')
        .lean()
    ]);

    const mediaItems = [];
    mediaMessages.forEach((msg) => {
      (msg.attachments || []).forEach((att) => {
        if (att.mimetype && /^(image|video)\//i.test(att.mimetype)) {
          mediaItems.push({
            messageId: msg._id,
            url: att.url,
            filename: att.filename || '',
            mimetype: att.mimetype,
            size: att.size || 0,
            mediaKind: att.mimetype.toLowerCase().startsWith('video/') ? 'VIDEO' : 'IMAGE',
            sender: msg.senderId || null,
            createdAt: msg.createdAt
          });
        }
      });
    });

    const fileItems = [];
    fileMessages.forEach((msg) => {
      (msg.attachments || []).forEach((att) => {
        if (!att.mimetype || !/^(image|video)\//i.test(att.mimetype)) {
          fileItems.push({
            messageId: msg._id,
            url: att.url,
            filename: att.filename || 'file',
            mimetype: att.mimetype || 'application/octet-stream',
            size: att.size || 0,
            sender: msg.senderId || null,
            createdAt: msg.createdAt
          });
        }
      });
    });

    const linkItems = [];
    linkMessages.forEach((msg) => {
      const matches = (msg.content || '').match(URL_REGEX) || [];
      const uniqueUrls = [...new Set(matches.map((u) => u.replace(/[.,!?;:]+$/, '')))];
      uniqueUrls.forEach((url) => {
        linkItems.push({
          messageId: msg._id,
          url,
          content: msg.content,
          sender: msg.senderId || null,
          createdAt: msg.createdAt
        });
      });
    });

    const allItemsByType = {
      MEDIA: mediaItems,
      FILES: fileItems,
      LINKS: linkItems
    };

    const selectedItems = allItemsByType[type];
    const total = selectedItems.length;
    const startIdx = (page - 1) * limit;
    const pagedData = selectedItems.slice(startIdx, startIdx + limit);

    return res.status(200).json({
      success: true,
      type,
      counts: {
        media: mediaItems.length,
        files: fileItems.length,
        links: linkItems.length
      },
      data: pagedData,
      pagination: {
        total,
        page,
        limit,
        pages: Math.ceil(total / limit) || 1
      }
    });
  } catch (error) {
    console.error('Get conversation media error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while fetching conversation media.',
      error: error.message
    });
  }
};

// PATCH /chat/conversations/:id/read
exports.markConversationAsRead = async (req, res) => {
  try {
    const myId = req.user._id;
    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid conversation ID.'
      });
    }

    const readAt = new Date();
    const result = await Conversation.updateOne(
      { _id: id, status: 'ACTIVE', 'participants.userId': myId },
      { $set: { 'participants.$.lastReadAt': readAt } }
    );

    if (result.matchedCount === 0) {
      return res.status(404).json({
        success: false,
        message: 'Conversation not found or access denied.'
      });
    }

    emitToConversation(id, 'chat:message:read', {
      conversationId: id,
      userId: String(myId),
      readAt: readAt.toISOString()
    });

    return res.status(200).json({
      success: true,
      message: 'Conversation marked as read.',
      data: { conversationId: id, readAt }
    });
  } catch (error) {
    console.error('Mark conversation read error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while marking conversation as read.',
      error: error.message
    });
  }
};

// DELETE /chat/messages/:messageId (Soft delete / recall message)
exports.deleteMessage = async (req, res) => {
  try {
    const myId = req.user._id;
    const { messageId } = req.params;

    if (!mongoose.Types.ObjectId.isValid(messageId)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid message ID.'
      });
    }

    const message = await Message.findOne({ _id: messageId, status: 'ACTIVE' });
    if (!message) {
      return res.status(404).json({
        success: false,
        message: 'Message not found.'
      });
    }

    if (String(message.senderId) !== String(myId)) {
      return res.status(403).json({
        success: false,
        message: 'You can only recall your own messages.'
      });
    }

    message.status = 'DELETED';
    message.deletedAt = new Date();
    await message.save();

    const conversation = await Conversation.findById(message.conversationId);
    if (conversation) {
      if (conversation.lastMessage && String(conversation.lastMessage.messageId) === String(message._id)) {
        conversation.lastMessage.content = 'Tin nhắn đã được thu hồi';
        await conversation.save();
      }

      const payload = {
        conversationId: conversation._id,
        messageId: message._id
      };
      emitToConversation(conversation._id, 'chat:message:deleted', payload);
      const participantUserIds = conversation.participants.map((p) => String(p.userId));
      emitToUsers(participantUserIds, 'chat:message:deleted', payload);
    }

    return res.status(200).json({
      success: true,
      message: 'Message recalled successfully.',
      data: formatMessageForClient(message)
    });
  } catch (error) {
    console.error('Delete message error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while recalling message.',
      error: error.message
    });
  }
};

// DELETE /chat/messages/:messageId/for-me (Permanently hide a message for the current user only while keeping DB record)
exports.deleteMessageForMe = async (req, res) => {
  try {
    const myId = req.user._id;
    const { messageId } = req.params;

    if (!mongoose.Types.ObjectId.isValid(messageId)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid message ID.'
      });
    }

    const message = await Message.findOne({ _id: messageId, status: { $ne: 'PURGED' } });
    if (!message) {
      return res.status(404).json({
        success: false,
        message: 'Message not found.'
      });
    }

    // Verify the current user is a participant of the conversation
    const conversation = await Conversation.findOne({
      _id: message.conversationId,
      status: 'ACTIVE',
      'participants.userId': myId
    }).select('_id');

    if (!conversation) {
      return res.status(403).json({
        success: false,
        message: 'Access denied to this conversation.'
      });
    }

    await Message.updateOne(
      { _id: messageId },
      { $addToSet: { deletedFor: myId } }
    );

    // Sync across the current user's own tabs/devices only
    emitToUser(myId, 'chat:message:deleted_for_me', {
      conversationId: String(message.conversationId),
      messageId: String(message._id)
    });

    return res.status(200).json({
      success: true,
      message: 'Message permanently removed from your view.'
    });
  } catch (error) {
    console.error('Delete message for me error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while deleting message for current user.',
      error: error.message
    });
  }
};
