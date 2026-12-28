const express = require('express');
const router = express.Router();
const habitController = require('../controllers/habitControllers');
const { authenticateToken } = require('../middleware/auth');
const uploadIcon = require('../middleware/uploadIcon');

/**
 * @swagger
 * components:
 *   schemas:
 *     Habit:
 *       type: object
 *       required:
 *         - name
 *         - userId
 *       properties:
 *         _id:
 *           type: string
 *           description: The auto-generated MongoDB ID of the habit
 *         userId:
 *           type: string
 *           description: The MongoDB ID of the user who owns this habit
 *         name:
 *           type: string
 *           description: The name/title of the habit
 *         description:
 *           type: string
 *           description: Detailed description of the habit
 *         icon:
 *           type: string
 *           description: URL/path to the uploaded habit icon file
 *         color:
 *           type: string
 *           description: Theme color hex code or name associated with the habit
 *         frequency:
 *           type: string
 *           enum: [DAILY, WEEKLY]
 *           description: Repeat frequency of the habit
 *         targetCount:
 *           type: integer
 *           description: Daily/Weekly target goal count
 *         currentStreak:
 *           type: integer
 *           description: Current consecutive completion streak count
 *         longestStreak:
 *           type: integer
 *           description: Longest consecutive completion streak count ever achieved
 *         isActive:
 *           type: boolean
 *           description: Whether the habit tracking is active
 *         status:
 *           type: string
 *           enum: [ACTIVE, DELETED]
 *           description: Habit status (DELETED indicates soft-deleted)
 *         deletedAt:
 *           type: string
 *           format: date-time
 *           description: Timestamp when the habit was soft-deleted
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
 *   name: Habits
 *   description: Habit tracking and management endpoints
 */

/**
 * @swagger
 * /habits:
 *   post:
 *     summary: Create a new habit
 *     tags: [Habits]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         multipart/form-data:
 *           schema:
 *             type: object
 *             required:
 *               - name
 *               - icon
 *             properties:
 *               name:
 *                 type: string
 *                 description: The name of the habit
 *                 example: Read Books
 *               description:
 *                 type: string
 *                 description: Brief details about the habit
 *                 example: Read at least 10 pages before sleep
 *               icon:
 *                 type: string
 *                 format: binary
 *                 description: The habit icon image file (JPEG, JPG, PNG, WEBP)
 *               color:
 *                 type: string
 *                 description: Hex code or color descriptor
 *                 example: "#4CAF50"
 *               frequency:
 *                 type: string
 *                 enum: [DAILY, WEEKLY]
 *                 description: How often to repeat the habit
 *                 example: DAILY
 *               targetCount:
 *                 type: integer
 *                 description: Goal count for completions (at most 7 for WEEKLY habits)
 *                 example: 1
 *     responses:
 *       201:
 *         description: Habit created successfully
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
 *                   example: Habit created successfully.
 *                 data:
 *                   $ref: '#/components/schemas/Habit'
 *       400:
 *         description: Invalid input parameters or file upload constraints exceeded
 *       401:
 *         description: Access denied or invalid token
 *       500:
 *         description: Server error
 */
router.post('/', authenticateToken, (req, res, next) => {
  uploadIcon.single('icon')(req, res, (err) => {
    if (err) {
      return res.status(400).json({
        success: false,
        message: err.message
      });
    }
    next();
  });
}, habitController.createHabit);

/**
 * @swagger
 * /habits:
 *   get:
 *     summary: Retrieve a list of habits for the authenticated user
 *     tags: [Habits]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: isActive
 *         schema:
 *           type: boolean
 *         description: Filter by active status (true/false)
 *       - in: query
 *         name: frequency
 *         schema:
 *           type: string
 *         description: Comma-separated list of frequencies to filter by (DAILY, WEEKLY)
 *       - in: query
 *         name: search
 *         schema:
 *           type: string
 *         description: Search query matching habit name or description
 *       - in: query
 *         name: sortBy
 *         schema:
 *           type: string
 *           default: createdAt
 *         description: Field to sort by (e.g., createdAt, name)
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
 *         description: A list of habits retrieved successfully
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
 *                     $ref: '#/components/schemas/Habit'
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
 *                       example: 10
 *                     pages:
 *                       type: integer
 *                       example: 1
 *       401:
 *         description: Access denied or invalid token
 *       500:
 *         description: Server error
 */
router.get('/', authenticateToken, habitController.getHabits);

