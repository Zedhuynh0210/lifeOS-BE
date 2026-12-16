const Expense = require('../models/Expense');
const Category = require('../models/Category');
const { getCache, setCache, clearUserCache, buildListKey } = require('../utils/cache');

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

// POST /expenses (Create a new expense or income record)
exports.createExpense = async (req, res) => {
  try {
    const { amount, type, categoryId, note, paymentMethod, transactionDate } = req.body;

    // Validate amount
    if (amount === undefined || amount === null) {
      return res.status(400).json({
        success: false,
        message: 'Amount is required.'
      });
    }
    const parsedAmount = Number(amount);
    if (isNaN(parsedAmount) || parsedAmount <= 0) {
      return res.status(400).json({
        success: false,
        message: 'Amount must be a positive number.'
      });
    }

    // Validate type
    if (!type || !['INCOME', 'EXPENSE'].includes(type.toUpperCase())) {
      return res.status(400).json({
        success: false,
        message: 'Type must be either INCOME or EXPENSE.'
      });
    }
    const normalizedType = type.toUpperCase();

    // Validate categoryId
    if (!categoryId) {
      return res.status(400).json({
        success: false,
        message: 'Category ID is required.'
      });
    }

    // Verify category exists for this user with matching type (and not deleted)
    const categoryExists = await Category.findOne({
      _id: categoryId,
      userId: req.user._id,
      type: normalizedType,
      status: { $nin: ['DELETED', 'PURGED'] }
    });

    if (!categoryExists) {
      return res.status(404).json({
        success: false,
        message: `Category not found for this user under type ${normalizedType}. Please create the category first.`
      });
    }

    const expense = new Expense({
      userId: req.user._id,
      amount: parsedAmount,
      type: normalizedType,
      categoryId: categoryExists._id,
      note: note || '',
      paymentMethod: paymentMethod || 'CASH',
      transactionDate: transactionDate ? new Date(transactionDate) : new Date()
    });

    await expense.save();
    await expense.populate('categoryId', 'name icon color type');
    await clearUserCache('expenses', req.user._id);

    return res.status(201).json({
      success: true,
      message: 'Expense record created successfully.',
      data: expense
    });

  } catch (error) {
    console.error('Create expense error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while creating expense record.',
      error: error.message
    });
  }
};

