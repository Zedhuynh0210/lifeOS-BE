const Notification = require('../models/Notification');
const { getCache, setCache, clearUserCache, buildListKey } = require('../utils/cache');
const { emitNotificationUpdated } = require('../utils/socket');

// Retrieve all notifications for the authenticated user
exports.getNotifications = async (req, res) => {
  try {
    const userId = req.user._id;
    const cacheKey = buildListKey('notifications', userId, req.query);
    const cached = await getCache(cacheKey);
    if (cached) {
      return res.status(200).json(cached);
    }

    const page = parseInt(req.query.page, 10) || 1;
    const limit = parseInt(req.query.limit, 10) || 20;
    const skip = (page - 1) * limit;

    const filter = { userId };

    // Optional filtering by read status
    if (req.query.isRead !== undefined) {
      filter.isRead = req.query.isRead === 'true';
    }

    // Filter by status
    if (req.query.status) {
      const requestedStatus = req.query.status.toUpperCase();
      filter.status = requestedStatus === 'PURGED' ? '__NONE__' : requestedStatus;
    } else {
      filter.status = { $nin: ['DELETED', 'PURGED'] };
    }

    const total = await Notification.countDocuments(filter);
    const notifications = await Notification.find(filter)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit);

    const responseData = {
      success: true,
      data: notifications,
      pagination: {
        total,
        page,
        limit,
        pages: Math.ceil(total / limit)
      }
    };
    await setCache(cacheKey, responseData, 30);

    return res.status(200).json(responseData);

  } catch (error) {
    console.error('Get notifications error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while fetching notifications.',
      error: error.message
    });
  }
};

// Mark a single notification as read
exports.markAsRead = async (req, res) => {
  try {
    const { id } = req.params;

    const notification = await Notification.findOneAndUpdate(
      { _id: id, userId: req.user._id, status: { $nin: ['DELETED', 'PURGED'] } },
      { isRead: true },
      { new: true }
    );

    if (!notification) {
      return res.status(404).json({
        success: false,
        message: 'Notification not found.'
      });
    }

    await clearUserCache('notifications', req.user._id);
    await emitNotificationUpdated(req.user._id, {
      action: 'read',
      notificationId: notification._id,
      notification
    });

    return res.status(200).json({
      success: true,
      message: 'Notification marked as read.',
      data: notification
    });

  } catch (error) {
    console.error('Mark notification as read error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while marking notification as read.',
      error: error.message
    });
  }
};

// Mark a single notification as unread
exports.markAsUnread = async (req, res) => {
  try {
    const { id } = req.params;

    const notification = await Notification.findOneAndUpdate(
      { _id: id, userId: req.user._id, status: { $nin: ['DELETED', 'PURGED'] } },
      { isRead: false },
      { new: true }
    );

    if (!notification) {
      return res.status(404).json({
        success: false,
        message: 'Notification not found.'
      });
    }

    await clearUserCache('notifications', req.user._id);
    await emitNotificationUpdated(req.user._id, {
      action: 'unread',
      notificationId: notification._id,
      notification
    });

    return res.status(200).json({
      success: true,
      message: 'Notification marked as unread.',
      data: notification
    });

  } catch (error) {
    console.error('Mark notification as unread error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while marking notification as unread.',
      error: error.message
    });
  }
};

// Mark all unread notifications of the user as read
exports.markAllAsRead = async (req, res) => {
  try {
    const result = await Notification.updateMany(
      { userId: req.user._id, isRead: false, status: { $nin: ['DELETED', 'PURGED'] } },
      { isRead: true }
    );

    await clearUserCache('notifications', req.user._id);
    await emitNotificationUpdated(req.user._id, {
      action: 'read_all',
      modifiedCount: result.modifiedCount || result.nModified || 0
    });

    return res.status(200).json({
      success: true,
      message: 'All notifications marked as read.',
      data: {
        modifiedCount: result.modifiedCount || result.nModified || 0
      }
    });

  } catch (error) {
    console.error('Mark all notifications as read error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while marking all notifications as read.',
      error: error.message
    });
  }
};

// DELETE /notifications/:id (Soft delete a notification)
exports.deleteNotification = async (req, res) => {
  try {
    const { id } = req.params;

    const notification = await Notification.findOne({ _id: id, userId: req.user._id, status: { $ne: 'PURGED' } });
    if (!notification) {
      return res.status(404).json({
        success: false,
        message: 'Notification not found.'
      });
    }

    if (notification.status === 'DELETED') {
      return res.status(400).json({
        success: false,
        message: 'Notification is already soft-deleted.'
      });
    }

    notification.status = 'DELETED';
    notification.deletedAt = new Date();
    await notification.save();
    await clearUserCache('notifications', req.user._id);
    await emitNotificationUpdated(req.user._id, {
      action: 'deleted',
      notificationId: notification._id
    });

    return res.status(200).json({
      success: true,
      message: 'Notification soft deleted successfully.',
      data: notification
    });
  } catch (error) {
    console.error('Delete notification error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while deleting notification.',
      error: error.message
    });
  }
};

// Restore a soft-deleted notification
exports.restoreNotification = async (req, res) => {
  try {
    const { id } = req.params;

    const notification = await Notification.findOne({ _id: id, userId: req.user._id, status: { $ne: 'PURGED' } });
    if (!notification) {
      return res.status(404).json({
        success: false,
        message: 'Notification not found.'
      });
    }

    if (notification.status !== 'DELETED') {
      return res.status(400).json({
        success: false,
        message: 'Only soft-deleted notifications can be restored.'
      });
    }

    notification.status = 'ACTIVE';
    notification.deletedAt = null;
    await notification.save();
    await clearUserCache('notifications', req.user._id);
    await emitNotificationUpdated(req.user._id, {
      action: 'restored',
      notificationId: notification._id,
      notification
    });

    return res.status(200).json({
      success: true,
      message: 'Notification restored successfully.',
      data: notification
    });

  } catch (error) {
    console.error('Restore notification error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while restoring notification.',
      error: error.message
    });
  }
};

// DELETE /notifications/:id/purge (Hide soft-deleted notification permanently from user view while keeping DB record)
exports.purgeNotification = async (req, res) => {
  try {
    const { id } = req.params;

    const notification = await Notification.findOne({
      _id: id,
      userId: req.user._id,
      status: { $ne: 'PURGED' }
    });
    if (!notification) {
      return res.status(404).json({
        success: false,
        message: 'Notification not found.'
      });
    }

    if (notification.status !== 'DELETED') {
      return res.status(400).json({
        success: false,
        message: 'Notification must be soft-deleted before it can be purged.'
      });
    }

    notification.status = 'PURGED';
    notification.purgedAt = new Date();
    await notification.save();
    await clearUserCache('notifications', req.user._id);
    await emitNotificationUpdated(req.user._id, {
      action: 'purged',
      notificationId: notification._id
    });

    return res.status(200).json({
      success: true,
      message: 'Notification permanently removed from your view.'
    });

  } catch (error) {
    console.error('Purge notification error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while purging notification.',
      error: error.message
    });
  }
};
