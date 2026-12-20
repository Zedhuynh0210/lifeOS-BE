const express = require('express');
const router = express.Router();
const chatController = require('../controllers/chatControllers');
const { authenticateToken } = require('../middleware/auth');
const uploadAttachment = require('../middleware/uploadAttachment');

/**
 * @swagger
 * tags:
 *   name: Chat
 *   description: Realtime 1-1 and group chat conversations & messaging
 */

/**
 * @swagger
 * /chat/conversations:
 *   get:
 *     summary: List all active conversations for the authenticated user
 *     description: Returns direct and group conversations sorted by latest activity, including unreadCount, lastMessage, and participants' online status.
 *     tags: [Chat]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Conversations retrieved successfully
 *       401:
 *         description: Unauthorized
 */
router.get('/conversations', authenticateToken, chatController.getConversations);

/**
 * @swagger
 * /chat/conversations/direct:
 *   post:
 *     summary: Open or create a 1-1 direct conversation with a friend
 *     tags: [Chat]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - participantId
 *             properties:
 *               participantId:
 *                 type: string
 *                 description: Friend's user MongoDB ID
 *     responses:
 *       200:
 *         description: Direct conversation opened successfully
 *       400:
 *         description: Invalid participantId
 *       403:
 *         description: Users are not friends or blocked
 */
router.post('/conversations/direct', authenticateToken, chatController.openDirectConversation);

/**
 * @swagger
 * /chat/conversations/group:
 *   post:
 *     summary: Create a new group chat conversation
 *     tags: [Chat]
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
 *               - participantIds
 *             properties:
 *               name:
 *                 type: string
 *                 example: Team LifeOS
 *               participantIds:
 *                 type: array
 *                 items:
 *                   type: string
 *                 description: Array of other user IDs to include in the group
 *     responses:
 *       201:
 *         description: Group conversation created successfully
 *       400:
 *         description: Missing name or valid participants
 */
router.post('/conversations/group', authenticateToken, chatController.createGroupConversation);

/**
 * @swagger
 * /chat/conversations/{id}/members:
 *   post:
 *     summary: Add new members to an existing group chat (creates English SYSTEM join message)
 *     tags: [Chat]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *         description: Group Conversation MongoDB ID
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - participantIds
 *             properties:
 *               participantIds:
 *                 type: array
 *                 items:
 *                   type: string
 *                 description: Array of user IDs to add to the group
 *     responses:
 *       200:
 *         description: Members added successfully
 *       400:
 *         description: Invalid IDs or all users already in group
 *       404:
 *         description: Group conversation not found
 */
router.post('/conversations/:id/members', authenticateToken, chatController.addGroupMembers);

/**
 * @swagger
 * /chat/conversations/{id}/members/{userId}:
 *   delete:
 *     summary: Leave a group chat or remove a member (admin only)
 *     tags: [Chat]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *       - in: path
 *         name: userId
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Member left or removed successfully
 *       403:
 *         description: Only group admin can remove other members
 *       404:
 *         description: Group or member not found
 */
router.delete('/conversations/:id/members/:userId', authenticateToken, chatController.removeGroupMember);

/**
 * @swagger
 * /chat/conversations/{id}:
 *   delete:
 *     summary: Disband a group chat (group creator/admin only)
 *     description: Soft-deletes the group conversation (record stays in MongoDB), records an English SYSTEM message, and emits `chat:conversation:disbanded` via Socket.IO to all members.
 *     tags: [Chat]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *         description: Group Conversation MongoDB ID
 *     responses:
 *       200:
 *         description: Group disbanded successfully
 *       400:
 *         description: Invalid ID or not a group conversation
 *       403:
 *         description: Only the group creator/admin can disband this group
 *       404:
 *         description: Conversation not found
 */
router.delete('/conversations/:id', authenticateToken, chatController.disbandGroupConversation);

/**
 * @swagger
 * /chat/conversations/{id}/messages:
 *   get:
 *     summary: Fetch message history for a conversation (cursor-based pagination)
 *     tags: [Chat]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *         description: Conversation MongoDB ID
 *       - in: query
 *         name: before
 *         schema:
 *           type: string
 *         description: Optional cursor (oldest loaded message ID) to load earlier messages
 *       - in: query
 *         name: limit
 *         schema:
 *           type: integer
 *           default: 30
 *           maximum: 100
 *     responses:
 *       200:
 *         description: Messages retrieved successfully
 *       404:
 *         description: Conversation not found or access denied
 */
router.get('/conversations/:id/messages', authenticateToken, chatController.getMessages);

