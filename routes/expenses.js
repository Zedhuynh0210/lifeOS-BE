const express = require('express');
const router = express.Router();
const expenseController = require('../controllers/expenseControllers');
const { authenticateToken } = require('../middleware/auth');

/**
 * @swagger
 * tags:
 *   name: Expenses
 *   description: Financial transactions management (Income/Expense)
 */

/**
 * @swagger
 * components:
 *   schemas:
 *     Expense:
 *       type: object
 *       required:
 *         - amount
 *         - userId
 *         - type
 *         - categoryId
 *       properties:
 *         _id:
 *           type: string
 *           description: The auto-generated MongoDB ID of the expense record
 *         userId:
 *           type: string
 *           description: The MongoDB ID of the user who owns this record
 *         amount:
 *           type: number
 *           description: Transaction amount
 *         type:
 *           type: string
 *           enum: [INCOME, EXPENSE]
 *           description: Transaction type
 *         categoryId:
 *           oneOf:
 *             - type: string
 *               description: The MongoDB ID of the category
 *             - $ref: '#/components/schemas/Category'
 *         note:
 *           type: string
 *           description: Optional note
 *         paymentMethod:
 *           type: string
 *           description: Method of payment (e.g., CASH, CARD, BANK)
 *         transactionDate:
 *           type: string
 *           format: date-time
 *           description: The date when the transaction occurred
 *         status:
 *           type: string
 *           enum: [ACTIVE, DELETED]
 *           description: Transaction status (DELETED indicates soft-deleted)
 *         deletedAt:
 *           type: string
 *           format: date-time
 *           description: Timestamp when the transaction was soft-deleted
 *           nullable: true
 *         createdAt:
 *           type: string
 *           format: date-time
 */

/**
 * @swagger
 * /expenses:
 *   post:
 *     summary: Create a new financial transaction (Income/Expense)
 *     tags: [Expenses]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - amount
 *               - type
 *               - categoryId
 *             properties:
 *               amount:
 *                 type: number
 *                 example: 50000
 *               type:
 *                 type: string
 *                 enum: [INCOME, EXPENSE]
 *                 example: EXPENSE
 *               categoryId:
 *                 type: string
 *                 example: 6a4f52547b489e3a0c9a8081
 *               note:
 *                 type: string
 *                 example: Mua cơm trưa
 *               paymentMethod:
 *                 type: string
 *                 example: CASH
 *               transactionDate:
 *                 type: string
 *                 format: date-time
 *                 example: 2026-07-09T12:00:00.000Z
 *     responses:
 *       201:
 *         description: Expense record created successfully
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                   example: true
 *                 message:
 *                   type: string
 *                   example: Expense record created successfully.
 *                 data:
 *                   $ref: '#/components/schemas/Expense'
 *       400:
 *         description: Invalid input or missing fields
 *       401:
 *         description: Access denied or invalid token
 *       404:
 *         description: Category not found for this user under the matching type
 *       500:
 *         description: Server error
 */
router.post('/', authenticateToken, expenseController.createExpense);

/**
 * @swagger
 * /expenses:
 *   get:
 *     summary: Retrieve list of financial transactions with filters, search, and pagination
 *     tags: [Expenses]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: type
 *         schema:
 *           type: string
 *           enum: [INCOME, EXPENSE]
 *         description: Filter by transaction type
 *       - in: query
 *         name: categoryId
 *         schema:
 *           type: string
 *         description: Filter by category ID
 *       - in: query
 *         name: search
 *         schema:
 *           type: string
 *         description: Search text inside transaction notes
 *       - in: query
 *         name: date
 *         schema:
 *           type: string
 *           example: "2026-12-09"
 *         description: Filter transactions on a specific date (YYYY-MM-DD, Vietnam timezone)
 *       - in: query
 *         name: startDate
 *         schema:
 *           type: string
 *           format: date
 *         description: Filter transactions starting from this date (YYYY-MM-DD, inclusive)
 *       - in: query
 *         name: endDate
 *         schema:
 *           type: string
 *           format: date
 *         description: Filter transactions up to this date (YYYY-MM-DD, inclusive)
 *       - in: query
 *         name: page
 *         schema:
 *           type: integer
 *           default: 1
 *       - in: query
 *         name: limit
 *         schema:
 *           type: integer
 *           default: 20
 *     responses:
 *       200:
 *         description: List of transactions retrieved successfully
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                   example: true
 *                 data:
 *                   type: array
 *                   items:
 *                     $ref: '#/components/schemas/Expense'
 *                 pagination:
 *                   type: object
 *                   properties:
 *                     total:
 *                       type: integer
 *                       example: 15
 *                     page:
 *                       type: integer
 *                       example: 1
 *                     limit:
 *                       type: integer
 *                       example: 20
 *                     pages:
 *                       type: integer
 *                       example: 1
 *       401:
 *         description: Access denied or invalid token
 *       500:
 *         description: Server error
 */
