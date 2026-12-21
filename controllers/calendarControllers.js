const Task = require('../models/Task');
const Habit = require('../models/Habit');
const HabitLog = require('../models/HabitLog');
const Note = require('../models/Note');
const NoteFolder = require('../models/NoteFolder');
const Expense = require('../models/Expense');
const Category = require('../models/Category');
const { getCache, setCache } = require('../utils/cache');

const DATE_ONLY_REGEX = /^\d{4}-\d{2}-\d{2}$/;

const formatVietnamDateKey = (date) => {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' }).format(date);
};

const getVietnamWeekRange = (inputDate) => {
  const dateKey = typeof inputDate === 'string' && DATE_ONLY_REGEX.test(inputDate)
    ? inputDate
    : formatVietnamDateKey(inputDate);
  const [y, m, d] = dateKey.split('-').map(Number);
  const utcDate = new Date(Date.UTC(y, m - 1, d));
  const dayOfWeek = utcDate.getUTCDay(); // 0=Sun, 1=Mon...
  const diffToMonday = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;

  const mondayUtc = new Date(Date.UTC(y, m - 1, d + diffToMonday));
  const sundayUtc = new Date(Date.UTC(y, m - 1, d + diffToMonday + 6));

  const monStr = mondayUtc.toISOString().slice(0, 10);
  const sunStr = sundayUtc.toISOString().slice(0, 10);

  return {
    weekKey: monStr,
    weekStart: new Date(`${monStr}T00:00:00.000+07:00`),
    weekEnd: new Date(`${sunStr}T23:59:59.999+07:00`)
  };
};

const createEmptyDayEntry = (activeHabitsCountForDay) => ({
  tasks: {
    total: 0,
    todo: 0,
    inProgress: 0,
    inReview: 0,
    done: 0,
    overdue: 0
  },
  habits: {
    completed: 0,
    total: activeHabitsCountForDay,
    totalDaily: activeHabitsCountForDay
  },
  noteFolders: {
    total: 0
  },
  notes: {
    total: 0
  },
  expenses: {
    count: 0,
    totalIncome: 0,
    totalExpense: 0
  }
});

