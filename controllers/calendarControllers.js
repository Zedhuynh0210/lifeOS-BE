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

const createEmptyDayEntry = (activeDailyHabitsCount) => ({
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
    totalDaily: activeDailyHabitsCount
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
    const startOfMonth = new Date(`${year}-${monthPadded}-01T00:00:00.000+07:00`);
    const endOfMonth = new Date(`${year}-${monthPadded}-${String(lastDayOfMonth).padStart(2, '0')}T23:59:59.999+07:00`);

    const [tasks, noDeadlineTasksCount, activeHabits, habitLogs, monthNoteFolders, totalNoteFolders, expenses] = await Promise.all([
      Task.find({
        userId,
        status: { $nin: ['DELETED', 'PURGED'] },
        deadline: { $gte: startOfMonth, $lte: endOfMonth }
      }).select('status deadline'),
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
        checkinDate: { $gte: startOfMonth, $lte: endOfMonth }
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

    const activeDailyHabits = activeHabits.filter((h) => h.frequency === 'DAILY');
    const activeDailyHabitsCount = activeDailyHabits.length;
    const days = {};

    const getDailyHabitsCountForDay = (dateKey) => {
      const dayEnd = new Date(`${dateKey}T23:59:59.999+07:00`);
      return activeDailyHabits.filter((h) => !h.createdAt || h.createdAt <= dayEnd).length;
    };

    const ensureDay = (dateKey) => {
      if (!days[dateKey]) {
        days[dateKey] = createEmptyDayEntry(getDailyHabitsCountForDay(dateKey));
      }
      return days[dateKey];
    };

    // Aggregate tasks by deadline date
    tasks.forEach((task) => {
      const dateKey = formatVietnamDateKey(task.deadline);
      const entry = ensureDay(dateKey);
      entry.tasks.total++;

      if (task.status === 'TODO') {
        entry.tasks.todo++;
        if (task.deadline < now) entry.tasks.overdue++;
      } else if (task.status === 'IN_PROGRESS') {
        entry.tasks.inProgress++;
        if (task.deadline < now) entry.tasks.overdue++;
      } else if (task.status === 'IN_REVIEW') {
        entry.tasks.inReview++;
        if (task.deadline < now) entry.tasks.overdue++;
      } else if (task.status === 'DONE') {
        entry.tasks.done++;
      }
    });

    // Aggregate completed habit check-ins by checkinDate (unique habitIds per day)
    const habitMetaMap = new Map();
    activeHabits.forEach((h) => {
      habitMetaMap.set(h._id.toString(), {
        frequency: h.frequency,
        targetCount: h.targetCount || 1
      });
    });

    const habitCheckinsByDay = {};
    habitLogs.forEach((log) => {
      const habitIdStr = log.habitId.toString();
      const meta = habitMetaMap.get(habitIdStr);
      if (meta && meta.frequency === 'DAILY' && (log.count || 1) < meta.targetCount) {
        return; // Daily target not yet reached
      }
      const dateKey = formatVietnamDateKey(log.checkinDate);
      if (!habitCheckinsByDay[dateKey]) {
        habitCheckinsByDay[dateKey] = new Set();
      }
      habitCheckinsByDay[dateKey].add(habitIdStr);
    });

    Object.entries(habitCheckinsByDay).forEach(([dateKey, habitSet]) => {
      const entry = ensureDay(dateKey);
      entry.habits.completed = habitSet.size;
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

    const [tasks, habits, habitLogs, noteFolders, expenses, categories] = await Promise.all([
      Task.find({
        userId,
        status: { $nin: ['DELETED', 'PURGED'] },
        deadline: { $gte: startOfDay, $lte: endOfDay }
      }).sort({ deadline: 1, createdAt: -1 }),
      Habit.find({
        userId,
        isActive: true,
        status: { $nin: ['DELETED', 'PURGED'] },
        createdAt: { $lte: endOfDay }
      }).sort({ createdAt: -1 }),
      HabitLog.find({
        userId,
        checkinDate: { $gte: startOfDay, $lte: endOfDay }
      }).select('habitId checkinDate count completedAt'),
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

    const checkedInMap = new Map();
    habitLogs.forEach((log) => {
      checkedInMap.set(log.habitId.toString(), log);
    });

    const habitsWithStatus = habits.map((habit) => {
      const log = checkedInMap.get(habit._id.toString());
      const checkinCount = log ? (log.count || 1) : 0;
      const targetCount = habit.targetCount || 1;
      const isCheckedIn = habit.frequency === 'DAILY'
        ? checkinCount >= targetCount
        : Boolean(log);

      return {
        ...habit.toObject(),
        checkinCount,
        isCheckedIn,
        checkinLogId: log ? log._id : null,
        checkedInAt: log ? log.completedAt : null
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
