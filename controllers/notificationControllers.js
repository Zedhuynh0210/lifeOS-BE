const Notification = require('../models/Notification');
const Habit = require('../models/Habit');
const HabitLog = require('../models/HabitLog');
const Task = require('../models/Task');
const { getCache, setCache, clearUserCache, buildListKey } = require('../utils/cache');
const { emitToUser, emitUnreadCount, emitNotificationUpdated } = require('../utils/socket');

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
      filter.status = req.query.status.toUpperCase();
    } else {
      filter.status = { $ne: 'DELETED' };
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
      { _id: id, userId: req.user._id },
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
      { _id: id, userId: req.user._id, status: { $ne: 'DELETED' } },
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
      { userId: req.user._id, isRead: false },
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

// Get list of uncompleted daily habits for today and generate notification entries
exports.getUncompletedHabitsNotifications = async (req, res) => {
  try {
    const now = new Date();
    const todayLocal = new Date(now);
    todayLocal.setHours(0, 0, 0, 0);

    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);
    const endOfToday = new Date();
    endOfToday.setHours(23, 59, 59, 999);

    // Find all active daily habits for this user (excluding soft-deleted)
    const dailyHabits = await Habit.find({
      userId: req.user._id,
      isActive: true,
      status: { $ne: 'DELETED' },
      frequency: 'DAILY'
    });

    const uncompletedHabits = [];
    const createdNotifications = [];
    let hasNewNotification = false;

    for (const habit of dailyHabits) {
      // Find if they have checked in today
      const log = await HabitLog.findOne({
        habitId: habit._id,
        checkinDate: todayLocal
      });

      if (!log) {
        uncompletedHabits.push(habit);

        // Check if a notification already exists today for this habit
        let notification = await Notification.findOne({
          userId: req.user._id,
          title: 'Nhắc nhở thói quen hàng ngày',
          message: new RegExp(habit.name),
          createdAt: { $gte: startOfToday, $lte: endOfToday }
        });

        // If it doesn't exist, we create it
        if (!notification) {
          notification = new Notification({
            userId: req.user._id,
            title: 'Nhắc nhở thói quen hàng ngày',
            message: `Bạn chưa hoàn thành thói quen "${habit.name}" hôm nay. Hãy thực hiện trước khi ngày kết thúc nhé!`,
            type: 'GENERAL',
            isRead: false
          });
          await notification.save();
          hasNewNotification = true;
          emitToUser(req.user._id, 'notification:new', notification);
        }

        createdNotifications.push(notification);
      }
    }

    if (hasNewNotification) {
      await clearUserCache('notifications', req.user._id);
      await emitUnreadCount(req.user._id);
    }

    return res.status(200).json({
      success: true,
      data: {
        uncompletedHabitsCount: uncompletedHabits.length,
        uncompletedHabits: uncompletedHabits.map(h => ({
          id: h._id,
          name: h.name,
          description: h.description,
          frequency: h.frequency
        })),
        notifications: createdNotifications
      }
    });

  } catch (error) {
    console.error('Get uncompleted habits notifications error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while checking uncompleted habits notifications.',
      error: error.message
    });
  }
};