// GET /expenses (Retrieve list of expenses with queries & pagination)
exports.getExpenses = async (req, res) => {
  try {
    const userId = req.user._id;
    const cacheKey = buildListKey('expenses', userId, req.query);
    const cached = await getCache(cacheKey);
    if (cached) {
      return res.status(200).json(cached);
    }

    const page = parseInt(req.query.page, 10) || 1;
    const limit = parseInt(req.query.limit, 10) || 20;
    const skip = (page - 1) * limit;

    const filter = { userId };

    // Filter by type
    if (req.query.type) {
      const typeUpper = req.query.type.toUpperCase();
      if (['INCOME', 'EXPENSE'].includes(typeUpper)) {
        filter.type = typeUpper;
      }
    }

    // Filter by categoryId
    if (req.query.categoryId) {
      filter.categoryId = req.query.categoryId;
    }

    // Filter by status
    if (req.query.status) {
      const requestedStatus = req.query.status.toUpperCase();
      filter.status = requestedStatus === 'PURGED' ? '__NONE__' : requestedStatus;
    } else {
      filter.status = { $nin: ['DELETED', 'PURGED'] };
    }

    // Filter by note search
    if (req.query.search) {
      filter.note = { $regex: new RegExp(req.query.search.trim(), 'i') };
    }

    // Filter by exact transaction date (YYYY-MM-DD) or startDate/endDate range (Vietnam timezone)
    if (req.query.date) {
      const startOfDay = parseVietnamDayStart(req.query.date);
      const endOfDay = parseVietnamDayEnd(req.query.date);
      if (isNaN(startOfDay.getTime()) || isNaN(endOfDay.getTime())) {
        return res.status(400).json({
          success: false,
          message: 'Invalid date format. Use YYYY-MM-DD.'
        });
      }
      filter.transactionDate = { $gte: startOfDay, $lte: endOfDay };
    } else if (req.query.startDate || req.query.endDate) {
      filter.transactionDate = {};
      if (req.query.startDate) {
        const start = parseVietnamDayStart(req.query.startDate);
        if (isNaN(start.getTime())) {
          return res.status(400).json({
            success: false,
            message: 'Invalid startDate format. Use YYYY-MM-DD.'
          });
        }
        filter.transactionDate.$gte = start;
      }
      if (req.query.endDate) {
        const end = parseVietnamDayEnd(req.query.endDate);
        if (isNaN(end.getTime())) {
          return res.status(400).json({
            success: false,
            message: 'Invalid endDate format. Use YYYY-MM-DD.'
          });
        }
        filter.transactionDate.$lte = end;
      }
    }

    const total = await Expense.countDocuments(filter);
    
    // Sort: Newest transactionDate first, then newest createdAt
    const expenses = await Expense.find(filter)
      .sort({ transactionDate: -1, createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .populate('categoryId', 'name icon color type');

    const responseData = {
      success: true,
      data: expenses,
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
    console.error('Get expenses error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while fetching expense records.',
      error: error.message
    });
  }
};

// GET /expenses/:id (Retrieve a single expense record)
exports.getExpenseById = async (req, res) => {
  try {
    const { id } = req.params;
    const userId = req.user._id;
    const cacheKey = `expenses:${userId}:item:${id}`;
    const cached = await getCache(cacheKey);
    if (cached) {
      return res.status(200).json(cached);
    }

    const expense = await Expense.findOne({ _id: id, userId, status: { $ne: 'PURGED' } }).populate('categoryId', 'name icon color type');
    if (!expense) {
      return res.status(404).json({
        success: false,
        message: 'Expense record not found.'
      });
    }

    const responseData = {
      success: true,
      data: expense
    };
    await setCache(cacheKey, responseData, 60);

    return res.status(200).json(responseData);

  } catch (error) {
    console.error('Get expense by id error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while fetching expense record.',
      error: error.message
    });
  }
};

// PUT /expenses/:id (Update an expense record)
exports.updateExpense = async (req, res) => {
  try {
    const { id } = req.params;
    const { amount, type, categoryId, note, paymentMethod, transactionDate } = req.body;

    const expense = await Expense.findOne({ _id: id, userId: req.user._id, status: { $ne: 'PURGED' } });
    if (!expense) {
      return res.status(404).json({
        success: false,
        message: 'Expense record not found.'
      });
    }

    if (expense.status === 'DELETED') {
      return res.status(400).json({
        success: false,
        message: 'Cannot update a soft-deleted expense record.'
      });
    }

    // Validate amount if updated
    if (amount !== undefined) {
      const parsedAmount = Number(amount);
      if (isNaN(parsedAmount) || parsedAmount <= 0) {
        return res.status(400).json({
          success: false,
          message: 'Amount must be a positive number.'
        });
      }
      expense.amount = parsedAmount;
    }

    // Capture target type and categoryId to validate existence
    const targetType = type ? type.toUpperCase() : expense.type;
    const targetCategoryId = categoryId ? categoryId : expense.categoryId;

    if (type !== undefined) {
      if (!['INCOME', 'EXPENSE'].includes(targetType)) {
        return res.status(400).json({
          success: false,
          message: 'Type must be either INCOME or EXPENSE.'
        });
      }
      expense.type = targetType;
    }

    // Validate category existence if type or categoryId is updated
    if (categoryId !== undefined || type !== undefined) {
      if (!targetCategoryId) {
        return res.status(400).json({
          success: false,
          message: 'Category ID is required.'
        });
      }

      const categoryExists = await Category.findOne({
        _id: targetCategoryId,
        userId: req.user._id,
        type: targetType,
        status: { $nin: ['DELETED', 'PURGED'] }
      });

      if (!categoryExists) {
        return res.status(404).json({
          success: false,
          message: `Category not found for this user under type ${targetType}.`
        });
      }

      expense.categoryId = categoryExists._id;
    }

    if (note !== undefined) expense.note = note;
    if (paymentMethod !== undefined) expense.paymentMethod = paymentMethod;
    if (transactionDate !== undefined) {
      expense.transactionDate = transactionDate ? new Date(transactionDate) : new Date();
    }

    await expense.save();
    await expense.populate('categoryId', 'name icon color type');
    await clearUserCache('expenses', req.user._id);

    return res.status(200).json({
      success: true,
      message: 'Expense record updated successfully.',
      data: expense
    });

  } catch (error) {
    console.error('Update expense error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while updating expense record.',
      error: error.message
    });
  }
};

