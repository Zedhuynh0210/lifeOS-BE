const express = require('express');
const router = express.Router();
const meetingController = require('../controllers/meetingControllers');
const { authenticateToken } = require('../middleware/auth');
const { requirePlanFeature } = require('../middleware/subscription');

/**
 * @swagger
 * tags:
 *   name: Meetings
 *   description: PRO Team Meeting Workspace, Invitations, RSVP, Video Room & AI Task Analysis
 */

/**
 * @swagger
 * /meetings:
 *   post:
 *     summary: "[PRO Host] Create a new team meeting and invite members"
 *     description: Requires an active PRO subscription (`canHostMeeting`). Automatically generates a LiveKit room and links or creates a dedicated Group Chat for the meeting, then sends realtime `meeting:invited` notifications.
 *     tags: [Meetings]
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
 *                 example: Sprint 5 Planning - LifeOS
 *               description:
 *                 type: string
 *                 example: Phân chia công việc tuần mới
 *               agenda:
 *                 type: string
 *                 example: "1. Review tuần cũ\n2. Phân công module Payment & AI"
 *               scheduledAt:
 *                 type: string
 *                 format: date-time
 *                 example: "2026-12-21T09:00:00.000+07:00"
 *               memberIds:
 *                 type: array
 *                 items:
 *                   type: string
 *                 description: Array of invited friend user IDs
 *               conversationId:
 *                 type: string
 *                 description: Optional existing Group Chat ID to attach this meeting to
 *               attendanceSettings:
 *                 type: object
 *                 properties:
 *                   enabled:
 *                     type: boolean
 *                     default: true
 *                   absenceThresholdMinutes:
 *                     type: integer
 *                     default: 10
 *     responses:
 *       201:
 *         description: Meeting created successfully
 *       400:
 *         description: Validation error
 *       403:
 *         description: PRO plan required (UPGRADE_REQUIRED)
 */
router.post(
  '/',
  authenticateToken,
  requirePlanFeature('canHostMeeting', 'PRO'),
  meetingController.createMeeting
);

/**
 * @swagger
 * /meetings:
 *   get:
 *     summary: List meetings where the current user is host or invited member
 *     tags: [Meetings]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: status
 *         schema:
 *           type: string
 *         description: Optional comma-separated statuses (SCHEDULED, ONGOING, ENDED, CANCELLED)
 *       - in: query
 *         name: role
 *         schema:
 *           type: string
 *           enum: [all, host, member]
 *           default: all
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
 *         description: Meetings retrieved successfully
 */
router.get('/', authenticateToken, meetingController.getMeetings);

/**
 * @swagger
 * /meetings/{id}:
 *   get:
 *     summary: Retrieve full details of a meeting
 *     tags: [Meetings]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Meeting retrieved successfully
 *       404:
 *         description: Meeting not found or access denied
 */
router.get('/:id', authenticateToken, meetingController.getMeetingById);

/**
 * @swagger
 * /meetings/{id}:
 *   put:
 *     summary: "[Host] Update meeting title, description, agenda, schedule, or attendance settings"
 *     tags: [Meetings]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               title:
 *                 type: string
 *               description:
 *                 type: string
 *               agenda:
 *                 type: string
 *               scheduledAt:
 *                 type: string
 *                 format: date-time
 *               attendanceSettings:
 *                 type: object
 *                 properties:
 *                   enabled:
 *                     type: boolean
 *                   absenceThresholdMinutes:
 *                     type: integer
 *     responses:
 *       200:
 *         description: Meeting updated successfully
 *       403:
 *         description: Only the host can update this meeting
 *       404:
 *         description: Meeting not found
 */
router.put('/:id', authenticateToken, meetingController.updateMeeting);

/**
 * @swagger
 * /meetings/{id}:
 *   delete:
 *     summary: "[Host] Cancel a scheduled or ongoing meeting"
 *     tags: [Meetings]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Meeting cancelled successfully
 *       403:
 *         description: Only the host can cancel this meeting
 *       404:
 *         description: Meeting not found
 */
router.delete('/:id', authenticateToken, meetingController.cancelMeeting);

/**
 * @swagger
 * /meetings/{id}/participants:
 *   post:
 *     summary: "[Host] Invite additional members to an existing meeting"
 *     tags: [Meetings]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - memberIds
 *             properties:
 *               memberIds:
 *                 type: array
 *                 items:
 *                   type: string
 *     responses:
 *       200:
 *         description: Participants invited successfully
 *       403:
 *         description: Only the host can invite participants
 */
router.post('/:id/participants', authenticateToken, meetingController.inviteParticipants);