/**
 * @swagger
 * /habits/dashboard:
 *   get:
 *     summary: Retrieve habits progress metrics for dashboard
 *     tags: [Habits]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Habits dashboard statistics retrieved successfully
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
 *                     totalHabitsCount:
 *                       type: integer
 *                       example: 5
 *                     activeHabitsCount:
 *                       type: integer
 *                       example: 4
 *                     dailyProgress:
 *                       type: object
 *                       properties:
 *                         total:
 *                           type: integer
 *                           example: 3
 *                         completed:
 *                           type: integer
 *                           example: 2
 *                         percentage:
 *                           type: integer
 *                           example: 67
 *                     streaks:
 *                       type: object
 *                       properties:
 *                         bestCurrentStreak:
 *                           type: integer
 *                           example: 10
 *                         bestLongestStreak:
 *                           type: integer
 *                           example: 15
 *                         habitWithBestStreak:
 *                           type: string
 *                           example: Read Books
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
 *                             example: 3
 *                     recentLogs:
 *                       type: array
 *                       items:
 *                         type: object
 *                         properties:
 *                           id:
 *                             type: string
 *                           habitId:
 *                             type: string
 *                           habitName:
 *                             type: string
 *                           habitIcon:
 *                             type: string
 *                           habitColor:
 *                             type: string
 *                           checkinDate:
 *                             type: string
 *                           completedAt:
 *                             type: string
 *       401:
 *         description: Access denied or invalid token
 *       500:
 *         description: Server error
 */
router.get('/dashboard', authenticateToken, habitController.getHabitsDashboard);

/**
 * @swagger
 * /habits/{id}:
 *   get:
 *     summary: Retrieve a single habit by ID
 *     tags: [Habits]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *         description: The MongoDB ID of the habit to retrieve
 *     responses:
 *       200:
 *         description: Habit retrieved successfully
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                   example: true
 *                 data:
 *                   $ref: '#/components/schemas/Habit'
 *       401:
 *         description: Access denied or invalid token
 *       404:
 *         description: Habit not found or not owned by user
 *       500:
 *         description: Server error
 */
router.get('/:id', authenticateToken, habitController.getHabitById);

/**
 * @swagger
 * /habits/{id}:
 *   put:
 *     summary: Update an existing habit
 *     tags: [Habits]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *         description: The MongoDB ID of the habit to update
 *     requestBody:
 *       required: true
 *       content:
 *         multipart/form-data:
 *           schema:
 *             type: object
 *             properties:
 *               name:
 *                 type: string
 *                 description: The updated name of the habit
 *                 example: Read Books & Articles
 *               description:
 *                 type: string
 *                 description: The updated details about the habit
 *               icon:
 *                 type: string
 *                 format: binary
 *                 description: The new habit icon image file (optional)
 *               color:
 *                 type: string
 *                 description: Updated color
 *               frequency:
 *                 type: string
 *                 enum: [DAILY, WEEKLY]
 *                 description: Updated frequency
 *               targetCount:
 *                 type: integer
 *                 description: Updated target count (at most 7 for WEEKLY habits)
 *               currentStreak:
 *                 type: integer
 *                 description: Updated current streak count
 *               longestStreak:
 *                 type: integer
 *                 description: Updated longest streak count
 *               isActive:
 *                 type: boolean
 *                 description: Updated active status
 *     responses:
 *       200:
 *         description: Habit updated successfully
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
 *                   example: Habit updated successfully.
 *                 data:
 *                   $ref: '#/components/schemas/Habit'
 *       400:
 *         description: Invalid input parameters or file upload constraints exceeded
 *       401:
 *         description: Access denied or invalid token
 *       404:
 *         description: Habit not found or not owned by user
 *       500:
 *         description: Server error
 */
router.put('/:id', authenticateToken, (req, res, next) => {
  uploadIcon.single('icon')(req, res, (err) => {
    if (err) {
      return res.status(400).json({
        success: false,
        message: err.message
      });
    }
    next();
  });
}, habitController.updateHabit);

/**
 * @swagger
 * /habits/{id}:
 *   delete:
 *     summary: Soft delete an existing habit
 *     description: Marks the habit as soft-deleted by setting status to DELETED, isActive to false, and recording deletedAt.
 *     tags: [Habits]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *         description: The MongoDB ID of the habit to soft delete
 *     responses:
 *       200:
 *         description: Habit soft-deleted successfully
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
 *                   example: Habit soft deleted successfully.
 *                 data:
 *                   $ref: '#/components/schemas/Habit'
 *       400:
 *         description: Habit is already soft-deleted
 *       401:
 *         description: Access denied or invalid token
 *       404:
 *         description: Habit not found or not owned by user
 *       500:
 *         description: Server error
 */
router.delete('/:id', authenticateToken, habitController.deleteHabit);