router.get('/', authenticateToken, expenseController.getExpenses);

/**
 * @swagger
 * /expenses/dashboard:
 *   get:
 *     summary: Retrieve monthly & all-time summary, recent transactions, and 7-day trend
 *     tags: [Expenses]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: month
 *         schema:
 *           type: integer
 *           minimum: 1
 *           maximum: 12
 *         description: Optional month (1-12). Defaults to current month (Vietnam timezone).
 *       - in: query
 *         name: year
 *         schema:
 *           type: integer
 *           example: 2026
 *         description: Optional 4-digit year. Defaults to current year (Vietnam timezone).
 *     responses:
 *       200:
 *         description: Dashboard metrics retrieved successfully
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
 *                     summary:
 *                       type: object
 *                       properties:
 *                         totalIncome:
 *                           type: number
 *                           example: 15000000
 *                         totalExpense:
 *                           type: number
 *                           example: 8500000
 *                         balance:
 *                           type: number
 *                           example: 6500000
 *                         allTimeIncome:
 *                           type: number
 *                           example: 45000000
 *                         allTimeExpense:
 *                           type: number
 *                           example: 28000000
 *                         allTimeBalance:
 *                           type: number
 *                           example: 17000000
 *                     recentTransactions:
 *                       type: array
 *                       items:
 *                         $ref: '#/components/schemas/Expense'
 *                     dailyHistory:
 *                       type: array
 *                       items:
 *                         type: object
 *                         properties:
 *                           date:
 *                             type: string
 *                             example: 2026-07-09
 *                           income:
 *                             type: number
 *                             example: 200000
 *                           expense:
 *                             type: number
 *                             example: 45000
 *       400:
 *         description: Invalid month or year parameter
 *       401:
 *         description: Access denied or invalid token
 *       500:
 *         description: Server error
 */
router.get('/dashboard', authenticateToken, expenseController.getExpenseDashboard);

/**
 * @swagger
 * /expenses/category-statistics:
 *   get:
 *     summary: Retrieve category breakdown percentages, sums, and month-over-month comparison
 *     tags: [Expenses]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: type
 *         schema:
 *           type: string
 *           enum: [INCOME, EXPENSE]
 *           default: EXPENSE
 *         description: The transaction type to aggregate
 *       - in: query
 *         name: month
 *         schema:
 *           type: integer
 *           minimum: 1
 *           maximum: 12
 *         description: Optional month (1-12) for monthly statistics & previous-month comparison (ignored if startDate/endDate is provided)
 *       - in: query
 *         name: year
 *         schema:
 *           type: integer
 *           example: 2026
 *         description: Optional 4-digit year (ignored if startDate/endDate is provided)
 *       - in: query
 *         name: startDate
 *         schema:
 *           type: string
 *           format: date
 *         description: Start date (inclusive, YYYY-MM-DD). Overrides month/year when provided.
 *       - in: query
 *         name: endDate
 *         schema:
 *           type: string
 *           format: date
 *         description: End date (inclusive, YYYY-MM-DD). Overrides month/year when provided.
 *     responses:
 *       200:
 *         description: Category statistics calculated successfully
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                   example: true
 *                 total:
 *                   type: number
 *                   example: 8500000
 *                 comparison:
 *                   type: object
 *                   properties:
 *                     currentMonth:
 *                       type: integer
 *                       example: 12
 *                     currentYear:
 *                       type: integer
 *                       example: 2026
 *                     previousMonth:
 *                       type: integer
 *                       example: 11
 *                     previousYear:
 *                       type: integer
 *                       example: 2026
 *                     currentTotal:
 *                       type: number
 *                       example: 8500000
 *                     previousTotal:
 *                       type: number
 *                       example: 7000000
 *                     difference:
 *                       type: number
 *                       example: 1500000
 *                     percentageChange:
 *                       type: number
 *                       example: 21.43
 *                     trend:
 *                       type: string
 *                       enum: [UP, DOWN, SAME]
 *                       example: UP
 *                 data:
 *                   type: array
 *                   items:
 *                     type: object
 *                     properties:
 *                       categoryId:
 *                         type: string
 *                         example: 6a4f52547b489e3a0c9a8081
 *                       categoryName:
 *                         type: string
 *                         example: Ăn uống
 *                       color:
 *                         type: string
 *                         example: "#10B981"
 *                       icon:
 *                         type: string
 *                         example: utensils
 *                       totalAmount:
 *                         type: number
 *                         example: 4500000
 *                       percentage:
 *                         type: number
 *                         example: 52.94
 *                       previousAmount:
 *                         type: number
 *                         example: 4000000
 *                       difference:
 *                         type: number
 *                         example: 500000
 *                       percentageChange:
 *                         type: number
 *                         example: 12.5
 *                       trend:
 *                         type: string
 *                         enum: [UP, DOWN, SAME]
 *                         example: UP
 *       400:
 *         description: Invalid input or parameters
 *       401:
 *         description: Access denied or invalid token
 *       500:
 *         description: Server error
 */
