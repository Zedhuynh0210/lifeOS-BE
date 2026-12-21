const express = require('express');
const router = express.Router();
const taskController = require('../controllers/taskControllers');
const { authenticateToken } = require('../middleware/auth');
const { requirePlanFeature } = require('../middleware/subscription');

/**
 * @swagger
 * components:
 *   schemas:
 *     Task:
 *       type: object
 *       required:
 *         - title
 *         - userId
 *       properties:
 *         _id:
 *           type: string
 *           description: The auto-generated MongoDB ID of the task
 *         title:
 *           type: string
 *           description: The title of the task
 *         description:
 *           type: string
 *           description: Detailed description of the task
 *         priority:
 *           type: string
 *           enum: [LOW, MEDIUM, HIGH]
 *           description: Priority level of the task
 *         status:
 *           type: string
 *           enum: [TODO, IN_PROGRESS, IN_REVIEW, DONE, DELETED]
 *           description: The progress status of the task (DELETED indicates soft-deleted)
 *         deletedAt:
 *           type: string
 *           format: date-time
 *           description: Timestamp when the task was soft-deleted
 *           nullable: true
 *         deadline:
 *           type: string
 *           format: date-time
 *           description: Due date and time of the task
 *         tags:
 *           type: array
 *           items:
 *             type: string
 *           description: List of tag strings associated with the task
 *         subtasks:
 *           type: array
 *           items:
 *             type: object
 *             properties:
 *               _id:
 *                 type: string
 *                 description: The auto-generated MongoDB ID of the subtask
 *               title:
 *                 type: string
 *                 description: The title of the subtask
 *               isCompleted:
 *                 type: boolean
 *                 description: Completion status of the subtask
 *           description: List of nested subtask checklist items
 *         userId:
 *           type: string
 *           description: The MongoDB ID of the user who owns this task
 *         completedAt:
 *           type: string
 *           format: date-time
 *           description: Timestamp when the task was marked completed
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
 *   name: Tasks
 *   description: Task management endpoints
 */

/**
 * @swagger
 * /tasks:
 *   post:
 *     summary: Create a new task
 *     tags: [Tasks]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - title
 *             properties:
 *               title:
 *                 type: string
 *                 description: The title of the task
 *                 example: Learn React Native
 *               description:
 *                 type: string
 *                 description: Detailed description of the task
 *                 example: Complete the crash course and build a simple app
 *               priority:
 *                 type: string
 *                 enum: [LOW, MEDIUM, HIGH]
 *                 description: Priority level of the task
 *                 example: HIGH
 *               deadline:
 *                 type: string
 *                 format: date-time
 *                 description: Due date for the task
 *                 example: 2026-06-20T17:00:00.000Z
 *               tags:
 *                 type: array
 *                 items:
 *                   type: string
 *                 description: Custom tags to filter tasks
 *                 example: ["coding", "mobile", "study"]
 *     responses:
 *       201:
 *         description: Task created successfully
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
 *                   example: Task created successfully.
 *                 data:
 *                   $ref: '#/components/schemas/Task'
 *       400:
 *         description: Missing fields or validation errors
 *       401:
 *         description: Access denied or invalid token
 *       500:
 *         description: Server error
 */
router.get('/', authenticateToken, taskController.getTasks);