// DELETE /expenses/:id (Soft delete expense record)
exports.deleteExpense = async (req, res) => {
  try {
    const { id } = req.params;

    const expense = await Expense.findOne({ _id: id, userId: req.user._id, status: { $ne: 'PURGED' } });
    if (!expense) {
      return res.status(404).json({
        success: false,
        message: 'Expense record not found.'
      });
    }

    if (expense.status === 'DELETED') {
      return res.status(400).json({
        success: false,
        message: 'Expense record is already soft-deleted.'
      });
    }

    expense.status = 'DELETED';
    expense.deletedAt = new Date();
    await expense.save();
    await clearUserCache('expenses', req.user._id);

    return res.status(200).json({
      success: true,
      message: 'Expense record soft deleted successfully.',
      data: expense
    });

  } catch (error) {
    console.error('Delete expense error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while deleting expense record.',
      error: error.message
    });
  }
};

// Restore a soft-deleted expense record
exports.restoreExpense = async (req, res) => {
  try {
    const { id } = req.params;

    const expense = await Expense.findOne({ _id: id, userId: req.user._id, status: { $ne: 'PURGED' } });
    if (!expense) {
      return res.status(404).json({
        success: false,
        message: 'Expense record not found.'
      });
    }

    if (expense.status !== 'DELETED') {
      return res.status(400).json({
        success: false,
        message: 'Only soft-deleted expense records can be restored.'
      });
    }

    expense.status = 'ACTIVE';
    expense.deletedAt = null;
    await expense.save();
    await clearUserCache('expenses', req.user._id);

    return res.status(200).json({
      success: true,
      message: 'Expense record restored successfully.',
      data: expense
    });

  } catch (error) {
    console.error('Restore expense error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while restoring expense record.',
      error: error.message
    });
  }
};

// DELETE /expenses/:id/purge (Hide soft-deleted expense permanently from user view while keeping DB record)
exports.purgeExpense = async (req, res) => {
  try {
    const { id } = req.params;

    const expense = await Expense.findOne({ _id: id, userId: req.user._id, status: { $ne: 'PURGED' } });
    if (!expense) {
      return res.status(404).json({
        success: false,
        message: 'Expense record not found.'
      });
    }

    if (expense.status !== 'DELETED') {
      return res.status(400).json({
        success: false,
        message: 'Expense record must be soft-deleted before it can be purged.'
      });
    }

    expense.status = 'PURGED';
    expense.purgedAt = new Date();
    await expense.save();
    await clearUserCache('expenses', req.user._id);

    return res.status(200).json({
      success: true,
      message: 'Expense record permanently removed from your view.'
    });

  } catch (error) {
    console.error('Purge expense error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while purging expense record.',
      error: error.message
    });
  }
};

const computeChangeStats = (current, previous) => {
  const difference = current - previous;
  let percentageChange = 0;
  if (previous > 0) {
    percentageChange = parseFloat(((difference / previous) * 100).toFixed(2));
  } else if (previous === 0 && current > 0) {
    percentageChange = 100;
  } else if (previous === 0 && current < 0) {
    percentageChange = -100;
  } else if (previous < 0) {
    percentageChange = parseFloat(((difference / Math.abs(previous)) * 100).toFixed(2));
  }
  const trend = difference > 0 ? 'UP' : difference < 0 ? 'DOWN' : 'SAME';
  return {
    current,
    previous,
    difference,
    percentageChange,
    trend
  };
};

