const express = require('express');
const router = express.Router();
const categoryController = require('../controllers/categoryControllers');
const { authenticateToken } = require('../middleware/auth');

/**
 * @swagger
 * tags:
 *   name: Categories
 *   description: Financial categories management (Income/Expense)
 */

/**
 * @swagger
 * components:
 *   schemas:
 *     Category:
 *       type: object
 *       required:
 *         - name
 *         - userId
 *         - type
 *       properties:
 *         _id:
 *           type: string
 *           description: The auto-generated MongoDB ID of the category
 *         userId:
 *           type: string
 *           description: The MongoDB ID of the user who owns this category
 *         name:
 *           type: string
 *           description: The name of the category
 *         icon:
 *           type: string
 *           description: Icon class or identifier
 *         color:
 *           type: string
 *           description: Color hex code
 *         type:
 *           type: string
 *           enum: [INCOME, EXPENSE]
 *           description: Category type
 *         status:
 *           type: string
 *           enum: [ACTIVE, PURGED]
 *           description: Category status (PURGED hides the category from all user-facing APIs while keeping the MongoDB record)
 *         purgedAt:
 *           type: string
 *           format: date-time
 *           description: Timestamp when the category was purged
 *           nullable: true
 *         createdAt:
 *           type: string
 *           format: date-time
 */

/**
 * @swagger
 * /categories:
 *   post:
 *     summary: Create a new financial category
 *     tags: [Categories]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - name
 *               - type
 *             properties:
 *               name:
 *                 type: string
 *                 example: Ăn uống
 *               icon:
 *                 type: string
 *                 example: utensils
 *               color:
 *                 type: string
 *                 example: "#10B981"
 *               type:
 *                 type: string
 *                 enum: [INCOME, EXPENSE]
 *                 example: EXPENSE
 *     responses:
 *       201:
 *         description: Category created successfully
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
 *                   example: Category created successfully.
 *                 data:
 *                   $ref: '#/components/schemas/Category'
 *       400:
 *         description: Invalid input or category name already exists for this type
 *       401:
 *         description: Access denied or invalid token
 *       500:
 *         description: Server error
 */
router.post('/', authenticateToken, categoryController.createCategory);

/**
 * @swagger
 * /categories:
 *   get:
 *     summary: Retrieve all categories for the authenticated user
 *     tags: [Categories]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: type
 *         schema:
 *           type: string
 *           enum: [INCOME, EXPENSE]
 *         description: Optional filter by type (INCOME or EXPENSE)
 *     responses:
 *       200:
 *         description: A list of categories retrieved successfully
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
 *                     $ref: '#/components/schemas/Category'
 *       401:
 *         description: Access denied or invalid token
 *       500:
 *         description: Server error
 */
router.get('/', authenticateToken, categoryController.getCategories);

/**
 * @swagger
 * /categories/{id}:
 *   get:
 *     summary: Retrieve a single category by ID
 *     tags: [Categories]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *         description: The MongoDB ID of the category
 *     responses:
 *       200:
 *         description: Category retrieved successfully
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                   example: true
 *                 data:
 *                   $ref: '#/components/schemas/Category'
 *       401:
 *         description: Access denied or invalid token
 *       404:
 *         description: Category not found
 *       500:
 *         description: Server error
 */
router.get('/:id', authenticateToken, categoryController.getCategoryById);

/**
 * @swagger
 * /categories/{id}:
 *   put:
 *     summary: Update an existing category
 *     tags: [Categories]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *         description: The MongoDB ID of the category to update
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               name:
 *                 type: string
 *                 example: Ăn tiệm
 *               icon:
 *                 type: string
 *                 example: pizza
 *               color:
 *                 type: string
 *                 example: "#EF4444"
 *               type:
 *                 type: string
 *                 enum: [INCOME, EXPENSE]
 *                 example: EXPENSE
 *     responses:
 *       200:
 *         description: Category updated successfully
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
 *                   example: Category updated successfully.
 *                 data:
 *                   $ref: '#/components/schemas/Category'
 *       400:
 *         description: Invalid input or category name empty or duplicate name
 *       401:
 *         description: Access denied or invalid token
 *       404:
 *         description: Category not found
 *       500:
 *         description: Server error
 */
router.put('/:id', authenticateToken, categoryController.updateCategory);

/**
 * @swagger
 * /categories/{id}:
 *   delete:
 *     summary: Permanently hide a category by ID (direct purge)
 *     description: Directly marks the category as PURGED with a purgedAt timestamp so it disappears from all user-facing APIs while remaining preserved in MongoDB. Cannot delete if active transaction records exist.
 *     tags: [Categories]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *         description: The MongoDB ID of the category to delete
 *     responses:
 *       200:
 *         description: Category purged successfully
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
 *                   example: Category permanently removed from your view.
 *       400:
 *         description: Category contains active transaction records
 *       401:
 *         description: Access denied or invalid token
 *       404:
 *         description: Category not found
 *       500:
 *         description: Server error
 */
router.delete('/:id', authenticateToken, categoryController.deleteCategory);

module.exports = router;