// Retrieve a list of uncompleted tasks or tasks with uncompleted subtasks
exports.getUncompletedTasksNotifications = async (req, res) => {
  try {
    const userId = req.user._id;
    const now = new Date();

    const type = req.query.type || 'all'; // 'all', 'tasks', 'subtasks'

    // Base query for user (excluding soft-deleted tasks)
    const query = { userId, status: { $ne: 'DELETED' } };

    if (type === 'tasks') {
      query.status = { $nin: ['DONE', 'DELETED'] };
    } else if (type === 'subtasks') {
      query['subtasks.isCompleted'] = false;
    } else {
      // 'all': task is uncompleted OR has uncompleted subtasks
      query.$or = [
        { status: { $nin: ['DONE', 'DELETED'] } },
        { 'subtasks.isCompleted': false }
      ];
    }

    // Filter by priority
    if (req.query.priority) {
      const priorities = req.query.priority.split(',').map(p => p.trim().toUpperCase());
      query.priority = { $in: priorities };
    }

    // Search query in title, description, or subtask title
    if (req.query.search) {
      const escaped = req.query.search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const searchRegex = new RegExp(escaped, 'i');
      const searchCondition = [
        { title: searchRegex },
        { description: searchRegex },
        { 'subtasks.title': searchRegex }
      ];
      if (query.$or) {
        query.$and = [
          { $or: query.$or },
          { $or: searchCondition }
        ];
        delete query.$or;
      } else {
        query.$or = searchCondition;
      }
    }

    // Overdue filter
    if (req.query.isOverdue !== undefined) {
      const isOverdue = req.query.isOverdue === 'true';
      if (isOverdue) {
        const overdueCondition = {
          deadline: { $ne: null, $lt: now },
          status: { $ne: 'DONE' }
        };
        if (query.$and) {
          query.$and.push(overdueCondition);
        } else {
          query.deadline = overdueCondition.deadline;
          query.status = overdueCondition.status;
        }
      } else {
        const notOverdueCondition = [
          { deadline: null },
          { deadline: { $gte: now } },
          { status: 'DONE' }
        ];
        if (query.$and) {
          query.$and.push({ $or: notOverdueCondition });
        } else if (query.$or) {
          query.$and = [
            { $or: query.$or },
            { $or: notOverdueCondition }
          ];
          delete query.$or;
        } else {
          query.$or = notOverdueCondition;
        }
      }
    }

    // Sorting
    let sortOption = {};
    if (req.query.sortBy) {
      const sortOrder = req.query.order && req.query.order.toLowerCase() === 'desc' ? -1 : 1;
      sortOption[req.query.sortBy] = sortOrder;
    } else {
      sortOption = { deadline: 1, createdAt: -1 };
    }

    // Pagination
    const page = parseInt(req.query.page, 10) || 1;
    const limit = req.query.limit !== undefined ? parseInt(req.query.limit, 10) : 20;

    const total = await Task.countDocuments(query);

    let tasksQuery = Task.find(query).sort(sortOption);
    if (limit > 0) {
      const skip = (page - 1) * limit;
      tasksQuery = tasksQuery.skip(skip).limit(limit);
    }

    const tasks = await tasksQuery;

    // Process tasks and extract pending subtasks
    const formattedTasks = [];
    const flatUncompletedSubtasks = [];

    for (const task of tasks) {
      const allSubtasks = task.subtasks || [];
      const pendingSubtasks = allSubtasks.filter(s => !s.isCompleted);
      const completedSubtasks = allSubtasks.filter(s => s.isCompleted);
      const isTaskOverdue = !!(task.deadline && new Date(task.deadline) < now && task.status !== 'DONE');

      let daysRemaining = null;
      if (task.deadline) {
        const diffTime = new Date(task.deadline).getTime() - now.getTime();
        daysRemaining = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
      }

      // Format individual task
      formattedTasks.push({
        _id: task._id,
        title: task.title,
        description: task.description,
        priority: task.priority,
        status: task.status,
        isTaskCompleted: task.status === 'DONE',
        deadline: task.deadline,
        isOverdue: isTaskOverdue,
        daysRemaining,
        tags: task.tags,
        subtasksCount: allSubtasks.length,
        uncompletedSubtasksCount: pendingSubtasks.length,
        completedSubtasksCount: completedSubtasks.length,
        uncompletedSubtasks: pendingSubtasks.map(s => ({
          _id: s._id,
          title: s.title,
          isCompleted: s.isCompleted
        })),
        allSubtasks: allSubtasks
      });

      // Flatten subtasks for quick display in notification lists
      for (const sub of pendingSubtasks) {
        flatUncompletedSubtasks.push({
          subtaskId: sub._id,
          title: sub.title,
          isCompleted: sub.isCompleted,
          taskId: task._id,
          taskTitle: task.title,
          taskPriority: task.priority,
          taskStatus: task.status,
          taskDeadline: task.deadline,
          isOverdue: isTaskOverdue,
          daysRemaining
        });
      }
    }

    // Global summary counts for this user (excluding DELETED)
    const [totalUncompletedTasks, totalOverdueTasks, allUserTasksWithSubs] = await Promise.all([
      Task.countDocuments({ userId, status: { $nin: ['DONE', 'DELETED'] } }),
      Task.countDocuments({ userId, status: { $nin: ['DONE', 'DELETED'] }, deadline: { $ne: null, $lt: now } }),
      Task.find({ userId, status: { $ne: 'DELETED' }, 'subtasks.isCompleted': false }).select('subtasks')
    ]);

    let totalUncompletedSubtasks = 0;
    allUserTasksWithSubs.forEach(t => {
      totalUncompletedSubtasks += (t.subtasks || []).filter(s => !s.isCompleted).length;
    });

    // Optional notification generation in DB
    const createdNotifications = [];
    if (req.query.createNotification === 'true') {
      const startOfToday = new Date();
      startOfToday.setHours(0, 0, 0, 0);
      const endOfToday = new Date();
      endOfToday.setHours(23, 59, 59, 999);

      for (const t of tasks) {
        if (t.status !== 'DONE' && t.status !== 'DELETED') {
          const isTaskOverdue = t.deadline && new Date(t.deadline) < now;
          const type = isTaskOverdue ? 'OVERDUE' : 'GENERAL';
          const notifTitle = isTaskOverdue ? '⚠️ Cảnh báo: Công việc quá hạn' : '📋 Nhắc nhở: Công việc chưa hoàn thành';
          const notifMsg = isTaskOverdue
            ? `Công việc "${t.title}" đã quá hạn vào ngày ${new Date(t.deadline).toLocaleDateString('vi-VN')}.`
            : `Công việc "${t.title}" vẫn chưa hoàn thành. Hãy chú ý hoàn thành sớm nhé!`;

          const existing = await Notification.findOne({
            userId,
            taskId: t._id,
            createdAt: { $gte: startOfToday, $lte: endOfToday }
          });

          if (!existing) {
            const notif = new Notification({
              userId,
              taskId: t._id,
              title: notifTitle,
              message: notifMsg,
              type,
              isRead: false
            });
            await notif.save();
            createdNotifications.push(notif);
            emitToUser(userId, 'notification:new', notif);
          }
        }
      }

      if (createdNotifications.length > 0) {
        await clearUserCache('notifications', userId);
        await emitUnreadCount(userId);
      }
    }

    const responseData = {
      summary: {
        totalUncompletedTasks,
        totalUncompletedSubtasks,
        totalOverdueTasks,
        totalTasksWithPendingSubtasks: allUserTasksWithSubs.length
      },
      tasks: formattedTasks,
      uncompletedSubtasks: flatUncompletedSubtasks
    };

    if (req.query.createNotification === 'true') {
      responseData.notifications = createdNotifications;
    }

    return res.status(200).json({
      success: true,
      data: responseData,
      pagination: {
        total,
        page,
        limit: limit > 0 ? limit : total,
        pages: limit > 0 ? Math.ceil(total / limit) : 1
      }
    });

  } catch (error) {
    console.error('Get uncompleted tasks notifications error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while fetching uncompleted tasks.',
      error: error.message
    });
  }
};

// DELETE /notifications/:id (Soft delete a notification)
exports.deleteNotification = async (req, res) => {
  try {
    const { id } = req.params;

    const notification = await Notification.findOne({ _id: id, userId: req.user._id });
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

    const notification = await Notification.findOne({ _id: id, userId: req.user._id });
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