// GET /expenses/dashboard?month=12&year=2026 (Financial dashboard metrics)
exports.getExpenseDashboard = async (req, res) => {
  try {
    const userId = req.user._id;
    const now = new Date();
    const todayVNParts = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' }).format(now).split('-');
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
    const cacheKey = `expenses:${userId}:dashboard:${year}-${monthPadded}`;
    const cached = await getCache(cacheKey);
    if (cached) {
      return res.status(200).json(cached);
    }

    // Boundaries of selected month in Vietnam timezone (+07:00)
    const lastDayOfMonth = new Date(year, month, 0).getDate();
    const startOfMonth = new Date(`${year}-${monthPadded}-01T00:00:00.000+07:00`);
    const endOfMonth = new Date(`${year}-${monthPadded}-${String(lastDayOfMonth).padStart(2, '0')}T23:59:59.999+07:00`);

    // Boundaries of previous month in Vietnam timezone (+07:00)
    const prevMonth = month === 1 ? 12 : month - 1;
    const prevYear = month === 1 ? year - 1 : year;
    const prevMonthPadded = String(prevMonth).padStart(2, '0');
    const lastDayOfPrevMonth = new Date(prevYear, prevMonth, 0).getDate();
    const startOfPrevMonth = new Date(`${prevYear}-${prevMonthPadded}-01T00:00:00.000+07:00`);
    const endOfPrevMonth = new Date(`${prevYear}-${prevMonthPadded}-${String(lastDayOfPrevMonth).padStart(2, '0')}T23:59:59.999+07:00`);

    // 7-day range in Vietnam timezone
    const todayVNKey = todayVNParts.join('-');
    const todayVNStart = new Date(`${todayVNKey}T00:00:00.000+07:00`);
    const sevenDaysAgo = new Date(todayVNStart.getTime() - 6 * 24 * 60 * 60 * 1000);

    const [monthlyAgg, prevMonthlyAgg, allTimeAgg, recentTransactions, dailyAgg] = await Promise.all([
      // 1. Selected month Income & Expense sums
      Expense.aggregate([
        {
          $match: {
            userId,
            status: { $nin: ['DELETED', 'PURGED'] },
            transactionDate: { $gte: startOfMonth, $lte: endOfMonth }
          }
        },
        {
          $group: {
            _id: '$type',
            total: { $sum: '$amount' }
          }
        }
      ]),
      // 2. Previous month Income & Expense sums (for month-over-month comparison)
      Expense.aggregate([
        {
          $match: {
            userId,
            status: { $nin: ['DELETED', 'PURGED'] },
            transactionDate: { $gte: startOfPrevMonth, $lte: endOfPrevMonth }
          }
        },
        {
          $group: {
            _id: '$type',
            total: { $sum: '$amount' }
          }
        }
      ]),
      // 3. All-time cumulative Income & Expense sums
      Expense.aggregate([
        {
          $match: {
            userId,
            status: { $nin: ['DELETED', 'PURGED'] }
          }
        },
        {
          $group: {
            _id: '$type',
            total: { $sum: '$amount' }
          }
        }
      ]),
      // 4. Recent Transactions
      Expense.find({ userId, status: { $nin: ['DELETED', 'PURGED'] } })
        .sort({ transactionDate: -1, createdAt: -1 })
        .limit(5)
        .populate('categoryId', 'name icon color type'),
      // 5. Daily sum history for last 7 days
      Expense.aggregate([
        {
          $match: {
            userId,
            status: { $nin: ['DELETED', 'PURGED'] },
            transactionDate: { $gte: sevenDaysAgo }
          }
        },
        {
          $group: {
            _id: {
              date: { $dateToString: { format: '%Y-%m-%d', date: '$transactionDate', timezone: 'Asia/Ho_Chi_Minh' } },
              type: '$type'
            },
            total: { $sum: '$amount' }
          }
        }
      ])
    ]);

    let totalIncome = 0;
    let totalExpense = 0;
    monthlyAgg.forEach((item) => {
      if (item._id === 'INCOME') totalIncome = item.total;
      else if (item._id === 'EXPENSE') totalExpense = item.total;
    });
    const balance = totalIncome - totalExpense;

    let prevTotalIncome = 0;
    let prevTotalExpense = 0;
    prevMonthlyAgg.forEach((item) => {
      if (item._id === 'INCOME') prevTotalIncome = item.total;
      else if (item._id === 'EXPENSE') prevTotalExpense = item.total;
    });
    const prevBalance = prevTotalIncome - prevTotalExpense;

    let allTimeIncome = 0;
    let allTimeExpense = 0;
    allTimeAgg.forEach((item) => {
      if (item._id === 'INCOME') allTimeIncome = item.total;
      else if (item._id === 'EXPENSE') allTimeExpense = item.total;
    });
    const allTimeBalance = allTimeIncome - allTimeExpense;

    // Format 7 days list (Vietnam timezone)
    const dailyHistory = [];
    for (let i = 0; i < 7; i++) {
      const d = new Date(sevenDaysAgo.getTime() + i * 24 * 60 * 60 * 1000);
      const dateStr = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' }).format(d);
      dailyHistory.push({
        date: dateStr,
        income: 0,
        expense: 0
      });
    }

    dailyAgg.forEach((item) => {
      const day = dailyHistory.find((h) => h.date === item._id.date);
      if (day) {
        if (item._id.type === 'INCOME') {
          day.income = item.total;
        } else if (item._id.type === 'EXPENSE') {
          day.expense = item.total;
        }
      }
    });

    const responseData = {
      success: true,
      data: {
        month,
        year,
        summary: {
          totalIncome,
          totalExpense,
          balance,
          allTimeIncome,
          allTimeExpense,
          allTimeBalance
        },
        comparison: {
          previousMonth: prevMonth,
          previousYear: prevYear,
          income: computeChangeStats(totalIncome, prevTotalIncome),
          expense: computeChangeStats(totalExpense, prevTotalExpense),
          balance: computeChangeStats(balance, prevBalance)
        },
        recentTransactions,
        dailyHistory
      }
    };
    await setCache(cacheKey, responseData, 120);

    return res.status(200).json(responseData);

  } catch (error) {
    console.error('Get expense dashboard error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while loading expense dashboard.',
      error: error.message
    });
  }
};

