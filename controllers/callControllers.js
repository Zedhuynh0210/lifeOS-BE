const mongoose = require('mongoose');
const CallSession = require('../models/CallSession');
const Conversation = require('../models/Conversation');
const Message = require('../models/Message');
const Friendship = require('../models/Friendship');
const { createLiveKitToken, isLiveKitConfigured } = require('../utils/livekit');
const { emitToUser, emitToUsers, emitToConversation } = require('../utils/socket');

// Find which users among `userIds` are currently RINGING or JOINED in any active call
const findBusyUserIds = async (userIds, { excludeCallId = null, statuses = ['RINGING', 'JOINED'] } = {}) => {
  if (!Array.isArray(userIds) || userIds.length === 0) return new Set();

  const query = {
    status: { $in: ['RINGING', 'ONGOING'] },
    participants: {
      $elemMatch: {
        userId: { $in: userIds },
        status: { $in: statuses }
      }
    }
  };
  if (excludeCallId) {
    query._id = { $ne: excludeCallId };
  }

  const activeCalls = await CallSession.find(query).select('participants').lean();
  const targetSet = new Set(userIds.map(String));
  const busySet = new Set();

  activeCalls.forEach((call) => {
    (call.participants || []).forEach((p) => {
      const uid = String(p.userId);
      if (targetSet.has(uid) && statuses.includes(p.status)) {
        busySet.add(uid);
      }
    });
  });

  return busySet;
};

// In-memory timers to auto-mark unanswered calls as MISSED after 45 seconds
const ringingTimers = new Map();
const RINGING_TIMEOUT_MS = 45 * 1000;

const clearRingingTimer = (callId) => {
  const key = String(callId);
  const timer = ringingTimers.get(key);
  if (timer) {
    clearTimeout(timer);
    ringingTimers.delete(key);
  }
};

const formatDurationLabel = (seconds) => {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
};

const buildCallSummaryText = (callType, callStatus, durationSeconds) => {
  const typeLabel = callType === 'VIDEO' ? 'Cuộc gọi video' : 'Cuộc gọi thoại';
  if (callStatus === 'ENDED' && durationSeconds > 0) {
    return `${typeLabel} · ${formatDurationLabel(durationSeconds)}`;
  }
  if (callStatus === 'MISSED') {
    return `${typeLabel} nhỡ`;
  }
  if (callStatus === 'REJECTED') {
    return `${typeLabel} bị từ chối`;
  }
  if (callStatus === 'CANCELLED') {
    return `${typeLabel} đã hủy`;
  }
  return `${typeLabel} đã kết thúc`;
};

/**
 * Create a CALL summary message in the conversation so call history appears directly in chat.
 */
const recordCallSummaryMessage = async (callSession, conversation) => {
  if (!callSession || !conversation || callSession.messageId) return null;

  const summaryText = buildCallSummaryText(
    callSession.callType,
    callSession.status,
    callSession.durationSeconds || 0
  );

  const msg = new Message({
    conversationId: conversation._id,
    senderId: callSession.initiatorId,
    messageType: 'CALL',
    content: summaryText,
    attachments: [],
    callInfo: {
      callSessionId: callSession._id,
      callType: callSession.callType,
      callStatus: callSession.status,
      durationSeconds: callSession.durationSeconds || 0
    }
  });
  await msg.save();

  callSession.messageId = msg._id;
  await callSession.save();

  conversation.lastMessage = {
    messageId: msg._id,
    senderId: callSession.initiatorId,
    content: summaryText,
    messageType: 'CALL',
    createdAt: msg.createdAt
  };
  await conversation.save();

  const populated = await Message.findById(msg._id).populate('senderId', '_id name email avatar');
  const clientMessage = {
    ...populated.toObject(),
    isDeleted: false
  };

  emitToConversation(conversation._id, 'chat:message:new', clientMessage);
  const participantUserIds = conversation.participants.map((p) => String(p.userId));
  emitToUsers(participantUserIds, 'chat:conversation:updated', {
    conversationId: conversation._id,
    lastMessage: conversation.lastMessage,
    updatedAt: conversation.updatedAt,
    message: clientMessage
  });

  return clientMessage;
};

