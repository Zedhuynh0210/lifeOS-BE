const mongoose = require('mongoose');
const Task = require('../models/Task');
const Meeting = require('../models/Meeting');
const Notification = require('../models/Notification');
const { getCache, setCache, clearUserCache, buildListKey } = require('../utils/cache');
const { emitToUser, emitToUsers, emitUnreadCount, emitTaskDeadlines, checkAndEmitTaskDeadlines } = require('../utils/socket');
const { analyzeMeetingTaskWithAI } = require('../utils/aiService');

const triggerRealtimeDeadlineSync = (userId) => {
  checkAndEmitTaskDeadlines(userId).catch((err) => {
    console.error('[Task]: Realtime deadline sync error:', err.message);
  });
};

const DATE_ONLY_REGEX = /^\d{4}-\d{2}-\d{2}$/;

const parseVietnamDayStart = (input) => {
  if (typeof input === 'string' && DATE_ONLY_REGEX.test(input.trim())) {
    return new Date(`${input.trim()}T00:00:00.000+07:00`);
  }
  return new Date(input);
};

const parseVietnamDayEnd = (input) => {
  if (typeof input === 'string' && DATE_ONLY_REGEX.test(input.trim())) {
    return new Date(`${input.trim()}T23:59:59.999+07:00`);
  }
  return new Date(input);
};

// Create a new task
exports.createTask = async (req, res) => {
  try {
    const { title, description, priority, deadline, tag, tags, subtasks } = req.body;

    // Validate title (required)
    if (!title || title.trim() === '') {
      return res.status(400).json({
        success: false,
        message: 'Title is required.'
      });
    }

    // Normalize and validate priority (LOW, MEDIUM, HIGH)
    let normalizedPriority = 'MEDIUM';
    if (priority) {
      normalizedPriority = priority.toUpperCase();
      if (!['LOW', 'MEDIUM', 'HIGH'].includes(normalizedPriority)) {
        return res.status(400).json({
          success: false,
          message: 'Priority must be LOW, MEDIUM, or HIGH.'
        });
      }
    }

    // Support both 'tag' (single/array) and 'tags' (array) inputs to be flexible
    let finalTags = [];
    if (tags && Array.isArray(tags)) {
      finalTags = tags;
    } else if (tag) {
      finalTags = Array.isArray(tag) ? tag : [tag];
    }

    // Process and validate subtasks if provided
    let finalSubtasks = [];
    if (subtasks) {
      if (!Array.isArray(subtasks)) {
        return res.status(400).json({
          success: false,
          message: 'Subtasks must be an array of objects.'
        });
      }
      for (const item of subtasks) {
        if (!item.title || typeof item.title !== 'string' || item.title.trim() === '') {
          return res.status(400).json({
            success: false,
            message: 'Each subtask must have a valid non-empty title.'
          });
        }
        finalSubtasks.push({
          title: item.title.trim(),
          isCompleted: !!item.isCompleted
        });
      }
    }

    // Validate deadline (must be today or in the future)
    let parsedDeadline = null;
    if (deadline) {
      const deadlineDate = new Date(deadline);
      if (isNaN(deadlineDate.getTime())) {
        return res.status(400).json({
          success: false,
          message: 'Invalid deadline date format.'
        });
      }

      const startOfToday = new Date();
      startOfToday.setHours(0, 0, 0, 0);

      if (deadlineDate < startOfToday) {
        return res.status(400).json({
          success: false,
          message: 'Deadline must be today or a future date.'
        });
      }
      parsedDeadline = deadlineDate;
    }

    // Build task data
    const taskData = {
      title: title.trim(),
      description: description || '',
      priority: normalizedPriority,
      deadline: parsedDeadline,
      tags: finalTags,
      subtasks: finalSubtasks,
      userId: req.user._id,
      status: 'TODO',
      completedAt: null
    };

    const task = new Task(taskData);
    await task.save();
    await clearUserCache('tasks', req.user._id);
    if (task.deadline) {
      triggerRealtimeDeadlineSync(req.user._id);
    }

    return res.status(201).json({
      success: true,
      message: 'Task created successfully.',
      data: task
    });

  } catch (error) {
    console.error('Create task error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while creating task.',
      error: error.message
    });
  }
};