// GET /expenses/category-statistics (Category breakdown sums, percentages, and month-over-month comparison)
exports.getCategoryStatistics = async (req, res) => {
  try {
    const userId = req.user._id;
    const { type, startDate, endDate, month: rawMonth, year: rawYear } = req.query;

    const typeFilter = type ? type.toUpperCase() : 'EXPENSE';
    if (!['INCOME', 'EXPENSE'].includes(typeFilter)) {
      return res.status(400).json({
        success: false,
        message: 'Type must be either INCOME or EXPENSE.'
      });
    }

    const now = new Date();
    const todayVNParts = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' }).format(now).split('-');
    const defaultYear = parseInt(todayVNParts[0], 10);
    const defaultMonth = parseInt(todayVNParts[1], 10);

    let start;
    let end;
    let prevStart;
    let prevEnd;
    let currentMonth = null;
    let currentYear = null;
    let previousMonth = null;
    let previousYear = null;

    if (startDate || endDate) {
      start = startDate ? parseVietnamDayStart(startDate) : new Date(`${defaultYear}-${String(defaultMonth).padStart(2, '0')}-01T00:00:00.000+07:00`);
      const defaultLastDay = new Date(defaultYear, defaultMonth, 0).getDate();
      end = endDate ? parseVietnamDayEnd(endDate) : new Date(`${defaultYear}-${String(defaultMonth).padStart(2, '0')}-${String(defaultLastDay).padStart(2, '0')}T23:59:59.999+07:00`);

      if (isNaN(start.getTime()) || isNaN(end.getTime())) {
        return res.status(400).json({
          success: false,
          message: 'Invalid startDate or endDate format.'
        });
      }

      // Compute previous period of equal duration right before `start`
      const durationMs = Math.max(end.getTime() - start.getTime(), 24 * 60 * 60 * 1000 - 1);
      prevEnd = new Date(start.getTime() - 1);
      prevStart = new Date(prevEnd.getTime() - durationMs);
    } else {
      currentMonth = rawMonth !== undefined ? parseInt(rawMonth, 10) : defaultMonth;
      currentYear = rawYear !== undefined ? parseInt(rawYear, 10) : defaultYear;

      if (isNaN(currentMonth) || currentMonth < 1 || currentMonth > 12) {
        return res.status(400).json({
          success: false,
          message: 'Month must be an integer between 1 and 12.'
        });
      }
      if (isNaN(currentYear) || currentYear < 1970 || currentYear > 2100) {
        return res.status(400).json({
          success: false,
          message: 'Year must be a valid 4-digit year.'
        });
      }

      const monthPadded = String(currentMonth).padStart(2, '0');
      const lastDay = new Date(currentYear, currentMonth, 0).getDate();
      start = new Date(`${currentYear}-${monthPadded}-01T00:00:00.000+07:00`);
      end = new Date(`${currentYear}-${monthPadded}-${String(lastDay).padStart(2, '0')}T23:59:59.999+07:00`);

      previousMonth = currentMonth === 1 ? 12 : currentMonth - 1;
      previousYear = currentMonth === 1 ? currentYear - 1 : currentYear;
      const prevMonthPadded = String(previousMonth).padStart(2, '0');
      const prevLastDay = new Date(previousYear, previousMonth, 0).getDate();
      prevStart = new Date(`${previousYear}-${prevMonthPadded}-01T00:00:00.000+07:00`);
      prevEnd = new Date(`${previousYear}-${prevMonthPadded}-${String(prevLastDay).padStart(2, '0')}T23:59:59.999+07:00`);
    }

    const cacheKey = `expenses:${userId}:cat-stats:${typeFilter}:${currentYear || ''}-${currentMonth || ''}:${startDate || ''}:${endDate || ''}`;
    const cached = await getCache(cacheKey);
    if (cached) {
      return res.status(200).json(cached);
    }

    // Aggregate current and previous periods in parallel
    const [currentStats, previousStats] = await Promise.all([
      Expense.aggregate([
        {
          $match: {
            userId,
            type: typeFilter,
            status: { $nin: ['DELETED', 'PURGED'] },
            transactionDate: { $gte: start, $lte: end }
          }
        },
        {
          $group: {
            _id: '$categoryId',
            totalAmount: { $sum: '$amount' }
          }
        }
      ]),
      Expense.aggregate([
        {
          $match: {
            userId,
            type: typeFilter,
            status: { $nin: ['DELETED', 'PURGED'] },
            transactionDate: { $gte: prevStart, $lte: prevEnd }
          }
        },
        {
          $group: {
            _id: '$categoryId',
            totalAmount: { $sum: '$amount' }
          }
        }
      ])
    ]);

    // Populate category documents inside aggregation output
    const populatedStats = await Category.populate(currentStats, {
      path: '_id',
      select: 'name color icon type'
    });

    const prevMap = new Map();
    let previousTotal = 0;
    previousStats.forEach((s) => {
      const key = s._id ? s._id.toString() : 'uncategorized';
      prevMap.set(key, s.totalAmount);
      previousTotal += s.totalAmount;
    });

    // Calculate current total amount sum
    let total = 0;
    populatedStats.forEach((s) => {
      total += s.totalAmount;
    });

    // Format output with per-category comparison against previous period
    const formattedStats = populatedStats.map((s) => {
      const categoryInfo = s._id || {};
      const key = categoryInfo._id ? categoryInfo._id.toString() : 'uncategorized';
      const previousAmount = prevMap.get(key) || 0;
      const change = computeChangeStats(s.totalAmount, previousAmount);

      return {
        categoryId: categoryInfo._id || null,
        categoryName: categoryInfo.name || 'Chưa phân loại',
        color: categoryInfo.color || '#9CA3AF',
        icon: categoryInfo.icon || '',
        totalAmount: s.totalAmount,
        percentage: total > 0 ? parseFloat(((s.totalAmount / total) * 100).toFixed(2)) : 0,
        previousAmount,
        difference: change.difference,
        percentageChange: change.percentageChange,
        trend: change.trend
      };
    }).sort((a, b) => b.totalAmount - a.totalAmount);

    const overallChange = computeChangeStats(total, previousTotal);

    const responseData = {
      success: true,
      total,
      comparison: {
        ...(currentMonth !== null ? { currentMonth, currentYear, previousMonth, previousYear } : {}),
        currentTotal: total,
        previousTotal,
        difference: overallChange.difference,
        percentageChange: overallChange.percentageChange,
        trend: overallChange.trend
      },
      data: formattedStats
    };
    await setCache(cacheKey, responseData, 120);

    return res.status(200).json(responseData);

  } catch (error) {
    console.error('Get category statistics error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while calculating category statistics.',
      error: error.message
    });
  }
};