router.get('/category-statistics', authenticateToken, expenseController.getCategoryStatistics);

/**
 * @swagger
 * /expenses/{id}:
 *   get:
 *     summary: Retrieve a single financial transaction by ID
 *     tags: [Expenses]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *         description: The MongoDB ID of the expense record
 *     responses:
 *       200:
 *         description: Expense record retrieved successfully
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                   example: true
 *                 data:
 *                   $ref: '#/components/schemas/Expense'
 *       401:
 *         description: Access denied or invalid token
 *       404:
 *         description: Expense record not found
 *       500:
 *         description: Server error
 */
router.get('/:id', authenticateToken, expenseController.getExpenseById);

/**
 * @swagger
 * /expenses/{id}:
 *   put:
 *     summary: Update an existing financial transaction
 *     tags: [Expenses]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *         description: The MongoDB ID of the expense record to update
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               amount:
 *                 type: number
 *                 example: 60000
 *               type:
 *                 type: string
 *                 enum: [INCOME, EXPENSE]
 *                 example: EXPENSE
 *               categoryId:
 *                 type: string
 *                 example: 6a4f52547b489e3a0c9a8081
 *               note:
 *                 type: string
 *                 example: Mua cơm trưa (Sửa đổi)
 *               paymentMethod:
 *                 type: string
 *                 example: CARD
 *               transactionDate:
 *                 type: string
 *                 format: date-time
 *                 example: 2026-07-09T13:00:00.000Z
 *     responses:
 *       200:
 *         description: Expense record updated successfully
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                   example: true
 *                 message:
 *                   type: string
 *                   example: Expense record updated successfully.
 *                 data:
 *                   $ref: '#/components/schemas/Expense'
 *       400:
 *         description: Invalid input or missing fields
 *       401:
 *         description: Access denied or invalid token
 *       404:
 *         description: Expense record or Category not found
 *       500:
 *         description: Server error
 */
router.put('/:id', authenticateToken, expenseController.updateExpense);

/**
 * @swagger
 * /expenses/{id}:
 *   delete:
 *     summary: Soft delete a financial transaction by ID
 *     description: Marks the expense record as soft-deleted by setting status to DELETED and deletedAt timestamp.
 *     tags: [Expenses]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *         description: The MongoDB ID of the expense record to soft delete
 *     responses:
 *       200:
 *         description: Expense record soft-deleted successfully
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                   example: true
 *                 message:
 *                   type: string
 *                   example: Expense record soft deleted successfully.
 *                 data:
 *                   $ref: '#/components/schemas/Expense'
 *       400:
 *         description: Expense record is already soft-deleted
 *       401:
 *         description: Access denied or invalid token
 *       404:
 *         description: Expense record not found
 *       500:
 *         description: Server error
 */
router.delete('/:id', authenticateToken, expenseController.deleteExpense);

/**
 * @swagger
 * /expenses/{id}/restore:
 *   patch:
 *     summary: Restore a soft-deleted expense record
 *     description: Restores an expense record from soft-deleted (DELETED) status back to ACTIVE.
 *     tags: [Expenses]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *         description: The MongoDB ID of the soft-deleted expense record to restore
 *     responses:
 *       200:
 *         description: Expense record restored successfully
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                   example: true
 *                 message:
 *                   type: string
 *                   example: Expense record restored successfully.
 *                 data:
 *                   $ref: '#/components/schemas/Expense'
 *       400:
 *         description: Expense record is not in soft-deleted status
 *       401:
 *         description: Access denied or invalid token
 *       404:
 *         description: Expense record not found
 *       500:
 *         description: Server error
 */
router.patch('/:id/restore', authenticateToken, expenseController.restoreExpense);

/**
 * @swagger
 * /expenses/{id}/purge:
 *   delete:
 *     summary: Permanently hide a soft-deleted expense record (soft-hard delete)
 *     description: Marks an expense record in DELETED status as PURGED with a purgedAt timestamp. The record will no longer appear in any user-facing API (including Trash), while remaining preserved in MongoDB.
 *     tags: [Expenses]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *         description: The MongoDB ID of the soft-deleted expense record to purge
 *     responses:
 *       200:
 *         description: Expense record purged successfully
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                   example: true
 *                 message:
 *                   type: string
 *                   example: Expense record permanently deleted from your view.
 *       400:
 *         description: Expense record must be soft-deleted first before purging
 *       401:
 *         description: Access denied or invalid token
 *       404:
 *         description: Expense record not found
 *       500:
 *         description: Server error
 */
router.delete('/:id/purge', authenticateToken, expenseController.purgeExpense);

module.exports = router;
