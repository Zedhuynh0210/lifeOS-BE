const { Server } = require('socket.io');
const jwt = require('jsonwebtoken');
const User = require('../models/User');
const Notification = require('../models/Notification');
const Task = require('../models/Task');
const Friendship = require('../models/Friendship');
const Conversation = require('../models/Conversation');
const { clearUserCache } = require('./cache');

let io = null;
// Map<userIdString, Set<socketId>> for multi-tab/multi-device online presence
const onlineUserSockets = new Map();

function getUserRoom(userId) {
  return `user:${String(userId)}`;
}

function getConversationRoom(conversationId) {
  return `conversation:${String(conversationId)}`;
}

function isUserOnline(userId) {
  const sockets = onlineUserSockets.get(String(userId));
  return Boolean(sockets && sockets.size > 0);
}

function getOnlineUserIds(userIds = []) {
  return userIds
    .map((id) => String(id))
    .filter((id) => isUserOnline(id));
}

async function notifyFriendsPresence(userId, isOnline) {
  if (!io || !userId) return;
  try {
    const friendships = await Friendship.find({
      status: 'ACCEPTED',
      $or: [{ requester: userId }, { recipient: userId }]
    }).select('requester recipient');

    const payload = {
      userId: String(userId),
      isOnline,
      timestamp: new Date().toISOString()
    };

    friendships.forEach((f) => {
      const friendId = String(f.requester) === String(userId) ? f.recipient : f.requester;
      emitToUser(friendId, 'presence:update', payload);
    });
  } catch (err) {
    console.error('[Socket]: Failed to notify friends presence:', err.message);
  }
}

/**
 * Extract raw JWT from handshake auth, Authorization header, or query param.
 */
function extractToken(socket) {
  const raw =
    socket.handshake?.auth?.token ||
    socket.handshake?.headers?.authorization ||
    socket.handshake?.query?.token;

  if (!raw || typeof raw !== 'string') return null;
  return raw.startsWith('Bearer ') ? raw.slice(7).trim() : raw.trim();
}

/**
 * Emit an event to all connected sockets of a specific user.
 */
function emitToUser(userId, event, payload) {
  if (!io || !userId) return;
  io.to(getUserRoom(userId)).emit(event, payload);
}

/**
 * Emit an event to multiple users (deduplicated).
 */
function emitToUsers(userIds, event, payload) {
  if (!io || !Array.isArray(userIds)) return;
  const uniqueIds = new Set(userIds.map((id) => String(id)));
  uniqueIds.forEach((uid) => {
    io.to(getUserRoom(uid)).emit(event, payload);
  });
}

/**
 * Emit an event to all sockets currently joined to a conversation room.
 */
function emitToConversation(conversationId, event, payload) {
  if (!io || !conversationId) return;
  io.to(getConversationRoom(conversationId)).emit(event, payload);
}

/**
 * Query and emit the user's current unread notification count.
 */
async function emitUnreadCount(userId) {
  if (!io || !userId) return;
  try {
    const unreadCount = await Notification.countDocuments({
      userId,
      isRead: false,
      status: { $nin: ['DELETED', 'PURGED'] }
    });
    emitToUser(userId, 'notification:unread_count', { unreadCount });
  } catch (err) {
    console.error('[Socket]: Failed to emit unread count:', err.message);
  }
}

/**
 * Emit a newly created notification and refresh the unread badge count.
 */
async function emitNewNotification(userId, notification) {
  if (!io || !userId || !notification) return;
  emitToUser(userId, 'notification:new', notification);
  await emitUnreadCount(userId);
}

/**
 * Emit notification state changes (read, read_all, deleted, restored, purged) across tabs/devices.
 */
async function emitNotificationUpdated(userId, payload) {
  if (!io || !userId) return;
  emitToUser(userId, 'notification:updated', payload);
  await emitUnreadCount(userId);
}

/**
 * Emit overdue and approaching task deadline lists to the user.
 */
function emitTaskDeadlines(userId, data) {
  if (!io || !userId) return;
  emitToUser(userId, 'tasks:deadlines', data);
}

/**
 * Check task deadlines for a user, create daily notifications if missing,
 * invalidate notification cache, and emit realtime Socket.IO events.
 */
async function checkAndEmitTaskDeadlines(userId) {
  if (!userId) return { overdue: [], approaching: [] };

  const now = new Date();
  const twoDaysLater = new Date();
  twoDaysLater.setDate(now.getDate() + 2);

  const tasks = await Task.find({
    userId,
    status: { $nin: ['DONE', 'DELETED', 'PURGED'] },
    deadline: { $ne: null }
  });

  const overdue = [];
  const approaching = [];

  tasks.forEach((task) => {
    if (task.deadline < now) {
      overdue.push(task);
    } else if (task.deadline <= twoDaysLater) {
      approaching.push(task);
    }
  });

  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);
  const endOfToday = new Date();
  endOfToday.setHours(23, 59, 59, 999);

  let hasNewNotification = false;

  const createNotificationToday = async (task, type, title, message) => {
    const existing = await Notification.findOne({
      userId,
      taskId: task._id,
      type,
      createdAt: { $gte: startOfToday, $lte: endOfToday }
    });

    if (!existing) {
      const notification = new Notification({
        userId,
        taskId: task._id,
        type,
        title,
        message,
        isRead: false
      });
      await notification.save();
      hasNewNotification = true;
      emitToUser(userId, 'notification:new', notification);
    }
  };

  for (const t of overdue) {
    await createNotificationToday(
      t,
      'OVERDUE',
      '⚠️ Cảnh báo: Công việc quá hạn',
      `Công việc "${t.title}" đã quá hạn vào ngày ${new Date(t.deadline).toLocaleDateString('vi-VN')}.`
    );
  }

  for (const t of approaching) {
    await createNotificationToday(
      t,
      'APPROACHING',
      '⏰ Nhắc nhở: Công việc sắp hết hạn',
      `Công việc "${t.title}" sắp đến hạn vào ngày ${new Date(t.deadline).toLocaleDateString('vi-VN')}.`
    );
  }

  if (hasNewNotification) {
    await clearUserCache('notifications', userId);
    await emitUnreadCount(userId);
  }

  emitTaskDeadlines(userId, { overdue, approaching });
  return { overdue, approaching };
}