/**
 * @swagger
 * /meetings/{id}/rsvp:
 *   patch:
 *     summary: Accept or decline a meeting invitation
 *     tags: [Meetings]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - inviteStatus
 *             properties:
 *               inviteStatus:
 *                 type: string
 *                 enum: [ACCEPTED, DECLINED]
 *                 example: ACCEPTED
 *     responses:
 *       200:
 *         description: RSVP updated successfully
 *       403:
 *         description: Not invited to this meeting
 */
router.patch('/:id/rsvp', authenticateToken, meetingController.respondRsvp);

/**
 * @swagger
 * /meetings/{id}/start:
 *   post:
 *     summary: "[Host] Start the meeting and retrieve LiveKit Video + Screen Share token"
 *     description: Transitions status from SCHEDULED to ONGOING, notifies all invited members via Socket.IO `meeting:started`, and returns a LiveKit room JWT token.
 *     tags: [Meetings]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Meeting started and LiveKit token returned
 *       403:
 *         description: Only the meeting host can start this meeting
 *       404:
 *         description: Meeting not found
 *       503:
 *         description: LiveKit not configured
 */
router.post('/:id/start', authenticateToken, meetingController.startMeeting);

/**
 * @swagger
 * /meetings/{id}/join:
 *   post:
 *     summary: Join an ongoing meeting and retrieve LiveKit Video + Screen Share token
 *     description: Available to any invited participant (FREE, PLUS, or PRO) once the host has started the meeting.
 *     tags: [Meetings]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Joined meeting and LiveKit token returned
 *       400:
 *         description: Meeting has not started yet or already ended
 *       403:
 *         description: Not invited to this meeting
 *       404:
 *         description: Meeting not found
 */
router.post('/:id/join', authenticateToken, meetingController.joinMeeting);

/**
 * @swagger
 * /meetings/{id}/leave:
 *   post:
 *     summary: Leave an ongoing meeting
 *     tags: [Meetings]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Left meeting successfully
 *       403:
 *         description: Not a participant of this meeting
 */
router.post('/:id/leave', authenticateToken, meetingController.leaveMeeting);

/**
 * @swagger
 * /meetings/{id}/end:
 *   post:
 *     summary: "[Host] End an ongoing meeting for all participants"
 *     description: Computes meeting duration, posts a summary message in the linked group chat, and emits `meeting:ended` via Socket.IO to all participants.
 *     tags: [Meetings]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Meeting ended successfully
 *       403:
 *         description: Only the host can end this meeting
 */
router.post('/:id/end', authenticateToken, meetingController.endMeeting);

/**
 * @swagger
 * /meetings/{id}/tasks:
 *   post:
 *     summary: "[Host] Assign a task to a meeting participant (directly into their Kanban & Calendar Task board)"
 *     tags: [Meetings]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *         description: Meeting MongoDB ID
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - assigneeId
 *               - title
 *             properties:
 *               assigneeId:
 *                 type: string
 *                 description: User ID of a participant in this meeting
 *               title:
 *                 type: string
 *                 example: Xây dựng trang thanh toán PayOS
 *               rawRequirement:
 *                 type: string
 *                 example: Làm trang chọn gói Free/Plus/Pro, tạo mã VietQR PayOS và tự cập nhật khi webhook về
 *               description:
 *                 type: string
 *               priority:
 *                 type: string
 *                 enum: [LOW, MEDIUM, HIGH]
 *                 default: MEDIUM
 *               deadline:
 *                 type: string
 *                 format: date-time
 *               tags:
 *                 type: array
 *                 items:
 *                   type: string
 *               subtasks:
 *                 type: array
 *                 items:
 *                   type: object
 *                   properties:
 *                     title:
 *                       type: string
 *     responses:
 *       201:
 *         description: Meeting task created and assigned successfully
 *       400:
 *         description: Validation error or assignee not in meeting
 *       403:
 *         description: Only the host can assign tasks
 */
router.post('/:id/tasks', authenticateToken, meetingController.createMeetingTask);

/**
 * @swagger
 * /meetings/{id}/tasks:
 *   get:
 *     summary: List all tasks assigned in a meeting with live team completion summary
 *     tags: [Meetings]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *       - in: query
 *         name: assigneeId
 *         schema:
 *           type: string
 *       - in: query
 *         name: status
 *         schema:
 *           type: string
 *           description: Comma-separated statuses (TODO, IN_PROGRESS, IN_REVIEW, DONE)
 *     responses:
 *       200:
 *         description: Meeting tasks and progress summary retrieved successfully
 *       404:
 *         description: Meeting not found or access denied
 */
router.get('/:id/tasks', authenticateToken, meetingController.getMeetingTasks);

