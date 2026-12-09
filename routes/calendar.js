const express = require('express');
const router = express.Router();
const calendarController = require('../controllers/calendarControllers');
const { authenticateToken } = require('../middleware/auth');

/**
 * @swagger
 * tags:
 *   name: Calendar
 *   description: Unified master calendar aggregating Tasks, Habits, Notes, and Expenses by date
 */

/**
 * @swagger
 * /calendar:
 *   get:
 *     summary: Get unified monthly calendar summary for Tasks, Habits, Notes, and Expenses
 *     description: Returns daily counts for Tasks (total, todo, inProgress, inReview, done, overdue), Habits (completed vs totalDaily), Notes (total), and Expenses (count, totalIncome, totalExpense) across the requested month and year (Vietnam timezone).
 *     tags: [Calendar]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: month
 *         schema:
 *           type: integer
 *           minimum: 1
 *           maximum: 12
 *           example: 12
 *         description: Month number (1-12). Defaults to current month (Vietnam timezone).
 *       - in: query
 *         name: year
 *         schema:
 *           type: integer
 *           example: 2026
 *         description: 4-digit year. Defaults to current year (Vietnam timezone).
 *     responses:
 *       200:
 *         description: Monthly calendar summary retrieved successfully
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                   example: true
 *                 data:
 *                   type: object
 *                   properties:
 *                     month:
 *                       type: integer
 *                       example: 12
 *                     year:
 *                       type: integer
 *                       example: 2026
 *                     noDeadlineTasksCount:
 *                       type: integer
 *                       example: 3
 *                     activeHabitsCount:
 *                       type: integer
 *                       example: 6
 *                     activeDailyHabitsCount:
 *                       type: integer
 *                       example: 5
 *                     totalNoteFolders:
 *                       type: integer
 *                       example: 4
 *                     days:
 *                       type: object
 *                       additionalProperties:
 *                         type: object
 *                         properties:
 *                           tasks:
 *                             type: object
 *                             properties:
 *                               total:
 *                                 type: integer
 *                               todo:
 *                                 type: integer
 *                               inProgress:
 *                                 type: integer
 *                               inReview:
 *                                 type: integer
 *                               done:
 *                                 type: integer
 *                               overdue:
 *                                 type: integer
 *                           habits:
 *                             type: object
 *                             properties:
 *                               completed:
 *                                 type: integer
 *                               totalDaily:
 *                                 type: integer
 *                           noteFolders:
 *                             type: object
 *                             properties:
 *                               total:
 *                                 type: integer
 *                           notes:
 *                             type: object
 *                             properties:
 *                               total:
 *                                 type: integer
 *                           expenses:
 *                             type: object
 *                             properties:
 *                               count:
 *                                 type: integer
 *                               totalIncome:
 *                                 type: number
 *                               totalExpense:
 *                                 type: number
 *       400:
 *         description: Invalid month or year parameter
 *       401:
 *         description: Access denied or invalid token
 *       500:
 *         description: Server error
 */
router.get('/', authenticateToken, calendarController.getMonthlyCalendar);

/**
 * @swagger
 * /calendar/day:
 *   get:
 *     summary: Get all Tasks, Habits (with check-in status), Notes, NoteFolders, Expenses, and Categories for a specific day
 *     tags: [Calendar]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: date
 *         schema:
 *           type: string
 *           example: "2026-12-08"
 *         description: Target date in YYYY-MM-DD format (Vietnam timezone). Defaults to today.
 *     responses:
 *       200:
 *         description: Daily calendar details retrieved successfully
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                   example: true
 *                 data:
 *                   type: object
 *                   properties:
 *                     date:
 *                       type: string
 *                       example: "2026-12-08"
 *                     summary:
 *                       type: object
 *                       properties:
 *                         tasksCount:
 *                           type: integer
 *                         habitsTotal:
 *                           type: integer
 *                         habitsCompleted:
 *                           type: integer
 *                         noteFoldersCount:
 *                           type: integer
 *                         notesCount:
 *                           type: integer
 *                         expensesCount:
 *                           type: integer
 *                         totalIncome:
 *                           type: number
 *                         totalExpense:
 *                           type: number
 *                         balance:
 *                           type: number
 *                     tasks:
 *                       type: array
 *                       items:
 *                         $ref: '#/components/schemas/Task'
 *                     habits:
 *                       type: array
 *                       items:
 *                         allOf:
 *                           - $ref: '#/components/schemas/Habit'
 *                           - type: object
 *                             properties:
 *                               isCheckedIn:
 *                                 type: boolean
 *                               checkinLogId:
 *                                 type: string
 *                                 nullable: true
 *                               checkedInAt:
 *                                 type: string
 *                                 format: date-time
 *                                 nullable: true
 *                     notes:
 *                       type: array
 *                       items:
 *                         $ref: '#/components/schemas/Note'
 *                     noteFolders:
 *                       type: array
 *                       items:
 *                         $ref: '#/components/schemas/NoteFolder'
 *                     expenses:
 *                       type: array
 *                       items:
 *                         $ref: '#/components/schemas/Expense'
 *                     categories:
 *                       type: array
 *                       items:
 *                         $ref: '#/components/schemas/Category'
 *       400:
 *         description: Invalid date format
 *       401:
 *         description: Access denied or invalid token
 *       500:
 *         description: Server error
 */
router.get('/day', authenticateToken, calendarController.getDayDetails);

module.exports = router;