// Update an existing task
exports.updateTask = async (req, res) => {
  try {
    const { id } = req.params;
    const { title, description, priority, deadline, tag, tags, subtasks } = req.body;

    // Fetch task and ensure it belongs to authenticated user
    const task = await Task.findOne({ _id: id, userId: req.user._id, status: { $ne: 'PURGED' } });
    if (!task) {
      return res.status(404).json({
        success: false,
        message: 'Task not found.'
      });
    }

    if (task.status === 'DELETED') {
      return res.status(400).json({
        success: false,
        message: 'Cannot update a soft-deleted task. Restore it first.'
      });
    }

    // Update title if provided
    if (title !== undefined) {
      if (title.trim() === '') {
        return res.status(400).json({
          success: false,
          message: 'Title cannot be empty.'
        });
      }
      task.title = title.trim();
    }

    // Update description if provided
    if (description !== undefined) {
      task.description = description;
    }

    // Update priority if provided
    if (priority !== undefined) {
      const normalizedPriority = priority.toUpperCase();
      if (!['LOW', 'MEDIUM', 'HIGH'].includes(normalizedPriority)) {
        return res.status(400).json({
          success: false,
          message: 'Priority must be LOW, MEDIUM, or HIGH.'
        });
      }
      task.priority = normalizedPriority;
    }

    // Update tags/tag if provided
    if (tags !== undefined || tag !== undefined) {
      let finalTags = [];
      if (tags && Array.isArray(tags)) {
        finalTags = tags;
      } else if (tag) {
        finalTags = Array.isArray(tag) ? tag : [tag];
      }
      task.tags = finalTags;
    }

    // Update deadline if provided
    if (deadline !== undefined) {
      if (deadline === null || deadline === '') {
        task.deadline = null;
      } else {
        const deadlineDate = new Date(deadline);
        if (isNaN(deadlineDate.getTime())) {
          return res.status(400).json({
            success: false,
            message: 'Invalid deadline date format.'
          });
        }

        const startOfToday = new Date();
        startOfToday.setHours(0, 0, 0, 0);

        if (deadlineDate < startOfToday) {
          return res.status(400).json({
            success: false,
            message: 'Deadline must be today or a future date.'
          });
        }
        task.deadline = deadlineDate;
      }
    }

    // Update subtasks if provided
    if (subtasks !== undefined) {
      if (!Array.isArray(subtasks)) {
        return res.status(400).json({
          success: false,
          message: 'Subtasks must be an array of objects.'
        });
      }
      const finalSubtasks = [];
      for (const item of subtasks) {
        if (!item.title || typeof item.title !== 'string' || item.title.trim() === '') {
          return res.status(400).json({
            success: false,
            message: 'Each subtask must have a valid non-empty title.'
          });
        }
        const subtaskObj = {
          title: item.title.trim(),
          isCompleted: !!item.isCompleted
        };
        if (item._id) {
          subtaskObj._id = item._id;
        }
        finalSubtasks.push(subtaskObj);
      }
      task.subtasks = finalSubtasks;
    }

    await task.save();
    await clearUserCache('tasks', req.user._id);
    if (deadline !== undefined || task.deadline) {
      triggerRealtimeDeadlineSync(req.user._id);
    }

    return res.status(200).json({
      success: true,
      message: 'Task updated successfully.',
      data: task
    });

  } catch (error) {
    console.error('Update task error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while updating task.',
      error: error.message
    });
  }
};

// Update task status
exports.updateTaskStatus = async (req, res) => {
  try {
    const { id } = req.params;
    const { status } = req.body;

    if (!status) {
      return res.status(400).json({
        success: false,
        message: 'Status is required.'
      });
    }

    const normalizedStatus = status.toUpperCase();
    if (!['TODO', 'IN_PROGRESS', 'IN_REVIEW', 'DONE'].includes(normalizedStatus)) {
      return res.status(400).json({
        success: false,
        message: 'Status must be TODO, IN_PROGRESS, IN_REVIEW, or DONE.'
      });
    }

    // Fetch task and ensure it belongs to authenticated user
    const task = await Task.findOne({ _id: id, userId: req.user._id, status: { $ne: 'PURGED' } });
    if (!task) {
      return res.status(404).json({
        success: false,
        message: 'Task not found.'
      });
    }

    if (task.status === 'DELETED') {
      return res.status(400).json({
        success: false,
        message: 'Cannot update status of a soft-deleted task. Restore it first.'
      });
    }

    task.status = normalizedStatus;
    task.deletedAt = null;
    task.completedAt = normalizedStatus === 'DONE' ? new Date() : null;

    await task.save();
    await clearUserCache('tasks', req.user._id);
    if (task.deadline) {
      triggerRealtimeDeadlineSync(req.user._id);
    }

    return res.status(200).json({
      success: true,
      message: 'Task status updated successfully.',
      data: task
    });

  } catch (error) {
    console.error('Update task status error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while updating task status.',
      error: error.message
    });
  }
};

