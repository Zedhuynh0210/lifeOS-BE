const Habit = require('../models/Habit');
const HabitLog = require('../models/HabitLog');
const fs = require('fs');
const path = require('path');
const { cloudinary, isCloudinaryConfigured } = require('../config/cloudinary');
const { getCache, setCache, clearUserCache, buildListKey } = require('../utils/cache');

// Create a new habit
exports.createHabit = async (req, res) => {
  try {
    const { name, description, color, frequency, targetCount } = req.body;

    // Validate name (required)
    if (!name || name.trim() === '') {
      // Cleanup uploaded file if exists
      if (req.file && fs.existsSync(req.file.path)) {
        fs.unlinkSync(req.file.path);
      }
      return res.status(400).json({
        success: false,
        message: 'Habit name is required.'
      });
    }

    // Validate that icon file was uploaded (required)
    if (!req.file) {
      return res.status(400).json({
        success: false,
        message: 'Icon image file is required.'
      });
    }

    // Normalize and validate frequency (DAILY, WEEKLY)
    let normalizedFrequency = 'DAILY';
    if (frequency) {
      normalizedFrequency = frequency.toUpperCase();
      if (!['DAILY', 'WEEKLY'].includes(normalizedFrequency)) {
        if (req.file && fs.existsSync(req.file.path)) {
          fs.unlinkSync(req.file.path);
        }
        return res.status(400).json({
          success: false,
          message: 'Frequency must be DAILY or WEEKLY.'
        });
      }
    }

    // Validate targetCount (must be a positive integer)
    let parsedTargetCount = 1;
    if (targetCount !== undefined) {
      const parsed = parseInt(targetCount, 10);
      if (isNaN(parsed) || parsed <= 0) {
        if (req.file && fs.existsSync(req.file.path)) {
          fs.unlinkSync(req.file.path);
        }
        return res.status(400).json({
          success: false,
          message: 'Target count must be a positive integer greater than zero.'
        });
      }
      parsedTargetCount = parsed;
    }

    // Process icon file upload
    let iconUrl = '';
    if (isCloudinaryConfigured) {
      try {
        const uploadResult = await cloudinary.uploader.upload(req.file.path, {
          folder: 'lifeos/icons',
          resource_type: 'image'
        });
        iconUrl = uploadResult.secure_url;
        // Delete temporary local file
        if (fs.existsSync(req.file.path)) {
          fs.unlinkSync(req.file.path);
        }
      } catch (uploadError) {
        console.error('Cloudinary upload error, falling back to local storage:', uploadError);
        iconUrl = `/uploads/icons/${req.file.filename}`;
      }
    } else {
      iconUrl = `/uploads/icons/${req.file.filename}`;
    }

    // Build habit data
    const habitData = {
      userId: req.user._id,
      name: name.trim(),
      description: description || '',
      icon: iconUrl,
      color: color || '',
      frequency: normalizedFrequency,
      targetCount: parsedTargetCount,
      currentStreak: 0,
      longestStreak: 0,
      isActive: true
    };

    const habit = new Habit(habitData);
    await habit.save();
    await clearUserCache('habits', req.user._id);

    return res.status(201).json({
      success: true,
      message: 'Habit created successfully.',
      data: habit
    });

  } catch (error) {
    console.error('Create habit error:', error);
    // Cleanup upload file on server error
    if (req.file && fs.existsSync(req.file.path)) {
      fs.unlinkSync(req.file.path);
    }
    return res.status(500).json({
      success: false,
      message: 'Server error while creating habit.',
      error: error.message
    });
  }
};