const scheduleMissedCallTimeout = (callId, conversationId, participantUserIds) => {
  clearRingingTimer(callId);
  const timer = setTimeout(async () => {
    ringingTimers.delete(String(callId));
    try {
      const session = await CallSession.findById(callId);
      if (!session || session.status !== 'RINGING') return;

      const now = new Date();
      session.status = 'MISSED';
      session.endedAt = now;
      session.participants.forEach((p) => {
        if (p.status === 'RINGING') p.status = 'MISSED';
      });
      await session.save();

      const conversation = await Conversation.findById(conversationId);
      if (conversation) {
        await recordCallSummaryMessage(session, conversation);
      }

      const payload = {
        callId: String(session._id),
        conversationId: String(conversationId),
        status: 'MISSED',
        durationSeconds: 0
      };
      emitToUsers(participantUserIds, 'call:missed', payload);
      emitToUsers(participantUserIds, 'call:ended', payload);
    } catch (err) {
      console.error('[Call]: Auto-missed timeout error:', err.message);
    }
  }, RINGING_TIMEOUT_MS);

  if (typeof timer.unref === 'function') {
    timer.unref();
  }
  ringingTimers.set(String(callId), timer);
};

// POST /calls/start
exports.startCall = async (req, res) => {
  try {
    if (!isLiveKitConfigured()) {
      return res.status(503).json({
        success: false,
        code: 'LIVEKIT_NOT_CONFIGURED',
        message: 'LiveKit is not configured on the server. Please set LIVEKIT_URL, LIVEKIT_API_KEY, and LIVEKIT_API_SECRET.'
      });
    }

    const myId = req.user._id;
    const { conversationId } = req.body;
    const callType = req.body.callType ? String(req.body.callType).toUpperCase() : 'AUDIO';

    if (!conversationId || !mongoose.Types.ObjectId.isValid(conversationId)) {
      return res.status(400).json({
        success: false,
        message: 'Valid conversationId is required.'
      });
    }

    if (!['AUDIO', 'VIDEO'].includes(callType)) {
      return res.status(400).json({
        success: false,
        message: 'callType must be either AUDIO or VIDEO.'
      });
    }

    const conversation = await Conversation.findOne({
      _id: conversationId,
      status: 'ACTIVE',
      'participants.userId': myId
    }).populate('participants.userId', '_id name email avatar');

    if (!conversation) {
      return res.status(404).json({
        success: false,
        message: 'Conversation not found or access denied.'
      });
    }

    // Check block status for DIRECT conversations
    if (conversation.type === 'DIRECT') {
      const other = conversation.participants.find(
        (p) => String(p.userId?._id || p.userId) !== String(myId)
      );
      if (other) {
        const pairKey = Friendship.buildPairKey(myId, other.userId?._id || other.userId);
        const blocked = await Friendship.findOne({ pairKey, status: 'BLOCKED' }).select('_id');
        if (blocked) {
          return res.status(403).json({
            success: false,
            message: 'Cannot start a call due to block status.'
          });
        }
      }
    }

    // Check if there is already an active call in this conversation
    const existingActiveCall = await CallSession.findOne({
      conversationId,
      status: { $in: ['RINGING', 'ONGOING'] }
    });

    if (existingActiveCall) {
      return res.status(409).json({
        success: false,
        code: 'CALL_ALREADY_ACTIVE',
        message: 'A call is already active in this conversation. Join the active call instead.',
        data: {
          activeCallId: existingActiveCall._id,
          callType: existingActiveCall.callType,
          status: existingActiveCall.status
        }
      });
    }

    // Check if caller is already in another active call
    const busyCaller = await findBusyUserIds([myId]);
    if (busyCaller.size > 0) {
      return res.status(409).json({
        success: false,
        code: 'CALLER_BUSY',
        message: 'You are already in another active call.'
      });
    }

    // Check if callee(s) are busy in another active call
    const allMemberIds = conversation.participants.map((p) => String(p.userId?._id || p.userId));
    const rawCalleeIds = allMemberIds.filter((uid) => uid !== String(myId));
    const busyCalleeSet = await findBusyUserIds(rawCalleeIds);
    const busyUserIds = [...busyCalleeSet];

    if (conversation.type === 'DIRECT' && busyUserIds.length > 0) {
      const busyPayload = {
        conversationId: String(conversationId),
        busyUserIds,
        message: 'User is currently busy in another call.'
      };
      emitToUser(myId, 'call:busy', busyPayload);
      return res.status(409).json({
        success: false,
        code: 'CALLEE_BUSY',
        message: 'User is currently busy in another call.',
        data: { busyUserIds }
      });
    }

    if (conversation.type === 'GROUP' && rawCalleeIds.length > 0 && busyUserIds.length === rawCalleeIds.length) {
      const busyPayload = {
        conversationId: String(conversationId),
        busyUserIds,
        message: 'All other participants are currently busy in another call.'
      };
      emitToUser(myId, 'call:busy', busyPayload);
      return res.status(409).json({
        success: false,
        code: 'CALLEE_BUSY',
        message: 'All other participants are currently busy in another call.',
        data: { busyUserIds }
      });
    }

    const now = new Date();
    const roomName = `lifeos_call_${conversationId}_${Date.now()}`;

    const participants = conversation.participants.map((p) => {
      const uid = p.userId?._id || p.userId;
      const uidStr = String(uid);
      const isInitiator = uidStr === String(myId);
      const isBusy = busyCalleeSet.has(uidStr);
      return {
        userId: uid,
        status: isInitiator ? 'JOINED' : (isBusy ? 'MISSED' : 'RINGING'),
        joinedAt: isInitiator ? now : null
      };
    });

    const callSession = new CallSession({
      conversationId,
      roomName,
      callType,
      initiatorId: myId,
      participants,
      status: 'RINGING'
    });
    await callSession.save();

    const livekit = await createLiveKitToken({
      roomName,
      participantIdentity: myId,
      participantName: req.user.name,
      metadata: {
        userId: String(myId),
        avatar: req.user.avatar || '',
        callId: String(callSession._id),
        callType
      }
    });

    const allParticipantIds = participants.map((p) => String(p.userId));
    const availableCalleeIds = rawCalleeIds.filter((uid) => !busyCalleeSet.has(uid));

    // Ring only available (non-busy) callees via Socket.IO
    emitToUsers(availableCalleeIds, 'call:incoming', {
      callId: String(callSession._id),
      conversationId: String(conversationId),
      conversationType: conversation.type,
      conversationName: conversation.type === 'GROUP' ? conversation.name : req.user.name,
      callType,
      roomName,
      caller: {
        _id: req.user._id,
        name: req.user.name,
        avatar: req.user.avatar || ''
      },
      createdAt: callSession.createdAt
    });

    // Auto-timeout if nobody answers within 45s
    scheduleMissedCallTimeout(callSession._id, conversationId, allParticipantIds);

    return res.status(201).json({
      success: true,
      message: 'Call initiated successfully.',
      data: {
        callSession,
        livekit,
        busyUserIds
      }
    });
  } catch (error) {
    console.error('Start call error:', error);
    return res.status(error.status || 500).json({
      success: false,
      message: error.message || 'Server error while starting call.'
    });
  }
};