/**
 * @swagger
 * /meetings/{id}/tasks/{taskId}:
 *   put:
 *     summary: "[Host] Update or reassign a meeting task"
 *     tags: [Meetings]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *       - in: path
 *         name: taskId
 *         required: true
 *         schema:
 *           type: string
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               assigneeId:
 *                 type: string
 *               title:
 *                 type: string
 *               rawRequirement:
 *                 type: string
 *               description:
 *                 type: string
 *               priority:
 *                 type: string
 *                 enum: [LOW, MEDIUM, HIGH]
 *               deadline:
 *                 type: string
 *                 format: date-time
 *                 nullable: true
 *               tags:
 *                 type: array
 *                 items:
 *                   type: string
 *               subtasks:
 *                 type: array
 *                 items:
 *                   type: object
 *                   properties:
 *                     title:
 *                       type: string
 *                     isCompleted:
 *                       type: boolean
 *     responses:
 *       200:
 *         description: Meeting task updated successfully
 *       403:
 *         description: Only the host can edit meeting tasks
 *       404:
 *         description: Meeting or task not found
 */
router.put('/:id/tasks/:taskId', authenticateToken, meetingController.updateMeetingTask);

/**
 * @swagger
 * /meetings/{id}/tasks/{taskId}:
 *   delete:
 *     summary: "[Host] Soft delete a meeting task"
 *     tags: [Meetings]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *       - in: path
 *         name: taskId
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Meeting task deleted successfully
 *       403:
 *         description: Only the host can delete meeting tasks
 *       404:
 *         description: Meeting or task not found
 */
router.delete('/:id/tasks/:taskId', authenticateToken, meetingController.deleteMeetingTask);

/**
 * @swagger
 * /meetings/{id}/tasks/analyze-all:
 *   post:
 *     summary: "[PRO] Analyze unanalyzed tasks in a meeting using Python AI Service"
 *     description: Calls Python `ai-service` (trained scikit-learn ML + Gemini Hybrid) to generate detailed descriptions, subtasks, priority, estimated hours, and tips. Host analyzes all tasks in the meeting; a PRO participant analyzes their own assigned tasks.
 *     tags: [Meetings]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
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
 *               forceReanalyze:
 *                 type: boolean
 *                 default: false
 *               language:
 *                 type: string
 *                 enum: [vi, en]
 *                 default: vi
 *     responses:
 *       200:
 *         description: Batch AI analysis completed
 *       403:
 *         description: PRO plan (canUseAiTaskAnalysis) and meeting membership required
 */
router.post(
  '/:id/tasks/analyze-all',
  authenticateToken,
  requirePlanFeature('canUseAiTaskAnalysis', 'PRO'),
  meetingController.analyzeAllMeetingTasks
);

/**
 * @swagger
 * /meetings/{id}/tasks/{taskId}/analyze:
 *   post:
 *     summary: "[PRO] Analyze a single meeting task in detail using Python AI Service"
 *     description: Available to any PRO user who is either the meeting Host or the task's assignee. Generates summary, detailedDescription, suggestedPriority, estimatedHours, subtasks checklist, and risksAndTips. When applyToTask=true (default), automatically updates the assignee's Task card and emits realtime Socket.IO events.
 *     tags: [Meetings]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *       - in: path
 *         name: taskId
 *         required: true
 *         schema:
 *           type: string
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
 *         description: PRO plan (canUseAiTaskAnalysis) and meeting membership required
 *       404:
 *         description: Meeting or task not found
 */
router.post(
  '/:id/tasks/:taskId/analyze',
  authenticateToken,
  requirePlanFeature('canUseAiTaskAnalysis', 'PRO'),
  meetingController.analyzeMeetingTask
);

/**
 * @swagger
 * /meetings/{id}/controls/mute:
 *   post:
 *     summary: "[Host] Mute microphone and/or camera of a participant or all members"
 *     description: Calls LiveKit RoomService `MutePublishedTrack` on active tracks and broadcasts `meeting:control_action` via Socket.IO.
 *     tags: [Meetings]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               targetUserId:
 *                 type: string
 *                 description: Required when muteAll is false
 *               muteAll:
 *                 type: boolean
 *                 default: false
 *               muteAudio:
 *                 type: boolean
 *                 default: true
 *               muteVideo:
 *                 type: boolean
 *                 default: false
 *     responses:
 *       200:
 *         description: Participant(s) muted successfully
 *       403:
 *         description: Only the host can mute participants
 */
router.post('/:id/controls/mute', authenticateToken, meetingController.muteParticipants);

/**
 * @swagger
 * /meetings/{id}/controls/kick:
 *   post:
 *     summary: "[Host] Kick a participant from the meeting"
 *     description: Disconnects the participant from LiveKit via `RemoveParticipant`, optionally blocks rejoining (`banFromRejoin=true`), and emits `meeting:participant_kicked`.
 *     tags: [Meetings]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - targetUserId
 *             properties:
 *               targetUserId:
 *                 type: string
 *               banFromRejoin:
 *                 type: boolean
 *                 default: true
 *               reason:
 *                 type: string
 *                 example: Violated meeting rules
 *     responses:
 *       200:
 *         description: Participant kicked successfully
 *       403:
 *         description: Only the host can kick participants
 */