// Get all habits for the logged in user with optional filters, search, sorting and pagination
exports.getHabits = async (req, res) => {
  try {
    const userId = req.user._id;
    const cacheKey = buildListKey('habits', userId, req.query);
    const cached = await getCache(cacheKey);
    if (cached) {
      return res.status(200).json(cached);
    }

    const filter = { userId };

    // Filter by isActive
    if (req.query.isActive !== undefined) {
      filter.isActive = req.query.isActive === 'true';
    }

    // Filter by status
    if (req.query.status) {
      filter.status = req.query.status.toUpperCase();
    } else {
      filter.status = { $ne: 'DELETED' };
    }

    // Filter by frequency
    if (req.query.frequency) {
      const frequencies = req.query.frequency.split(',').map(f => f.trim().toUpperCase());
      filter.frequency = { $in: frequencies };
    }

    // Search query in name or description
    if (req.query.search) {
      const searchRegex = new RegExp(req.query.search, 'i');
      filter.$or = [
        { name: searchRegex },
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

    const total = await Habit.countDocuments(filter);
    const habits = await Habit.find(filter)
      .sort(sortOption)
      .skip(skip)
      .limit(limit);

    const responseData = {
      success: true,
      data: habits,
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
    console.error('Get habits error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while fetching habits.',
      error: error.message
    });
  }
};

// Get a single habit by ID
exports.getHabitById = async (req, res) => {
  try {
    const { id } = req.params;
    const userId = req.user._id;
    const cacheKey = `habits:${userId}:item:${id}`;
    const cached = await getCache(cacheKey);
    if (cached) {
      return res.status(200).json(cached);
    }

    const habit = await Habit.findOne({ _id: id, userId });

    if (!habit) {
      return res.status(404).json({
        success: false,
        message: 'Habit not found.'
      });
    }

    const responseData = {
      success: true,
      data: habit
    };
    await setCache(cacheKey, responseData, 60);

    return res.status(200).json(responseData);

  } catch (error) {
    console.error('Get habit by ID error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while fetching habit.',
      error: error.message
    });
  }
};

// Update an existing habit
exports.updateHabit = async (req, res) => {
  try {
    const { id } = req.params;
    const { name, description, color, frequency, targetCount, currentStreak, longestStreak, isActive } = req.body;

    const habit = await Habit.findOne({ _id: id, userId: req.user._id });
    if (!habit) {
      if (req.file && fs.existsSync(req.file.path)) {
        fs.unlinkSync(req.file.path);
      }
      return res.status(404).json({
        success: false,
        message: 'Habit not found.'
      });
    }

    if (habit.status === 'DELETED') {
      if (req.file && fs.existsSync(req.file.path)) {
        fs.unlinkSync(req.file.path);
      }
      return res.status(400).json({
        success: false,
        message: 'Cannot update a soft-deleted habit.'
      });
    }

    // Validate name if provided
    if (name !== undefined) {
      if (name.trim() === '') {
        if (req.file && fs.existsSync(req.file.path)) {
          fs.unlinkSync(req.file.path);
        }
        return res.status(400).json({
          success: false,
          message: 'Habit name cannot be empty.'
        });
      }
      habit.name = name.trim();
    }

    // Update description if provided
    if (description !== undefined) {
      habit.description = description;
    }

    // Update color if provided
    if (color !== undefined) {
      habit.color = color;
    }

    // Update frequency if provided
    if (frequency !== undefined) {
      const normalizedFrequency = frequency.toUpperCase();
      if (!['DAILY', 'WEEKLY'].includes(normalizedFrequency)) {
        if (req.file && fs.existsSync(req.file.path)) {
          fs.unlinkSync(req.file.path);
        }
        return res.status(400).json({
          success: false,
          message: 'Frequency must be DAILY or WEEKLY.'
        });
      }
      habit.frequency = normalizedFrequency;
    }

    // Update targetCount if provided
    if (targetCount !== undefined) {
      const parsed = parseInt(targetCount, 10);
      if (isNaN(parsed) || parsed <= 0) {
        if (req.file && fs.existsSync(req.file.path)) {
          fs.unlinkSync(req.file.path);
        }
        return res.status(400).json({
          success: false,
          message: 'Target count must be a positive integer greater than zero.'
        });
      }
      habit.targetCount = parsed;
    }

    // Update currentStreak if provided
    if (currentStreak !== undefined) {
      const parsed = parseInt(currentStreak, 10);
      if (isNaN(parsed) || parsed < 0) {
        if (req.file && fs.existsSync(req.file.path)) {
          fs.unlinkSync(req.file.path);
        }
        return res.status(400).json({
          success: false,
          message: 'Current streak must be a non-negative integer.'
        });
      }
      habit.currentStreak = parsed;
    }

    // Update longestStreak if provided
    if (longestStreak !== undefined) {
      const parsed = parseInt(longestStreak, 10);
      if (isNaN(parsed) || parsed < 0) {
        if (req.file && fs.existsSync(req.file.path)) {
          fs.unlinkSync(req.file.path);
        }
        return res.status(400).json({
          success: false,
          message: 'Longest streak must be a non-negative integer.'
        });
      }
      habit.longestStreak = parsed;
    }

    // Update isActive if provided
    if (isActive !== undefined) {
      habit.isActive = isActive === 'true' || isActive === true;
    }

    // Handle icon file replacement if provided
    if (req.file) {
      const oldIconPath = habit.icon;
      let newIconUrl = '';

      if (isCloudinaryConfigured) {
        try {
          const uploadResult = await cloudinary.uploader.upload(req.file.path, {
            folder: 'lifeos/icons',
            resource_type: 'image'
          });
          newIconUrl = uploadResult.secure_url;
          if (fs.existsSync(req.file.path)) {
            fs.unlinkSync(req.file.path);
          }
        } catch (uploadError) {
          console.error('Cloudinary upload error, falling back to local storage:', uploadError);
          newIconUrl = `/uploads/icons/${req.file.filename}`;
        }
      } else {
        newIconUrl = `/uploads/icons/${req.file.filename}`;
      }

      habit.icon = newIconUrl;

      // Delete old local icon file if it exists to clean up disk space
      if (oldIconPath && oldIconPath.startsWith('/uploads/icons/')) {
        const localOldPath = path.join(__dirname, '../public', oldIconPath);
        if (fs.existsSync(localOldPath)) {
          try {
            fs.unlinkSync(localOldPath);
          } catch (err) {
            console.error('Failed to delete old local icon file:', err);
          }
        }
      }
    }

    await habit.save();
    await clearUserCache('habits', req.user._id);

    return res.status(200).json({
      success: true,
      message: 'Habit updated successfully.',
      data: habit
    });

  } catch (error) {
    console.error('Update habit error:', error);
    if (req.file && fs.existsSync(req.file.path)) {
      fs.unlinkSync(req.file.path);
    }
    return res.status(500).json({
      success: false,
      message: 'Server error while updating habit.',
      error: error.message
    });
  }
};

// Soft delete an existing habit (or permanent delete if permanent=true)
exports.deleteHabit = async (req, res) => {
  try {
    const { id } = req.params;
    const { permanent } = req.query;

    const habit = await Habit.findOne({ _id: id, userId: req.user._id });

    if (!habit) {
      return res.status(404).json({
        success: false,
        message: 'Habit not found.'
      });
    }

    if (permanent === 'true') {
      if (habit.status !== 'DELETED') {
        return res.status(400).json({
          success: false,
          message: 'Habit must be soft-deleted before permanent deletion.'
        });
      }

      const iconPath = habit.icon;
      await Habit.deleteOne({ _id: id });
      await HabitLog.deleteMany({ habitId: id });
      await clearUserCache('habits', req.user._id);

      if (iconPath && iconPath.startsWith('/uploads/icons/')) {
        const localPath = path.join(__dirname, '../public', iconPath);
        if (fs.existsSync(localPath)) {
          try {
            fs.unlinkSync(localPath);
          } catch (err) {
            console.error('Failed to delete habit icon file:', err);
          }
        }
      }

      return res.status(200).json({
        success: true,
        message: 'Habit permanently deleted successfully.'
      });
    }

    if (habit.status === 'DELETED') {
      return res.status(400).json({
        success: false,
        message: 'Habit is already soft-deleted. Use permanent delete endpoint to remove it permanently.'
      });
    }

    habit.status = 'DELETED';
    habit.isActive = false;
    habit.deletedAt = new Date();
    await habit.save();
    await clearUserCache('habits', req.user._id);

    return res.status(200).json({
      success: true,
      message: 'Habit soft deleted successfully.',
      data: habit
    });

  } catch (error) {
    console.error('Delete habit error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while deleting habit.',
      error: error.message
    });
  }
};