/**
 * @swagger
 * /chat/conversations/{id}/messages:
 *   post:
 *     summary: Send a message (text and/or image/file attachment) in a conversation
 *     description: Accepts application/json or multipart/form-data (with optional `file` field). Saves to MongoDB and emits realtime Socket.IO events.
 *     tags: [Chat]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *         description: Conversation MongoDB ID
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               content:
 *                 type: string
 *                 example: Chào bạn!
 *               replyTo:
 *                 type: string
 *                 description: Optional message ID being replied to
 *               clientTempId:
 *                 type: string
 *                 description: Optional client-generated temporary ID for Optimistic UI matching
 *         multipart/form-data:
 *           schema:
 *             type: object
 *             properties:
 *               content:
 *                 type: string
 *               replyTo:
 *                 type: string
 *               clientTempId:
 *                 type: string
 *               file:
 *                 type: string
 *                 format: binary
 *                 description: Single file attachment (backwards-compatible)
 *               files:
 *                 type: array
 *                 items:
 *                   type: string
 *                   format: binary
 *                 description: Multiple file attachments (up to 5 files per message)
 *     responses:
 *       201:
 *         description: Message sent successfully
 *       400:
 *         description: Empty message or invalid input
 *       403:
 *         description: Blocked
 *       404:
 *         description: Conversation not found
 */
router.post('/conversations/:id/messages', authenticateToken, (req, res, next) => {
  const contentType = req.headers['content-type'] || '';
  if (contentType.includes('multipart/form-data')) {
    return uploadAttachment.fields([
      { name: 'file', maxCount: 1 },
      { name: 'files', maxCount: 5 }
    ])(req, res, (err) => {
      if (err) {
        return res.status(400).json({
          success: false,
          message: err.message
        });
      }
      next();
    });
  }
  return next();
}, chatController.sendMessage);

/**
 * @swagger
 * /chat/conversations/{id}/media:
 *   get:
 *     summary: Retrieve shared media (images/videos), files, or links in a conversation
 *     description: Powers the conversation's Media / Files / Links side panel. Automatically excludes recalled messages and messages deleted for the current user.
 *     tags: [Chat]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *         description: Conversation MongoDB ID
 *       - in: query
 *         name: type
 *         schema:
 *           type: string
 *           enum: [MEDIA, FILES, LINKS]
 *           default: MEDIA
 *         description: Category of shared items to retrieve
 *       - in: query
 *         name: page
 *         schema:
 *           type: integer
 *           default: 1
 *       - in: query
 *         name: limit
 *         schema:
 *           type: integer
 *           default: 30
 *           maximum: 100
 *     responses:
 *       200:
 *         description: Shared media, files, or links retrieved successfully
 *       400:
 *         description: Invalid conversation ID or type parameter
 *       404:
 *         description: Conversation not found or access denied
 */
router.get('/conversations/:id/media', authenticateToken, chatController.getConversationMedia);

/**
 * @swagger
 * /chat/conversations/{id}/read:
 *   patch:
 *     summary: Mark all messages in a conversation as read
 *     tags: [Chat]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *         description: Conversation MongoDB ID
 *     responses:
 *       200:
 *         description: Conversation marked as read
 *       404:
 *         description: Conversation not found or access denied
 */
router.patch('/conversations/:id/read', authenticateToken, chatController.markConversationAsRead);

/**
 * @swagger
 * /chat/messages/{messageId}/for-me:
 *   delete:
 *     summary: Permanently hide a message for the current user only (Delete for me)
 *     description: Permanently removes the message from the current user's chat view (including sidebar preview & unread count), while other participants still see it and the record remains preserved in MongoDB.
 *     tags: [Chat]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: messageId
 *         required: true
 *         schema:
 *           type: string
 *         description: Message MongoDB ID
 *     responses:
 *       200:
 *         description: Message permanently removed from your view
 *       400:
 *         description: Invalid message ID
 *       403:
 *         description: Access denied to this conversation
 *       404:
 *         description: Message not found
 */
router.delete('/messages/:messageId/for-me', authenticateToken, chatController.deleteMessageForMe);

/**
 * @swagger
 * /chat/messages/{messageId}:
 *   delete:
 *     summary: Recall (soft delete) a sent message for everyone
 *     tags: [Chat]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: messageId
 *         required: true
 *         schema:
 *           type: string
 *         description: Message MongoDB ID
 *     responses:
 *       200:
 *         description: Message recalled successfully
 *       403:
 *         description: Only sender can recall their own message
 *       404:
 *         description: Message not found
 */
router.delete('/messages/:messageId', authenticateToken, chatController.deleteMessage);

module.exports = router;
