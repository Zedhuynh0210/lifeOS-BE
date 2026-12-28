const mongoose = require('mongoose');
const crypto = require('crypto');
const Meeting = require('../models/Meeting');
const MeetingAttendance = require('../models/MeetingAttendance');
const Task = require('../models/Task');
const Conversation = require('../models/Conversation');
const Message = require('../models/Message');
const User = require('../models/User');
const Notification = require('../models/Notification');
const { clearUserCache } = require('../utils/cache');
const {
  createLiveKitToken,
  isLiveKitConfigured,
  muteLiveKitParticipantTracks,
  removeLiveKitParticipant,
  buildAllowedPublishSources,
  syncLiveKitMemberPermissions
} = require('../utils/livekit');
const { analyzeMeetingTaskWithAI, verifyMeetingFaceWithAI } = require('../utils/aiService');
const { getUserEntitlements } = require('../middleware/subscription');
const {
  emitToUser,
  emitToUsers,
  emitToConversation,
  emitNewNotification,
  checkAndEmitTaskDeadlines
} = require('../utils/socket');

const formatDurationLabel = (seconds) => {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
};

const postMeetingSystemMessage = async (conversationId, senderId, content) => {
  if (!conversationId) return;
  try {
    const conv = await Conversation.findById(conversationId);
    if (!conv || conv.status !== 'ACTIVE') return;

    const msg = new Message({
      conversationId: conv._id,
      senderId,
      messageType: 'SYSTEM',
      content
    });
    await msg.save();

    conv.lastMessage = {
      messageId: msg._id,
      senderId,
      content,
      messageType: 'SYSTEM',
      createdAt: msg.createdAt
    };
    await conv.save();

    const populatedMsg = await Message.findById(msg._id).populate('senderId', '_id name email avatar');
    const clientMsg = { ...populatedMsg.toObject(), isDeleted: false };
    emitToConversation(conv._id, 'chat:message:new', clientMsg);
    emitToUsers(
      conv.participants.map((p) => String(p.userId)),
      'chat:conversation:updated',
      {
        conversationId: conv._id,
        lastMessage: conv.lastMessage,
        updatedAt: conv.updatedAt,
        message: clientMsg
      }
    );
  } catch (err) {
    console.error('[Meeting]: Failed to post system message:', err.message);
  }
};

const populateMeetingQuery = (query) =>
  query
    .populate('hostId', '_id name email avatar')
    .populate('participants.userId', '_id name email avatar')
    .populate('controls.pinnedUserId', '_id name email avatar')
    .populate('conversationId', '_id type name avatar');

const notifyInvitedMembers = async ({ meeting, hostUser, invitedUserIds }) => {
  if (!invitedUserIds || invitedUserIds.length === 0) return;

  const scheduleText = meeting.scheduledAt
    ? new Date(meeting.scheduledAt).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })
    : 'ngay bây giờ';

  await Promise.all(
    invitedUserIds.map(async (uid) => {
      const notification = new Notification({
        userId: uid,
        title: `Lời mời họp: ${meeting.title}`,
        message: `${hostUser.name} đã mời bạn tham gia cuộc họp "${meeting.title}" (${scheduleText}).`,
        type: 'MEETING_INVITE',
        metadata: {
          meetingId: meeting._id,
          hostId: hostUser._id,
          scheduledAt: meeting.scheduledAt
        }
      });
      await notification.save();
      await clearUserCache('notifications', uid);
      await emitNewNotification(uid, notification);
    })
  );

  emitToUsers(invitedUserIds, 'meeting:invited', {
    meetingId: String(meeting._id),
    title: meeting.title,
    scheduledAt: meeting.scheduledAt,
    status: meeting.status,
    host: {
      _id: hostUser._id,
      name: hostUser.name,
      avatar: hostUser.avatar || ''
    }
  });
};

