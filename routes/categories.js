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
 *           enum: [ACTIVE, DELETED]
 *           description: Category status (DELETED indicates soft-deleted)
 *         deletedAt:
 *           type: string
 *           format: date-time
 *           description: Timestamp when the category was soft-deleted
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
 *     summary: Soft delete a category by ID
 *     description: Marks the category as soft-deleted by setting status to DELETED. Can also permanently delete if ?permanent=true is provided. Category cannot be deleted if active transaction records exist.
 *     tags: [Categories]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *         description: The MongoDB ID of the category to soft delete
 *       - in: query
 *         name: permanent
 *         required: false
 *         schema:
 *           type: boolean
 *         description: Set to true to permanently delete (category must be in soft-deleted status first)
 *     responses:
 *       200:
 *         description: Category soft-deleted (or permanently deleted) successfully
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
 *                   example: Category soft deleted successfully.
 *                 data:
 *                   $ref: '#/components/schemas/Category'
 *       400:
 *         description: Category contains active transaction records or already soft-deleted
 *       401:
 *         description: Access denied or invalid token
 *       404:
 *         description: Category not found
 *       500:
 *         description: Server error
 */
router.delete('/:id', authenticateToken, categoryController.deleteCategory);

/**
 * @swagger
 * /categories/{id}/permanent:
 *   delete:
 *     summary: Permanently delete a soft-deleted category
 *     description: Permanently removes a category from the database. The category must already be in soft-deleted (DELETED) status and have no active transaction records.
 *     tags: [Categories]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *         description: The MongoDB ID of the soft-deleted category to permanently delete
 *     responses:
 *       200:
 *         description: Category permanently deleted successfully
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
 *                   example: Category permanently deleted successfully.
 *       400:
 *         description: Category is not in soft-deleted status or has active transaction records
 *       401:
 *         description: Access denied or invalid token
 *       404:
 *         description: Category not found
 *       500:
 *         description: Server error
 */
router.delete('/:id/permanent', authenticateToken, categoryController.permanentDeleteCategory);

/**
 * @swagger
 * /categories/{id}/restore:
 *   patch:
 *     summary: Restore a soft-deleted category
 *     description: Restores a category from soft-deleted (DELETED) status back to ACTIVE. Only soft-deleted categories can be restored. Returns 409 if a category with the same name already exists.
 *     tags: [Categories]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *         description: The MongoDB ID of the soft-deleted category to restore
 *     responses:
 *       200:
 *         description: Category restored successfully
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
 *                   example: Category restored successfully.
 *                 data:
 *                   $ref: '#/components/schemas/Category'
 *       400:
 *         description: Category is not in soft-deleted status
 *       401:
 *         description: Access denied or invalid token
 *       404:
 *         description: Category not found
 *       409:
 *         description: Conflict - a category with the same name already exists
 *       500:
 *         description: Server error
 */
router.patch('/:id/restore', authenticateToken, categoryController.restoreCategory);

module.exports = router;