// Permanently delete a soft-deleted habit
// Restore a soft-deleted habit
exports.restoreHabit = async (req, res) => {
  try {
    const { id } = req.params;

    const habit = await Habit.findOne({ _id: id, userId: req.user._id });
    if (!habit) {
      return res.status(404).json({
        success: false,
        message: 'Habit not found.'
      });
    }

    if (habit.status !== 'DELETED') {
      return res.status(400).json({
        success: false,
        message: 'Only soft-deleted habits can be restored.'
      });
    }

    habit.status = 'ACTIVE';
    habit.isActive = true;
    habit.deletedAt = null;
    await habit.save();
    await clearUserCache('habits', req.user._id);

    return res.status(200).json({
      success: true,
      message: 'Habit restored successfully.',
      data: habit
    });

  } catch (error) {
    console.error('Restore habit error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while restoring habit.',
      error: error.message
    });
  }
};

exports.permanentDeleteHabit = async (req, res) => {
  try {
    const { id } = req.params;
    const habit = await Habit.findOne({ _id: id, userId: req.user._id });

    if (!habit) {
      return res.status(404).json({
        success: false,
        message: 'Habit not found.'
      });
    }

    if (habit.status !== 'DELETED') {
      return res.status(400).json({
        success: false,
        message: 'Habit must be in soft-deleted status before it can be permanently deleted.'
      });
    }

    const iconPath = habit.icon;
    await Habit.deleteOne({ _id: id });
    await HabitLog.deleteMany({ habitId: id });
    await clearUserCache('habits', req.user._id);

    if (iconPath && iconPath.startsWith('/uploads/icons/')) {
      const localPath = path.join(__dirname, '../public', iconPath);
      if (fs.existsSync(localPath)) {
        try {
          fs.unlinkSync(localPath);
        } catch (err) {
          console.error('Failed to delete habit icon file:', err);
        }
      }
    }

    return res.status(200).json({
      success: true,
      message: 'Habit permanently deleted successfully.'
    });

  } catch (error) {
    console.error('Permanent delete habit error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while permanently deleting habit.',
      error: error.message
    });
  }
};