// Get task analytics/dashboard data
exports.getTaskAnalytics = async (req, res) => {
  try {
    const userId = req.user._id;
    const cacheKey = `tasks:${userId}:analytics`;
    const cached = await getCache(cacheKey);
    if (cached) {
      return res.status(200).json(cached);
    }

    const tasks = await Task.find({ userId, status: { $nin: ['DELETED', 'PURGED'] } });

    let todoCount = 0;
    let inProgressCount = 0;
    let inReviewCount = 0;
    let completedCount = 0;

    tasks.forEach(task => {
      if (task.status === 'TODO') todoCount++;
      else if (task.status === 'IN_PROGRESS') inProgressCount++;
      else if (task.status === 'IN_REVIEW') inReviewCount++;
      else if (task.status === 'DONE') completedCount++;
    });

    const totalTasks = tasks.length;
    const completionRate = totalTasks > 0 ? Math.round((completedCount / totalTasks) * 100) : 0;
    const completionRateDisplay = `${completionRate}%`;

    const responseData = {
      success: true,
      data: {
        totalTasks,
        todoCount,
        inProgressCount,
        inReviewCount,
        completedCount,
        completionRate,
        completionRateDisplay
      }
    };
    await setCache(cacheKey, responseData, 60);

    return res.status(200).json(responseData);

  } catch (error) {
    console.error('Get task analytics error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while fetching task analytics.',
      error: error.message
    });
  }
};

// Get all tasks for the logged in user with optional filters, search, sorting and pagination
exports.getTasks = async (req, res) => {
  try {
    const userId = req.user._id;
    const cacheKey = buildListKey('tasks', userId, req.query);
    const cached = await getCache(cacheKey);
    if (cached) {
      return res.status(200).json(cached);
    }

    const filter = { userId };

    // Filter by status
    if (req.query.status) {
      const statuses = req.query.status
        .split(',')
        .map(s => s.trim().toUpperCase())
        .filter(s => s !== 'PURGED');
      filter.status = statuses.length > 0 ? { $in: statuses } : '__NONE__';
    } else {
      filter.status = { $nin: ['DELETED', 'PURGED'] };
    }

    // Filter by priority
    if (req.query.priority) {
      const priorities = req.query.priority.split(',').map(p => p.trim().toUpperCase());
      filter.priority = { $in: priorities };
    }

    // Filter by tags (matches any of the tags in query)
    if (req.query.tags) {
      const tagsArray = req.query.tags.split(',').map(t => t.trim());
      filter.tags = { $in: tagsArray };
    }

    // Filter by task source: all | personal | meeting, or specific meetingId
    if (req.query.meetingId) {
      filter.meetingId = req.query.meetingId;
    } else if (req.query.source) {
      const source = String(req.query.source).toLowerCase();
      if (source === 'personal') {
        filter.meetingId = null;
      } else if (source === 'meeting') {
        filter.meetingId = { $ne: null };
      }
    }

    // Filter by date: defaults to createdAt (Vietnam timezone); pass ?dateField=deadline to filter by deadline instead
    const targetDateField = req.query.dateField === 'deadline' ? 'deadline' : 'createdAt';
    if (req.query.noDeadline === 'true') {
      filter.deadline = null;
    } else if (req.query.date) {
      const startOfDay = parseVietnamDayStart(req.query.date);
      const endOfDay = parseVietnamDayEnd(req.query.date);
      if (isNaN(startOfDay.getTime()) || isNaN(endOfDay.getTime())) {
        return res.status(400).json({
          success: false,
          message: 'Invalid date format. Use YYYY-MM-DD.'
        });
      }
      filter[targetDateField] = { $gte: startOfDay, $lte: endOfDay };
    } else if (req.query.startDate || req.query.endDate) {
      filter[targetDateField] = {};
      if (req.query.startDate) {
        const start = parseVietnamDayStart(req.query.startDate);
        if (isNaN(start.getTime())) {
          return res.status(400).json({
            success: false,
            message: 'Invalid startDate format. Use YYYY-MM-DD.'
          });
        }
        filter[targetDateField].$gte = start;
      }
      if (req.query.endDate) {
        const end = parseVietnamDayEnd(req.query.endDate);
        if (isNaN(end.getTime())) {
          return res.status(400).json({
            success: false,
            message: 'Invalid endDate format. Use YYYY-MM-DD.'
          });
        }
        filter[targetDateField].$lte = end;
      }
    }

    // Search query in title or description
    if (req.query.search) {
      const searchRegex = new RegExp(req.query.search, 'i');
      filter.$or = [
        { title: searchRegex },
        { description: searchRegex }
      ];
    }

    // Sorting
    let sortField = 'createdAt';
    let sortOrder = -1; // Descending by default
    if (req.query.sortBy) {
      sortField = req.query.sortBy;
    }
    if (req.query.order) {
      sortOrder = req.query.order.toLowerCase() === 'asc' ? 1 : -1;
    }
    const sortOption = { [sortField]: sortOrder };

    // Pagination
    const page = parseInt(req.query.page, 10) || 1;
    const limit = parseInt(req.query.limit, 10) || 10;
    const skip = (page - 1) * limit;

    const total = await Task.countDocuments(filter);
    const tasks = await Task.find(filter)
      .sort(sortOption)
      .skip(skip)
      .limit(limit)
      .populate('meetingId', '_id title status')
      .populate('assignedBy', '_id name avatar');

    const responseData = {
      success: true,
      data: tasks,
      pagination: {
        total,
        page,
        limit,
        pages: Math.ceil(total / limit)
      }
    };
    await setCache(cacheKey, responseData, 60);

    return res.status(200).json(responseData);

  } catch (error) {
    console.error('Get tasks error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while fetching tasks.',
      error: error.message
    });
  }
};

