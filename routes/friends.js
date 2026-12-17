const express = require('express');
const router = express.Router();
const friendController = require('../controllers/friendControllers');
const { authenticateToken } = require('../middleware/auth');

/**
 * @swagger
 * tags:
 *   name: Friends
 *   description: Online friend requests, friend list, and blocking management
 */

/**
 * @swagger
 * /friends/search:
 *   get:
 *     summary: Search verified users by name or email to add as friends
 *     tags: [Friends]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: q
 *         required: true
 *         schema:
 *           type: string
 *         description: Search keyword (minimum 2 characters)
 *     responses:
 *       200:
 *         description: Matching users retrieved successfully
 *       400:
 *         description: Search query too short
 *       401:
 *         description: Unauthorized
 */
router.get('/search', authenticateToken, friendController.searchUsers);

/**
 * @swagger
 * /friends/request:
 *   post:
 *     summary: Send a friend request to another user
 *     tags: [Friends]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - recipientId
 *             properties:
 *               recipientId:
 *                 type: string
 *                 description: Target user's MongoDB ID
 *     responses:
 *       201:
 *         description: Friend request sent successfully
 *       400:
 *         description: Invalid recipientId or already friends/pending
 *       403:
 *         description: Blocked
 *       404:
 *         description: Target user not found
 *       409:
 *         description: Target user already sent you a friend request
 */
router.post('/request', authenticateToken, friendController.sendFriendRequest);

/**
 * @swagger
 * /friends/requests:
 *   get:
 *     summary: List pending friend requests (received or sent)
 *     tags: [Friends]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: type
 *         schema:
 *           type: string
 *           enum: [received, sent]
 *           default: received
 *         description: Filter received or sent pending requests
 *     responses:
 *       200:
 *         description: Friend requests retrieved successfully
 *       400:
 *         description: Invalid type parameter
 */
router.get('/requests', authenticateToken, friendController.getFriendRequests);

/**
 * @swagger
 * /friends/requests/{id}/respond:
 *   patch:
 *     summary: Accept or reject a pending friend request
 *     description: Accepting automatically creates a DIRECT conversation between both users and emits realtime Socket.IO events.
 *     tags: [Friends]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *         description: Friendship request MongoDB ID
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - action
 *             properties:
 *               action:
 *                 type: string
 *                 enum: [ACCEPT, REJECT]
 *                 example: ACCEPT
 *     responses:
 *       200:
 *         description: Friend request responded successfully
 *       400:
 *         description: Invalid action or ID
 *       403:
 *         description: Not the recipient
 *       404:
 *         description: Pending request not found
 */
router.patch('/requests/:id/respond', authenticateToken, friendController.respondFriendRequest);

/**
 * @swagger
 * /friends:
 *   get:
 *     summary: Retrieve current user's accepted friends list with online status
 *     tags: [Friends]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Friends list retrieved successfully
 */
router.get('/', authenticateToken, friendController.getFriends);

/**
 * @swagger
 * /friends/{friendUserId}:
 *   delete:
 *     summary: Unfriend an existing friend
 *     tags: [Friends]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: friendUserId
 *         required: true
 *         schema:
 *           type: string
 *         description: The friend's user MongoDB ID
 *     responses:
 *       200:
 *         description: Unfriended successfully
 *       404:
 *         description: Friendship not found
 */
router.delete('/:friendUserId', authenticateToken, friendController.unfriend);

/**
 * @swagger
 * /friends/{targetUserId}/block:
 *   post:
 *     summary: Block a user
 *     tags: [Friends]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: targetUserId
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: User blocked successfully
 */
router.post('/:targetUserId/block', authenticateToken, friendController.blockUser);

/**
 * @swagger
 * /friends/{targetUserId}/block:
 *   delete:
 *     summary: Unblock a previously blocked user
 *     tags: [Friends]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: targetUserId
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: User unblocked successfully
 *       403:
 *         description: Cannot unblock a block created by the other user
 *       404:
 *         description: Block record not found
 */
router.delete('/:targetUserId/block', authenticateToken, friendController.unblockUser);

module.exports = router;