// Helper to parse a date string (specifically YYYY-MM-DD) in local timezone
function parseLocalDate(input) {
  if (!input) return new Date();
  if (typeof input === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(input)) {
    const [year, month, day] = input.split('-').map(Number);
    return new Date(year, month - 1, day);
  }
  return new Date(input);
}

// Helper to get Monday of a given date (at 00:00:00.000)
function getMonday(d) {
  const date = new Date(d);
  const day = date.getDay();
  const diff = date.getDate() - day + (day === 0 ? -6 : 1);
  const monday = new Date(date.setDate(diff));
  monday.setHours(0, 0, 0, 0);
  return monday;
}

// Recalculates and saves streaks for a Habit
const recalculateStreak = async (habitId) => {
  const habit = await Habit.findById(habitId);
  if (!habit) return null;

  const logs = await HabitLog.find({ habitId }).sort({ checkinDate: 1 });

  let currentStreak = 0;
  let longestStreak = habit.longestStreak || 0;

  if (logs.length > 0) {
    if (habit.frequency === 'DAILY') {
      let computedStreak = 1;
      let maxStreak = 1;

      for (let i = 1; i < logs.length; i++) {
        const prevDate = new Date(logs[i - 1].checkinDate);
        const currDate = new Date(logs[i].checkinDate);
        const diffTime = currDate.getTime() - prevDate.getTime();
        const diffDays = Math.round(diffTime / (1000 * 60 * 60 * 24));

        if (diffDays === 1) {
          computedStreak++;
        } else if (diffDays > 1) {
          computedStreak = 1;
        }
        if (computedStreak > maxStreak) {
          maxStreak = computedStreak;
        }
      }

      // Check if the last log is today or yesterday to determine active currentStreak
      const lastLogDate = new Date(logs[logs.length - 1].checkinDate);
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      
      const yesterday = new Date(today);
      yesterday.setDate(today.getDate() - 1);

      const lastLogTime = lastLogDate.getTime();
      if (lastLogTime === today.getTime() || lastLogTime === yesterday.getTime()) {
        currentStreak = computedStreak;
      } else {
        currentStreak = 0;
      }

      longestStreak = Math.max(longestStreak, maxStreak, currentStreak);

    } else if (habit.frequency === 'WEEKLY') {
      // Group checkins by week (Monday)
      const weeksMap = {};
      logs.forEach(log => {
        const monday = getMonday(log.checkinDate).getTime();
        weeksMap[monday] = (weeksMap[monday] || 0) + 1;
      });

      // Get sorted array of week timestamps
      const weekTimestamps = Object.keys(weeksMap).map(Number).sort((a, b) => a - b);

      let computedWeeklyStreak = 0;
      let maxWeeklyStreak = 0;
      const completedWeeks = [];

      weekTimestamps.forEach(ts => {
        if (weeksMap[ts] >= habit.targetCount) {
          completedWeeks.push(ts);
        }
      });

      if (completedWeeks.length > 0) {
        let currentSeq = 1;
        let maxSeq = 1;

        for (let i = 1; i < completedWeeks.length; i++) {
          const prevWeek = completedWeeks[i - 1];
          const currWeek = completedWeeks[i];
          const diffWeeks = Math.round((currWeek - prevWeek) / (1000 * 60 * 60 * 24 * 7));

          if (diffWeeks === 1) {
            currentSeq++;
          } else if (diffWeeks > 1) {
            currentSeq = 1;
          }
          if (currentSeq > maxSeq) {
            maxSeq = currentSeq;
          }
        }

        // Check if the current week or previous week is completed to keep streak active
        const currentWeekMonday = getMonday(new Date()).getTime();
        const lastCompletedWeek = completedWeeks[completedWeeks.length - 1];
        const oneWeekInMs = 1000 * 60 * 60 * 24 * 7;

        if (lastCompletedWeek === currentWeekMonday || lastCompletedWeek === (currentWeekMonday - oneWeekInMs)) {
          computedWeeklyStreak = currentSeq;
        } else {
          computedWeeklyStreak = 0;
        }
        maxWeeklyStreak = Math.max(maxSeq, computedWeeklyStreak);
      }

      currentStreak = computedWeeklyStreak;
      longestStreak = Math.max(longestStreak, maxWeeklyStreak, currentStreak);
    }
  }

  habit.currentStreak = currentStreak;
  habit.longestStreak = longestStreak;
  await habit.save();
  return habit;
};