// Get a single task by ID
exports.getTaskById = async (req, res) => {
  try {
    const { id } = req.params;
    const userId = req.user._id;
    const cacheKey = `tasks:${userId}:item:${id}`;
    const cached = await getCache(cacheKey);
    if (cached) {
      return res.status(200).json(cached);
    }

    const task = await Task.findOne({ _id: id, userId, status: { $ne: 'PURGED' } })
      .populate('meetingId', '_id title status')
      .populate('assignedBy', '_id name avatar');

    if (!task) {
      return res.status(404).json({
        success: false,
        message: 'Task not found.'
      });
    }

    const responseData = {
      success: true,
      data: task
    };
    await setCache(cacheKey, responseData, 60);

    return res.status(200).json(responseData);

  } catch (error) {
    console.error('Get task by ID error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while fetching task.',
      error: error.message
    });
  }
};

// Check for overdue or approaching tasks (used to fetch status for Dashboard, without sending email notifications)
exports.checkDeadlines = async (req, res) => {
  try {
    const now = new Date();
    const twoDaysLater = new Date();
    twoDaysLater.setDate(now.getDate() + 2);

    const tasks = await Task.find({
      userId: req.user._id,
      status: { $nin: ['DONE', 'DELETED', 'PURGED'] },
      deadline: { $ne: null }
    });

    const overdue = [];
    const approaching = [];

    tasks.forEach(task => {
      if (task.deadline < now) {
        overdue.push(task);
      } else if (task.deadline <= twoDaysLater) {
        approaching.push(task);
      }
    });

    // Create database notifications for these tasks if they do not exist today
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);

    const endOfToday = new Date();
    endOfToday.setHours(23, 59, 59, 999);

    let hasNewNotification = false;

    const createNotificationToday = async (task, type, title, message) => {
      const existing = await Notification.findOne({
        userId: req.user._id,
        taskId: task._id,
        type: type,
        createdAt: { $gte: startOfToday, $lte: endOfToday }
      });

      if (!existing) {
        const notification = new Notification({
          userId: req.user._id,
          taskId: task._id,
          type: type,
          title: title,
          message: message,
          isRead: false
        });
        await notification.save();
        hasNewNotification = true;
        emitToUser(req.user._id, 'notification:new', notification);
        console.log(`[API]: Created DB notification for task "${task.title}" (${type}) for user ${req.user.email}`);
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
      await clearUserCache('notifications', req.user._id);
      await emitUnreadCount(req.user._id);
    }

    emitTaskDeadlines(req.user._id, { overdue, approaching });

    return res.status(200).json({
      success: true,
      data: {
        overdue,
        approaching
      }
    });

  } catch (error) {
    console.error('Check deadlines error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while checking deadlines.',
      error: error.message
    });
  }
};

