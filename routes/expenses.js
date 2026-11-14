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
 *         name: startDate
 *         schema:
 *           type: string
 *           format: date
 *         description: Filter transactions starting from this date (inclusive)
 *       - in: query
 *         name: endDate
 *         schema:
 *           type: string
 *           format: date
 *         description: Filter transactions up to this date (inclusive)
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
 *     summary: Retrieve monthly summary, recent transactions, and 7-day trend
 *     tags: [Expenses]
 *     security:
 *       - bearerAuth: []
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
 *     summary: Retrieve category breakdown percentages and sums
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
 *         name: startDate
 *         schema:
 *           type: string
 *           format: date
 *         description: Start date (inclusive). Defaults to start of current month.
 *       - in: query
 *         name: endDate
 *         schema:
 *           type: string
 *           format: date
 *         description: End date (inclusive). Defaults to end of current month.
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
 *     description: Marks the expense record as soft-deleted by setting status to DELETED and deletedAt timestamp. Can also permanently delete if ?permanent=true is provided.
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
 *       - in: query
 *         name: permanent
 *         required: false
 *         schema:
 *           type: boolean
 *         description: Set to true to permanently delete (record must be in soft-deleted status first)
 *     responses:
 *       200:
 *         description: Expense record soft-deleted (or permanently deleted) successfully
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
 *         description: Expense record is already soft-deleted or not in soft-deleted status when attempting permanent delete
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
 * /expenses/{id}/permanent:
 *   delete:
 *     summary: Permanently delete a soft-deleted expense record
 *     description: Permanently removes an expense transaction record from the database. The record must already be in soft-deleted (DELETED) status.
 *     tags: [Expenses]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *         description: The MongoDB ID of the soft-deleted expense record to permanently remove
 *     responses:
 *       200:
 *         description: Expense record permanently deleted successfully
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
 *                   example: Expense record permanently deleted successfully.
 *       400:
 *         description: Expense record is not in soft-deleted status
 *       401:
 *         description: Access denied or invalid token
 *       404:
 *         description: Expense record not found
 *       500:
 *         description: Server error
 */
router.delete('/:id/permanent', authenticateToken, expenseController.permanentDeleteExpense);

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

module.exports = router;