// Core logic for habit check-in, shared by checkinHabit and createHabitLog
const handleCheckin = async (req, res, habitId, inputDate) => {
  try {
    const habit = await Habit.findOne({ _id: habitId, userId: req.user._id });
    if (!habit) {
      return res.status(404).json({
        success: false,
        message: 'Habit not found.'
      });
    }

    if (habit.status === 'DELETED') {
      return res.status(400).json({
        success: false,
        message: 'Cannot check in to a deleted habit.'
      });
    }

    // Normalize check-in date
    let checkinDate;
    try {
      checkinDate = parseLocalDate(inputDate);
      if (isNaN(checkinDate.getTime())) {
        throw new Error();
      }
    } catch (err) {
      return res.status(400).json({
        success: false,
        message: 'Invalid check-in date format.'
      });
    }
    checkinDate.setHours(0, 0, 0, 0);

    // Prevent checking in for a future date
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    if (checkinDate > today) {
      return res.status(400).json({
        success: false,
        message: 'Cannot check in for a future date.'
      });
    }

    // Check if duplicate checkin exists
    const existingLog = await HabitLog.findOne({ habitId, checkinDate });
    if (existingLog) {
      return res.status(400).json({
        success: false,
        message: 'Habit has already been checked in for this date.'
      });
    }

    // Save habit log
    const habitLog = new HabitLog({
      userId: req.user._id,
      habitId: habit._id,
      checkinDate,
      completedAt: new Date()
    });
    await habitLog.save();

    // Recalculate streak
    const updatedHabit = await recalculateStreak(habit._id);
    await clearUserCache('habits', req.user._id);

    return res.status(201).json({
      success: true,
      message: 'Habit checked in successfully.',
      data: updatedHabit,
      log: habitLog
    });

  } catch (error) {
    console.error('Checkin process error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while checking in.',
      error: error.message
    });
  }
};