// GET /calendar?month=12&year=2026
exports.getMonthlyCalendar = async (req, res) => {
  try {
    const userId = req.user._id;
    const now = new Date();
    const todayVNParts = formatVietnamDateKey(now).split('-');
    const defaultYear = parseInt(todayVNParts[0], 10);
    const defaultMonth = parseInt(todayVNParts[1], 10);

    const month = req.query.month !== undefined ? parseInt(req.query.month, 10) : defaultMonth;
    const year = req.query.year !== undefined ? parseInt(req.query.year, 10) : defaultYear;

    if (isNaN(month) || month < 1 || month > 12) {
      return res.status(400).json({
        success: false,
        message: 'Month must be an integer between 1 and 12.'
      });
    }
    if (isNaN(year) || year < 1970 || year > 2100) {
      return res.status(400).json({
        success: false,
        message: 'Year must be a valid 4-digit year.'
      });
    }

    const monthPadded = String(month).padStart(2, '0');
    const cacheKey = `calendar:${userId}:month:${year}-${monthPadded}`;
    const cached = await getCache(cacheKey);
    if (cached) {
      return res.status(200).json(cached);
    }

    const lastDayOfMonth = new Date(year, month, 0).getDate();
    const firstDateKey = `${year}-${monthPadded}-01`;
    const lastDateKey = `${year}-${monthPadded}-${String(lastDayOfMonth).padStart(2, '0')}`;
    const startOfMonth = new Date(`${firstDateKey}T00:00:00.000+07:00`);
    const endOfMonth = new Date(`${lastDateKey}T23:59:59.999+07:00`);
    const { weekStart: habitQueryStart } = getVietnamWeekRange(firstDateKey);
    const { weekEnd: habitQueryEnd } = getVietnamWeekRange(lastDateKey);

    const [tasks, noDeadlineTasksCount, activeHabits, habitLogs, monthNoteFolders, totalNoteFolders, expenses] = await Promise.all([
      Task.find({
        userId,
        status: { $nin: ['DELETED', 'PURGED'] },
        createdAt: { $gte: startOfMonth, $lte: endOfMonth }
      }).select('status deadline createdAt'),
      Task.countDocuments({
        userId,
        status: { $nin: ['DELETED', 'PURGED'] },
        deadline: null
      }),
      Habit.find({
        userId,
        isActive: true,
        status: { $nin: ['DELETED', 'PURGED'] }
      }).select('_id frequency targetCount createdAt'),
      HabitLog.find({
        userId,
        checkinDate: { $gte: habitQueryStart, $lte: habitQueryEnd }
      }).select('habitId checkinDate count'),
      NoteFolder.find({
        userId,
        status: { $nin: ['DELETED', 'PURGED'] },
        createdAt: { $gte: startOfMonth, $lte: endOfMonth }
      }).select('_id createdAt'),
      NoteFolder.countDocuments({
        userId,
        status: { $nin: ['DELETED', 'PURGED'] }
      }),
      Expense.find({
        userId,
        status: { $nin: ['DELETED', 'PURGED'] },
        transactionDate: { $gte: startOfMonth, $lte: endOfMonth }
      }).select('amount type transactionDate')
    ]);

    const monthFolderIds = monthNoteFolders.map((f) => f._id);
    const folderNotes = monthFolderIds.length > 0
      ? await Note.find({
          userId,
          status: { $nin: ['DELETED', 'PURGED'] },
          folderId: { $in: monthFolderIds }
        }).select('folderId')
      : [];

    const activeDailyHabitsCount = activeHabits.filter((h) => h.frequency === 'DAILY').length;
    const weeklyHabits = activeHabits.filter((h) => h.frequency === 'WEEKLY');
    const days = {};

    const getActiveHabitsCountForDay = (dateKey) => {
      const dayEnd = new Date(`${dateKey}T23:59:59.999+07:00`);
      return activeHabits.filter((h) => !h.createdAt || h.createdAt <= dayEnd).length;
    };

    const ensureDay = (dateKey) => {
      if (!days[dateKey]) {
        days[dateKey] = createEmptyDayEntry(getActiveHabitsCountForDay(dateKey));
      }
      return days[dateKey];
    };

    // Aggregate tasks by creation date (createdAt)
    tasks.forEach((task) => {
      if (!task.createdAt) return;
      const dateKey = formatVietnamDateKey(task.createdAt);
      const entry = ensureDay(dateKey);
      entry.tasks.total++;

      if (task.status === 'TODO') {
        entry.tasks.todo++;
        if (task.deadline && task.deadline < now) entry.tasks.overdue++;
      } else if (task.status === 'IN_PROGRESS') {
        entry.tasks.inProgress++;
        if (task.deadline && task.deadline < now) entry.tasks.overdue++;
      } else if (task.status === 'IN_REVIEW') {
        entry.tasks.inReview++;
        if (task.deadline && task.deadline < now) entry.tasks.overdue++;
      } else if (task.status === 'DONE') {
        entry.tasks.done++;
      }
    });

    // Aggregate completed habit check-ins (Type B: both DAILY + WEEKLY counted consistently against total active habits)
    const habitMetaMap = new Map();
    activeHabits.forEach((h) => {
      habitMetaMap.set(h._id.toString(), {
        frequency: h.frequency,
        targetCount: h.targetCount || 1,
        createdAt: h.createdAt
      });
    });

    // Track weekly check-in counts per (habitId, weekKey) across the extended month window
    const weeklyCheckinsByHabitAndWeek = new Map();
    const habitCheckinsByDay = {};

    habitLogs.forEach((log) => {
      const habitIdStr = log.habitId.toString();
      const meta = habitMetaMap.get(habitIdStr);
      if (!meta) return;

      const dateKey = formatVietnamDateKey(log.checkinDate);

      if (meta.frequency === 'WEEKLY') {
        const { weekKey } = getVietnamWeekRange(dateKey);
        const mapKey = `${habitIdStr}:${weekKey}`;
        weeklyCheckinsByHabitAndWeek.set(mapKey, (weeklyCheckinsByHabitAndWeek.get(mapKey) || 0) + 1);
      }

      // Only record day entries that fall inside the requested month
      if (log.checkinDate < startOfMonth || log.checkinDate > endOfMonth) {
        return;
      }

      if (meta.frequency === 'DAILY' && (log.count || 1) < meta.targetCount) {
        return; // Daily target not yet reached
      }

      if (!habitCheckinsByDay[dateKey]) {
        habitCheckinsByDay[dateKey] = new Set();
      }
      habitCheckinsByDay[dateKey].add(habitIdStr);
    });

    Object.entries(habitCheckinsByDay).forEach(([dateKey, habitSet]) => {
      const entry = ensureDay(dateKey);
      const dayEnd = new Date(`${dateKey}T23:59:59.999+07:00`);
      const { weekKey } = getVietnamWeekRange(dateKey);

      // Include WEEKLY habits whose weekly target is already completed in that week
      weeklyHabits.forEach((wh) => {
        if (wh.createdAt && wh.createdAt > dayEnd) return;
        const wId = wh._id.toString();
        const wCount = weeklyCheckinsByHabitAndWeek.get(`${wId}:${weekKey}`) || 0;
        if (wCount >= (wh.targetCount || 1)) {
          habitSet.add(wId);
        }
      });

      entry.habits.completed = Math.min(habitSet.size, entry.habits.total);
    });

    // Aggregate noteFolders by createdAt and notes via their parent noteFolder
    const folderDateMap = new Map();
    monthNoteFolders.forEach((folder) => {
      if (!folder.createdAt) return;
      const dateKey = formatVietnamDateKey(folder.createdAt);
      folderDateMap.set(folder._id.toString(), dateKey);
      const entry = ensureDay(dateKey);
      entry.noteFolders.total++;
    });

    folderNotes.forEach((note) => {
      if (!note.folderId) return;
      const dateKey = folderDateMap.get(note.folderId.toString());
      if (!dateKey) return;
      const entry = ensureDay(dateKey);
      entry.notes.total++;
    });

    // Aggregate expenses by transactionDate
    expenses.forEach((expense) => {
      if (!expense.transactionDate) return;
      const dateKey = formatVietnamDateKey(expense.transactionDate);
      const entry = ensureDay(dateKey);
      entry.expenses.count++;
      if (expense.type === 'INCOME') {
        entry.expenses.totalIncome += expense.amount || 0;
      } else if (expense.type === 'EXPENSE') {
        entry.expenses.totalExpense += expense.amount || 0;
      }
    });

    const responseData = {
      success: true,
      data: {
        month,
        year,
        noDeadlineTasksCount,
        activeHabitsCount: activeHabits.length,
        activeDailyHabitsCount,
        totalNoteFolders,
        days
      }
    };
    await setCache(cacheKey, responseData, 60);

    return res.status(200).json(responseData);

  } catch (error) {
    console.error('Get monthly calendar error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while fetching monthly calendar.',
      error: error.message
    });
  }
};

