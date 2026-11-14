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
 * /notifications/uncompleted-habits:
 *   get:
 *     summary: Retrieve a list of uncompleted daily habits and generate reminder notifications
 *     tags: [Notifications]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Check completed successfully. Returns list of uncompleted daily habits and notifications.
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
 *                     uncompletedHabitsCount:
 *                       type: integer
 *                       example: 2
 *                     uncompletedHabits:
 *                       type: array
 *                       items:
 *                         type: object
 *                         properties:
 *                           id:
 *                             type: string
 *                           name:
 *                             type: string
 *                           description:
 *                             type: string
 *                           frequency:
 *                             type: string
 *                     notifications:
 *                       type: array
 *                       items:
 *                         $ref: '#/components/schemas/Notification'
 *       401:
 *         description: Access denied or invalid token
 *       500:
 *         description: Server error
 */
router.get('/uncompleted-habits', authenticateToken, notificationController.getUncompletedHabitsNotifications);

/**
 * @swagger
 * /notifications/uncompleted-tasks:
 *   get:
 *     summary: Retrieve a list of uncompleted tasks or uncompleted subtasks for the user
 *     tags: [Notifications]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: type
 *         schema:
 *           type: string
 *           enum: [all, tasks, subtasks]
 *           default: all
 *         description: Filter mode - 'all' (uncompleted tasks or tasks with pending subtasks), 'tasks' (uncompleted parent tasks), 'subtasks' (tasks with pending subtasks)
 *       - in: query
 *         name: priority
 *         schema:
 *           type: string
 *           enum: [LOW, MEDIUM, HIGH]
 *         description: Filter tasks by priority level
 *       - in: query
 *         name: isOverdue
 *         schema:
 *           type: boolean
 *         description: Filter tasks by overdue status (deadline has passed and task is not DONE)
 *       - in: query
 *         name: search
 *         schema:
 *           type: string
 *         description: Search keyword matching task title, description, or subtask title
 *       - in: query
 *         name: createNotification
 *         schema:
 *           type: boolean
 *           default: false
 *         description: If true, automatically generates reminder notifications in DB for uncompleted tasks if not already created today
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
 *         description: Number of records per page (set to 0 to retrieve all without pagination)
 *     responses:
 *       200:
 *         description: Uncompleted tasks and pending subtasks retrieved successfully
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
 *                         totalUncompletedTasks:
 *                           type: integer
 *                           example: 4
 *                         totalUncompletedSubtasks:
 *                           type: integer
 *                           example: 6
 *                         totalOverdueTasks:
 *                           type: integer
 *                           example: 1
 *                         totalTasksWithPendingSubtasks:
 *                           type: integer
 *                           example: 3
 *                     tasks:
 *                       type: array
 *                       items:
 *                         type: object
 *                         properties:
 *                           _id:
 *                             type: string
 *                           title:
 *                             type: string
 *                           description:
 *                             type: string
 *                           priority:
 *                             type: string
 *                           status:
 *                             type: string
 *                           isTaskCompleted:
 *                             type: boolean
 *                           deadline:
 *                             type: string
 *                             format: date-time
 *                           isOverdue:
 *                             type: boolean
 *                           daysRemaining:
 *                             type: integer
 *                           subtasksCount:
 *                             type: integer
 *                           uncompletedSubtasksCount:
 *                             type: integer
 *                           completedSubtasksCount:
 *                             type: integer
 *                           uncompletedSubtasks:
 *                             type: array
 *                             items:
 *                               type: object
 *                     uncompletedSubtasks:
 *                       type: array
 *                       items:
 *                         type: object
 *                         properties:
 *                           subtaskId:
 *                             type: string
 *                           title:
 *                             type: string
 *                           isCompleted:
 *                             type: boolean
 *                           taskId:
 *                             type: string
 *                           taskTitle:
 *                             type: string
 *                           taskPriority:
 *                             type: string
 *                           taskStatus:
 *                             type: string
 *                           isOverdue:
 *                             type: boolean
 *                 pagination:
 *                   type: object
 *                   properties:
 *                     total:
 *                       type: integer
 *                       example: 4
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
router.get('/uncompleted-tasks', authenticateToken, notificationController.getUncompletedTasksNotifications);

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
 * /notifications/{id}:
 *   delete:
 *     summary: Soft delete a notification by ID
 *     description: Marks the notification as soft-deleted by setting status to DELETED and deletedAt timestamp. Can also permanently delete if ?permanent=true is provided.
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
 *       - in: query
 *         name: permanent
 *         required: false
 *         schema:
 *           type: boolean
 *         description: Set to true to permanently delete (notification must be in soft-deleted status first)
 *     responses:
 *       200:
 *         description: Notification soft-deleted (or permanently deleted) successfully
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
 *         description: Notification is already soft-deleted or not in soft-deleted status when attempting permanent delete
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
 * /notifications/{id}/permanent:
 *   delete:
 *     summary: Permanently delete a soft-deleted notification
 *     description: Permanently removes a notification from the database. The notification must already be in soft-deleted (DELETED) status.
 *     tags: [Notifications]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *         description: The MongoDB ID of the soft-deleted notification to permanently remove
 *     responses:
 *       200:
 *         description: Notification permanently deleted successfully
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
 *                   example: Notification permanently deleted successfully.
 *       400:
 *         description: Notification is not in soft-deleted status
 *       401:
 *         description: Access denied or invalid token
 *       404:
 *         description: Notification not found
 *       500:
 *         description: Server error
 */
router.delete('/:id/permanent', authenticateToken, notificationController.permanentDeleteNotification);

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

module.exports = router;