// POST /calls/:id/join (Accept incoming call or join ongoing group call)
exports.joinCall = async (req, res) => {
  try {
    if (!isLiveKitConfigured()) {
      return res.status(503).json({
        success: false,
        code: 'LIVEKIT_NOT_CONFIGURED',
        message: 'LiveKit is not configured on the server.'
      });
    }

    const myId = req.user._id;
    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid call ID.'
      });
    }

    const callSession = await CallSession.findById(id);
    if (!callSession) {
      return res.status(404).json({
        success: false,
        message: 'Call session not found.'
      });
    }

    if (!['RINGING', 'ONGOING'].includes(callSession.status)) {
      return res.status(400).json({
        success: false,
        message: `Cannot join call because it is already ${callSession.status.toLowerCase()}.`
      });
    }

    const participant = callSession.participants.find(
      (p) => String(p.userId) === String(myId)
    );
    if (!participant) {
      return res.status(403).json({
        success: false,
        message: 'You are not a participant of this call.'
      });
    }

    // Prevent joining if user is currently joined in another active call
    const alreadyInAnotherCall = await findBusyUserIds([myId], {
      excludeCallId: callSession._id,
      statuses: ['JOINED']
    });
    if (alreadyInAnotherCall.size > 0) {
      return res.status(409).json({
        success: false,
        code: 'CALLER_BUSY',
        message: 'Please end your current call before joining another call.'
      });
    }

    const now = new Date();
    const wasRinging = callSession.status === 'RINGING';

    participant.status = 'JOINED';
    participant.joinedAt = participant.joinedAt || now;
    participant.leftAt = null;

    if (wasRinging && String(callSession.initiatorId) !== String(myId)) {
      callSession.status = 'ONGOING';
      callSession.startedAt = now;
      clearRingingTimer(callSession._id);
    }

    await callSession.save();

    const livekit = await createLiveKitToken({
      roomName: callSession.roomName,
      participantIdentity: myId,
      participantName: req.user.name,
      metadata: {
        userId: String(myId),
        avatar: req.user.avatar || '',
        callId: String(callSession._id),
        callType: callSession.callType
      }
    });

    const allParticipantIds = callSession.participants.map((p) => String(p.userId));
    const eventPayload = {
      callId: String(callSession._id),
      conversationId: String(callSession.conversationId),
      status: callSession.status,
      user: {
        _id: req.user._id,
        name: req.user.name,
        avatar: req.user.avatar || ''
      },
      joinedAt: now.toISOString()
    };

    if (wasRinging) {
      emitToUsers(allParticipantIds, 'call:accepted', eventPayload);
    }
    emitToUsers(allParticipantIds, 'call:participant_joined', eventPayload);

    return res.status(200).json({
      success: true,
      message: 'Joined call successfully.',
      data: {
        callSession,
        livekit
      }
    });
  } catch (error) {
    console.error('Join call error:', error);
    return res.status(error.status || 500).json({
      success: false,
      message: error.message || 'Server error while joining call.'
    });
  }
};

