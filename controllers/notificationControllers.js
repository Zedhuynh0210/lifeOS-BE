const Notification = require('../models/Notification');
const Habit = require('../models/Habit');
const HabitLog = require('../models/HabitLog');

// Retrieve all notifications for the authenticated user
exports.getNotifications = async (req, res) => {
  try {
    const page = parseInt(req.query.page, 10) || 1;
    const limit = parseInt(req.query.limit, 10) || 20;
    const skip = (page - 1) * limit;

    const filter = { userId: req.user._id };

    // Optional filtering by read status
    if (req.query.isRead !== undefined) {
      filter.isRead = req.query.isRead === 'true';
    }

    const total = await Notification.countDocuments(filter);
    const notifications = await Notification.find(filter)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit);

    return res.status(200).json({
      success: true,
      data: notifications,
      pagination: {
        total,
        page,
        limit,
        pages: Math.ceil(total / limit)
      }
    });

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

// Mark all unread notifications of the user as read
exports.markAllAsRead = async (req, res) => {
  try {
    const result = await Notification.updateMany(
      { userId: req.user._id, isRead: false },
      { isRead: true }
    );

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

    // Find all active daily habits for this user
    const dailyHabits = await Habit.find({
      userId: req.user._id,
      isActive: true,
      frequency: 'DAILY'
    });

    const uncompletedHabits = [];
    const createdNotifications = [];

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
        }

        createdNotifications.push(notification);
      }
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