// GET /calendar/day?date=YYYY-MM-DD
exports.getDayDetails = async (req, res) => {
  try {
    const userId = req.user._id;
    const now = new Date();
    const dateKey = req.query.date ? String(req.query.date).trim() : formatVietnamDateKey(now);

    if (!DATE_ONLY_REGEX.test(dateKey)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid date format. Use YYYY-MM-DD.'
      });
    }

    const startOfDay = new Date(`${dateKey}T00:00:00.000+07:00`);
    const endOfDay = new Date(`${dateKey}T23:59:59.999+07:00`);

    if (isNaN(startOfDay.getTime()) || isNaN(endOfDay.getTime())) {
      return res.status(400).json({
        success: false,
        message: 'Invalid date value.'
      });
    }

    const cacheKey = `calendar:${userId}:day:${dateKey}`;
    const cached = await getCache(cacheKey);
    if (cached) {
      return res.status(200).json(cached);
    }

    const { weekStart, weekEnd } = getVietnamWeekRange(dateKey);

    const [tasks, habits, weekHabitLogs, noteFolders, expenses, categories] = await Promise.all([
      Task.find({
        userId,
        status: { $nin: ['DELETED', 'PURGED'] },
        createdAt: { $gte: startOfDay, $lte: endOfDay }
      })
        .sort({ createdAt: -1 })
        .populate('meetingId', '_id title status')
        .populate('assignedBy', '_id name avatar'),
      Habit.find({
        userId,
        isActive: true,
        status: { $nin: ['DELETED', 'PURGED'] },
        createdAt: { $lte: endOfDay }
      }).sort({ createdAt: -1 }),
      HabitLog.find({
        userId,
        checkinDate: { $gte: weekStart, $lte: weekEnd }
      }).select('habitId checkinDate count completedAt').sort({ completedAt: -1 }),
      NoteFolder.find({
        userId,
        status: { $nin: ['DELETED', 'PURGED'] },
        createdAt: { $gte: startOfDay, $lte: endOfDay }
      }).sort({ name: 1 }),
      Expense.find({
        userId,
        status: { $nin: ['DELETED', 'PURGED'] },
        transactionDate: { $gte: startOfDay, $lte: endOfDay }
      })
        .sort({ transactionDate: -1, createdAt: -1 })
        .populate('categoryId', 'name icon color type'),
      Category.find({
        userId,
        status: { $nin: ['DELETED', 'PURGED'] }
      }).sort({ name: 1 })
    ]);

    const dayFolderIds = noteFolders.map((f) => f._id);
    const notes = dayFolderIds.length > 0
      ? await Note.find({
          userId,
          status: { $nin: ['DELETED', 'PURGED'] },
          folderId: { $in: dayFolderIds }
        })
          .sort({ isPinned: -1, updatedAt: -1 })
          .populate('folderId', 'name color')
      : [];

    const checkedInDayMap = new Map();
    const weeklyLogsByHabit = new Map();

    weekHabitLogs.forEach((log) => {
      const hId = log.habitId.toString();
      if (!weeklyLogsByHabit.has(hId)) {
        weeklyLogsByHabit.set(hId, []);
      }
      weeklyLogsByHabit.get(hId).push(log);

      if (log.checkinDate >= startOfDay && log.checkinDate <= endOfDay) {
        checkedInDayMap.set(hId, log);
      }
    });

    const habitsWithStatus = habits.map((habit) => {
      const hId = habit._id.toString();
      const dayLog = checkedInDayMap.get(hId);
      const targetCount = habit.targetCount || 1;

      if (habit.frequency === 'WEEKLY') {
        const wLogs = weeklyLogsByHabit.get(hId) || [];
        const weeklyCount = wLogs.length;
        const isWeeklyCompleted = weeklyCount >= targetCount;
        const isCheckedInToday = Boolean(dayLog);
        const latestLog = dayLog || wLogs[0] || null;

        return {
          ...habit.toObject(),
          checkinCount: weeklyCount,
          isCheckedInToday,
          isWeeklyCompleted,
          isCheckedIn: isWeeklyCompleted || isCheckedInToday,
          checkinLogId: latestLog ? latestLog._id : null,
          checkedInAt: latestLog ? latestLog.completedAt : null
        };
      }

      const checkinCount = dayLog ? (dayLog.count || 1) : 0;
      const isCheckedIn = checkinCount >= targetCount;

      return {
        ...habit.toObject(),
        checkinCount,
        isCheckedInToday: isCheckedIn,
        isCheckedIn,
        checkinLogId: dayLog ? dayLog._id : null,
        checkedInAt: dayLog ? dayLog.completedAt : null
      };
    });

    let totalIncome = 0;
    let totalExpense = 0;
    expenses.forEach((expense) => {
      if (expense.type === 'INCOME') {
        totalIncome += expense.amount || 0;
      } else if (expense.type === 'EXPENSE') {
        totalExpense += expense.amount || 0;
      }
    });

    const responseData = {
      success: true,
      data: {
        date: dateKey,
        summary: {
          tasksCount: tasks.length,
          habitsTotal: habitsWithStatus.length,
          habitsCompleted: habitsWithStatus.filter((h) => h.isCheckedIn).length,
          noteFoldersCount: noteFolders.length,
          notesCount: notes.length,
          expensesCount: expenses.length,
          totalIncome,
          totalExpense,
          balance: totalIncome - totalExpense
        },
        tasks,
        habits: habitsWithStatus,
        notes,
        noteFolders,
        expenses,
        categories
      }
    };
    await setCache(cacheKey, responseData, 30);

    return res.status(200).json(responseData);

  } catch (error) {
    console.error('Get calendar day details error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while fetching calendar day details.',
      error: error.message
    });
  }
};