// POST /calls/:id/reject (Decline incoming call)
exports.rejectCall = async (req, res) => {
  try {
    const myId = req.user._id;
    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid call ID.'
      });
    }

    const callSession = await CallSession.findById(id);
    if (!callSession) {
      return res.status(404).json({
        success: false,
        message: 'Call session not found.'
      });
    }

    if (!['RINGING', 'ONGOING'].includes(callSession.status)) {
      return res.status(400).json({
        success: false,
        message: 'Call is already ended.'
      });
    }

    const participant = callSession.participants.find(
      (p) => String(p.userId) === String(myId)
    );
    if (!participant) {
      return res.status(403).json({
        success: false,
        message: 'You are not a participant of this call.'
      });
    }

    // Prevent joining if user is currently joined in another active call
    const alreadyInAnotherCall = await findBusyUserIds([myId], {
      excludeCallId: callSession._id,
      statuses: ['JOINED']
    });
    if (alreadyInAnotherCall.size > 0) {
      return res.status(409).json({
        success: false,
        code: 'CALLER_BUSY',
        message: 'Please end your current call before joining another call.'
      });
    }

    participant.status = 'REJECTED';

    const conversation = await Conversation.findById(callSession.conversationId);
    const allParticipantIds = callSession.participants.map((p) => String(p.userId));

    // Check if any callee is still RINGING or JOINED
    const otherCalleesStillActive = callSession.participants.some(
      (p) =>
        String(p.userId) !== String(callSession.initiatorId) &&
        ['RINGING', 'JOINED'].includes(p.status)
    );

    if (callSession.status === 'RINGING' && !otherCalleesStillActive) {
      clearRingingTimer(callSession._id);
      callSession.status = 'REJECTED';
      callSession.endedAt = new Date();
      await callSession.save();

      if (conversation) {
        await recordCallSummaryMessage(callSession, conversation);
      }

      const endPayload = {
        callId: String(callSession._id),
        conversationId: String(callSession.conversationId),
        status: 'REJECTED',
        rejectedBy: String(myId),
        durationSeconds: 0
      };
      emitToUsers(allParticipantIds, 'call:rejected', endPayload);
      emitToUsers(allParticipantIds, 'call:ended', endPayload);
    } else {
      await callSession.save();
      emitToUsers(allParticipantIds, 'call:participant_rejected', {
        callId: String(callSession._id),
        conversationId: String(callSession.conversationId),
        userId: String(myId)
      });
    }

    return res.status(200).json({
      success: true,
      message: 'Call rejected.',
      data: callSession
    });
  } catch (error) {
    console.error('Reject call error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while rejecting call.',
      error: error.message
    });
  }
};