/**
 * @swagger
 * /tasks:
 *   get:
 *     summary: Retrieve a list of tasks for the authenticated user
 *     tags: [Tasks]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: status
 *         schema:
 *           type: string
 *         description: Comma-separated list of statuses to filter by (e.g., TODO,IN_PROGRESS,IN_REVIEW,DONE)
 *       - in: query
 *         name: priority
 *         schema:
 *           type: string
 *         description: Comma-separated list of priorities to filter by (e.g., LOW,MEDIUM,HIGH)
 *       - in: query
 *         name: tags
 *         schema:
 *           type: string
 *         description: Comma-separated list of tags to filter by
 *       - in: query
 *         name: search
 *         schema:
 *           type: string
 *         description: Search query matching task title or description
 *       - in: query
 *         name: date
 *         schema:
 *           type: string
 *           example: "2026-12-07"
 *         description: Filter tasks whose deadline falls on a specific date (YYYY-MM-DD, Vietnam timezone)
 *       - in: query
 *         name: startDate
 *         schema:
 *           type: string
 *           example: "2026-12-01"
 *         description: Filter tasks with deadline on or after this date (YYYY-MM-DD)
 *       - in: query
 *         name: endDate
 *         schema:
 *           type: string
 *           example: "2026-12-07"
 *         description: Filter tasks with deadline on or before this date (YYYY-MM-DD)
 *       - in: query
 *         name: noDeadline
 *         schema:
 *           type: boolean
 *         description: Set to true to retrieve only tasks without a deadline (Backlog / No Date)
 *       - in: query
 *         name: sortBy
 *         schema:
 *           type: string
 *           default: createdAt
 *         description: Field to sort by (e.g., createdAt, deadline, title)
 *       - in: query
 *         name: order
 *         schema:
 *           type: string
 *           enum: [asc, desc]
 *           default: desc
 *         description: Sorting order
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
 *           default: 10
 *         description: Number of records per page
 *     responses:
 *       200:
 *         description: A list of tasks retrieved successfully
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
 *                     $ref: '#/components/schemas/Task'
 *                 pagination:
 *                   type: object
 *                   properties:
 *                     total:
 *                       type: integer
 *                       example: 12
 *                     page:
 *                       type: integer
 *                       example: 1
 *                     limit:
 *                       type: integer
 *                       example: 10
 *                     pages:
 *                       type: integer
 *                       example: 2
 *       401:
 *         description: Access denied or invalid token
 *       500:
 *         description: Server error
 */
router.post('/', authenticateToken, taskController.createTask);

/**
 * @swagger
 * /tasks/analytics:
 *   get:
 *     summary: Retrieve dashboard task analytics and completion rates
 *     tags: [Tasks]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Dashboard analytics retrieved successfully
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
 *                     totalTasks:
 *                       type: integer
 *                       description: The total number of tasks owned by the user
 *                       example: 10
 *                     todoCount:
 *                       type: integer
 *                       description: Count of tasks in TODO status
 *                       example: 3
 *                     inProgressCount:
 *                       type: integer
 *                       description: Count of tasks in IN_PROGRESS status
 *                       example: 4
 *                     inReviewCount:
 *                       type: integer
 *                       description: Count of tasks in IN_REVIEW status
 *                       example: 2
 *                     completedCount:
 *                       type: integer
 *                       description: Count of tasks in DONE status
 *                       example: 3
 *                     completionRate:
 *                       type: integer
 *                       description: Completion percentage based on completed tasks
 *                       example: 30
 *                     completionRateDisplay:
 *                       type: string
 *                       description: Formatted completion rate string
 *                       example: "30%"
 *       401:
 *         description: Access denied or invalid token
 *       500:
 *         description: Server error
 */
router.get('/analytics', authenticateToken, taskController.getTaskAnalytics);

