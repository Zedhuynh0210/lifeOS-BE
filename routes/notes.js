const express = require('express');
const router = express.Router();
const noteController = require('../controllers/noteControllers');
const { authenticateToken } = require('../middleware/auth');
const uploadAttachment = require('../middleware/uploadAttachment');

/**
 * @swagger
 * tags:
 *   name: Notes
 *   description: Personal Notes management
 */

/**
 * @swagger
 * components:
 *   schemas:
 *     Note:
 *       type: object
 *       required:
 *         - title
 *         - userId
 *       properties:
 *         _id:
 *           type: string
 *           description: The auto-generated MongoDB ID of the note
 *         userId:
 *           type: string
 *           description: The MongoDB ID of the user who owns this note
 *         title:
 *           type: string
 *           description: The title of the note
 *         content:
 *           type: string
 *           description: Content details of the note
 *         folderId:
 *           type: string
 *           nullable: true
 *           description: The ID of the folder this note belongs to
 *         date:
 *           type: string
 *           format: date-time
 *           nullable: true
 *           description: The date associated with this note
 *         tags:
 *           type: array
 *           items:
 *             type: string
 *         attachments:
 *           type: array
 *           items:
 *             type: object
 *             properties:
 *               fileName:
 *                 type: string
 *               fileUrl:
 *                 type: string
 *               fileType:
 *                 type: string
 *         isPinned:
 *           type: boolean
 *         isArchived:
 *           type: boolean
 *         status:
 *           type: string
 *           enum: [ACTIVE, DELETED]
 *           description: Note status (DELETED indicates soft-deleted)
 *         deletedAt:
 *           type: string
 *           format: date-time
 *           description: Timestamp when the note was soft-deleted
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
 * /notes:
 *   post:
 *     summary: Create a new note
 *     tags: [Notes]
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
 *                 example: Ghi chú học tập
 *               content:
 *                 type: string
 *                 example: Học Node.js và Express cơ bản
 *               folderId:
 *                 type: string
 *                 nullable: true
 *                 example: 6a4f303f8f889a6f69724c8f
 *               date:
 *                 type: string
 *                 format: date-time
 *                 example: "2026-12-08"
 *                 description: Optional date for the note (YYYY-MM-DD or ISO date-time). Defaults to current time.
 *               tags:
 *                 type: array
 *                 items:
 *                   type: string
 *                 example: ["study", "nodejs"]
 *               attachments:
 *                 type: array
 *                 items:
 *                   type: object
 *                   properties:
 *                     fileName:
 *                       type: string
 *                       example: tailieu.txt
 *                     fileUrl:
 *                       type: string
 *                       example: https://example.com/tailieu.txt
 *                     fileType:
 *                       type: string
 *                       example: text/plain
 *               isPinned:
 *                 type: boolean
 *                 example: false
 *               isArchived:
 *                 type: boolean
 *                 example: false
 *     responses:
 *       201:
 *         description: Note created successfully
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
 *                   example: Note created successfully.
 *                 data:
 *                   $ref: '#/components/schemas/Note'
 *       400:
 *         description: Invalid input or missing fields
 *       401:
 *         description: Access denied or invalid token
 *       404:
 *         description: NoteFolder not found or access denied
 *       500:
 *         description: Server error
 */
router.post('/', authenticateToken, noteController.createNote);