// POST /calls/:id/end (Cancel ringing call, leave ongoing group call, or end 1-1 call)
exports.endCall = async (req, res) => {
  try {
    const myId = req.user._id;
    const { id } = req.params;
    const forceEnd = req.body?.forceEnd === true;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid call ID.'
      });
    }

    const callSession = await CallSession.findById(id);
    if (!callSession) {
      return res.status(404).json({
        success: false,
        message: 'Call session not found.'
      });
    }

    if (!['RINGING', 'ONGOING'].includes(callSession.status)) {
      return res.status(200).json({
        success: true,
        message: 'Call has already ended.',
        data: callSession
      });
    }

    const participant = callSession.participants.find(
      (p) => String(p.userId) === String(myId)
    );
    if (!participant) {
      return res.status(403).json({
        success: false,
        message: 'You are not a participant of this call.'
      });
    }

    // Prevent joining if user is currently joined in another active call
    const alreadyInAnotherCall = await findBusyUserIds([myId], {
      excludeCallId: callSession._id,
      statuses: ['JOINED']
    });
    if (alreadyInAnotherCall.size > 0) {
      return res.status(409).json({
        success: false,
        code: 'CALLER_BUSY',
        message: 'Please end your current call before joining another call.'
      });
    }

    const now = new Date();
    const conversation = await Conversation.findById(callSession.conversationId);
    const allParticipantIds = callSession.participants.map((p) => String(p.userId));

    // Case 1: Initiator cancels while still RINGING
    if (callSession.status === 'RINGING') {
      clearRingingTimer(callSession._id);
      callSession.status = 'CANCELLED';
      callSession.endedAt = now;
      callSession.participants.forEach((p) => {
        if (p.status === 'RINGING') p.status = 'MISSED';
        if (String(p.userId) === String(myId)) {
          p.status = 'LEFT';
          p.leftAt = now;
        }
      });
      await callSession.save();

      if (conversation) {
        await recordCallSummaryMessage(callSession, conversation);
      }

      const payload = {
        callId: String(callSession._id),
        conversationId: String(callSession.conversationId),
        status: 'CANCELLED',
        endedBy: String(myId),
        durationSeconds: 0
      };
      emitToUsers(allParticipantIds, 'call:cancelled', payload);
      emitToUsers(allParticipantIds, 'call:ended', payload);

      return res.status(200).json({
        success: true,
        message: 'Call cancelled.',
        data: callSession
      });
    }

    // Case 2: Call is ONGOING
    participant.status = 'LEFT';
    participant.leftAt = now;

    const remainingJoined = callSession.participants.filter((p) => p.status === 'JOINED');
    const isDirect = !conversation || conversation.type === 'DIRECT';
    const isInitiatorForceEnding = forceEnd && String(callSession.initiatorId) === String(myId);

    // End the entire call if: DIRECT call (either side hung up), initiator force-ended, or <= 1 person remains
    if (isDirect || isInitiatorForceEnding || remainingJoined.length <= 1) {
      clearRingingTimer(callSession._id);
      callSession.status = 'ENDED';
      callSession.endedAt = now;
      callSession.durationSeconds = callSession.startedAt
        ? Math.max(1, Math.round((now.getTime() - callSession.startedAt.getTime()) / 1000))
        : 0;

      callSession.participants.forEach((p) => {
        if (p.status === 'JOINED') {
          p.status = 'LEFT';
          p.leftAt = now;
        } else if (p.status === 'RINGING') {
          p.status = 'MISSED';
        }
      });
      await callSession.save();

      if (conversation) {
        await recordCallSummaryMessage(callSession, conversation);
      }

      const payload = {
        callId: String(callSession._id),
        conversationId: String(callSession.conversationId),
        status: 'ENDED',
        endedBy: String(myId),
        durationSeconds: callSession.durationSeconds
      };
      emitToUsers(allParticipantIds, 'call:ended', payload);

      return res.status(200).json({
        success: true,
        message: 'Call ended.',
        data: callSession
      });
    }

    // Group call continues with remaining participants
    await callSession.save();
    emitToUsers(allParticipantIds, 'call:participant_left', {
      callId: String(callSession._id),
      conversationId: String(callSession.conversationId),
      userId: String(myId)
    });

    return res.status(200).json({
      success: true,
      message: 'Left group call.',
      data: callSession
    });
  } catch (error) {
    console.error('End call error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while ending call.',
      error: error.message
    });
  }
};