/**
 * @swagger
 * /tasks/dashboard:
 *   get:
 *     summary: Retrieve dashboard task analytics and completion rates
 *     tags: [Tasks]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Dashboard statistics retrieved successfully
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
 *                     totalTasksCount:
 *                       type: integer
 *                       example: 10
 *                     completionRate:
 *                       type: integer
 *                       example: 30
 *                     statusCounts:
 *                       type: object
 *                       properties:
 *                         todo:
 *                           type: integer
 *                           example: 3
 *                         inProgress:
 *                           type: integer
 *                           example: 4
 *                         inReview:
 *                           type: integer
 *                           example: 2
 *                         completed:
 *                           type: integer
 *                           example: 3
 *                         overdue:
 *                           type: integer
 *                           example: 1
 *                     priorityCounts:
 *                       type: object
 *                       properties:
 *                         high:
 *                           type: integer
 *                           example: 2
 *                         medium:
 *                           type: integer
 *                           example: 5
 *                         low:
 *                           type: integer
 *                           example: 3
 *                     upcomingTasks:
 *                       type: array
 *                       items:
 *                         type: object
 *                         properties:
 *                           id:
 *                             type: string
 *                           title:
 *                             type: string
 *                           priority:
 *                             type: string
 *                           status:
 *                             type: string
 *                           deadline:
 *                             type: string
 *                     recentTasks:
 *                       type: array
 *                       items:
 *                         type: object
 *                         properties:
 *                           id:
 *                             type: string
 *                           title:
 *                             type: string
 *                           priority:
 *                             type: string
 *                           status:
 *                             type: string
 *                           deadline:
 *                             type: string
 *                           updatedAt:
 *                             type: string
 *                     weeklyCompletions:
 *                       type: array
 *                       items:
 *                         type: object
 *                         properties:
 *                           date:
 *                             type: string
 *                             example: "2026-07-06"
 *                           dayName:
 *                             type: string
 *                             example: "Thứ Hai"
 *                           completedCount:
 *                             type: integer
 *                             example: 2
 *       401:
 *         description: Access denied or invalid token
 *       500:
 *         description: Server error
 */
router.get('/dashboard', authenticateToken, taskController.getTasksDashboard);

/**
 * @swagger
 * /tasks/{id}:
 *   get:
 *     summary: Retrieve a single task by ID
 *     tags: [Tasks]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *         description: The MongoDB ID of the task to retrieve
 *     responses:
 *       200:
 *         description: Task retrieved successfully
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                   example: true
 *                 data:
 *                   $ref: '#/components/schemas/Task'
 *       401:
 *         description: Access denied or invalid token
 *       404:
 *         description: Task not found or not owned by user
 *       500:
 *         description: Server error
 */
/**
 * @swagger
 * /tasks/check-deadlines:
 *   post:
 *     summary: Check for overdue or approaching tasks
 *     tags: [Tasks]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Check completed successfully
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
 *                     overdue:
 *                       type: array
 *                       items:
 *                         $ref: '#/components/schemas/Task'
 *                     approaching:
 *                       type: array
 *                       items:
 *                         $ref: '#/components/schemas/Task'
 *       401:
 *         description: Access denied or invalid token
 *       500:
 *         description: Server error
 */
router.post('/check-deadlines', authenticateToken, taskController.checkDeadlines);

router.get('/:id', authenticateToken, taskController.getTaskById);

/**
 * @swagger
 * /tasks/{id}:
 *   put:
 *     summary: Update an existing task
 *     tags: [Tasks]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *         description: The MongoDB ID of the task to update
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               title:
 *                 type: string
 *                 description: The updated title of the task
 *                 example: Learn React Native & Redux
 *               description:
 *                 type: string
 *                 description: The updated detailed description of the task
 *                 example: Learn state management along with standard components
 *               priority:
 *                 type: string
 *                 enum: [LOW, MEDIUM, HIGH]
 *                 description: The updated priority level
 *                 example: MEDIUM
 *               deadline:
 *                 type: string
 *                 format: date-time
 *                 nullable: true
 *                 description: The updated due date (use empty string or null to reset)
 *                 example: 2026-06-28T23:59:59.000Z
 *               tags:
 *                 type: array
 *                 items:
 *                   type: string
 *                 description: The updated tags list
 *                 example: ["coding", "redux"]
 *     responses:
 *       200:
 *         description: Task updated successfully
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
 *                   example: Task updated successfully.
 *                 data:
 *                   $ref: '#/components/schemas/Task'
 *       400:
 *         description: Invalid input parameters or validation errors
 *       401:
 *         description: Access denied or invalid token
 *       404:
 *         description: Task not found or not owned by user
 *       500:
 *         description: Server error
 */