// Soft delete an existing task
exports.deleteTask = async (req, res) => {
  try {
    const { id } = req.params;

    const task = await Task.findOne({ _id: id, userId: req.user._id, status: { $ne: 'PURGED' } });

    if (!task) {
      return res.status(404).json({
        success: false,
        message: 'Task not found.'
      });
    }

    if (task.status === 'DELETED') {
      return res.status(400).json({
        success: false,
        message: 'Task is already soft-deleted.'
      });
    }

    task.status = 'DELETED';
    task.deletedAt = new Date();
    await task.save();
    await clearUserCache('tasks', req.user._id);
    if (task.deadline) {
      triggerRealtimeDeadlineSync(req.user._id);
    }

    return res.status(200).json({
      success: true,
      message: 'Task soft deleted successfully.',
      data: task
    });

  } catch (error) {
    console.error('Delete task error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while deleting task.',
      error: error.message
    });
  }
};

// Restore a soft-deleted task
exports.restoreTask = async (req, res) => {
  try {
    const { id } = req.params;

    const task = await Task.findOne({ _id: id, userId: req.user._id, status: { $ne: 'PURGED' } });

    if (!task) {
      return res.status(404).json({
        success: false,
        message: 'Task not found.'
      });
    }

    if (task.status !== 'DELETED') {
      return res.status(400).json({
        success: false,
        message: 'Only soft-deleted tasks can be restored.'
      });
    }

    task.status = 'TODO';
    task.deletedAt = null;
    await task.save();
    await clearUserCache('tasks', req.user._id);
    if (task.deadline) {
      triggerRealtimeDeadlineSync(req.user._id);
    }

    return res.status(200).json({
      success: true,
      message: 'Task restored successfully.',
      data: task
    });

  } catch (error) {
    console.error('Restore task error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while restoring task.',
      error: error.message
    });
  }
};

// DELETE /tasks/:id/purge (Hide soft-deleted task permanently from user view while keeping DB record)
exports.purgeTask = async (req, res) => {
  try {
    const { id } = req.params;

    const task = await Task.findOne({ _id: id, userId: req.user._id, status: { $ne: 'PURGED' } });
    if (!task) {
      return res.status(404).json({
        success: false,
        message: 'Task not found.'
      });
    }

    if (task.status !== 'DELETED') {
      return res.status(400).json({
        success: false,
        message: 'Task must be soft-deleted before it can be purged.'
      });
    }

    task.status = 'PURGED';
    task.purgedAt = new Date();
    await task.save();
    await clearUserCache('tasks', req.user._id);
    if (task.deadline) {
      triggerRealtimeDeadlineSync(req.user._id);
    }

    return res.status(200).json({
      success: true,
      message: 'Task permanently removed from your view.'
    });

  } catch (error) {
    console.error('Purge task error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while purging task.',
      error: error.message
    });
  }
};

// Add a subtask to a task
exports.addSubtask = async (req, res) => {
  try {
    const { id } = req.params;
    const { title, isCompleted } = req.body;

    if (!title || typeof title !== 'string' || title.trim() === '') {
      return res.status(400).json({
        success: false,
        message: 'Subtask title is required and must be a valid non-empty string.'
      });
    }

    const task = await Task.findOne({ _id: id, userId: req.user._id, status: { $ne: 'PURGED' } });
    if (!task) {
      return res.status(404).json({
        success: false,
        message: 'Task not found.'
      });
    }

    task.subtasks.push({
      title: title.trim(),
      isCompleted: !!isCompleted
    });

    await task.save();
    await clearUserCache('tasks', req.user._id);

    const newSubtask = task.subtasks[task.subtasks.length - 1];

    return res.status(201).json({
      success: true,
      message: 'Subtask added successfully.',
      data: task,
      subtask: newSubtask
    });
  } catch (error) {
    console.error('Add subtask error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while adding subtask.',
      error: error.message
    });
  }
};