// POST /habits/:id/checkin
exports.checkinHabit = async (req, res) => {
  const { id } = req.params;
  const { date } = req.body;
  return handleCheckin(req, res, id, date);
};

// GET /habit-logs
exports.getHabitLogs = async (req, res) => {
  try {
    const filter = { userId: req.user._id };
    const { habitId, startDate, endDate } = req.query;

    if (habitId) {
      filter.habitId = habitId;
    }

    if (startDate || endDate) {
      filter.checkinDate = {};
      if (startDate) {
        let start;
        try {
          start = parseLocalDate(startDate);
          if (isNaN(start.getTime())) {
            throw new Error();
          }
        } catch (err) {
          return res.status(400).json({ success: false, message: 'Invalid startDate format.' });
        }
        start.setHours(0, 0, 0, 0);
        filter.checkinDate.$gte = start;
      }
      if (endDate) {
        let end;
        try {
          end = parseLocalDate(endDate);
          if (isNaN(end.getTime())) {
            throw new Error();
          }
        } catch (err) {
          return res.status(400).json({ success: false, message: 'Invalid endDate format.' });
        }
        end.setHours(23, 59, 59, 999);
        filter.checkinDate.$lte = end;
      }
    }

    const logs = await HabitLog.find(filter).sort({ checkinDate: -1 });

    return res.status(200).json({
      success: true,
      data: logs
    });

  } catch (error) {
    console.error('Get habit logs error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while fetching habit logs.',
      error: error.message
    });
  }
};

// GET /habits/:id/statistics
exports.getHabitStatistics = async (req, res) => {
  try {
    const { id } = req.params;
    const userId = req.user._id;
    const cacheKey = `habits:${userId}:stats:${id}`;
    const cached = await getCache(cacheKey);
    if (cached) {
      return res.status(200).json(cached);
    }

    const habit = await Habit.findOne({ _id: id, userId });
    if (!habit) {
      return res.status(404).json({
        success: false,
        message: 'Habit not found.'
      });
    }

    const today = new Date();
    today.setHours(0, 0, 0, 0);

    let total = 0;
    let completed = 0;
    let missed = 0;
    let rate = 0;
    let windowType = habit.frequency;

    if (habit.frequency === 'DAILY') {
      total = 30;
      const startRange = new Date(today);
      startRange.setDate(today.getDate() - 29);

      const logs = await HabitLog.find({
        habitId: habit._id,
        checkinDate: { $gte: startRange, $lte: today }
      });

      const uniqueDates = new Set(logs.map(log => new Date(log.checkinDate).getTime()));
      completed = uniqueDates.size;
      missed = total - completed;
      rate = Math.round((completed / total) * 100);
    } else if (habit.frequency === 'WEEKLY') {
      total = 4;
      
      const mondays = [];
      const currentMonday = getMonday(today);
      for (let i = 0; i < 4; i++) {
        const mon = new Date(currentMonday);
        mon.setDate(currentMonday.getDate() - i * 7);
        mondays.push(mon.getTime());
      }

      // Earliest Monday is the 4th one (index 3)
      const startRange = new Date(mondays[3]);

      const logs = await HabitLog.find({
        habitId: habit._id,
        checkinDate: { $gte: startRange }
      });

      const weekCounts = {};
      mondays.forEach(m => {
        weekCounts[m] = 0;
      });

      logs.forEach(log => {
        const mon = getMonday(log.checkinDate).getTime();
        if (weekCounts[mon] !== undefined) {
          weekCounts[mon]++;
        }
      });

      let completedWeeks = 0;
      mondays.forEach(m => {
        if (weekCounts[m] >= habit.targetCount) {
          completedWeeks++;
        }
      });

      completed = completedWeeks;
      missed = total - completed;
      rate = Math.round((completed / total) * 100);
    }

    const responseData = {
      success: true,
      data: {
        habitId: habit._id,
        name: habit.name,
        frequency: habit.frequency,
        currentStreak: habit.currentStreak || 0,
        longestStreak: habit.longestStreak || 0,
        completionRate: rate,
        statistics: {
          windowType,
          total,
          completed,
          missed,
          rate
        }
      }
    };
    await setCache(cacheKey, responseData, 120);

    return res.status(200).json(responseData);

  } catch (error) {
    console.error('Get habit statistics error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while fetching habit statistics.',
      error: error.message
    });
  }
};