router.post('/:id/controls/kick', authenticateToken, meetingController.kickParticipant);

/**
 * @swagger
 * /meetings/{id}/controls/settings:
 *   patch:
 *     summary: "[Host] Lock room or toggle member mic/camera/screen-share permissions"
 *     description: Persists `meeting.controls`, syncs LiveKit participant permissions in realtime, and broadcasts `meeting:controls_updated`.
 *     tags: [Meetings]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               isLocked:
 *                 type: boolean
 *               allowMemberMic:
 *                 type: boolean
 *               allowMemberCamera:
 *                 type: boolean
 *               allowMemberScreenShare:
 *                 type: boolean
 *     responses:
 *       200:
 *         description: Meeting controls updated successfully
 *       403:
 *         description: Only the host can update room controls
 */
router.patch('/:id/controls/settings', authenticateToken, meetingController.updateMeetingControls);

/**
 * @swagger
 * /meetings/{id}/controls/pin:
 *   post:
 *     summary: "[Host] Spotlight/pin a participant for everyone (or pass null to unpin)"
 *     description: Saves `controls.pinnedUserId` and broadcasts `meeting:spotlight_updated` via Socket.IO.
 *     tags: [Meetings]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               targetUserId:
 *                 type: string
 *                 nullable: true
 *                 description: User ID to pin as spotlight, or null to clear spotlight
 *     responses:
 *       200:
 *         description: Spotlight updated successfully
 *       403:
 *         description: Only the host can pin a participant
 */
router.post('/:id/controls/pin', authenticateToken, meetingController.pinParticipant);

/**
 * @swagger
 * /meetings/{id}/hand:
 *   patch:
 *     summary: Raise or lower hand in a meeting (Host can also lower a member's hand)
 *     description: Updates participant `isHandRaised` and broadcasts `meeting:hand_updated` via Socket.IO.
 *     tags: [Meetings]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *     requestBody:
 *       required: false
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               raised:
 *                 type: boolean
 *               targetUserId:
 *                 type: string
 *                 description: Optional (Host only) — lower another participant's hand
 *     responses:
 *       200:
 *         description: Hand status updated successfully
 *       403:
 *         description: Access denied
 */
router.patch('/:id/hand', authenticateToken, meetingController.toggleRaiseHand);

/**
 * @swagger
 * /meetings/{id}/attendance/heartbeat:
 *   post:
 *     summary: Submit periodic webcam frame or camera-off heartbeat for AI Face Attendance
 *     description: Sends frame to Python `ai-service` (`/ai/face/verify`), compares with user's Admin-approved face descriptor, warns member at 80% absence threshold, and alerts Host via Socket.IO & DB Notification after 10 minutes of continuous absence or 2 consecutive identity mismatches.
 *     tags: [Meetings]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               imageBase64:
 *                 type: string
 *                 description: Base64 JPEG snapshot captured from webcam
 *               cameraOff:
 *                 type: boolean
 *                 default: false
 *     responses:
 *       200:
 *         description: Attendance heartbeat processed successfully
 *       403:
 *         description: Not a participant of this meeting
 */
router.post('/:id/attendance/heartbeat', authenticateToken, meetingController.submitAttendanceHeartbeat);

/**
 * @swagger
 * /meetings/{id}/attendance:
 *   get:
 *     summary: Get live AI attendance dashboard & approved member face roster
 *     description: Host receives all participant attendance records plus `faceRoster` (Admin-approved face photos & status). Regular members receive their own attendance record.
 *     tags: [Meetings]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Attendance data retrieved successfully
 *       403:
 *         description: Access denied
 */
router.get('/:id/attendance', authenticateToken, meetingController.getMeetingAttendance);

/**
 * @swagger
 * /meetings/{id}/attendance/settings:
 *   patch:
 *     summary: "[Host] Configure AI Face Attendance settings (enabled, threshold minutes, requireApprovedFace)"
 *     tags: [Meetings]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               enabled:
 *                 type: boolean
 *               absenceThresholdMinutes:
 *                 type: integer
 *                 minimum: 1
 *                 maximum: 60
 *                 default: 10
 *               requireApprovedFace:
 *                 type: boolean
 *                 default: false
 *     responses:
 *       200:
 *         description: Attendance settings updated successfully
 *       403:
 *         description: Only the host can update attendance settings
 */
router.patch(
  '/:id/attendance/settings',
  authenticateToken,
  requirePlanFeature('canUseFaceAttendance', 'PRO'),
  meetingController.updateAttendanceSettings
);

module.exports = router;