// Update a single subtask
exports.updateSubtask = async (req, res) => {
  try {
    const { id, subtaskId } = req.params;
    const { title, isCompleted } = req.body;

    const task = await Task.findOne({ _id: id, userId: req.user._id, status: { $ne: 'PURGED' } });
    if (!task) {
      return res.status(404).json({
        success: false,
        message: 'Task not found.'
      });
    }

    const subtask = task.subtasks.id(subtaskId);
    if (!subtask) {
      return res.status(404).json({
        success: false,
        message: 'Subtask not found.'
      });
    }

    if (title !== undefined) {
      if (typeof title !== 'string' || title.trim() === '') {
        return res.status(400).json({
          success: false,
          message: 'Subtask title must be a valid non-empty string.'
        });
      }
      subtask.title = title.trim();
    }

    if (isCompleted !== undefined) {
      subtask.isCompleted = !!isCompleted;
    }

    await task.save();
    await clearUserCache('tasks', req.user._id);

    return res.status(200).json({
      success: true,
      message: 'Subtask updated successfully.',
      data: task
    });
  } catch (error) {
    console.error('Update subtask error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while updating subtask.',
      error: error.message
    });
  }
};

// Delete a subtask
exports.deleteSubtask = async (req, res) => {
  try {
    const { id, subtaskId } = req.params;

    const task = await Task.findOne({ _id: id, userId: req.user._id, status: { $ne: 'PURGED' } });
    if (!task) {
      return res.status(404).json({
        success: false,
        message: 'Task not found.'
      });
    }

    const subtask = task.subtasks.id(subtaskId);
    if (!subtask) {
      return res.status(404).json({
        success: false,
        message: 'Subtask not found.'
      });
    }

    task.subtasks.pull(subtaskId);
    await task.save();
    await clearUserCache('tasks', req.user._id);

    return res.status(200).json({
      success: true,
      message: 'Subtask deleted successfully.',
      data: task
    });
  } catch (error) {
    console.error('Delete subtask error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while deleting subtask.',
      error: error.message
    });
  }
};

// GET /tasks/dashboard
exports.getTasksDashboard = async (req, res) => {
  try {
    const userId = req.user._id;
    const cacheKey = `tasks:${userId}:dashboard`;
    const cached = await getCache(cacheKey);
    if (cached) {
      return res.status(200).json(cached);
    }

    const now = new Date();

    // 1. Get all user tasks (excluding soft-deleted)
    const tasks = await Task.find({ userId, status: { $nin: ['DELETED', 'PURGED'] } });

    let todoCount = 0;
    let inProgressCount = 0;
    let inReviewCount = 0;
    let completedCount = 0;
    let overdueCount = 0;

    let highPriorityCount = 0;
    let mediumPriorityCount = 0;
    let lowPriorityCount = 0;

    tasks.forEach(task => {
      // Status counting
      if (task.status === 'TODO') {
        todoCount++;
        if (task.deadline && task.deadline < now) {
          overdueCount++;
        }
      } else if (task.status === 'IN_PROGRESS') {
        inProgressCount++;
        if (task.deadline && task.deadline < now) {
          overdueCount++;
        }
      } else if (task.status === 'IN_REVIEW') {
        inReviewCount++;
        if (task.deadline && task.deadline < now) {
          overdueCount++;
        }
      } else if (task.status === 'DONE') {
        completedCount++;
      }

      // Priority counting
      if (task.priority === 'HIGH') highPriorityCount++;
      else if (task.priority === 'MEDIUM') mediumPriorityCount++;
      else if (task.priority === 'LOW') lowPriorityCount++;
    });

    const totalTasks = tasks.length;
    const completionRate = totalTasks > 0 ? Math.round((completedCount / totalTasks) * 100) : 0;

    // 2. Fetch 5 upcoming tasks (not DONE, not DELETED, deadline >= now, sorted by deadline ascending)
    const upcomingTasks = await Task.find({
      userId,
      status: { $nin: ['DONE', 'DELETED', 'PURGED'] },
      deadline: { $gte: now }
    })
      .sort({ deadline: 1 })
      .limit(5);

    // 3. Fetch 5 recent tasks (DONE or deadline < now, excluding soft-deleted, sorted by most recently updated)
    const recentTasks = await Task.find({
      userId,
      status: { $nin: ['DELETED', 'PURGED'] },
      $or: [
        { status: 'DONE' },
        { deadline: { $ne: null, $lt: now } }
      ]
    })
      .sort({ updatedAt: -1 })
      .limit(5);

    // 4. Calculate task completions in the last 7 days
    const weeklyCompletions = [];
    const weekdaysVN = ['Thứ Hai', 'Thứ Ba', 'Thứ Tư', 'Thứ Năm', 'Thứ Sáu', 'Thứ Bảy', 'Chủ Nhật'];
    
    // Find the Monday of this week
    const getMonday = (date) => {
      const d = new Date(date);
      const day = d.getDay();
      const diff = d.getDate() - day + (day === 0 ? -6 : 1);
      const monday = new Date(d.setDate(diff));
      monday.setHours(0, 0, 0, 0);
      return monday;
    };
    
    const monday = getMonday(now);

    for (let i = 0; i < 7; i++) {
      const dayDate = new Date(monday);
      dayDate.setDate(monday.getDate() + i);
      
      const startOfDay = new Date(dayDate);
      startOfDay.setHours(0, 0, 0, 0);
      const endOfDay = new Date(dayDate);
      endOfDay.setHours(23, 59, 59, 999);

      const logsCount = await Task.countDocuments({
        userId,
        status: 'DONE',
        completedAt: { $gte: startOfDay, $lte: endOfDay }
      });

      const year = dayDate.getFullYear();
      const month = String(dayDate.getMonth() + 1).padStart(2, '0');
      const day = String(dayDate.getDate()).padStart(2, '0');
      const formattedDate = `${year}-${month}-${day}`;

      weeklyCompletions.push({
        date: formattedDate,
        dayName: weekdaysVN[i],
        completedCount: logsCount
      });
    }

    const responseData = {
      success: true,
      data: {
        totalTasksCount: totalTasks,
        completionRate,
        statusCounts: {
          todo: todoCount,
          inProgress: inProgressCount,
          inReview: inReviewCount,
          completed: completedCount,
          overdue: overdueCount
        },
        priorityCounts: {
          high: highPriorityCount,
          medium: mediumPriorityCount,
          low: lowPriorityCount
        },
        upcomingTasks: upcomingTasks.map(t => ({
          id: t._id,
          title: t.title,
          priority: t.priority,
          status: t.status,
          deadline: t.deadline
        })),
        recentTasks: recentTasks.map(t => ({
          id: t._id,
          title: t.title,
          priority: t.priority,
          status: t.status,
          deadline: t.deadline,
          updatedAt: t.updatedAt
        })),
        weeklyCompletions
      }
    };
    await setCache(cacheKey, responseData, 60);

    return res.status(200).json(responseData);

  } catch (error) {
    console.error('Get tasks dashboard error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while fetching tasks dashboard.',
      error: error.message
    });
  }
};

