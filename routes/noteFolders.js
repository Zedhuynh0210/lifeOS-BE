const express = require('express');
const router = express.Router();
const noteFolderController = require('../controllers/noteFolderControllers');
const { authenticateToken } = require('../middleware/auth');

/**
 * @swagger
 * tags:
 *   name: NoteFolders
 *   description: Personal Note Folders management
 */

/**
 * @swagger
 * components:
 *   schemas:
 *     NoteFolder:
 *       type: object
 *       required:
 *         - name
 *         - userId
 *       properties:
 *         _id:
 *           type: string
 *           description: The auto-generated MongoDB ID of the note folder
 *         userId:
 *           type: string
 *           description: The MongoDB ID of the user who owns this folder
 *         name:
 *           type: string
 *           description: The name of the folder
 *         color:
 *           type: string
 *           description: Color code of the folder
 *         status:
 *           type: string
 *           enum: [ACTIVE, DELETED]
 *           description: Note folder status (DELETED indicates soft-deleted)
 *         deletedAt:
 *           type: string
 *           format: date-time
 *           description: Timestamp when the folder was soft-deleted
 *           nullable: true
 *         createdAt:
 *           type: string
 *           format: date-time
 */

/**
 * @swagger
 * /note-folders:
 *   post:
 *     summary: Create a new note folder
 *     tags: [NoteFolders]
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
 *             properties:
 *               name:
 *                 type: string
 *                 example: Học tập
 *               color:
 *                 type: string
 *                 example: "#4F46E5"
 *     responses:
 *       201:
 *         description: Note folder created successfully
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
 *                   example: NoteFolder created successfully.
 *                 data:
 *                   $ref: '#/components/schemas/NoteFolder'
 *       400:
 *         description: Invalid input, folder name already exists or missing fields
 *       401:
 *         description: Access denied or invalid token
 *       500:
 *         description: Server error
 */
router.post('/', authenticateToken, noteFolderController.createNoteFolder);

/**
 * @swagger
 * /note-folders:
 *   get:
 *     summary: Retrieve all note folders for the authenticated user
 *     tags: [NoteFolders]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: status
 *         schema:
 *           type: string
 *           enum: [ACTIVE, DELETED]
 *         description: Filter folders by status (defaults to non-deleted)
 *       - in: query
 *         name: date
 *         schema:
 *           type: string
 *           example: "2026-12-09"
 *         description: Filter folders created on a specific date (YYYY-MM-DD, Vietnam timezone)
 *       - in: query
 *         name: startDate
 *         schema:
 *           type: string
 *           example: "2026-12-01"
 *         description: Filter folders created on or after this date (YYYY-MM-DD)
 *       - in: query
 *         name: endDate
 *         schema:
 *           type: string
 *           example: "2026-12-09"
 *         description: Filter folders created on or before this date (YYYY-MM-DD)
 *     responses:
 *       200:
 *         description: A list of note folders retrieved successfully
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
 *                     $ref: '#/components/schemas/NoteFolder'
 *       401:
 *         description: Access denied or invalid token
 *       500:
 *         description: Server error
 */
router.get('/', authenticateToken, noteFolderController.getNoteFolders);

/**
 * @swagger
 * /note-folders/{id}:
 *   get:
 *     summary: Retrieve a single note folder by ID
 *     tags: [NoteFolders]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *         description: The MongoDB ID of the folder
 *     responses:
 *       200:
 *         description: Note folder retrieved successfully
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                   example: true
 *                 data:
 *                   $ref: '#/components/schemas/NoteFolder'
 *       401:
 *         description: Access denied or invalid token
 *       404:
 *         description: Note folder not found
 *       500:
 *         description: Server error
 */
router.get('/:id', authenticateToken, noteFolderController.getNoteFolderById);

/**
 * @swagger
 * /note-folders/{id}:
 *   put:
 *     summary: Update an existing note folder
 *     tags: [NoteFolders]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *         description: The MongoDB ID of the folder to update
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               name:
 *                 type: string
 *                 example: Công việc
 *               color:
 *                 type: string
 *                 example: "#EF4444"
 *     responses:
 *       200:
 *         description: Note folder updated successfully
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
 *                   example: NoteFolder updated successfully.
 *                 data:
 *                   $ref: '#/components/schemas/NoteFolder'
 *       400:
 *         description: Invalid input, folder name empty or duplicate name
 *       401:
 *         description: Access denied or invalid token
 *       404:
 *         description: Note folder not found
 *       500:
 *         description: Server error
 */
router.put('/:id', authenticateToken, noteFolderController.updateNoteFolder);

/**
 * @swagger
 * /note-folders/{id}:
 *   delete:
 *     summary: Soft delete a note folder
 *     description: Marks the note folder as soft-deleted by setting status to DELETED and deletedAt timestamp. Cannot delete if the folder still contains active notes.
 *     tags: [NoteFolders]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *         description: The MongoDB ID of the folder to soft delete
 *     responses:
 *       200:
 *         description: Note folder soft-deleted successfully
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
 *                   example: NoteFolder soft deleted successfully.
 *                 data:
 *                   $ref: '#/components/schemas/NoteFolder'
 *       400:
 *         description: NoteFolder is already soft-deleted or still contains active notes
 *       401:
 *         description: Access denied or invalid token
 *       404:
 *         description: Note folder not found
 *       500:
 *         description: Server error
 */
router.delete('/:id', authenticateToken, noteFolderController.deleteNoteFolder);

/**
 * @swagger
 * /note-folders/{id}/restore:
 *   patch:
 *     summary: Restore a soft-deleted note folder
 *     description: Restores a note folder from soft-deleted (DELETED) status back to ACTIVE.
 *     tags: [NoteFolders]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *         description: The MongoDB ID of the soft-deleted note folder to restore
 *     responses:
 *       200:
 *         description: NoteFolder restored successfully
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
 *                   example: NoteFolder restored successfully.
 *                 data:
 *                   $ref: '#/components/schemas/NoteFolder'
 *       400:
 *         description: NoteFolder is not in soft-deleted status
 *       401:
 *         description: Access denied or invalid token
 *       404:
 *         description: Note folder not found
 *       409:
 *         description: A folder with the same name already exists
 *       500:
 *         description: Server error
 */
router.patch('/:id/restore', authenticateToken, noteFolderController.restoreNoteFolder);

/**
 * @swagger
 * /note-folders/{id}/purge:
 *   delete:
 *     summary: Permanently hide a soft-deleted note folder (soft-hard delete)
 *     description: Marks a note folder in DELETED status as PURGED with a purgedAt timestamp. The folder will no longer appear in any user-facing API (including Trash), while remaining preserved in MongoDB. Cannot purge if the folder still contains active notes.
 *     tags: [NoteFolders]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *         description: The MongoDB ID of the soft-deleted note folder to purge
 *     responses:
 *       200:
 *         description: Note folder purged successfully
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
 *                   example: NoteFolder permanently deleted from your view.
 *       400:
 *         description: NoteFolder must be soft-deleted first or still contains active notes
 *       401:
 *         description: Access denied or invalid token
 *       404:
 *         description: Note folder not found
 *       500:
 *         description: Server error
 */
router.delete('/:id/purge', authenticateToken, noteFolderController.purgeNoteFolder);

module.exports = router;