router.put('/:id', authenticateToken, taskController.updateTask);

/**
 * @swagger
 * /tasks/{id}/status:
 *   put:
 *     summary: Update the progress status of a task
 *     tags: [Tasks]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *         description: The MongoDB ID of the task to update
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - status
 *             properties:
 *               status:
 *                 type: string
 *                 enum: [TODO, IN_PROGRESS, IN_REVIEW, DONE]
 *                 description: The new status to transition the task into
 *                 example: DONE
 *     responses:
 *       200:
 *         description: Task status updated successfully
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
 *                   example: Task status updated successfully.
 *                 data:
 *                   $ref: '#/components/schemas/Task'
 *       400:
 *         description: Missing status or invalid status enum value
 *       401:
 *         description: Access denied or invalid token
 *       404:
 *         description: Task not found or not owned by user
 *       500:
 *         description: Server error
 */
router.put('/:id/status', authenticateToken, taskController.updateTaskStatus);

/**
 * @swagger
 * /tasks/{id}:
 *   delete:
 *     summary: Soft delete an existing task
 *     description: Marks the task as soft-deleted by setting status to DELETED and deletedAt timestamp.
 *     tags: [Tasks]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *         description: The MongoDB ID of the task to soft delete
 *     responses:
 *       200:
 *         description: Task soft-deleted successfully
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
 *                   example: Task soft deleted successfully.
 *                 data:
 *                   $ref: '#/components/schemas/Task'
 *       400:
 *         description: Task is already soft-deleted
 *       401:
 *         description: Access denied or invalid token
 *       404:
 *         description: Task not found or not owned by user
 *       500:
 *         description: Server error
 */
router.delete('/:id', authenticateToken, taskController.deleteTask);

/**
 * @swagger
 * /tasks/{id}/restore:
 *   patch:
 *     summary: Restore a soft-deleted task
 *     description: Restores a task from soft-deleted (DELETED) status back to TODO. Only tasks that are currently soft-deleted can be restored.
 *     tags: [Tasks]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *         description: The MongoDB ID of the soft-deleted task to restore
 *     responses:
 *       200:
 *         description: Task restored successfully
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
 *                   example: Task restored successfully.
 *                 data:
 *                   $ref: '#/components/schemas/Task'
 *       400:
 *         description: Task is not in soft-deleted status
 *       401:
 *         description: Access denied or invalid token
 *       404:
 *         description: Task not found or not owned by user
 *       500:
 *         description: Server error
 */
router.patch('/:id/restore', authenticateToken, taskController.restoreTask);

/**
 * @swagger
 * /tasks/{id}/purge:
 *   delete:
 *     summary: Permanently hide a soft-deleted task (soft-hard delete)
 *     description: Marks a task in DELETED status as PURGED with a purgedAt timestamp. The task will no longer appear in any user-facing API (including Trash), while remaining preserved in MongoDB.
 *     tags: [Tasks]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *         description: The MongoDB ID of the soft-deleted task to purge
 *     responses:
 *       200:
 *         description: Task purged successfully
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
 *                   example: Task permanently deleted from your view.
 *       400:
 *         description: Task must be soft-deleted first before purging
 *       401:
 *         description: Access denied or invalid token
 *       404:
 *         description: Task not found or not owned by user
 *       500:
 *         description: Server error
 */
router.delete('/:id/purge', authenticateToken, taskController.purgeTask);

