const express = require('express');
const router = express.Router();
const notificationController = require('../controllers/notificationControllers');
const { authenticateToken } = require('../middleware/auth');

/**
 * @swagger
 * components:
 *   schemas:
 *     Notification:
 *       type: object
 *       required:
 *         - userId
 *         - title
 *         - message
 *       properties:
 *         _id:
 *           type: string
 *           description: The auto-generated MongoDB ID of the notification
 *         userId:
 *           type: string
 *           description: The MongoDB ID of the user who owns this notification
 *         taskId:
 *           type: string
 *           nullable: true
 *           description: The MongoDB ID of the associated task (if any)
 *         title:
 *           type: string
 *           description: The title of the notification
 *           example: Cảnh báo Deadline
 *         message:
 *           type: string
 *           description: Detailed message of the notification
 *           example: Công việc 'Làm báo cáo MLN131' sắp đến hạn chót.
 *         type:
 *           type: string
 *           enum: [OVERDUE, APPROACHING, GENERAL]
 *           description: The type category of the notification
 *           example: APPROACHING
 *         isRead:
 *           type: boolean
 *           description: Read status of the notification
 *           example: false
 *         status:
 *           type: string
 *           enum: [ACTIVE, DELETED]
 *           description: Notification status (DELETED indicates soft-deleted)
 *         deletedAt:
 *           type: string
 *           format: date-time
 *           description: Timestamp when the notification was soft-deleted
 *           nullable: true
 *         createdAt:
 *           type: string
 *           format: date-time
 *         updatedAt:
 *           type: string
 *           format: date-time
 */

/**
 * @swagger
 * tags:
 *   name: Notifications
 *   description: Notification management endpoints
 */

/**
 * @swagger
 * /notifications:
 *   get:
 *     summary: Retrieve a list of notifications for the authenticated user
 *     tags: [Notifications]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: isRead
 *         schema:
 *           type: string
 *           enum: [true, false]
 *         description: Filter notifications by read status
 *       - in: query
 *         name: page
 *         schema:
 *           type: integer
 *           default: 1
 *         description: Page number for pagination
 *       - in: query
 *         name: limit
 *         schema:
 *           type: integer
 *           default: 20
 *         description: Number of records per page
 *     responses:
 *       200:
 *         description: A list of notifications retrieved successfully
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
 *                     $ref: '#/components/schemas/Notification'
 *                 pagination:
 *                   type: object
 *                   properties:
 *                     total:
 *                       type: integer
 *                       example: 5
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
router.get('/', authenticateToken, notificationController.getNotifications);

/**
 * @swagger
 * /notifications/read-all:
 *   put:
 *     summary: Mark all unread notifications of the current user as read
 *     tags: [Notifications]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: All notifications marked as read successfully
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
 *                   example: All notifications marked as read.
 *                 data:
 *                   type: object
 *                   properties:
 *                     modifiedCount:
 *                       type: integer
 *                       example: 3
 *       401:
 *         description: Access denied or invalid token
 *       500:
 *         description: Server error
 */
router.put('/read-all', authenticateToken, notificationController.markAllAsRead);

/**
 * @swagger
 * /notifications/{id}/read:
 *   put:
 *     summary: Mark a single notification as read
 *     tags: [Notifications]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *         description: The MongoDB ID of the notification to mark as read
 *     responses:
 *       200:
 *         description: Notification marked as read successfully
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
 *                   example: Notification marked as read.
 *                 data:
 *                   $ref: '#/components/schemas/Notification'
 *       401:
 *         description: Access denied or invalid token
 *       404:
 *         description: Notification not found or not owned by user
 *       500:
 *         description: Server error
 */
router.put('/:id/read', authenticateToken, notificationController.markAsRead);

/**
 * @swagger
 * /notifications/{id}/unread:
 *   put:
 *     summary: Mark a single notification as unread
 *     tags: [Notifications]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *         description: The MongoDB ID of the notification to mark as unread
 *     responses:
 *       200:
 *         description: Notification marked as unread successfully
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
 *                   example: Notification marked as unread.
 *                 data:
 *                   $ref: '#/components/schemas/Notification'
 *       401:
 *         description: Access denied or invalid token
 *       404:
 *         description: Notification not found or not owned by user
 *       500:
 *         description: Server error
 */
router.put('/:id/unread', authenticateToken, notificationController.markAsUnread);

/**
 * @swagger
 * /notifications/{id}:
 *   delete:
 *     summary: Soft delete a notification by ID
 *     description: Marks the notification as soft-deleted by setting status to DELETED and deletedAt timestamp.
 *     tags: [Notifications]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *         description: The MongoDB ID of the notification to soft delete
 *     responses:
 *       200:
 *         description: Notification soft-deleted successfully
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
 *                   example: Notification soft deleted successfully.
 *                 data:
 *                   $ref: '#/components/schemas/Notification'
 *       400:
 *         description: Notification is already soft-deleted
 *       401:
 *         description: Access denied or invalid token
 *       404:
 *         description: Notification not found
 *       500:
 *         description: Server error
 */
router.delete('/:id', authenticateToken, notificationController.deleteNotification);

/**
 * @swagger
 * /notifications/{id}/restore:
 *   patch:
 *     summary: Restore a soft-deleted notification
 *     description: Restores a notification from soft-deleted (DELETED) status back to ACTIVE.
 *     tags: [Notifications]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *         description: The MongoDB ID of the soft-deleted notification to restore
 *     responses:
 *       200:
 *         description: Notification restored successfully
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
 *                   example: Notification restored successfully.
 *                 data:
 *                   $ref: '#/components/schemas/Notification'
 *       400:
 *         description: Notification is not in soft-deleted status
 *       401:
 *         description: Access denied or invalid token
 *       404:
 *         description: Notification not found
 *       500:
 *         description: Server error
 */
router.patch('/:id/restore', authenticateToken, notificationController.restoreNotification);

/**
 * @swagger
 * /notifications/{id}/purge:
 *   delete:
 *     summary: Permanently hide a soft-deleted notification (soft-hard delete)
 *     description: Marks a notification in DELETED status as PURGED with a purgedAt timestamp. The notification will no longer appear in any user-facing API (including Trash), while remaining preserved in MongoDB.
 *     tags: [Notifications]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *         description: The MongoDB ID of the soft-deleted notification to purge
 *     responses:
 *       200:
 *         description: Notification purged successfully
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
 *                   example: Notification permanently deleted from your view.
 *       400:
 *         description: Notification must be soft-deleted first before purging
 *       401:
 *         description: Access denied or invalid token
 *       404:
 *         description: Notification not found
 *       500:
 *         description: Server error
 */
router.delete('/:id/purge', authenticateToken, notificationController.purgeNotification);

module.exports = router;