// GET /calls/conversation/:conversationId/active
exports.getActiveCall = async (req, res) => {
  try {
    const myId = req.user._id;
    const { conversationId } = req.params;

    if (!mongoose.Types.ObjectId.isValid(conversationId)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid conversationId.'
      });
    }

    const conversation = await Conversation.findOne({
      _id: conversationId,
      status: 'ACTIVE',
      'participants.userId': myId
    }).select('_id');

    if (!conversation) {
      return res.status(404).json({
        success: false,
        message: 'Conversation not found or access denied.'
      });
    }

    const activeCall = await CallSession.findOne({
      conversationId,
      status: { $in: ['RINGING', 'ONGOING'] }
    })
      .populate('initiatorId', '_id name avatar')
      .populate('participants.userId', '_id name avatar');

    return res.status(200).json({
      success: true,
      data: activeCall || null
    });
  } catch (error) {
    console.error('Get active call error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while checking active call.',
      error: error.message
    });
  }
};

// GET /calls/history?page=1&limit=20
exports.getCallHistory = async (req, res) => {
  try {
    const myId = req.user._id;
    const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 20, 1), 50);
    const skip = (page - 1) * limit;

    const filter = { 'participants.userId': myId };
    const [calls, total] = await Promise.all([
      CallSession.find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .populate('initiatorId', '_id name avatar')
        .populate('participants.userId', '_id name avatar')
        .populate('conversationId', '_id type name avatar'),
      CallSession.countDocuments(filter)
    ]);

    return res.status(200).json({
      success: true,
      data: calls,
      pagination: {
        total,
        page,
        limit,
        pages: Math.ceil(total / limit) || 1
      }
    });
  } catch (error) {
    console.error('Get call history error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while fetching call history.',
      error: error.message
    });
  }
};