/**
 * @swagger
 * /habits/{id}/restore:
 *   patch:
 *     summary: Restore a soft-deleted habit
 *     description: Restores a habit from soft-deleted (DELETED) status back to ACTIVE and re-enables it (isActive=true).
 *     tags: [Habits]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *         description: The MongoDB ID of the soft-deleted habit to restore
 *     responses:
 *       200:
 *         description: Habit restored successfully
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
 *                   example: Habit restored successfully.
 *                 data:
 *                   $ref: '#/components/schemas/Habit'
 *       400:
 *         description: Habit is not in soft-deleted status
 *       401:
 *         description: Access denied or invalid token
 *       404:
 *         description: Habit not found or not owned by user
 *       500:
 *         description: Server error
 */
router.patch('/:id/restore', authenticateToken, habitController.restoreHabit);

/**
 * @swagger
 * /habits/{id}/purge:
 *   delete:
 *     summary: Permanently hide a soft-deleted habit (soft-hard delete)
 *     description: Marks a habit in DELETED status as PURGED with a purgedAt timestamp. The habit will no longer appear in any user-facing API (including Trash), while remaining preserved in MongoDB.
 *     tags: [Habits]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *         description: The MongoDB ID of the soft-deleted habit to purge
 *     responses:
 *       200:
 *         description: Habit purged successfully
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
 *                   example: Habit permanently deleted from your view.
 *       400:
 *         description: Habit must be soft-deleted first before purging
 *       401:
 *         description: Access denied or invalid token
 *       404:
 *         description: Habit not found or not owned by user
 *       500:
 *         description: Server error
 */
router.delete('/:id/purge', authenticateToken, habitController.purgeHabit);

/**
 * @swagger
 * /habits/{id}/checkin:
 *   post:
 *     summary: Check in a habit for a specific date
 *     tags: [Habits]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *         description: The MongoDB ID of the habit to check in
 *     requestBody:
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               date:
 *                 type: string
 *                 format: date
 *                 description: The ISO date string to log completion for (defaults to today's date)
 *                 example: 2026-06-18
 *     responses:
 *       201:
 *         description: Habit checked in successfully and streak updated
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
 *                   example: Habit checked in successfully.
 *                 data:
 *                   $ref: '#/components/schemas/Habit'
 *                 log:
 *                   type: object
 *                   properties:
 *                     _id:
 *                       type: string
 *                     userId:
 *                       type: string
 *                     habitId:
 *                       type: string
 *                     checkinDate:
 *                       type: string
 *                       format: date-time
 *                     count:
 *                       type: integer
 *                       example: 1
 *                     completedAt:
 *                       type: string
 *                       format: date-time
 *                 progress:
 *                   type: object
 *                   properties:
 *                     count:
 *                       type: integer
 *                       description: Current check-in count for this date
 *                       example: 1
 *                     targetCount:
 *                       type: integer
 *                       description: Target count per cycle
 *                       example: 8
 *                     isCompleted:
 *                       type: boolean
 *                       description: True when daily targetCount is reached (or checked in for WEEKLY)
 *                       example: false
 *       400:
 *         description: Duplicate check-in, future date check-in, or invalid date format
 *       401:
 *         description: Access denied or invalid token
 *       404:
 *         description: Habit not found or not owned by user
 *       500:
 *         description: Server error
 */
router.post('/:id/checkin', authenticateToken, habitController.checkinHabit);

/**
 * @swagger
 * /habits/{id}/statistics:
 *   get:
 *     summary: Get analytics and statistics for a specific habit
 *     tags: [Habits]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *         description: The MongoDB ID of the habit to retrieve statistics for
 *     responses:
 *       200:
 *         description: Statistics retrieved successfully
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
 *                     habitId:
 *                       type: string
 *                       example: 6a3364cdce0ae683cdf6391a
 *                     name:
 *                       type: string
 *                       example: Drink Water Daily
 *                     frequency:
 *                       type: string
 *                       example: DAILY
 *                     currentStreak:
 *                       type: integer
 *                       example: 15
 *                     longestStreak:
 *                       type: integer
 *                       example: 30
 *                     completionRate:
 *                       type: integer
 *                       example: 90
 *                     statistics:
 *                       type: object
 *                       properties:
 *                         windowType:
 *                           type: string
 *                           example: DAILY
 *                         total:
 *                           type: integer
 *                           example: 30
 *                         completed:
 *                           type: integer
 *                           example: 27
 *                         missed:
 *                           type: integer
 *                           example: 3
 *                         rate:
 *                           type: integer
 *                           example: 90
 *       401:
 *         description: Access denied or invalid token
 *       404:
 *         description: Habit not found or not owned by user
 *       500:
 *         description: Server error
 */
router.get('/:id/statistics', authenticateToken, habitController.getHabitStatistics);

module.exports = router;