// GET /habits/dashboard
exports.getHabitsDashboard = async (req, res) => {
  try {
    const userId = req.user._id;
    const cacheKey = `habits:${userId}:dashboard`;
    const cached = await getCache(cacheKey);
    if (cached) {
      return res.status(200).json(cached);
    }

    // 1. Get all active habits (excluding soft-deleted)
    const activeHabits = await Habit.find({ userId, isActive: true, status: { $ne: 'DELETED' } });
    const totalHabits = await Habit.countDocuments({ userId, status: { $ne: 'DELETED' } });

    // 2. Calculate today's daily habits progress
    const now = new Date();
    const todayLocal = new Date(now);
    todayLocal.setHours(0, 0, 0, 0);

    const dailyHabits = activeHabits.filter(h => h.frequency === 'DAILY');
    let completedToday = 0;
    
    for (const habit of dailyHabits) {
      const log = await HabitLog.findOne({
        habitId: habit._id,
        checkinDate: todayLocal
      });
      if (log) {
        completedToday++;
      }
    }

    const todayProgress = {
      total: dailyHabits.length,
      completed: completedToday,
      percentage: dailyHabits.length > 0 ? Math.round((completedToday / dailyHabits.length) * 100) : 0
    };

    // 3. Find streaks statistics
    let bestCurrentStreak = 0;
    let bestLongestStreak = 0;
    let habitWithBestStreak = null;

    activeHabits.forEach(h => {
      if ((h.currentStreak || 0) > bestCurrentStreak) {
        bestCurrentStreak = h.currentStreak;
        habitWithBestStreak = h.name;
      }
      if ((h.longestStreak || 0) > bestLongestStreak) {
        bestLongestStreak = h.longestStreak;
      }
    });

    const streaks = {
      bestCurrentStreak,
      bestLongestStreak,
      habitWithBestStreak: habitWithBestStreak || 'Không có'
    };

    // 4. Calculate weekly completions (Monday to Sunday)
    const monday = getMonday(now);
    const weeklyCompletions = [];
    const weekdaysVN = ['Thứ Hai', 'Thứ Ba', 'Thứ Tư', 'Thứ Năm', 'Thứ Sáu', 'Thứ Bảy', 'Chủ Nhật'];

    for (let i = 0; i < 7; i++) {
      const dayDate = new Date(monday);
      dayDate.setDate(monday.getDate() + i);
      dayDate.setHours(0, 0, 0, 0);

      const logsCount = await HabitLog.countDocuments({
        userId,
        checkinDate: dayDate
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

    // 5. Fetch 5 most recent checkin logs
    const recentLogs = await HabitLog.find({ userId })
      .sort({ checkinDate: -1, completedAt: -1 })
      .limit(5)
      .populate('habitId', 'name icon color');

    // 6. Return response
    const responseData = {
      success: true,
      data: {
        totalHabitsCount: totalHabits,
        activeHabitsCount: activeHabits.length,
        dailyProgress: todayProgress,
        streaks,
        weeklyCompletions,
        recentLogs: recentLogs.map(log => ({
          id: log._id,
          habitId: log.habitId ? log.habitId._id : null,
          habitName: log.habitId ? log.habitId.name : 'Thói quen đã xóa',
          habitIcon: log.habitId ? log.habitId.icon : '',
          habitColor: log.habitId ? log.habitId.color : '',
          checkinDate: log.checkinDate,
          completedAt: log.completedAt
        }))
      }
    };
    await setCache(cacheKey, responseData, 60);

    return res.status(200).json(responseData);

  } catch (error) {
    console.error('Get habits dashboard error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while fetching habits dashboard.',
      error: error.message
    });
  }
};

exports.recalculateStreak = recalculateStreak;