// POST /tasks/:id/analyze (Any PRO user — analyze their own personal or meeting task with AI)
exports.analyzeTask = async (req, res) => {
  try {
    const { id } = req.params;
    const myId = req.user._id;
    const applyToTask = req.body?.applyToTask !== false;
    const replaceSubtasks = req.body?.replaceSubtasks !== false;
    const language = req.body?.language || 'vi';

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: 'Invalid task ID.' });
    }

    const task = await Task.findOne({
      _id: id,
      userId: myId,
      status: { $nin: ['DELETED', 'PURGED'] }
    });

    if (!task) {
      return res.status(404).json({
        success: false,
        message: 'Task not found.'
      });
    }

    let meetingDoc = null;
    if (task.meetingId) {
      meetingDoc = await Meeting.findById(task.meetingId).select('title agenda participants');
    }

    if (!task.rawRequirement) {
      task.rawRequirement = (task.description && task.description.trim()) || task.title;
    }

    const analysis = await analyzeMeetingTaskWithAI({
      meetingTitle: meetingDoc?.title || '',
      meetingAgenda: meetingDoc?.agenda || '',
      taskTitle: task.title,
      rawRequirement: task.rawRequirement,
      assigneeName: req.user.name || '',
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
    await clearUserCache('tasks', myId);

    const populatedTask = await Task.findById(task._id)
      .populate('userId', '_id name email avatar')
      .populate('assignedBy', '_id name avatar')
      .populate('meetingId', '_id title status');

    if (meetingDoc) {
      const participantIds = (meetingDoc.participants || []).map((p) => String(p.userId));
      emitToUsers(participantIds, 'meeting:task_analyzed', {
        meetingId: String(meetingDoc._id),
        task: populatedTask
      });
      emitToUsers(participantIds, 'meeting:task_updated', {
        meetingId: String(meetingDoc._id),
        task: populatedTask
      });
    }

    return res.status(200).json({
      success: true,
      message: 'Task analyzed by AI successfully.',
      data: populatedTask
    });
  } catch (error) {
    console.error('Analyze task error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while analyzing task.',
      error: error.message
    });
  }
};


