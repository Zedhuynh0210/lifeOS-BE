const express = require('express');
const router = express.Router();
const callController = require('../controllers/callControllers');
const { authenticateToken } = require('../middleware/auth');

/**
 * @swagger
 * tags:
 *   name: Calls
 *   description: LiveKit Voice & Video calls (1-1 and Group) with Socket.IO ringing
 */

/**
 * @swagger
 * /calls/start:
 *   post:
 *     summary: Start a voice (AUDIO) or video (VIDEO) call in a conversation
 *     description: Creates a CallSession, issues a LiveKit room JWT token for the caller, and emits realtime `call:incoming` Socket.IO events to other participants. Auto-marks as MISSED after 45 seconds if unanswered.
 *     tags: [Calls]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - conversationId
 *             properties:
 *               conversationId:
 *                 type: string
 *                 description: Target Conversation MongoDB ID
 *               callType:
 *                 type: string
 *                 enum: [AUDIO, VIDEO]
 *                 default: AUDIO
 *                 example: VIDEO
 *     responses:
 *       201:
 *         description: Call initiated and LiveKit token returned
 *       400:
 *         description: Invalid conversationId or callType
 *       403:
 *         description: Blocked
 *       404:
 *         description: Conversation not found
 *       409:
 *         description: Conflict - CALL_ALREADY_ACTIVE, CALLER_BUSY, or CALLEE_BUSY (target user is busy in another call)
 *       503:
 *         description: LiveKit environment variables are not configured
 */
router.post('/start', authenticateToken, callController.startCall);

/**
 * @swagger
 * /calls/{id}/join:
 *   post:
 *     summary: Accept an incoming call or join an ongoing group call
 *     description: Transitions a RINGING call to ONGOING and returns a LiveKit room JWT token for the joining user.
 *     tags: [Calls]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *         description: CallSession MongoDB ID
 *     responses:
 *       200:
 *         description: Joined call and LiveKit token returned
 *       400:
 *         description: Call already ended or invalid ID
 *       403:
 *         description: Not a participant of this call
 *       404:
 *         description: Call session not found
 *       409:
 *         description: CALLER_BUSY - user is already joined in another active call
 */
router.post('/:id/join', authenticateToken, callController.joinCall);

/**
 * @swagger
 * /calls/{id}/reject:
 *   post:
 *     summary: Reject an incoming call
 *     tags: [Calls]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *         description: CallSession MongoDB ID
 *     responses:
 *       200:
 *         description: Call rejected
 *       404:
 *         description: Call session not found
 *       409:
 *         description: CALLER_BUSY - user is already joined in another active call
 */
router.post('/:id/reject', authenticateToken, callController.rejectCall);

/**
 * @swagger
 * /calls/{id}/end:
 *   post:
 *     summary: Cancel a ringing call, leave a group call, or end a 1-1 call
 *     description: Automatically records a CALL summary message in the conversation when the call finishes.
 *     tags: [Calls]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *         description: CallSession MongoDB ID
 *     requestBody:
 *       required: false
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               forceEnd:
 *                 type: boolean
 *                 description: Optional (for group calls) — if true and caller is the initiator, ends the call for all participants
 *                 example: false
 *     responses:
 *       200:
 *         description: Call ended or left successfully
 *       404:
 *         description: Call session not found
 *       409:
 *         description: CALLER_BUSY - user is already joined in another active call
 */
router.post('/:id/end', authenticateToken, callController.endCall);

/**
 * @swagger
 * /calls/conversation/{conversationId}/active:
 *   get:
 *     summary: Check if a conversation currently has an active (RINGING or ONGOING) call
 *     tags: [Calls]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: conversationId
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Active call session (or null if none)
 *       404:
 *         description: Conversation not found
 */
router.get('/conversation/:conversationId/active', authenticateToken, callController.getActiveCall);

/**
 * @swagger
 * /calls/history:
 *   get:
 *     summary: Retrieve paginated voice/video call history for the current user
 *     tags: [Calls]
 *     security:
 *       - bearerAuth: []
 *     parameters:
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
 *           maximum: 50
 *     responses:
 *       200:
 *         description: Call history retrieved successfully
 */
router.get('/history', authenticateToken, callController.getCallHistory);

module.exports = router;