// POST /meetings (PRO plan required via requirePlanFeature('canHostMeeting', 'PRO'))
exports.createMeeting = async (req, res) => {
  try {
    const myId = req.user._id;
    const {
      title,
      description,
      agenda,
      scheduledAt,
      memberIds = [],
      conversationId,
      attendanceSettings
    } = req.body;

    if (!title || String(title).trim() === '') {
      return res.status(400).json({
        success: false,
        message: 'Meeting title is required.'
      });
    }

    let parsedScheduledAt = new Date();
    if (scheduledAt !== undefined && scheduledAt !== null && scheduledAt !== '') {
      parsedScheduledAt = new Date(scheduledAt);
      if (isNaN(parsedScheduledAt.getTime())) {
        return res.status(400).json({
          success: false,
          message: 'Invalid scheduledAt date format.'
        });
      }
    }

    const memberIdSet = new Set();
    if (Array.isArray(memberIds)) {
      memberIds.forEach((uid) => {
        if (mongoose.Types.ObjectId.isValid(uid) && String(uid) !== String(myId)) {
          memberIdSet.add(String(uid));
        }
      });
    }

    let linkedConversation = null;

    // Optional: attach to an existing active GROUP conversation that Host belongs to
    if (conversationId) {
      if (!mongoose.Types.ObjectId.isValid(conversationId)) {
        return res.status(400).json({
          success: false,
          message: 'Invalid conversationId.'
        });
      }

      linkedConversation = await Conversation.findOne({
        _id: conversationId,
        type: 'GROUP',
        status: 'ACTIVE',
        'participants.userId': myId
      });

      if (!linkedConversation) {
        return res.status(404).json({
          success: false,
          message: 'Group conversation not found or you are not a member.'
        });
      }

      // Include existing group members in the meeting invite list
      linkedConversation.participants.forEach((p) => {
        const uid = String(p.userId);
        if (uid !== String(myId)) {
          memberIdSet.add(uid);
        }
      });
    }

    const invitedIds = [...memberIdSet];
    let validInvitedUsers = [];
    if (invitedIds.length > 0) {
      validInvitedUsers = await User.find({
        _id: { $in: invitedIds },
        isVerified: true,
        status: { $ne: 'DELETED' }
      }).select('_id name');

      if (validInvitedUsers.length !== invitedIds.length) {
        return res.status(404).json({
          success: false,
          message: 'One or more invited members were not found or are inactive.'
        });
      }
    }

    const trimmedTitle = String(title).trim();

    // Auto-create a dedicated GROUP conversation for this meeting if none was linked and there is >= 1 invited member
    if (!linkedConversation && validInvitedUsers.length > 0) {
      const now = new Date();
      linkedConversation = new Conversation({
        type: 'GROUP',
        name: `Meeting: ${trimmedTitle}`,
        adminId: myId,
        participants: [
          { userId: myId, role: 'ADMIN', joinedAt: now, lastReadAt: now },
          ...validInvitedUsers.map((u) => ({
            userId: u._id,
            role: 'MEMBER',
            joinedAt: now,
            lastReadAt: now
          }))
        ]
      });
      await linkedConversation.save();

      const sysMsg = new Message({
        conversationId: linkedConversation._id,
        senderId: myId,
        messageType: 'SYSTEM',
        content: `${req.user.name} created the meeting "${trimmedTitle}".`
      });
      await sysMsg.save();

      linkedConversation.lastMessage = {
        messageId: sysMsg._id,
        senderId: myId,
        content: sysMsg.content,
        messageType: 'SYSTEM',
        createdAt: sysMsg.createdAt
      };
      await linkedConversation.save();
    }

    const participants = [
      {
        userId: myId,
        role: 'HOST',
        inviteStatus: 'ACCEPTED'
      },
      ...validInvitedUsers.map((u) => ({
        userId: u._id,
        role: 'MEMBER',
        inviteStatus: 'INVITED'
      }))
    ];

    const livekitRoomName = `lifeos_meeting_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;

    const meeting = new Meeting({
      title: trimmedTitle,
      description: description !== undefined ? String(description).trim() : '',
      agenda: agenda !== undefined ? String(agenda).trim() : '',
      hostId: myId,
      participants,
      conversationId: linkedConversation ? linkedConversation._id : null,
      livekitRoomName,
      scheduledAt: parsedScheduledAt,
      status: 'SCHEDULED',
      ...(attendanceSettings && typeof attendanceSettings === 'object'
        ? {
            attendanceSettings: {
              enabled: attendanceSettings.enabled !== false,
              absenceThresholdMinutes: Number(attendanceSettings.absenceThresholdMinutes) || 10
            }
          }
        : {})
    });
    await meeting.save();

    const populated = await populateMeetingQuery(Meeting.findById(meeting._id));

    await notifyInvitedMembers({
      meeting,
      hostUser: req.user,
      invitedUserIds: validInvitedUsers.map((u) => String(u._id))
    });

    return res.status(201).json({
      success: true,
      message: 'Meeting created successfully.',
      data: populated
    });
  } catch (error) {
    console.error('Create meeting error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while creating meeting.',
      error: error.message
    });
  }
};

// GET /meetings?status=SCHEDULED|ONGOING|ENDED|CANCELLED&role=host|member|all&page=1&limit=20
exports.getMeetings = async (req, res) => {
  try {
    const myId = req.user._id;
    const { status, role = 'all' } = req.query;
    const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 20, 1), 50);
    const skip = (page - 1) * limit;

    const filter = {};
    const normalizedRole = String(role).toLowerCase();

    if (normalizedRole === 'host') {
      filter.hostId = myId;
    } else if (normalizedRole === 'member') {
      filter.participants = { $elemMatch: { userId: myId, role: 'MEMBER' } };
    } else {
      filter['participants.userId'] = myId;
    }

    if (status) {
      const statuses = String(status)
        .split(',')
        .map((s) => s.trim().toUpperCase())
        .filter((s) => ['SCHEDULED', 'ONGOING', 'ENDED', 'CANCELLED'].includes(s));
      if (statuses.length > 0) {
        filter.status = { $in: statuses };
      }
    }

    const [meetings, total] = await Promise.all([
      populateMeetingQuery(
        Meeting.find(filter)
          .sort({ scheduledAt: -1, createdAt: -1 })
          .skip(skip)
          .limit(limit)
      ),
      Meeting.countDocuments(filter)
    ]);

    return res.status(200).json({
      success: true,
      data: meetings,
      pagination: {
        total,
        page,
        limit,
        pages: Math.ceil(total / limit) || 1
      }
    });
  } catch (error) {
    console.error('Get meetings error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while fetching meetings.',
      error: error.message
    });
  }
};

// GET /meetings/:id
exports.getMeetingById = async (req, res) => {
  try {
    const myId = req.user._id;
    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid meeting ID.'
      });
    }

    const meeting = await populateMeetingQuery(
      Meeting.findOne({
        _id: id,
        'participants.userId': myId
      })
    );

    if (!meeting) {
      return res.status(404).json({
        success: false,
        message: 'Meeting not found or access denied.'
      });
    }

    return res.status(200).json({
      success: true,
      data: meeting
    });
  } catch (error) {
    console.error('Get meeting by ID error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while fetching meeting.',
      error: error.message
    });
  }
};

// PUT /meetings/:id (Host only)
exports.updateMeeting = async (req, res) => {
  try {
    const myId = req.user._id;
    const { id } = req.params;
    const { title, description, agenda, scheduledAt, attendanceSettings } = req.body;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid meeting ID.'
      });
    }

    const meeting = await Meeting.findById(id);
    if (!meeting) {
      return res.status(404).json({
        success: false,
        message: 'Meeting not found.'
      });
    }

    if (String(meeting.hostId) !== String(myId)) {
      return res.status(403).json({
        success: false,
        message: 'Only the meeting host can update this meeting.'
      });
    }

    if (!['SCHEDULED', 'ONGOING'].includes(meeting.status)) {
      return res.status(400).json({
        success: false,
        message: `Cannot update a meeting with status ${meeting.status}.`
      });
    }

    if (title !== undefined) {
      if (String(title).trim() === '') {
        return res.status(400).json({ success: false, message: 'Meeting title cannot be empty.' });
      }
      meeting.title = String(title).trim();
    }

    if (description !== undefined) {
      meeting.description = String(description).trim();
    }

    if (agenda !== undefined) {
      meeting.agenda = String(agenda).trim();
    }

    if (scheduledAt !== undefined) {
      const parsed = new Date(scheduledAt);
      if (isNaN(parsed.getTime())) {
        return res.status(400).json({ success: false, message: 'Invalid scheduledAt date format.' });
      }
      meeting.scheduledAt = parsed;
    }

    if (attendanceSettings && typeof attendanceSettings === 'object') {
      if (attendanceSettings.enabled !== undefined) {
        meeting.attendanceSettings.enabled = Boolean(attendanceSettings.enabled);
      }
      if (attendanceSettings.absenceThresholdMinutes !== undefined) {
        const mins = Number(attendanceSettings.absenceThresholdMinutes);
        if (isNaN(mins) || mins < 1 || mins > 60) {
          return res.status(400).json({
            success: false,
            message: 'absenceThresholdMinutes must be between 1 and 60.'
          });
        }
        meeting.attendanceSettings.absenceThresholdMinutes = mins;
      }
    }

    await meeting.save();
    const populated = await populateMeetingQuery(Meeting.findById(meeting._id));

    const allParticipantIds = meeting.participants.map((p) => String(p.userId));
    emitToUsers(allParticipantIds, 'meeting:updated', {
      meetingId: String(meeting._id),
      title: meeting.title,
      scheduledAt: meeting.scheduledAt,
      status: meeting.status
    });

    return res.status(200).json({
      success: true,
      message: 'Meeting updated successfully.',
      data: populated
    });
  } catch (error) {
    console.error('Update meeting error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while updating meeting.',
      error: error.message
    });
  }
};

// DELETE /meetings/:id (Host only — cancel meeting)
exports.cancelMeeting = async (req, res) => {
  try {
    const myId = req.user._id;
    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid meeting ID.'
      });
    }

    const meeting = await Meeting.findById(id);
    if (!meeting) {
      return res.status(404).json({
        success: false,
        message: 'Meeting not found.'
      });
    }

    if (String(meeting.hostId) !== String(myId)) {
      return res.status(403).json({
        success: false,
        message: 'Only the meeting host can cancel this meeting.'
      });
    }

    if (['ENDED', 'CANCELLED'].includes(meeting.status)) {
      return res.status(400).json({
        success: false,
        message: `Meeting is already ${meeting.status.toLowerCase()}.`
      });
    }

    meeting.status = 'CANCELLED';
    meeting.endedAt = new Date();
    await meeting.save();

    const otherParticipantIds = meeting.participants
      .map((p) => String(p.userId))
      .filter((uid) => uid !== String(myId));

    await Promise.all(
      otherParticipantIds.map(async (uid) => {
        const notification = new Notification({
          userId: uid,
          title: `Cuộc họp đã bị hủy: ${meeting.title}`,
          message: `${req.user.name} đã hủy cuộc họp "${meeting.title}".`,
          type: 'MEETING_UPDATE',
          metadata: {
            meetingId: meeting._id,
            status: 'CANCELLED'
          }
        });
        await notification.save();
        await clearUserCache('notifications', uid);
        await emitNewNotification(uid, notification);
      })
    );

    emitToUsers(otherParticipantIds, 'meeting:cancelled', {
      meetingId: String(meeting._id),
      title: meeting.title,
      cancelledBy: {
        _id: req.user._id,
        name: req.user.name
      }
    });

    return res.status(200).json({
      success: true,
      message: 'Meeting cancelled successfully.',
      data: meeting
    });
  } catch (error) {
    console.error('Cancel meeting error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while cancelling meeting.',
      error: error.message
    });
  }
};

// POST /meetings/:id/participants (Host only — invite additional members)
exports.inviteParticipants = async (req, res) => {
  try {
    const myId = req.user._id;
    const { id } = req.params;
    const { memberIds } = req.body;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid meeting ID.'
      });
    }

    if (!Array.isArray(memberIds) || memberIds.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'memberIds array is required.'
      });
    }

    const meeting = await Meeting.findById(id);
    if (!meeting) {
      return res.status(404).json({
        success: false,
        message: 'Meeting not found.'
      });
    }

    if (String(meeting.hostId) !== String(myId)) {
      return res.status(403).json({
        success: false,
        message: 'Only the meeting host can invite participants.'
      });
    }

    if (!['SCHEDULED', 'ONGOING'].includes(meeting.status)) {
      return res.status(400).json({
        success: false,
        message: `Cannot invite participants to a ${meeting.status.toLowerCase()} meeting.`
      });
    }

    const existingIds = new Set(meeting.participants.map((p) => String(p.userId)));
    const newIds = [...new Set(memberIds.map(String))].filter(
      (uid) => mongoose.Types.ObjectId.isValid(uid) && !existingIds.has(uid)
    );

    if (newIds.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'All specified users are already invited or invalid.'
      });
    }

    const validUsers = await User.find({
      _id: { $in: newIds },
      isVerified: true,
      status: { $ne: 'DELETED' }
    }).select('_id name');

    if (validUsers.length === 0) {
      return res.status(404).json({
        success: false,
        message: 'No valid users found to invite.'
      });
    }

    validUsers.forEach((u) => {
      meeting.participants.push({
        userId: u._id,
        role: 'MEMBER',
        inviteStatus: 'INVITED'
      });
    });
    await meeting.save();

    // Sync newly invited members into linked group conversation if present
    if (meeting.conversationId) {
      const conv = await Conversation.findById(meeting.conversationId);
      if (conv && conv.status === 'ACTIVE') {
        const convMemberIds = new Set(conv.participants.map((p) => String(p.userId)));
        const now = new Date();
        let addedAny = false;
        validUsers.forEach((u) => {
          if (!convMemberIds.has(String(u._id))) {
            conv.participants.push({ userId: u._id, role: 'MEMBER', joinedAt: now, lastReadAt: now });
            addedAny = true;
          }
        });
        if (addedAny) await conv.save();
      }
    }

    await notifyInvitedMembers({
      meeting,
      hostUser: req.user,
      invitedUserIds: validUsers.map((u) => String(u._id))
    });

    const populated = await populateMeetingQuery(Meeting.findById(meeting._id));
    return res.status(200).json({
      success: true,
      message: 'Participants invited successfully.',
      data: populated
    });
  } catch (error) {
    console.error('Invite participants error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while inviting participants.',
      error: error.message
    });
  }
};

// PATCH /meetings/:id/rsvp (Invited member responds ACCEPTED or DECLINED)
exports.respondRsvp = async (req, res) => {
  try {
    const myId = req.user._id;
    const { id } = req.params;
    const inviteStatus = req.body.inviteStatus ? String(req.body.inviteStatus).toUpperCase() : '';

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid meeting ID.'
      });
    }

    if (!['ACCEPTED', 'DECLINED'].includes(inviteStatus)) {
      return res.status(400).json({
        success: false,
        message: 'inviteStatus must be either ACCEPTED or DECLINED.'
      });
    }

    const meeting = await Meeting.findById(id);
    if (!meeting) {
      return res.status(404).json({
        success: false,
        message: 'Meeting not found.'
      });
    }

    if (!['SCHEDULED', 'ONGOING'].includes(meeting.status)) {
      return res.status(400).json({
        success: false,
        message: `Cannot update RSVP for a ${meeting.status.toLowerCase()} meeting.`
      });
    }

    const participant = meeting.participants.find((p) => String(p.userId) === String(myId));
    if (!participant) {
      return res.status(403).json({
        success: false,
        message: 'You are not invited to this meeting.'
      });
    }

    participant.inviteStatus = inviteStatus;
    await meeting.save();

    const populated = await populateMeetingQuery(Meeting.findById(meeting._id));

    // Notify host & participants realtime
    const allParticipantIds = meeting.participants.map((p) => String(p.userId));
    emitToUsers(allParticipantIds, 'meeting:rsvp_updated', {
      meetingId: String(meeting._id),
      userId: String(myId),
      userName: req.user.name,
      inviteStatus
    });

    // Notify host in DB Notification if a member responded
    if (String(meeting.hostId) !== String(myId)) {
      const statusText = inviteStatus === 'ACCEPTED' ? 'đã chấp nhận' : 'đã từ chối';
      const notification = new Notification({
        userId: meeting.hostId,
        title: `Phản hồi cuộc họp: ${meeting.title}`,
        message: `${req.user.name} ${statusText} lời mời tham gia cuộc họp "${meeting.title}".`,
        type: 'MEETING_UPDATE',
        metadata: {
          meetingId: meeting._id,
          userId: myId,
          inviteStatus
        }
      });
      await notification.save();
      await clearUserCache('notifications', meeting.hostId);
      await emitNewNotification(meeting.hostId, notification);
    }

    return res.status(200).json({
      success: true,
      message: `RSVP updated to ${inviteStatus}.`,
      data: populated
    });
  } catch (error) {
    console.error('Respond RSVP error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while updating RSVP.',
      error: error.message
    });
  }
};

// ======================== FLOW 3.2: LIVEKIT VIDEO & SCREEN SHARE ROOM ========================

// POST /meetings/:id/start (Host only — start meeting and get LiveKit token)
exports.startMeeting = async (req, res) => {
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
      return res.status(400).json({ success: false, message: 'Invalid meeting ID.' });
    }

    const meeting = await Meeting.findById(id);
    if (!meeting) {
      return res.status(404).json({ success: false, message: 'Meeting not found.' });
    }

    if (String(meeting.hostId) !== String(myId)) {
      return res.status(403).json({
        success: false,
        message: 'Only the meeting host can start this meeting.'
      });
    }

    if (['ENDED', 'CANCELLED'].includes(meeting.status)) {
      return res.status(400).json({
        success: false,
        message: `Cannot start a meeting that is already ${meeting.status.toLowerCase()}.`
      });
    }

    const now = new Date();
    const wasScheduled = meeting.status === 'SCHEDULED';

    if (wasScheduled) {
      meeting.status = 'ONGOING';
      meeting.startedAt = now;
    }

    const hostParticipant = meeting.participants.find((p) => String(p.userId) === String(myId));
    if (hostParticipant) {
      hostParticipant.inviteStatus = 'ACCEPTED';
      hostParticipant.joinedAt = hostParticipant.joinedAt || now;
      hostParticipant.leftAt = null;
    }

    await meeting.save();

    const livekit = await createLiveKitToken({
      roomName: meeting.livekitRoomName,
      participantIdentity: myId,
      participantName: req.user.name,
      metadata: {
        userId: String(myId),
        avatar: req.user.avatar || '',
        meetingId: String(meeting._id),
        role: 'HOST'
      },
      canPublish: true,
      canSubscribe: true,
      canPublishData: true
    });

    if (wasScheduled) {
      await postMeetingSystemMessage(
        meeting.conversationId,
        myId,
        `${req.user.name} started the meeting "${meeting.title}".`
      );

      const otherMemberIds = meeting.participants
        .map((p) => String(p.userId))
        .filter((uid) => uid !== String(myId));

      await Promise.all(
        otherMemberIds.map(async (uid) => {
          const notification = new Notification({
            userId: uid,
            title: `Cuộc họp đã bắt đầu: ${meeting.title}`,
            message: `${req.user.name} đã mở phòng họp "${meeting.title}". Hãy tham gia ngay!`,
            type: 'MEETING_UPDATE',
            metadata: {
              meetingId: meeting._id,
              status: 'ONGOING'
            }
          });
          await notification.save();
          await clearUserCache('notifications', uid);
          await emitNewNotification(uid, notification);
        })
      );

      emitToUsers(otherMemberIds, 'meeting:started', {
        meetingId: String(meeting._id),
        title: meeting.title,
        livekitRoomName: meeting.livekitRoomName,
        startedAt: meeting.startedAt,
        host: {
          _id: req.user._id,
          name: req.user.name,
          avatar: req.user.avatar || ''
        }
      });
    }

    const populated = await populateMeetingQuery(Meeting.findById(meeting._id));
    const faceRoster = await buildMeetingFaceRoster(meeting);

    emitToUser(meeting.hostId, 'meeting:face_roster', {
      meetingId: String(meeting._id),
      faceRoster
    });

    return res.status(200).json({
      success: true,
      message: wasScheduled ? 'Meeting started successfully.' : 'Rejoined ongoing meeting as host.',
      data: {
        meeting: populated,
        livekit,
        faceRoster
      }
    });
  } catch (error) {
    console.error('Start meeting error:', error);
    return res.status(error.status || 500).json({
      success: false,
      message: error.message || 'Server error while starting meeting.'
    });
  }
};

// POST /meetings/:id/join (Any invited participant — including FREE/PLUS/PRO)
exports.joinMeeting = async (req, res) => {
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
      return res.status(400).json({ success: false, message: 'Invalid meeting ID.' });
    }

    const meeting = await Meeting.findById(id);
    if (!meeting) {
      return res.status(404).json({ success: false, message: 'Meeting not found.' });
    }

    const participant = meeting.participants.find((p) => String(p.userId) === String(myId));
    if (!participant) {
      return res.status(403).json({
        success: false,
        message: 'You are not invited to this meeting.'
      });
    }

    if (meeting.status === 'SCHEDULED') {
      return res.status(400).json({
        success: false,
        code: 'MEETING_NOT_STARTED',
        message: 'Meeting has not started yet. Please wait for the host to start it.'
      });
    }

    if (meeting.status !== 'ONGOING') {
      return res.status(400).json({
        success: false,
        message: `Cannot join meeting because it is ${meeting.status.toLowerCase()}.`
      });
    }

    const isHost = String(meeting.hostId) === String(myId);

    if (!isHost && participant.isKicked) {
      return res.status(403).json({
        success: false,
        code: 'PARTICIPANT_KICKED',
        message: 'You were removed from this meeting by the host.'
      });
    }

    if (!isHost && meeting.controls?.isLocked && !participant.joinedAt) {
      return res.status(403).json({
        success: false,
        code: 'MEETING_LOCKED',
        message: 'This meeting room is currently locked by the host.'
      });
    }

    if (!isHost && meeting.attendanceSettings?.requireApprovedFace) {
      const joiningUser = await User.findById(myId).select('faceProfile.status');
      if (joiningUser?.faceProfile?.status !== 'APPROVED') {
        return res.status(403).json({
          success: false,
          code: 'FACE_NOT_APPROVED',
          message: 'This meeting requires an admin-approved face profile before joining.'
        });
      }
    }

    const now = new Date();
    participant.inviteStatus = 'ACCEPTED';
    participant.joinedAt = participant.joinedAt || now;
    participant.leftAt = null;
    await meeting.save();

    if (meeting.attendanceSettings?.enabled !== false) {
      await MeetingAttendance.findOneAndUpdate(
        { meetingId: meeting._id, userId: myId },
        {
          $set: {
            status: 'PRESENT',
            lastSeenAt: now,
            lastHeartbeatAt: now,
            absentSince: null,
            warningSentAt: null,
            absenceAlertSentAt: null
          },
          $setOnInsert: {
            firstSeenAt: now
          }
        },
        { upsert: true, new: true }
      );
    }

    const controls = meeting.controls || {};
    const memberPublishSources = isHost ? null : buildAllowedPublishSources(controls);
    const canPublish = isHost ? true : memberPublishSources.length > 0;

    const livekit = await createLiveKitToken({
      roomName: meeting.livekitRoomName,
      participantIdentity: myId,
      participantName: req.user.name,
      metadata: {
        userId: String(myId),
        avatar: req.user.avatar || '',
        meetingId: String(meeting._id),
        role: participant.role
      },
      canPublish,
      canPublishSources: memberPublishSources,
      canSubscribe: true,
      canPublishData: true
    });

    const allParticipantIds = meeting.participants.map((p) => String(p.userId));
    emitToUsers(allParticipantIds, 'meeting:participant_joined', {
      meetingId: String(meeting._id),
      user: {
        _id: req.user._id,
        name: req.user.name,
        avatar: req.user.avatar || ''
      },
      role: participant.role,
      joinedAt: now.toISOString()
    });

    const populated = await populateMeetingQuery(Meeting.findById(meeting._id));
    return res.status(200).json({
      success: true,
      message: 'Joined meeting successfully.',
      data: {
        meeting: populated,
        livekit
      }
    });
  } catch (error) {
    console.error('Join meeting error:', error);
    return res.status(error.status || 500).json({
      success: false,
      message: error.message || 'Server error while joining meeting.'
    });
  }
};

// POST /meetings/:id/leave (Participant leaves an ongoing meeting)
exports.leaveMeeting = async (req, res) => {
  try {
    const myId = req.user._id;
    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: 'Invalid meeting ID.' });
    }

    const meeting = await Meeting.findById(id);
    if (!meeting) {
      return res.status(404).json({ success: false, message: 'Meeting not found.' });
    }

    const participant = meeting.participants.find((p) => String(p.userId) === String(myId));
    if (!participant) {
      return res.status(403).json({
        success: false,
        message: 'You are not a participant of this meeting.'
      });
    }

    const now = new Date();
    participant.leftAt = now;
    await meeting.save();

    await MeetingAttendance.updateOne(
      { meetingId: meeting._id, userId: myId },
      { $set: { status: 'LEFT', absentSince: null } }
    );

    const allParticipantIds = meeting.participants.map((p) => String(p.userId));
    emitToUsers(allParticipantIds, 'meeting:participant_left', {
      meetingId: String(meeting._id),
      userId: String(myId),
      userName: req.user.name,
      leftAt: now.toISOString()
    });

    return res.status(200).json({
      success: true,
      message: 'Left meeting successfully.'
    });
  } catch (error) {
    console.error('Leave meeting error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while leaving meeting.',
      error: error.message
    });
  }
};

// POST /meetings/:id/end (Host only — end meeting for all participants)
exports.endMeeting = async (req, res) => {
  try {
    const myId = req.user._id;
    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: 'Invalid meeting ID.' });
    }

    const meeting = await Meeting.findById(id);
    if (!meeting) {
      return res.status(404).json({ success: false, message: 'Meeting not found.' });
    }

    if (String(meeting.hostId) !== String(myId)) {
      return res.status(403).json({
        success: false,
        message: 'Only the meeting host can end this meeting.'
      });
    }

    if (meeting.status !== 'ONGOING') {
      return res.status(400).json({
        success: false,
        message: `Cannot end a meeting with status ${meeting.status}.`
      });
    }

    const now = new Date();
    meeting.status = 'ENDED';
    meeting.endedAt = now;
    meeting.durationSeconds = meeting.startedAt
      ? Math.max(1, Math.round((now.getTime() - meeting.startedAt.getTime()) / 1000))
      : 0;

    meeting.participants.forEach((p) => {
      if (p.joinedAt && !p.leftAt) {
        p.leftAt = now;
      }
    });

    await meeting.save();

    const attendanceSummary = await finalizeMeetingAttendance(meeting, now);

    const summarySuffix = attendanceSummary.totalTracked > 0
      ? ` Attendance: ${attendanceSummary.presentCount}/${attendanceSummary.totalTracked} present.`
      : '';

    await postMeetingSystemMessage(
      meeting.conversationId,
      myId,
      `${req.user.name} ended the meeting "${meeting.title}" (${formatDurationLabel(meeting.durationSeconds)}).${summarySuffix}`
    );

    const allParticipantIds = meeting.participants.map((p) => String(p.userId));
    emitToUsers(allParticipantIds, 'meeting:ended', {
      meetingId: String(meeting._id),
      title: meeting.title,
      durationSeconds: meeting.durationSeconds,
      endedAt: now.toISOString(),
      attendanceSummary,
      endedBy: {
        _id: req.user._id,
        name: req.user.name
      }
    });

    const populated = await populateMeetingQuery(Meeting.findById(meeting._id));
    return res.status(200).json({
      success: true,
      message: 'Meeting ended successfully.',
      data: {
        ...populated.toObject(),
        attendanceSummary
      }
    });
  } catch (error) {
    console.error('End meeting error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while ending meeting.',
      error: error.message
    });
  }
};

// ======================== FLOW 3.3: MEETING TASKS (DIRECTLY USING TASK MODEL) ========================

// POST /meetings/:id/tasks (Host only — assign a task to a meeting participant directly into their Task board)
exports.createMeetingTask = async (req, res) => {
  try {
    const myId = req.user._id;
    const { id } = req.params;
    const {
      assigneeId,
      title,
      rawRequirement,
      description,
      priority,
      deadline,
      tags,
      subtasks,
      autoAnalyze = false,
      language = 'vi'
    } = req.body;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: 'Invalid meeting ID.' });
    }

    if (!title || String(title).trim() === '') {
      return res.status(400).json({ success: false, message: 'Task title is required.' });
    }

    if (!assigneeId || !mongoose.Types.ObjectId.isValid(assigneeId)) {
      return res.status(400).json({ success: false, message: 'Valid assigneeId is required.' });
    }

    const meeting = await Meeting.findById(id);
    if (!meeting) {
      return res.status(404).json({ success: false, message: 'Meeting not found.' });
    }

    if (String(meeting.hostId) !== String(myId)) {
      return res.status(403).json({
        success: false,
        message: 'Only the meeting host can assign tasks in this meeting.'
      });
    }

    if (meeting.status === 'CANCELLED') {
      return res.status(400).json({
        success: false,
        message: 'Cannot assign tasks in a cancelled meeting.'
      });
    }

    const isParticipant = meeting.participants.some(
      (p) => String(p.userId) === String(assigneeId)
    );
    if (!isParticipant) {
      return res.status(400).json({
        success: false,
        message: 'Assignee must be a participant of this meeting.'
      });
    }

    let normalizedPriority = 'MEDIUM';
    if (priority !== undefined) {
      normalizedPriority = String(priority).toUpperCase();
      if (!['LOW', 'MEDIUM', 'HIGH'].includes(normalizedPriority)) {
        return res.status(400).json({
          success: false,
          message: 'Priority must be LOW, MEDIUM, or HIGH.'
        });
      }
    }

    let parsedDeadline = null;
    if (deadline !== undefined && deadline !== null && deadline !== '') {
      parsedDeadline = new Date(deadline);
      if (isNaN(parsedDeadline.getTime())) {
        return res.status(400).json({
          success: false,
          message: 'Invalid deadline date format.'
        });
      }
    }

    const finalTags = Array.isArray(tags) && tags.length > 0
      ? tags.map((t) => String(t).trim()).filter(Boolean)
      : ['meeting'];

    const formattedSubtasks = Array.isArray(subtasks)
      ? subtasks
          .filter((s) => s && s.title && String(s.title).trim() !== '')
          .map((s) => ({ title: String(s.title).trim(), isCompleted: Boolean(s.isCompleted) }))
      : [];

    const trimmedRawReq = rawRequirement !== undefined ? String(rawRequirement).trim() : '';
    const finalDescription = description !== undefined
      ? String(description).trim()
      : trimmedRawReq;

    const task = new Task({
      title: String(title).trim(),
      description: finalDescription,
      rawRequirement: trimmedRawReq,
      priority: normalizedPriority,
      deadline: parsedDeadline,
      tags: finalTags,
      subtasks: formattedSubtasks,
      userId: assigneeId,
      meetingId: meeting._id,
      assignedBy: myId,
      status: 'TODO'
    });
    await task.save();

    // Optional: auto-run AI Task Analysis on creation when Host has PRO plan & autoAnalyze=true
    if (autoAnalyze === true) {
      const entitlements = await getUserEntitlements(myId);
      if (entitlements.features.canUseAiTaskAnalysis) {
        const assigneeDoc = await User.findById(assigneeId).select('name');
        const analysis = await analyzeMeetingTaskWithAI({
          meetingTitle: meeting.title,
          meetingAgenda: meeting.agenda || '',
          taskTitle: task.title,
          rawRequirement: task.rawRequirement || task.description || '',
          assigneeName: assigneeDoc?.name || '',
          deadline: task.deadline ? task.deadline.toISOString() : null,
          language
        });

        task.aiAnalysis = {
          summary: analysis.summary,
          detailedDescription: analysis.detailedDescription,
          suggestedPriority: analysis.suggestedPriority,
          estimatedHours: analysis.estimatedHours,
          risksAndTips: analysis.risksAndTips,
          analyzedAt: new Date(),
          model: analysis.model
        };
        if (analysis.detailedDescription) {
          task.description = analysis.detailedDescription;
        }
        task.priority = analysis.suggestedPriority;
        if (analysis.subtasks.length > 0 && task.subtasks.length === 0) {
          task.subtasks = analysis.subtasks.map((s) => ({ title: s.title, isCompleted: false }));
        }
        await task.save();
      }
    }

    // Clear assignee's task & calendar cache
    await clearUserCache('tasks', assigneeId);
    if (task.deadline) {
      checkAndEmitTaskDeadlines(assigneeId).catch(() => {});
    }

    const populatedTask = await Task.findById(task._id)
      .populate('userId', '_id name email avatar')
      .populate('assignedBy', '_id name avatar')
      .populate('meetingId', '_id title status');

    // Notify assignee (if not assigning to self)
    if (String(assigneeId) !== String(myId)) {
      const notification = new Notification({
        userId: assigneeId,
        taskId: task._id,
        title: `Công việc mới từ cuộc họp: ${meeting.title}`,
        message: `${req.user.name} đã giao cho bạn công việc "${task.title}" trong cuộc họp "${meeting.title}".`,
        type: 'MEETING_TASK',
        metadata: {
          meetingId: meeting._id,
          taskId: task._id,
          assignedBy: myId
        }
      });
      await notification.save();
      await clearUserCache('notifications', assigneeId);
      await emitNewNotification(assigneeId, notification);
    }

    const allParticipantIds = meeting.participants.map((p) => String(p.userId));
    emitToUsers(allParticipantIds, 'meeting:task_assigned', {
      meetingId: String(meeting._id),
      task: populatedTask
    });

    return res.status(201).json({
      success: true,
      message: 'Meeting task created and assigned successfully.',
      data: populatedTask
    });
  } catch (error) {
    console.error('Create meeting task error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while creating meeting task.',
      error: error.message
    });
  }
};

// GET /meetings/:id/tasks (Any meeting participant — live team progress directly from Task collection)
exports.getMeetingTasks = async (req, res) => {
  try {
    const myId = req.user._id;
    const { id } = req.params;
    const { assigneeId, status } = req.query;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: 'Invalid meeting ID.' });
    }

    const meeting = await Meeting.findOne({
      _id: id,
      'participants.userId': myId
    }).select('_id title hostId');

    if (!meeting) {
      return res.status(404).json({
        success: false,
        message: 'Meeting not found or access denied.'
      });
    }

    const filter = {
      meetingId: id,
      status: { $nin: ['DELETED', 'PURGED'] }
    };

    if (assigneeId && mongoose.Types.ObjectId.isValid(assigneeId)) {
      filter.userId = assigneeId;
    }

    if (status) {
      const statuses = String(status)
        .split(',')
        .map((s) => s.trim().toUpperCase())
        .filter((s) => ['TODO', 'IN_PROGRESS', 'IN_REVIEW', 'DONE'].includes(s));
      if (statuses.length > 0) {
        filter.status = { $in: statuses };
      }
    }

    const tasks = await Task.find(filter)
      .sort({ createdAt: -1 })
      .populate('userId', '_id name email avatar')
      .populate('assignedBy', '_id name avatar');

    const summary = {
      total: tasks.length,
      todo: 0,
      inProgress: 0,
      inReview: 0,
      done: 0,
      completionRate: 0
    };

    tasks.forEach((t) => {
      if (t.status === 'TODO') summary.todo++;
      else if (t.status === 'IN_PROGRESS') summary.inProgress++;
      else if (t.status === 'IN_REVIEW') summary.inReview++;
      else if (t.status === 'DONE') summary.done++;
    });
    summary.completionRate = summary.total > 0 ? Math.round((summary.done / summary.total) * 100) : 0;

    return res.status(200).json({
      success: true,
      data: {
        meetingId: meeting._id,
        summary,
        tasks
      }
    });
  } catch (error) {
    console.error('Get meeting tasks error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while fetching meeting tasks.',
      error: error.message
    });
  }
};

// PUT /meetings/:id/tasks/:taskId (Host only — edit or reassign a meeting task)
exports.updateMeetingTask = async (req, res) => {
  try {
    const myId = req.user._id;
    const { id, taskId } = req.params;
    const { assigneeId, title, rawRequirement, description, priority, deadline, tags, subtasks } = req.body;

    if (!mongoose.Types.ObjectId.isValid(id) || !mongoose.Types.ObjectId.isValid(taskId)) {
      return res.status(400).json({ success: false, message: 'Invalid meeting ID or task ID.' });
    }

    const meeting = await Meeting.findById(id);
    if (!meeting) {
      return res.status(404).json({ success: false, message: 'Meeting not found.' });
    }

    if (String(meeting.hostId) !== String(myId)) {
      return res.status(403).json({
        success: false,
        message: 'Only the meeting host can edit meeting tasks.'
      });
    }

    const task = await Task.findOne({
      _id: taskId,
      meetingId: id,
      status: { $nin: ['DELETED', 'PURGED'] }
    });
    if (!task) {
      return res.status(404).json({ success: false, message: 'Meeting task not found.' });
    }

    const oldAssigneeId = String(task.userId);

    if (assigneeId !== undefined) {
      if (!mongoose.Types.ObjectId.isValid(assigneeId)) {
        return res.status(400).json({ success: false, message: 'Invalid assigneeId.' });
      }
      const isParticipant = meeting.participants.some((p) => String(p.userId) === String(assigneeId));
      if (!isParticipant) {
        return res.status(400).json({
          success: false,
          message: 'New assignee must be a participant of this meeting.'
        });
      }
      task.userId = assigneeId;
    }

    if (title !== undefined) {
      if (String(title).trim() === '') {
        return res.status(400).json({ success: false, message: 'Task title cannot be empty.' });
      }
      task.title = String(title).trim();
    }

    if (rawRequirement !== undefined) {
      task.rawRequirement = String(rawRequirement).trim();
    }

    if (description !== undefined) {
      task.description = String(description).trim();
    }

    if (priority !== undefined) {
      const normalized = String(priority).toUpperCase();
      if (!['LOW', 'MEDIUM', 'HIGH'].includes(normalized)) {
        return res.status(400).json({ success: false, message: 'Priority must be LOW, MEDIUM, or HIGH.' });
      }
      task.priority = normalized;
    }

    if (deadline !== undefined) {
      if (deadline === null || deadline === '') {
        task.deadline = null;
      } else {
        const parsed = new Date(deadline);
        if (isNaN(parsed.getTime())) {
          return res.status(400).json({ success: false, message: 'Invalid deadline format.' });
        }
        task.deadline = parsed;
      }
    }

    if (Array.isArray(tags)) {
      task.tags = tags.map((t) => String(t).trim()).filter(Boolean);
    }

    if (Array.isArray(subtasks)) {
      task.subtasks = subtasks
        .filter((s) => s && s.title && String(s.title).trim() !== '')
        .map((s) => ({ title: String(s.title).trim(), isCompleted: Boolean(s.isCompleted) }));
    }

    await task.save();

    await clearUserCache('tasks', oldAssigneeId);
    if (String(task.userId) !== oldAssigneeId) {
      await clearUserCache('tasks', task.userId);
    }

    const populatedTask = await Task.findById(task._id)
      .populate('userId', '_id name email avatar')
      .populate('assignedBy', '_id name avatar')
      .populate('meetingId', '_id title status');

    const allParticipantIds = meeting.participants.map((p) => String(p.userId));
    emitToUsers(allParticipantIds, 'meeting:task_updated', {
      meetingId: String(meeting._id),
      task: populatedTask
    });

    return res.status(200).json({
      success: true,
      message: 'Meeting task updated successfully.',
      data: populatedTask
    });
  } catch (error) {
    console.error('Update meeting task error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while updating meeting task.',
      error: error.message
    });
  }
};

// DELETE /meetings/:id/tasks/:taskId (Host only — soft delete meeting task)
exports.deleteMeetingTask = async (req, res) => {
  try {
    const myId = req.user._id;
    const { id, taskId } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id) || !mongoose.Types.ObjectId.isValid(taskId)) {
      return res.status(400).json({ success: false, message: 'Invalid meeting ID or task ID.' });
    }

    const meeting = await Meeting.findById(id);
    if (!meeting) {
      return res.status(404).json({ success: false, message: 'Meeting not found.' });
    }

    if (String(meeting.hostId) !== String(myId)) {
      return res.status(403).json({
        success: false,
        message: 'Only the meeting host can delete meeting tasks.'
      });
    }

    const task = await Task.findOne({
      _id: taskId,
      meetingId: id,
      status: { $nin: ['DELETED', 'PURGED'] }
    });
    if (!task) {
      return res.status(404).json({ success: false, message: 'Meeting task not found.' });
    }

    task.status = 'DELETED';
    task.deletedAt = new Date();
    await task.save();
    await clearUserCache('tasks', task.userId);

    const allParticipantIds = meeting.participants.map((p) => String(p.userId));
    emitToUsers(allParticipantIds, 'meeting:task_deleted', {
      meetingId: String(meeting._id),
      taskId: String(task._id)
    });

    return res.status(200).json({
      success: true,
      message: 'Meeting task deleted successfully.'
    });
  } catch (error) {
    console.error('Delete meeting task error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while deleting meeting task.',
      error: error.message
    });
  }
};

// ======================== FLOW 3.4: AI TASK ANALYSIS (PYTHON AI-SERVICE / HYBRID) ========================

const runAiAnalysisOnTask = async ({ meeting, task, applyToTask = true, replaceSubtasks = true, language = 'vi' }) => {
  const assigneeDoc = await User.findById(task.userId).select('name');
  const analysis = await analyzeMeetingTaskWithAI({
    meetingTitle: meeting.title,
    meetingAgenda: meeting.agenda || '',
    taskTitle: task.title,
    rawRequirement: task.rawRequirement || task.description || '',
    assigneeName: assigneeDoc?.name || '',
    deadline: task.deadline ? task.deadline.toISOString() : null,
    language
  });

  task.aiAnalysis = {
    summary: analysis.summary,
    detailedDescription: analysis.detailedDescription,
    suggestedPriority: analysis.suggestedPriority,
    estimatedHours: analysis.estimatedHours,
    risksAndTips: analysis.risksAndTips,
    analyzedAt: new Date(),
    model: analysis.model
  };

  if (applyToTask) {
    if (analysis.detailedDescription) {
      task.description = analysis.detailedDescription;
    }
    if (analysis.suggestedPriority) {
      task.priority = analysis.suggestedPriority;
    }
    if (analysis.subtasks.length > 0) {
      const generatedSubtasks = analysis.subtasks.map((s) => ({
        title: s.title,
        isCompleted: false
      }));
      task.subtasks = replaceSubtasks
        ? generatedSubtasks
        : [...(task.subtasks || []), ...generatedSubtasks];
    }
  }

  await task.save();
  await clearUserCache('tasks', task.userId);
  return task;
};

// POST /meetings/:id/tasks/:taskId/analyze (Any PRO user who is Host OR the task's assignee)
exports.analyzeMeetingTask = async (req, res) => {
  try {
    const myId = req.user._id;
    const { id, taskId } = req.params;
    const applyToTask = req.body?.applyToTask !== false;
    const replaceSubtasks = req.body?.replaceSubtasks !== false;
    const language = req.body?.language || 'vi';

    if (!mongoose.Types.ObjectId.isValid(id) || !mongoose.Types.ObjectId.isValid(taskId)) {
      return res.status(400).json({ success: false, message: 'Invalid meeting ID or task ID.' });
    }

    const meeting = await Meeting.findById(id);
    if (!meeting) {
      return res.status(404).json({ success: false, message: 'Meeting not found.' });
    }

    const isHost = String(meeting.hostId) === String(myId);
    const isParticipant = meeting.participants.some((p) => String(p.userId) === String(myId));
    if (!isHost && !isParticipant) {
      return res.status(403).json({
        success: false,
        message: 'You are not a participant of this meeting.'
      });
    }

    const task = await Task.findOne({
      _id: taskId,
      meetingId: id,
      status: { $nin: ['DELETED', 'PURGED'] }
    });
    if (!task) {
      return res.status(404).json({ success: false, message: 'Meeting task not found.' });
    }

    const isAssignee = String(task.userId) === String(myId);
    if (!isHost && !isAssignee) {
      return res.status(403).json({
        success: false,
        message: 'Only the meeting host or the task assignee (with PRO plan) can run AI analysis on this task.'
      });
    }

    await runAiAnalysisOnTask({ meeting, task, applyToTask, replaceSubtasks, language });

    const populatedTask = await Task.findById(task._id)
      .populate('userId', '_id name email avatar')
      .populate('assignedBy', '_id name avatar')
      .populate('meetingId', '_id title status');

    const allParticipantIds = meeting.participants.map((p) => String(p.userId));
    emitToUsers(allParticipantIds, 'meeting:task_analyzed', {
      meetingId: String(meeting._id),
      task: populatedTask
    });
    emitToUsers(allParticipantIds, 'meeting:task_updated', {
      meetingId: String(meeting._id),
      task: populatedTask
    });

    return res.status(200).json({
      success: true,
      message: 'Task analyzed by AI successfully.',
      data: populatedTask
    });
  } catch (error) {
    console.error('Analyze meeting task error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while analyzing meeting task.',
      error: error.message
    });
  }
};

// POST /meetings/:id/tasks/analyze-all (PRO Host analyzes all meeting tasks; PRO member analyzes their own tasks in this meeting)
exports.analyzeAllMeetingTasks = async (req, res) => {
  try {
    const myId = req.user._id;
    const { id } = req.params;
    const applyToTask = req.body?.applyToTask !== false;
    const replaceSubtasks = req.body?.replaceSubtasks !== false;
    const forceReanalyze = req.body?.forceReanalyze === true;
    const language = req.body?.language || 'vi';

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: 'Invalid meeting ID.' });
    }

    const meeting = await Meeting.findById(id);
    if (!meeting) {
      return res.status(404).json({ success: false, message: 'Meeting not found.' });
    }

    const isHost = String(meeting.hostId) === String(myId);
    const isParticipant = meeting.participants.some((p) => String(p.userId) === String(myId));
    if (!isHost && !isParticipant) {
      return res.status(403).json({
        success: false,
        message: 'You are not a participant of this meeting.'
      });
    }

    const filter = {
      meetingId: id,
      status: { $nin: ['DELETED', 'PURGED'] }
    };
    if (!isHost) {
      filter.userId = myId;
    }
    if (!forceReanalyze) {
      filter.aiAnalysis = null;
    }

    const tasksToAnalyze = await Task.find(filter);
    if (tasksToAnalyze.length === 0) {
      return res.status(200).json({
        success: true,
        message: 'All meeting tasks have already been analyzed.',
        data: {
          analyzedCount: 0,
          tasks: []
        }
      });
    }

    const analyzedIds = [];
    for (const task of tasksToAnalyze) {
      await runAiAnalysisOnTask({ meeting, task, applyToTask, replaceSubtasks, language });
      analyzedIds.push(task._id);
    }

    const populatedTasks = await Task.find({ _id: { $in: analyzedIds } })
      .populate('userId', '_id name email avatar')
      .populate('assignedBy', '_id name avatar')
      .populate('meetingId', '_id title status');

    const allParticipantIds = meeting.participants.map((p) => String(p.userId));
    populatedTasks.forEach((t) => {
      emitToUsers(allParticipantIds, 'meeting:task_analyzed', {
        meetingId: String(meeting._id),
        task: t
      });
      emitToUsers(allParticipantIds, 'meeting:task_updated', {
        meetingId: String(meeting._id),
        task: t
      });
    });

    return res.status(200).json({
      success: true,
      message: `Analyzed ${populatedTasks.length} meeting task(s) with AI successfully.`,
      data: {
        analyzedCount: populatedTasks.length,
        tasks: populatedTasks
      }
    });
  } catch (error) {
    console.error('Analyze all meeting tasks error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while analyzing meeting tasks.',
      error: error.message
    });
  }
};

// ======================== PHASE 4: HOST MEETING CONTROLS & RAISE HAND ========================

// POST /meetings/:id/controls/mute (Host only — mute 1 participant or mute all members)
exports.muteParticipants = async (req, res) => {
  try {
    const myId = req.user._id;
    const { id } = req.params;
    const { targetUserId, muteAll = false, muteAudio = true, muteVideo = false } = req.body || {};

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: 'Invalid meeting ID.' });
    }

    if (!muteAudio && !muteVideo) {
      return res.status(400).json({
        success: false,
        message: 'At least one of muteAudio or muteVideo must be true.'
      });
    }

    const meeting = await Meeting.findById(id);
    if (!meeting) {
      return res.status(404).json({ success: false, message: 'Meeting not found.' });
    }

    if (String(meeting.hostId) !== String(myId)) {
      return res.status(403).json({
        success: false,
        message: 'Only the meeting host can mute participants.'
      });
    }

    if (meeting.status !== 'ONGOING') {
      return res.status(400).json({
        success: false,
        message: 'Meeting must be ongoing to control participant media.'
      });
    }

    let targetIds = [];
    if (muteAll) {
      targetIds = meeting.participants
        .map((p) => String(p.userId))
        .filter((uid) => uid !== String(myId));
    } else {
      if (!targetUserId || !mongoose.Types.ObjectId.isValid(targetUserId)) {
        return res.status(400).json({
          success: false,
          message: 'Please provide a valid targetUserId or set muteAll=true.'
        });
      }
      if (String(targetUserId) === String(myId)) {
        return res.status(400).json({
          success: false,
          message: 'Host cannot remotely mute themselves through this endpoint.'
        });
      }
      const targetParticipant = meeting.participants.find(
        (p) => String(p.userId) === String(targetUserId)
      );
      if (!targetParticipant) {
        return res.status(404).json({
          success: false,
          message: 'Target user is not a participant of this meeting.'
        });
      }
      targetIds = [String(targetUserId)];
    }

    const livekitResult = await muteLiveKitParticipantTracks({
      roomName: meeting.livekitRoomName,
      identities: targetIds,
      muteAudio: Boolean(muteAudio),
      muteVideo: Boolean(muteVideo)
    });

    const payload = {
      meetingId: String(meeting._id),
      action: muteAll ? 'MUTE_ALL' : 'MUTE_PARTICIPANT',
      muteAudio: Boolean(muteAudio),
      muteVideo: Boolean(muteVideo),
      targetUserIds: targetIds,
      byHost: {
        _id: req.user._id,
        name: req.user.name
      },
      timestamp: new Date().toISOString()
    };

    const allParticipantIds = meeting.participants.map((p) => String(p.userId));
    emitToUsers(allParticipantIds, 'meeting:control_action', payload);

    return res.status(200).json({
      success: true,
      message: muteAll
        ? 'Muted all participants successfully.'
        : 'Muted target participant successfully.',
      data: {
        ...payload,
        livekitMutedTracks: livekitResult.mutedTracks || 0
      }
    });
  } catch (error) {
    console.error('Mute participants error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while muting participants.',
      error: error.message
    });
  }
};

// POST /meetings/:id/controls/kick (Host only — remove a participant from ongoing meeting)
exports.kickParticipant = async (req, res) => {
  try {
    const myId = req.user._id;
    const { id } = req.params;
    const { targetUserId, banFromRejoin = true, reason = '' } = req.body || {};

    if (!mongoose.Types.ObjectId.isValid(id) || !mongoose.Types.ObjectId.isValid(targetUserId)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid meeting ID or targetUserId.'
      });
    }

    const meeting = await Meeting.findById(id);
    if (!meeting) {
      return res.status(404).json({ success: false, message: 'Meeting not found.' });
    }

    if (String(meeting.hostId) !== String(myId)) {
      return res.status(403).json({
        success: false,
        message: 'Only the meeting host can kick participants.'
      });
    }

    if (String(targetUserId) === String(myId)) {
      return res.status(400).json({
        success: false,
        message: 'Host cannot kick themselves from the meeting.'
      });
    }

    const participant = meeting.participants.find(
      (p) => String(p.userId) === String(targetUserId)
    );
    if (!participant) {
      return res.status(404).json({
        success: false,
        message: 'Target user is not a participant of this meeting.'
      });
    }

    const now = new Date();
    participant.leftAt = now;
    participant.isHandRaised = false;
    participant.handRaisedAt = null;
    if (banFromRejoin) {
      participant.isKicked = true;
      participant.kickedAt = now;
    }

    if (meeting.controls?.pinnedUserId && String(meeting.controls.pinnedUserId) === String(targetUserId)) {
      meeting.controls.pinnedUserId = null;
    }

    await meeting.save();

    if (meeting.status === 'ONGOING') {
      await removeLiveKitParticipant({
        roomName: meeting.livekitRoomName,
        identity: targetUserId
      });
    }

    const targetUser = await User.findById(targetUserId).select('_id name avatar');
    const allParticipantIds = meeting.participants.map((p) => String(p.userId));

    emitToUsers(allParticipantIds, 'meeting:participant_kicked', {
      meetingId: String(meeting._id),
      kickedUser: targetUser || { _id: targetUserId },
      banFromRejoin: Boolean(banFromRejoin),
      reason: String(reason || '').trim(),
      byHost: {
        _id: req.user._id,
        name: req.user.name
      },
      timestamp: now.toISOString()
    });

    const populated = await populateMeetingQuery(Meeting.findById(meeting._id));
    return res.status(200).json({
      success: true,
      message: 'Participant removed from meeting successfully.',
      data: populated
    });
  } catch (error) {
    console.error('Kick participant error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while kicking participant.',
      error: error.message
    });
  }
};

// PATCH /meetings/:id/controls/settings (Host only — lock room & manage member media permissions)
exports.updateMeetingControls = async (req, res) => {
  try {
    const myId = req.user._id;
    const { id } = req.params;
    const { isLocked, allowMemberMic, allowMemberCamera, allowMemberScreenShare } = req.body || {};

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: 'Invalid meeting ID.' });
    }

    const meeting = await Meeting.findById(id);
    if (!meeting) {
      return res.status(404).json({ success: false, message: 'Meeting not found.' });
    }

    if (String(meeting.hostId) !== String(myId)) {
      return res.status(403).json({
        success: false,
        message: 'Only the meeting host can update room controls.'
      });
    }

    if (!meeting.controls) {
      meeting.controls = {};
    }

    if (typeof isLocked === 'boolean') meeting.controls.isLocked = isLocked;
    if (typeof allowMemberMic === 'boolean') meeting.controls.allowMemberMic = allowMemberMic;
    if (typeof allowMemberCamera === 'boolean') meeting.controls.allowMemberCamera = allowMemberCamera;
    if (typeof allowMemberScreenShare === 'boolean') {
      meeting.controls.allowMemberScreenShare = allowMemberScreenShare;
    }

    await meeting.save();

    const memberIds = meeting.participants
      .map((p) => String(p.userId))
      .filter((uid) => uid !== String(myId));

    if (meeting.status === 'ONGOING') {
      await syncLiveKitMemberPermissions({
        roomName: meeting.livekitRoomName,
        memberIdentities: memberIds,
        controls: meeting.controls
      });

      // Immediately mute currently publishing audio/video tracks if Host revoked those permissions
      if (allowMemberMic === false || allowMemberCamera === false) {
        await muteLiveKitParticipantTracks({
          roomName: meeting.livekitRoomName,
          identities: memberIds,
          muteAudio: allowMemberMic === false,
          muteVideo: allowMemberCamera === false
        });
      }
    }

    const populated = await populateMeetingQuery(Meeting.findById(meeting._id));
    const allParticipantIds = meeting.participants.map((p) => String(p.userId));
    emitToUsers(allParticipantIds, 'meeting:controls_updated', {
      meetingId: String(meeting._id),
      controls: populated.controls,
      byHost: {
        _id: req.user._id,
        name: req.user.name
      },
      timestamp: new Date().toISOString()
    });

    return res.status(200).json({
      success: true,
      message: 'Meeting controls updated successfully.',
      data: populated
    });
  } catch (error) {
    console.error('Update meeting controls error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while updating meeting controls.',
      error: error.message
    });
  }
};

// POST /meetings/:id/controls/pin (Host only — spotlight / pin or unpin a participant for everyone)
exports.pinParticipant = async (req, res) => {
  try {
    const myId = req.user._id;
    const { id } = req.params;
    const { targetUserId = null } = req.body || {};

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: 'Invalid meeting ID.' });
    }

    const meeting = await Meeting.findById(id);
    if (!meeting) {
      return res.status(404).json({ success: false, message: 'Meeting not found.' });
    }

    if (String(meeting.hostId) !== String(myId)) {
      return res.status(403).json({
        success: false,
        message: 'Only the meeting host can spotlight or pin a participant.'
      });
    }

    if (!meeting.controls) {
      meeting.controls = {};
    }

    if (targetUserId === null || targetUserId === '') {
      meeting.controls.pinnedUserId = null;
    } else {
      if (!mongoose.Types.ObjectId.isValid(targetUserId)) {
        return res.status(400).json({ success: false, message: 'Invalid targetUserId.' });
      }
      const isParticipant = meeting.participants.some(
        (p) => String(p.userId) === String(targetUserId)
      );
      if (!isParticipant) {
        return res.status(404).json({
          success: false,
          message: 'Target user is not a participant of this meeting.'
        });
      }
      meeting.controls.pinnedUserId = targetUserId;
    }

    await meeting.save();
    const populated = await populateMeetingQuery(Meeting.findById(meeting._id));
    const allParticipantIds = meeting.participants.map((p) => String(p.userId));

    emitToUsers(allParticipantIds, 'meeting:spotlight_updated', {
      meetingId: String(meeting._id),
      pinnedUser: populated.controls?.pinnedUserId || null,
      byHost: {
        _id: req.user._id,
        name: req.user.name
      },
      timestamp: new Date().toISOString()
    });

    return res.status(200).json({
      success: true,
      message: meeting.controls.pinnedUserId
        ? 'Participant pinned to spotlight successfully.'
        : 'Spotlight cleared successfully.',
      data: populated
    });
  } catch (error) {
    console.error('Pin participant error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while updating spotlight.',
      error: error.message
    });
  }
};

// PATCH /meetings/:id/hand (Participant toggles own hand, or Host lowers a member's hand)
exports.toggleRaiseHand = async (req, res) => {
  try {
    const myId = req.user._id;
    const { id } = req.params;
    const { raised, targetUserId } = req.body || {};

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: 'Invalid meeting ID.' });
    }

    const meeting = await Meeting.findById(id);
    if (!meeting) {
      return res.status(404).json({ success: false, message: 'Meeting not found.' });
    }

    const isHost = String(meeting.hostId) === String(myId);
    const effectiveTargetId = targetUserId && isHost ? String(targetUserId) : String(myId);

    if (targetUserId && !isHost && String(targetUserId) !== String(myId)) {
      return res.status(403).json({
        success: false,
        message: 'Only the host can lower another participant\'s hand.'
      });
    }

    const participant = meeting.participants.find(
      (p) => String(p.userId) === effectiveTargetId
    );
    if (!participant) {
      return res.status(403).json({
        success: false,
        message: 'User is not a participant of this meeting.'
      });
    }

    const nextRaised = typeof raised === 'boolean' ? raised : !participant.isHandRaised;
    participant.isHandRaised = nextRaised;
    participant.handRaisedAt = nextRaised ? new Date() : null;
    await meeting.save();

    const targetUser = await User.findById(effectiveTargetId).select('_id name avatar');
    const allParticipantIds = meeting.participants.map((p) => String(p.userId));

    emitToUsers(allParticipantIds, 'meeting:hand_updated', {
      meetingId: String(meeting._id),
      user: targetUser || { _id: effectiveTargetId },
      isHandRaised: participant.isHandRaised,
      handRaisedAt: participant.handRaisedAt,
      updatedBy: {
        _id: req.user._id,
        name: req.user.name
      }
    });

    return res.status(200).json({
      success: true,
      message: participant.isHandRaised ? 'Hand raised.' : 'Hand lowered.',
      data: {
        meetingId: String(meeting._id),
        userId: effectiveTargetId,
        isHandRaised: participant.isHandRaised,
        handRaisedAt: participant.handRaisedAt
      }
    });
  } catch (error) {
    console.error('Toggle raise hand error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while updating hand status.',
      error: error.message
    });
  }
};

// ======================== PHASE 5: AI FACE ATTENDANCE, ROSTER & 10-MIN ALERTS ========================

async function buildMeetingFaceRoster(meeting) {
  const userIds = (meeting.participants || []).map((p) => p.userId);
  const users = await User.find({ _id: { $in: userIds } })
    .select('_id name email avatar faceProfile');

  const userMap = new Map(users.map((u) => [String(u._id), u]));

  return (meeting.participants || []).map((p) => {
    const u = userMap.get(String(p.userId));
    const fp = u?.faceProfile || {};
    return {
      user: u
        ? { _id: u._id, name: u.name, email: u.email, avatar: u.avatar || '' }
        : { _id: p.userId },
      role: p.role,
      inviteStatus: p.inviteStatus,
      faceStatus: fp.status || 'NONE',
      facePhotoUrl: fp.status === 'APPROVED' ? (fp.facePhotoUrl || '') : '',
      approvedAt: fp.status === 'APPROVED' ? (fp.reviewedAt || null) : null
    };
  });
}

async function finalizeMeetingAttendance(meeting, endedAt = new Date()) {
  const records = await MeetingAttendance.find({ meetingId: meeting._id });
  if (records.length === 0) {
    return { totalTracked: 0, presentCount: 0, lateCount: 0, absentCount: 0, totalAlerts: 0 };
  }

  let presentCount = 0;
  let lateCount = 0;
  let absentCount = 0;
  let totalAlerts = 0;

  for (const rec of records) {
    const totalSec = (rec.totalPresentSeconds || 0) + (rec.totalAbsentSeconds || 0);
    let rate = 100;
    if (totalSec > 0) {
      rate = Math.round(((rec.totalPresentSeconds || 0) / totalSec) * 100);
    } else if (rec.status === 'ABSENT' || rec.status === 'CAMERA_OFF') {
      rate = 0;
    }

    let finalStatus = 'ABSENT';
    if (rate >= 70) {
      finalStatus = 'PRESENT';
      presentCount += 1;
    } else if (rate >= 40) {
      finalStatus = 'LATE';
      lateCount += 1;
    } else {
      absentCount += 1;
    }

    totalAlerts += (rec.absenceAlertsCount || 0) + (rec.mismatchAlertsCount || 0);
    rec.finalAttendanceRate = rate;
    rec.finalStatus = finalStatus;
    if (rec.status !== 'LEFT') {
      rec.status = 'LEFT';
    }
    rec.absentSince = null;
    await rec.save();
  }

  return {
    totalTracked: records.length,
    presentCount,
    lateCount,
    absentCount,
    totalAlerts,
    finalizedAt: endedAt.toISOString()
  };
}

async function evaluateAbsenceThresholds({ meeting, record, memberUser, now = new Date() }) {
  const hostId = meeting.hostId?._id || meeting.hostId;
  const memberId = record.userId?._id || record.userId;
  const isHost = String(hostId) === String(memberId);
  if (isHost || !record.absentSince) return { warningSent: false, alertSent: false };

  const thresholdMinutes = Math.max(1, Number(meeting.attendanceSettings?.absenceThresholdMinutes || 10));
  const absentSeconds = Math.max(0, Math.floor((now.getTime() - new Date(record.absentSince).getTime()) / 1000));
  const absentMinutes = Math.floor(absentSeconds / 60);
  const warningThresholdSeconds = Math.max(30, Math.floor(thresholdMinutes * 60 * 0.8));
  const alertThresholdSeconds = thresholdMinutes * 60;

  let warningSent = false;
  let alertSent = false;

  // 1. Gentle warning to member at 80% of threshold (e.g. minute 8 of 10)
  if (absentSeconds >= warningThresholdSeconds && absentSeconds < alertThresholdSeconds && !record.warningSentAt) {
    record.warningSentAt = now;
    warningSent = true;
    const remainingMin = Math.max(1, thresholdMinutes - absentMinutes);
    emitToUser(memberId, 'meeting:attendance_warning', {
      meetingId: String(meeting._id),
      meetingTitle: meeting.title,
      absentMinutes,
      thresholdMinutes,
      message: `Bạn đã vắng mặt trước camera ${absentMinutes} phút. Vui lòng bật camera / quay lại trong ${remainingMin} phút tới để tránh bị báo cáo lên Host.`
    });
  }

  // 2. Red alert to Host at 100% of threshold (default 10 minutes)
  if (absentSeconds >= alertThresholdSeconds && !record.absenceAlertSentAt) {
    record.absenceAlertSentAt = now;
    record.absenceAlertsCount = (record.absenceAlertsCount || 0) + 1;
    alertSent = true;

    const memberName = memberUser?.name || 'Thành viên';
    const alertPayload = {
      meetingId: String(meeting._id),
      meetingTitle: meeting.title,
      alertType: 'ABSENCE_TIMEOUT',
      user: memberUser
        ? { _id: memberUser._id, name: memberUser.name, avatar: memberUser.avatar || '' }
        : { _id: memberId },
      absentMinutes,
      thresholdMinutes,
      status: record.status,
      timestamp: now.toISOString(),
      message: `${memberName} đã vắng mặt trước camera ${absentMinutes} phút (vượt ngưỡng ${thresholdMinutes} phút).`
    };

    emitToUser(hostId, 'meeting:attendance_alert', alertPayload);

    const notification = new Notification({
      userId: hostId,
      title: `Cảnh báo vắng mặt: ${meeting.title}`,
      message: alertPayload.message,
      type: 'MEETING_ATTENDANCE_ALERT',
      metadata: {
        meetingId: meeting._id,
        memberId,
        alertType: 'ABSENCE_TIMEOUT',
        absentMinutes
      }
    });
    await notification.save();
    await clearUserCache('notifications', hostId);
    await emitNewNotification(hostId, notification);
  }

  return { warningSent, alertSent, absentSeconds, absentMinutes };
}

// Exported for 1-minute background scanner in utils/scheduler.js
exports.evaluateAbsenceThresholds = evaluateAbsenceThresholds;

// POST /meetings/:id/attendance/heartbeat (Participant sends webcam frame or cameraOff status)
exports.submitAttendanceHeartbeat = async (req, res) => {
  try {
    const myId = req.user._id;
    const { id } = req.params;
    const { imageBase64 = '', cameraOff = false } = req.body || {};

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: 'Invalid meeting ID.' });
    }

    const meeting = await Meeting.findById(id);
    if (!meeting) {
      return res.status(404).json({ success: false, message: 'Meeting not found.' });
    }

    if (meeting.status !== 'ONGOING') {
      return res.status(400).json({
        success: false,
        message: 'Meeting is not ongoing.'
      });
    }

    if (meeting.attendanceSettings?.enabled === false) {
      return res.status(200).json({
        success: true,
        message: 'AI attendance tracking is disabled for this meeting.',
        data: { enabled: false }
      });
    }

    // Enforce host's plan feature: canUseFaceAttendance (PRO)
    const hostEntitlements = await getUserEntitlements(meeting.hostId);
    if (!hostEntitlements?.features?.canUseFaceAttendance) {
      return res.status(403).json({
        success: false,
        code: 'UPGRADE_REQUIRED',
        featureKey: 'canUseFaceAttendance',
        requiredTier: 'PRO',
        message: 'AI Face Attendance requires the meeting host to have an active PRO plan.'
      });
    }

    const isParticipant = meeting.participants.some((p) => String(p.userId) === String(myId));
    if (!isParticipant) {
      return res.status(403).json({
        success: false,
        message: 'You are not a participant of this meeting.'
      });
    }

    const now = new Date();
    let record = await MeetingAttendance.findOne({ meetingId: meeting._id, userId: myId });
    if (!record) {
      record = new MeetingAttendance({
        meetingId: meeting._id,
        userId: myId,
        firstSeenAt: now,
        lastHeartbeatAt: now
      });
    }

    const deltaSeconds = record.lastHeartbeatAt
      ? Math.min(120, Math.max(0, Math.round((now.getTime() - new Date(record.lastHeartbeatAt).getTime()) / 1000)))
      : 0;

    let checkStatus = 'ABSENT';
    let faceDetected = false;
    let identityMatched = null;
    let similarity = 0;

    if (cameraOff || !imageBase64) {
      checkStatus = cameraOff ? 'CAMERA_OFF' : 'ABSENT';
    } else {
      const userWithFace = await User.findById(myId).select('name avatar faceProfile.status +faceProfile.descriptor');
      const approvedDescriptor =
        userWithFace?.faceProfile?.status === 'APPROVED' && Array.isArray(userWithFace?.faceProfile?.descriptor)
          ? userWithFace.faceProfile.descriptor
          : null;

      const aiRes = await verifyMeetingFaceWithAI({
        imageBase64,
        referenceDescriptor: approvedDescriptor
      });

      faceDetected = Boolean(aiRes.faceDetected);
      identityMatched = aiRes.identityMatched ?? null;
      similarity = Number(aiRes.similarity || 0);
      checkStatus = aiRes.status || (faceDetected ? 'PRESENT' : 'ABSENT');
    }

    record.status = checkStatus;
    record.lastHeartbeatAt = now;

    if (checkStatus === 'PRESENT') {
      record.firstSeenAt = record.firstSeenAt || now;
      record.lastSeenAt = now;
      record.totalPresentSeconds = (record.totalPresentSeconds || 0) + deltaSeconds;
      record.absentSince = null;
      record.warningSentAt = null;
      record.absenceAlertSentAt = null;
      record.consecutiveMismatchCount = 0;
    } else {
      record.totalAbsentSeconds = (record.totalAbsentSeconds || 0) + deltaSeconds;
      if (!record.absentSince) {
        record.absentSince = now;
      }

      if (checkStatus === 'WRONG_PERSON') {
        record.consecutiveMismatchCount = (record.consecutiveMismatchCount || 0) + 1;
        const canAlertMismatch =
          !record.lastMismatchAlertAt ||
          now.getTime() - new Date(record.lastMismatchAlertAt).getTime() >= 3 * 60 * 1000;

        if (record.consecutiveMismatchCount >= 2 && canAlertMismatch && String(meeting.hostId) !== String(myId)) {
          record.lastMismatchAlertAt = now;
          record.mismatchAlertsCount = (record.mismatchAlertsCount || 0) + 1;

          const mismatchPayload = {
            meetingId: String(meeting._id),
            meetingTitle: meeting.title,
            alertType: 'IDENTITY_MISMATCH',
            user: {
              _id: req.user._id,
              name: req.user.name,
              avatar: req.user.avatar || ''
            },
            similarity,
            timestamp: now.toISOString(),
            message: `AI phát hiện khuôn mặt trước camera của ${req.user.name} không khớp với hồ sơ đã duyệt (độ khớp ${(similarity * 100).toFixed(0)}%).`
          };

          emitToUser(meeting.hostId, 'meeting:attendance_alert', mismatchPayload);

          const notification = new Notification({
            userId: meeting.hostId,
            title: `Cảnh báo sai khuôn mặt: ${meeting.title}`,
            message: mismatchPayload.message,
            type: 'MEETING_ATTENDANCE_ALERT',
            metadata: {
              meetingId: meeting._id,
              memberId: myId,
              alertType: 'IDENTITY_MISMATCH',
              similarity
            }
          });
          await notification.save();
          await clearUserCache('notifications', meeting.hostId);
          await emitNewNotification(meeting.hostId, notification);
        }
      } else {
        record.consecutiveMismatchCount = 0;
      }
    }

    // Keep last 50 check logs
    record.checkLogs.push({
      checkedAt: now,
      status: checkStatus,
      faceDetected,
      identityMatched,
      similarity,
      cameraOff: Boolean(cameraOff)
    });
    if (record.checkLogs.length > 50) {
      record.checkLogs = record.checkLogs.slice(-50);
    }

    const thresholdOutcome = await evaluateAbsenceThresholds({
      meeting,
      record,
      memberUser: req.user,
      now
    });

    await record.save();

    const liveUpdate = {
      meetingId: String(meeting._id),
      userId: String(myId),
      userName: req.user.name,
      status: record.status,
      faceDetected,
      identityMatched,
      similarity,
      absentSince: record.absentSince,
      absentMinutes: thresholdOutcome.absentMinutes || 0,
      totalPresentSeconds: record.totalPresentSeconds,
      totalAbsentSeconds: record.totalAbsentSeconds,
      checkedAt: now.toISOString()
    };

    emitToUsers([String(meeting.hostId), String(myId)], 'meeting:attendance_updated', liveUpdate);

    return res.status(200).json({
      success: true,
      message: 'Attendance heartbeat processed.',
      data: liveUpdate
    });
  } catch (error) {
    console.error('Submit attendance heartbeat error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while processing attendance heartbeat.',
      error: error.message
    });
  }
};

// GET /meetings/:id/attendance (Host sees full attendance table + faceRoster; Member sees own record)
exports.getMeetingAttendance = async (req, res) => {
  try {
    const myId = req.user._id;
    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: 'Invalid meeting ID.' });
    }

    const meeting = await Meeting.findById(id);
    if (!meeting) {
      return res.status(404).json({ success: false, message: 'Meeting not found.' });
    }

    const isHost = String(meeting.hostId) === String(myId);
    const isParticipant = meeting.participants.some((p) => String(p.userId) === String(myId));
    if (!isHost && !isParticipant) {
      return res.status(403).json({
        success: false,
        message: 'You are not a participant of this meeting.'
      });
    }

    const filter = isHost
      ? { meetingId: meeting._id }
      : { meetingId: meeting._id, userId: myId };

    const records = await MeetingAttendance.find(filter)
      .populate('userId', '_id name email avatar faceProfile.status faceProfile.facePhotoUrl')
      .sort({ updatedAt: -1 });

    const now = Date.now();
    const formattedRecords = records.map((r) => {
      const totalSec = (r.totalPresentSeconds || 0) + (r.totalAbsentSeconds || 0);
      const attendanceRate =
        r.finalAttendanceRate !== null && r.finalAttendanceRate !== undefined
          ? r.finalAttendanceRate
          : totalSec > 0
            ? Math.round(((r.totalPresentSeconds || 0) / totalSec) * 100)
            : r.status === 'PRESENT'
              ? 100
              : 0;
      const currentAbsentMinutes = r.absentSince
        ? Math.floor(Math.max(0, now - new Date(r.absentSince).getTime()) / 60000)
        : 0;

      return {
        _id: r._id,
        user: r.userId,
        status: r.status,
        firstSeenAt: r.firstSeenAt,
        lastSeenAt: r.lastSeenAt,
        lastHeartbeatAt: r.lastHeartbeatAt,
        absentSince: r.absentSince,
        currentAbsentMinutes,
        totalPresentSeconds: r.totalPresentSeconds,
        totalAbsentSeconds: r.totalAbsentSeconds,
        attendanceRate,
        finalStatus: r.finalStatus,
        absenceAlertsCount: r.absenceAlertsCount,
        mismatchAlertsCount: r.mismatchAlertsCount,
        recentLogs: (r.checkLogs || []).slice(-10)
      };
    });

    const faceRoster = isHost ? await buildMeetingFaceRoster(meeting) : [];

    return res.status(200).json({
      success: true,
      message: 'Meeting attendance retrieved successfully.',
      data: {
        meetingId: String(meeting._id),
        status: meeting.status,
        attendanceSettings: meeting.attendanceSettings,
        isHost,
        faceRoster,
        records: formattedRecords,
        summary: {
          totalTracked: formattedRecords.length,
          presentCount: formattedRecords.filter((r) => r.status === 'PRESENT').length,
          absentCount: formattedRecords.filter((r) => ['ABSENT', 'CAMERA_OFF', 'WRONG_PERSON'].includes(r.status)).length,
          totalAlerts: formattedRecords.reduce((acc, r) => acc + (r.absenceAlertsCount || 0) + (r.mismatchAlertsCount || 0), 0)
        }
      }
    });
  } catch (error) {
    console.error('Get meeting attendance error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while retrieving meeting attendance.',
      error: error.message
    });
  }
};

// PATCH /meetings/:id/attendance/settings (Host toggles AI attendance, threshold minutes, requireApprovedFace)
exports.updateAttendanceSettings = async (req, res) => {
  try {
    const myId = req.user._id;
    const { id } = req.params;
    const { enabled, absenceThresholdMinutes, requireApprovedFace } = req.body || {};

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: 'Invalid meeting ID.' });
    }

    const meeting = await Meeting.findById(id);
    if (!meeting) {
      return res.status(404).json({ success: false, message: 'Meeting not found.' });
    }

    if (String(meeting.hostId) !== String(myId)) {
      return res.status(403).json({
        success: false,
        message: 'Only the meeting host can update attendance settings.'
      });
    }

    if (!meeting.attendanceSettings) {
      meeting.attendanceSettings = {};
    }

    if (typeof enabled === 'boolean') {
      meeting.attendanceSettings.enabled = enabled;
    }
    if (absenceThresholdMinutes !== undefined) {
      const mins = Number(absenceThresholdMinutes);
      if (!Number.isFinite(mins) || mins < 1 || mins > 60) {
        return res.status(400).json({
          success: false,
          message: 'absenceThresholdMinutes must be between 1 and 60.'
        });
      }
      meeting.attendanceSettings.absenceThresholdMinutes = Math.round(mins);
    }
    if (typeof requireApprovedFace === 'boolean') {
      meeting.attendanceSettings.requireApprovedFace = requireApprovedFace;
    }

    await meeting.save();

    const allParticipantIds = meeting.participants.map((p) => String(p.userId));
    emitToUsers(allParticipantIds, 'meeting:attendance_settings_updated', {
      meetingId: String(meeting._id),
      attendanceSettings: meeting.attendanceSettings
    });

    return res.status(200).json({
      success: true,
      message: 'Attendance settings updated successfully.',
      data: meeting.attendanceSettings
    });
  } catch (error) {
    console.error('Update attendance settings error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while updating attendance settings.',
      error: error.message
    });
  }
};