/**
 * Check task deadlines for a connected user over Socket.IO.
 */
async function handleSocketCheckDeadlines(socket) {
  try {
    await checkAndEmitTaskDeadlines(socket.userId);
  } catch (err) {
    console.error('[Socket]: Error checking deadlines:', err.message);
    socket.emit('tasks:deadlines:error', {
      message: 'Failed to check task deadlines.'
    });
  }
}

/**
 * Initialize Socket.IO on an existing HTTP server.
 */
function initSocket(httpServer, corsOptions = {}) {
  io = new Server(httpServer, {
    cors: corsOptions
  });

  // JWT authentication middleware
  io.use(async (socket, next) => {
    try {
      const token = extractToken(socket);
      if (!token) {
        return next(new Error('Authentication error: No token provided.'));
      }

      const decoded = jwt.verify(
        token,
        process.env.JWT_SECRET || 'super_secret_key_lifeos_2026'
      );

      if (decoded.type === 'refresh') {
        return next(new Error('Authentication error: Refresh token cannot be used for socket connection.'));
      }

      const user = await User.findById(decoded.id).select('-password');
      if (!user) {
        return next(new Error('Authentication error: User not found.'));
      }

      socket.user = user;
      socket.userId = user._id.toString();
      return next();
    } catch (err) {
      return next(new Error('Authentication error: Invalid or expired token.'));
    }
  });

  io.on('connection', (socket) => {
    const userIdStr = socket.userId;
    const room = getUserRoom(userIdStr);
    socket.join(room);

    // Track online presence
    const existingSet = onlineUserSockets.get(userIdStr) || new Set();
    const wasOffline = existingSet.size === 0;
    existingSet.add(socket.id);
    onlineUserSockets.set(userIdStr, existingSet);

    if (wasOffline) {
      notifyFriendsPresence(userIdStr, true);
    }

    console.log(`[Socket]: User ${userIdStr} connected (${socket.id})`);

    // Push initial unread count right after connection
    emitUnreadCount(userIdStr);

    // Allow client to trigger deadline check over socket
    socket.on('tasks:check-deadlines', () => {
      handleSocketCheckDeadlines(socket);
    });

    // Chat room join/leave & typing indicators
    socket.on('chat:join', async (payload = {}, ack) => {
      try {
        const conversationId = typeof payload === 'string' ? payload : payload.conversationId;
        if (!conversationId) {
          if (typeof ack === 'function') ack({ success: false, message: 'conversationId is required.' });
          return;
        }
        const conversation = await Conversation.findOne({
          _id: conversationId,
          status: 'ACTIVE',
          'participants.userId': userIdStr
        }).select('_id');

        if (!conversation) {
          if (typeof ack === 'function') ack({ success: false, message: 'Conversation not found or access denied.' });
          return;
        }

        socket.join(getConversationRoom(conversationId));
        if (typeof ack === 'function') ack({ success: true, conversationId });
      } catch (err) {
        if (typeof ack === 'function') ack({ success: false, message: err.message });
      }
    });

    socket.on('chat:leave', (payload = {}) => {
      const conversationId = typeof payload === 'string' ? payload : payload.conversationId;
      if (conversationId) {
        socket.leave(getConversationRoom(conversationId));
      }
    });

    socket.on('chat:typing', (payload = {}) => {
      const conversationId = typeof payload === 'string' ? payload : payload.conversationId;
      if (!conversationId) return;
      socket.to(getConversationRoom(conversationId)).emit('chat:typing', {
        conversationId,
        userId: userIdStr,
        name: socket.user?.name || ''
      });
    });

    socket.on('chat:stop_typing', (payload = {}) => {
      const conversationId = typeof payload === 'string' ? payload : payload.conversationId;
      if (!conversationId) return;
      socket.to(getConversationRoom(conversationId)).emit('chat:stop_typing', {
        conversationId,
        userId: userIdStr
      });
    });

    socket.on('disconnect', (reason) => {
      const sockets = onlineUserSockets.get(userIdStr);
      if (sockets) {
        sockets.delete(socket.id);
        if (sockets.size === 0) {
          onlineUserSockets.delete(userIdStr);
          notifyFriendsPresence(userIdStr, false);
        }
      }
      console.log(`[Socket]: User ${userIdStr} disconnected (${reason})`);
    });
  });

  return io;
}

function getIO() {
  return io;
}

module.exports = {
  initSocket,
  getIO,
  isUserOnline,
  getOnlineUserIds,
  emitToUser,
  emitToUsers,
  emitToConversation,
  emitNewNotification,
  emitUnreadCount,
  emitNotificationUpdated,
  emitTaskDeadlines,
  checkAndEmitTaskDeadlines
};