/**
 * @swagger
 * /notes:
 *   get:
 *     summary: Retrieve a list of notes with query filters, search, sorting and pagination
 *     tags: [Notes]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: folderId
 *         schema:
 *           type: string
 *         description: Filter by folder ID. Use "null" or empty string to filter notes not in any folder.
 *       - in: query
 *         name: isPinned
 *         schema:
 *           type: boolean
 *         description: Filter by pinned status (true/false)
 *       - in: query
 *         name: isArchived
 *         schema:
 *           type: boolean
 *         description: Filter by archived status. Defaults to false.
 *       - in: query
 *         name: tags
 *         schema:
 *           type: string
 *         description: Comma-separated list of tags to filter by
 *       - in: query
 *         name: search
 *         schema:
 *           type: string
 *         description: Case-insensitive search inside title or content
 *       - in: query
 *         name: date
 *         schema:
 *           type: string
 *           example: "2026-12-08"
 *         description: Filter notes by exact date (YYYY-MM-DD, Vietnam timezone)
 *       - in: query
 *         name: startDate
 *         schema:
 *           type: string
 *           example: "2026-12-01"
 *         description: Filter notes with date on or after this date (YYYY-MM-DD)
 *       - in: query
 *         name: endDate
 *         schema:
 *           type: string
 *           example: "2026-12-08"
 *         description: Filter notes with date on or before this date (YYYY-MM-DD)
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
 *         description: A list of notes retrieved successfully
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
 *                     $ref: '#/components/schemas/Note'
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
router.get('/', authenticateToken, noteController.getNotes);

/**
 * @swagger
 * /notes/move-folder:
 *   patch:
 *     summary: Move one, multiple, or all notes from one NoteFolder to another
 *     description: Provide `noteIds` to move specific notes, or `sourceFolderId` to move all active notes from a source folder, into `targetFolderId` (pass `null` to unassign notes from any folder).
 *     tags: [Notes]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - targetFolderId
 *             properties:
 *               noteIds:
 *                 type: array
 *                 items:
 *                   type: string
 *                 description: Optional list of specific Note IDs to move
 *                 example: ["6a4f303f8f889a6f69724c81", "6a4f303f8f889a6f69724c82"]
 *               sourceFolderId:
 *                 type: string
 *                 nullable: true
 *                 description: Optional source folder ID (moves all active notes in this folder if noteIds is omitted; pass null for uncategorized notes)
 *                 example: "6a4f303f8f889a6f69724c8f"
 *               targetFolderId:
 *                 type: string
 *                 nullable: true
 *                 description: Destination folder ID (or null to move notes out of any folder)
 *                 example: "6a4f303f8f889a6f69724c90"
 *     responses:
 *       200:
 *         description: Notes moved successfully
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
 *                   example: Moved 2 note(s) successfully.
 *                 data:
 *                   type: object
 *                   properties:
 *                     matchedCount:
 *                       type: integer
 *                       example: 2
 *                     modifiedCount:
 *                       type: integer
 *                       example: 2
 *                     targetFolderId:
 *                       type: string
 *                       nullable: true
 *                     targetFolder:
 *                       type: object
 *                       nullable: true
 *                       properties:
 *                         _id:
 *                           type: string
 *                         name:
 *                           type: string
 *                         color:
 *                           type: string
 *       400:
 *         description: Missing required parameters or source and target folders are identical
 *       401:
 *         description: Access denied or invalid token
 *       404:
 *         description: Source or target NoteFolder not found
 *       500:
 *         description: Server error
 */
router.patch('/move-folder', authenticateToken, noteController.moveNotesToFolder);

/**
 * @swagger
 * /notes/{id}/attachments:
 *   post:
 *     summary: Upload an attachment for an existing note
 *     tags: [Notes]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *         description: The MongoDB ID of the note
 *     requestBody:
 *       required: true
 *       content:
 *         multipart/form-data:
 *           schema:
 *             type: object
 *             required:
 *               - file
 *             properties:
 *               file:
 *                 type: string
 *                 format: binary
 *                 description: The file to upload as an attachment (max 10MB)
 *     responses:
 *       200:
 *         description: Attachment uploaded and added successfully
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
 *                   example: Attachment uploaded and added successfully.
 *                 data:
 *                   $ref: '#/components/schemas/Note'
 *       400:
 *         description: No file uploaded or invalid input
 *       401:
 *         description: Access denied or invalid token
 *       404:
 *         description: Note not found
 *       500:
 *         description: Server error
 */
router.post('/:id/attachments', authenticateToken, uploadAttachment.single('file'), noteController.uploadNoteAttachment);

/**
 * @swagger
 * /notes/{id}:
 *   get:
 *     summary: Retrieve a single note by ID
 *     tags: [Notes]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *         description: The MongoDB ID of the note
 *     responses:
 *       200:
 *         description: Note retrieved successfully
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                   example: true
 *                 data:
 *                   $ref: '#/components/schemas/Note'
 *       401:
 *         description: Access denied or invalid token
 *       404:
 *         description: Note not found
 *       500:
 *         description: Server error
 */
router.get('/:id', authenticateToken, noteController.getNoteById);