/**
 * @swagger
 * /tasks/{id}/subtasks:
 *   post:
 *     summary: Add a subtask to an existing task
 *     tags: [Tasks]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *         description: The MongoDB ID of the task to add the subtask to
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - title
 *             properties:
 *               title:
 *                 type: string
 *                 description: The title of the subtask
 *                 example: Draft project introduction
 *               isCompleted:
 *                 type: boolean
 *                 description: Initial completion status (default false)
 *                 example: false
 *     responses:
 *       201:
 *         description: Subtask added successfully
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
 *                   example: Subtask added successfully.
 *                 data:
 *                   $ref: '#/components/schemas/Task'
 *                 subtask:
 *                   type: object
 *                   properties:
 *                     _id:
 *                       type: string
 *                     title:
 *                       type: string
 *                     isCompleted:
 *                       type: boolean
 *       400:
 *         description: Invalid input parameters or missing subtask title
 *       401:
 *         description: Access denied or invalid token
 *       404:
 *         description: Task not found or not owned by user
 *       500:
 *         description: Server error
 */
router.post('/:id/subtasks', authenticateToken, taskController.addSubtask);

/**
 * @swagger
 * /tasks/{id}/subtasks/{subtaskId}:
 *   put:
 *     summary: Update an existing subtask
 *     tags: [Tasks]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *         description: The MongoDB ID of the task
 *       - in: path
 *         name: subtaskId
 *         required: true
 *         schema:
 *           type: string
 *         description: The MongoDB ID of the subtask to update
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               title:
 *                 type: string
 *                 description: The updated title of the subtask
 *                 example: Refined project introduction
 *               isCompleted:
 *                 type: boolean
 *                 description: The updated completion status of the subtask
 *                 example: true
 *     responses:
 *       200:
 *         description: Subtask updated successfully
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
 *                   example: Subtask updated successfully.
 *                 data:
 *                   $ref: '#/components/schemas/Task'
 *       400:
 *         description: Invalid input parameters or empty subtask title
 *       401:
 *         description: Access denied or invalid token
 *       404:
 *         description: Task or subtask not found
 *       500:
 *         description: Server error
 */
router.put('/:id/subtasks/:subtaskId', authenticateToken, taskController.updateSubtask);

/**
 * @swagger
 * /tasks/{id}/subtasks/{subtaskId}:
 *   delete:
 *     summary: Delete a subtask from a task
 *     tags: [Tasks]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *         description: The MongoDB ID of the task
 *       - in: path
 *         name: subtaskId
 *         required: true
 *         schema:
 *           type: string
 *         description: The MongoDB ID of the subtask to delete
 *     responses:
 *       200:
 *         description: Subtask deleted successfully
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
 *                   example: Subtask deleted successfully.
 *                 data:
 *                   $ref: '#/components/schemas/Task'
 *       401:
 *         description: Access denied or invalid token
 *       404:
 *         description: Task or subtask not found
 *       500:
 *         description: Server error
 */
router.delete('/:id/subtasks/:subtaskId', authenticateToken, taskController.deleteSubtask);

/**
 * @swagger
 * /tasks/{id}/analyze:
 *   post:
 *     summary: "[PRO] Analyze a personal or assigned task with Python AI Service"
 *     description: Available to any user with an active PRO plan (`canUseAiTaskAnalysis`). Generates summary, detailedDescription, suggestedPriority, estimatedHours, subtasks checklist, and risksAndTips. If the task belongs to a meeting, also syncs updates realtime to meeting participants.
 *     tags: [Tasks]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *         description: The MongoDB ID of the task
 *     requestBody:
 *       required: false
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               applyToTask:
 *                 type: boolean
 *                 default: true
 *               replaceSubtasks:
 *                 type: boolean
 *                 default: true
 *               language:
 *                 type: string
 *                 enum: [vi, en]
 *                 default: vi
 *     responses:
 *       200:
 *         description: Task analyzed successfully
 *       403:
 *         description: PRO plan required (UPGRADE_REQUIRED)
 *       404:
 *         description: Task not found
 */
router.post(
  '/:id/analyze',
  authenticateToken,
  requirePlanFeature('canUseAiTaskAnalysis', 'PRO'),
  taskController.analyzeTask
);

module.exports = router;
