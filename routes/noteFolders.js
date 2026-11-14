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
 *     description: Marks the note folder as soft-deleted by setting status to DELETED and deletedAt timestamp. Can also permanently delete if ?permanent=true is provided.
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
 *       - in: query
 *         name: permanent
 *         required: false
 *         schema:
 *           type: boolean
 *         description: Set to true to permanently delete (folder must be in soft-deleted status first)
 *     responses:
 *       200:
 *         description: Note folder soft-deleted (or permanently deleted) successfully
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
 *         description: NoteFolder is already soft-deleted or not in soft-deleted status when attempting permanent delete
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
 * /note-folders/{id}/permanent:
 *   delete:
 *     summary: Permanently delete a soft-deleted note folder and unassign its notes
 *     description: Permanently removes a note folder from the database and sets associated notes folderId to null. The folder must already be in soft-deleted (DELETED) status.
 *     tags: [NoteFolders]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *         description: The MongoDB ID of the soft-deleted folder to permanently delete
 *     responses:
 *       200:
 *         description: Note folder permanently deleted successfully and associated notes uncategorized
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
 *                   example: NoteFolder permanently deleted successfully and associated notes uncategorized.
 *       400:
 *         description: NoteFolder is not in soft-deleted status
 *       401:
 *         description: Access denied or invalid token
 *       404:
 *         description: Note folder not found
 *       500:
 *         description: Server error
 */
router.delete('/:id/permanent', authenticateToken, noteFolderController.permanentDeleteNoteFolder);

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
 *       500:
 *         description: Server error
 */
router.patch('/:id/restore', authenticateToken, noteFolderController.restoreNoteFolder);

module.exports = router;