/**
 * @swagger
 * /notes/{id}:
 *   put:
 *     summary: Update an existing note
 *     tags: [Notes]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *         description: The MongoDB ID of the note to update
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               title:
 *                 type: string
 *                 example: Ghi chú Node.js nâng cao
 *               content:
 *                 type: string
 *                 example: Tìm hiểu về Streams và Buffers
 *               folderId:
 *                 type: string
 *                 nullable: true
 *                 example: 6a4f303f8f889a6f69724c8f
 *               date:
 *                 type: string
 *                 format: date-time
 *                 nullable: true
 *                 example: "2026-12-08"
 *                 description: Updated date for the note (YYYY-MM-DD or ISO date-time, or null to clear)
 *               tags:
 *                 type: array
 *                 items:
 *                   type: string
 *                 example: ["nodejs", "advanced"]
 *               isPinned:
 *                 type: boolean
 *                 example: true
 *               isArchived:
 *                 type: boolean
 *                 example: false
 *     responses:
 *       200:
 *         description: Note updated successfully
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
 *                   example: Note updated successfully.
 *                 data:
 *                   $ref: '#/components/schemas/Note'
 *       400:
 *         description: Invalid input or title empty
 *       401:
 *         description: Access denied or invalid token
 *       404:
 *         description: Note not found or folder not found
 *       500:
 *         description: Server error
 */
router.put('/:id', authenticateToken, noteController.updateNote);

/**
 * @swagger
 * /notes/{id}:
 *   delete:
 *     summary: Soft delete a note by ID
 *     description: Marks the note as soft-deleted by setting status to DELETED and deletedAt timestamp.
 *     tags: [Notes]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *         description: The MongoDB ID of the note to soft delete
 *     responses:
 *       200:
 *         description: Note soft-deleted successfully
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
 *                   example: Note soft deleted successfully.
 *                 data:
 *                   $ref: '#/components/schemas/Note'
 *       400:
 *         description: Note is already soft-deleted
 *       401:
 *         description: Access denied or invalid token
 *       404:
 *         description: Note not found
 *       500:
 *         description: Server error
 */
router.delete('/:id', authenticateToken, noteController.deleteNote);

/**
 * @swagger
 * /notes/{id}/restore:
 *   patch:
 *     summary: Restore a soft-deleted note
 *     description: Restores a note from soft-deleted (DELETED) status back to ACTIVE.
 *     tags: [Notes]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *         description: The MongoDB ID of the soft-deleted note to restore
 *     responses:
 *       200:
 *         description: Note restored successfully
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
 *                   example: Note restored successfully.
 *                 data:
 *                   $ref: '#/components/schemas/Note'
 *       400:
 *         description: Note is not in soft-deleted status
 *       401:
 *         description: Access denied or invalid token
 *       404:
 *         description: Note not found
 *       500:
 *         description: Server error
 */
router.patch('/:id/restore', authenticateToken, noteController.restoreNote);

/**
 * @swagger
 * /notes/{id}/pin:
 *   patch:
 *     summary: Toggle or set isPinned status of a note
 *     tags: [Notes]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *         description: The MongoDB ID of the note
 *     requestBody:
 *       required: false
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               isPinned:
 *                 type: boolean
 *                 description: Explicit value to set. If omitted, the status will toggle.
 *                 example: true
 *     responses:
 *       200:
 *         description: Note pinned or unpinned successfully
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
 *                   example: Note pinned successfully.
 *                 data:
 *                   $ref: '#/components/schemas/Note'
 *       401:
 *         description: Access denied or invalid token
 *       404:
 *         description: Note not found
 *       500:
 *         description: Server error
 */
router.patch('/:id/pin', authenticateToken, noteController.pinNote);

/**
 * @swagger
 * /notes/{id}/archive:
 *   patch:
 *     summary: Toggle or set isArchived status of a note
 *     tags: [Notes]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *         description: The MongoDB ID of the note
 *     requestBody:
 *       required: false
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               isArchived:
 *                 type: boolean
 *                 description: Explicit value to set. If omitted, the status will toggle.
 *                 example: true
 *     responses:
 *       200:
 *         description: Note archived or unarchived successfully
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
 *                   example: Note archived successfully.
 *                 data:
 *                   $ref: '#/components/schemas/Note'
 *       401:
 *         description: Access denied or invalid token
 *       404:
 *         description: Note not found
 *       500:
 *         description: Server error
 */
router.patch('/:id/archive', authenticateToken, noteController.archiveNote);

module.exports = router;
