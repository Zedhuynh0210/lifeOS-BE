const express = require('express');
const router = express.Router();
const userController = require('../controllers/userControllers');
const { authenticateToken, authorizeRoles } = require('../middleware/auth');
const upload = require('../middleware/upload');

/**
 * @swagger
 * components:
 *   securitySchemes:
 *     bearerAuth:
 *       type: http
 *       scheme: bearer
 *       bearerFormat: JWT
 *   schemas:
 *     User:
 *       type: object
 *       required:
 *         - name
 *         - email
 *         - password
 *       properties:
 *         _id:
 *           type: string
 *           description: The auto-generated MongoDB ID of the user
 *         name:
 *           type: string
 *           description: The name of the user
 *         email:
 *           type: string
 *           format: email
 *           description: The unique email of the user
 *         avatar:
 *           type: string
 *           description: URL to user's avatar image
 *         role:
 *           type: string
 *           enum: [USER, ADMIN]
 *           description: The access level role of the user
 *         settings:
 *           type: object
 *           description: Flexible map of custom user settings
 *         age:
 *           type: integer
 *           description: The age of the user
 *         phone:
 *           type: string
 *           description: The phone number of the user
 *         hasPassword:
 *           type: boolean
 *           description: Whether the account has a password (false for Google-only accounts)
 *         isVerified:
 *           type: boolean
 *           description: True if the user has verified their email address
 *         createdAt:
 *           type: string
 *           format: date-time
 *         updatedAt:
 *           type: string
 *           format: date-time
 *       example:
 *         _id: 60d21b4667d0d8992e610c85
 *         name: John Doe
 *         email: johndoe@example.com
 *         age: 25
 *         phone: "+84987654321"
 *         avatar: ""
 *         role: USER
 *         settings: {}
 *         isVerified: false
 *         createdAt: 2026-06-09T14:55:00.000Z
 *         updatedAt: 2026-06-09T14:55:00.000Z
 */

/**
 * @swagger
 * tags:
 *   name: Users
 *   description: User management and authentication endpoints
 */

/**
 * @swagger
 * /users/register:
 *   post:
 *     summary: Register a new user and generate verification OTP
 *     tags: [Users]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - name
 *               - email
 *               - password
 *               - confirmPassword
 *             properties:
 *               name:
 *                 type: string
 *                 example: John Doe
 *               email:
 *                 type: string
 *                 format: email
 *                 example: johndoe@example.com
 *               password:
 *                 type: string
 *                 format: password
 *                 minLength: 6
 *                 example: securePassword123
 *               confirmPassword:
 *                 type: string
 *                 format: password
 *                 example: securePassword123
 *     responses:
 *       201:
 *         description: User registered, verification code generated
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
 *                   example: Registration successful. Please check your email for the verification code.
 *       400:
 *         description: Missing fields or email already exists (and is verified)
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                   example: false
 *                 message:
 *                   type: string
 *                   example: A user with this email already exists.
 *       500:
 *         description: Server error during registration
 */

/**
 * @swagger
 * /users/verify-email:
 *   post:
 *     summary: Verify email using 6-digit OTP
 *     tags: [Users]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - email
 *               - otp
 *             properties:
 *               email:
 *                 type: string
 *                 format: email
 *                 example: johndoe@example.com
 *               otp:
 *                 type: string
 *                 example: "123456"
 *     responses:
 *       200:
 *         description: Email verified successfully, returns JWT token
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
 *                   example: Email verified successfully.
 *                 token:
 *                   type: string
 *                   description: Short-lived JWT Access Token (expires in 15 minutes)
 *                   example: eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...
 *                 refreshToken:
 *                   type: string
 *                   description: Long-lived JWT Refresh Token (expires in 7 days, also set as HttpOnly cookie)
 *                   example: eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...
 *                 expiresIn:
 *                   type: integer
 *                   description: Access token lifetime in seconds (900 = 15 minutes)
 *                   example: 900
 *       400:
 *         description: Invalid/expired OTP code, or email already verified
 *       404:
 *         description: User not found
 *       500:
 *         description: Server error during verification
 */

/**
 * @swagger
 * /users/resend-otp:
 *   post:
 *     summary: Resend 6-digit verification OTP
 *     tags: [Users]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - email
 *             properties:
 *               email:
 *                 type: string
 *                 format: email
 *                 example: johndoe@example.com
 *     responses:
 *       200:
 *         description: New OTP code generated and sent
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
 *                   example: A new verification code has been sent to your email.
 *       400:
 *         description: Email already verified or missing fields
 *       404:
 *         description: User not found
 *       500:
 *         description: Server error
 */

/**
 * @swagger
 * /users/login:
 *   post:
 *     summary: Login user and retrieve JWT token
 *     tags: [Users]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - email
 *               - password
 *             properties:
 *               email:
 *                 type: string
 *                 format: email
 *                 example: johndoe@example.com
 *               password:
 *                 type: string
 *                 format: password
 *                 example: securePassword123
 *     responses:
 *       200:
 *         description: Login successful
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
 *                   example: Login successful.
 *                 token:
 *                   type: string
 *                   description: Short-lived JWT Access Token (expires in 15 minutes)
 *                   example: eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...
 *                 refreshToken:
 *                   type: string
 *                   description: Long-lived JWT Refresh Token (expires in 7 days, also set as HttpOnly cookie)
 *                   example: eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...
 *                 expiresIn:
 *                   type: integer
 *                   description: Access token lifetime in seconds (900 = 15 minutes)
 *                   example: 900
 *       400:
 *         description: Missing email or password
 *       401:
 *         description: Invalid email or password
 *       403:
 *         description: Email is not verified
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                   example: false
 *                 isVerified:
 *                   type: boolean
 *                   example: false
 *                 message:
 *                   type: string
 *                   example: Email is not verified. Please verify your email first.
 *       429:
 *         description: Too many failed login attempts (10 per 15 minutes per account). Resetting the password lifts the limit.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                   example: false
 *                 code:
 *                   type: string
 *                   example: LOGIN_RATE_LIMITED
 *                 retryAfterSeconds:
 *                   type: integer
 *                   example: 840
 *                 message:
 *                   type: string
 *                   example: Too many failed login attempts. Please try again in 14 minute(s) or reset your password.
 *       500:
 *         description: Server error during login
 */

// Public routes
router.post('/register', userController.register);
router.post('/verify-email', userController.verifyEmail);
router.post('/resend-otp', userController.resendOtp);
router.post('/login', userController.login);

/**
 * @swagger
 * /users/refresh-token:
 *   post:
 *     summary: Refresh Access Token using a valid Refresh Token
 *     description: Issues a new short-lived Access Token (max 15 minutes) and rotates the Refresh Token (revokes the old one and returns a new one). Accepts `refreshToken` from either the JSON request body or the `refreshToken` HttpOnly cookie.
 *     tags: [Users]
 *     requestBody:
 *       required: false
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               refreshToken:
 *                 type: string
 *                 description: Refresh token received from login / verify-email / google-login (optional if sent via HttpOnly cookie)
 *                 example: eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...
 *     responses:
 *       200:
 *         description: Access token refreshed successfully (Refresh Token rotated)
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
 *                   example: Token refreshed successfully.
 *                 token:
 *                   type: string
 *                   description: New Access Token (expires in 15 minutes)
 *                   example: eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...
 *                 refreshToken:
 *                   type: string
 *                   description: New rotated Refresh Token (expires in 7 days)
 *                   example: eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...
 *                 expiresIn:
 *                   type: integer
 *                   description: Access token lifetime in seconds (900 = 15 minutes)
 *                   example: 900
 *       400:
 *         description: Refresh token is missing
 *       401:
 *         description: Refresh token is invalid, expired, or revoked
 *       500:
 *         description: Server error while refreshing token
 */
router.post('/refresh-token', userController.refreshToken);

/**
 * @swagger
 * /users/forgot-password:
 *   post:
 *     summary: Request password reset OTP code
 *     tags: [Users]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - email
 *             properties:
 *               email:
 *                 type: string
 *                 format: email
 *                 example: johndoe@example.com
 *     responses:
 *       200:
 *         description: Reset code generated and sent successfully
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
 *                   example: Password reset code has been sent to your email.
 *       400:
 *         description: Missing email
 *       404:
 *         description: User not found
 *       500:
 *         description: Server error
 */
router.post('/forgot-password', userController.forgotPassword);

/**
 * @swagger
 * /users/reset-password:
 *   post:
 *     summary: Reset password using 6-digit OTP code
 *     tags: [Users]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - email
 *               - otp
 *               - newPassword
 *             properties:
 *               email:
 *                 type: string
 *                 format: email
 *                 example: johndoe@example.com
 *               otp:
 *                 type: string
 *                 example: "123456"
 *               newPassword:
 *                 type: string
 *                 format: password
 *                 minLength: 6
 *                 example: newSecurePassword123
 *     responses:
 *       200:
 *         description: Password reset successfully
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
 *                   example: Password reset successfully. You can now login with your new password.
 *       400:
 *         description: Missing fields or invalid/expired OTP code
 *       404:
 *         description: User not found
 *       500:
 *         description: Server error
 */
router.post('/reset-password', userController.resetPassword);

/**
 * @swagger
 * /users/profile:
 *   get:
 *     summary: Get user profile details
 *     tags: [Users]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Profile details retrieved successfully
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                   example: true
 *                 data:
 *                   $ref: '#/components/schemas/User'
 *       401:
 *         description: Access denied or invalid token
 *       500:
 *         description: Server error
 */
router.get('/profile', authenticateToken, userController.getProfile);

/**
 * @swagger
 * /users/profile:
 *   put:
 *     summary: Update user profile
 *     tags: [Users]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         multipart/form-data:
 *           schema:
 *             type: object
 *             properties:
 *               name:
 *                 type: string
 *                 description: The new name of the user
 *                 example: Jane Doe
 *               age:
 *                 type: integer
 *                 description: The age of the user
 *                 example: 25
 *               phone:
 *                 type: string
 *                 description: The phone number of the user
 *                 example: "+84987654321"
 *               settings:
 *                 type: string
 *                 description: JSON string representing updated user settings
 *                 example: '{"theme": "dark", "notifications": true}'
 *               avatar:
 *                 type: string
 *                 format: binary
 *                 description: The new avatar image file (JPEG, JPG, PNG, WEBP)
 *     responses:
 *       200:
 *         description: Profile updated successfully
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
 *                   example: Profile updated successfully.
 *                 data:
 *                   $ref: '#/components/schemas/User'
 *       400:
 *         description: Invalid input parameters or file upload constraints exceeded
 *       401:
 *         description: Access denied or invalid token
 *       409:
 *         description: Phone number is already in use by another account
 *       500:
 *         description: Server error
 */
router.put('/profile', authenticateToken, (req, res, next) => {
  upload.single('avatar')(req, res, (err) => {
    if (err) {
      return res.status(400).json({
        success: false,
        message: err.message
      });
    }
    next();
  });
}, userController.updateProfile);

/**
 * @swagger
 * /users/change-password:
 *   put:
 *     summary: Change user password
 *     tags: [Users]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - currentPassword
 *               - newPassword
 *               - confirmNewPassword
 *             properties:
 *               currentPassword:
 *                 type: string
 *                 format: password
 *                 description: The user's current password
 *                 example: OldPassword123!
 *               newPassword:
 *                 type: string
 *                 format: password
 *                 minLength: 6
 *                 description: The new password to set
 *                 example: NewSecurePassword123!
 *               confirmNewPassword:
 *                 type: string
 *                 format: password
 *                 description: Confirmation of the new password (must match newPassword)
 *                 example: NewSecurePassword123!
 *     responses:
 *       200:
 *         description: Password changed successfully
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
 *                   example: Password changed successfully.
 *       400:
 *         description: Missing fields or incorrect current password
 *       401:
 *         description: Access denied or invalid token
 *       500:
 *         description: Server error
 */
router.put('/change-password', authenticateToken, userController.changePassword);

/**
 * @swagger
 * /users/google-login:
 *   post:
 *     summary: Login or Register a user via Google OAuth ID Token
 *     tags: [Users]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - idToken
 *             properties:
 *               idToken:
 *                 type: string
 *                 description: The Google ID Token returned by Google OAuth client
 *                 example: eyJhbGciOiJSUzI1NiIsImtpZCI6Ii4uLiJ9...
 *     responses:
 *       200:
 *         description: Google login/registration successful, returns JWT token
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
 *                   example: Google login successful.
 *                 hasPassword:
 *                   type: boolean
 *                   description: Whether the account has a password (only returned when tokens are issued)
 *                   example: false
 *                 token:
 *                   type: string
 *                   description: Short-lived JWT Access Token (expires in 15 minutes)
 *                   example: eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...
 *                 refreshToken:
 *                   type: string
 *                   description: Long-lived JWT Refresh Token (expires in 7 days, also set as HttpOnly cookie)
 *                   example: eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...
 *                 expiresIn:
 *                   type: integer
 *                   description: Access token lifetime in seconds (900 = 15 minutes)
 *                   example: 900
 *       400:
 *         description: Missing or invalid Google ID Token
 *       500:
 *         description: Server error
 */
router.post('/google-login', userController.loginGoogle);

/**
 * @swagger
 * /users/set-password:
 *   put:
 *     summary: Set a password for a user registered via Google OAuth
 *     tags: [Users]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - password
 *               - confirmPassword
 *             properties:
 *               password:
 *                 type: string
 *                 format: password
 *                 minLength: 6
 *                 description: The new password to set for the account
 *                 example: NewSecurePassword123!
 *               confirmPassword:
 *                 type: string
 *                 format: password
 *                 description: Password confirmation (must match password)
 *                 example: NewSecurePassword123!
 *     responses:
 *       200:
 *         description: Password set successfully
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
 *                   example: Password set successfully. You can now login using either Google or your email/password.
 *       400:
 *         description: Missing fields, passwords mismatch, or password already set
 *       401:
 *         description: Access denied or invalid token
 *       500:
 *         description: Server error
 */
router.put('/set-password', authenticateToken, userController.setPassword);

/**
 * @swagger
 * /users/logout:
 *   post:
 *     summary: Log out the current user and revoke refresh token(s)
 *     description: Revokes the provided refreshToken (from body or HttpOnly cookie), or revokes all active sessions if `allDevices` is true or no refreshToken is provided.
 *     tags: [Users]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: false
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               refreshToken:
 *                 type: string
 *                 description: Optional specific refresh token to revoke (if omitted and no cookie, revokes all sessions)
 *               allDevices:
 *                 type: boolean
 *                 description: Set true to log out from all devices
 *                 example: false
 *     responses:
 *       200:
 *         description: Logout successful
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
 *                   example: Logged out successfully.
 *       401:
 *         description: Access denied or invalid token
 *       500:
 *         description: Server error
 */
router.post('/logout', authenticateToken, userController.logout);

/**
 * @swagger
 * /users/face-profile:
 *   get:
 *     summary: Get current user's Face Profile registration & approval status
 *     tags: [Users]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Face profile retrieved successfully
 */
router.get('/face-profile', authenticateToken, userController.getMyFaceProfile);

/**
 * @swagger
 * /users/face-profile:
 *   post:
 *     summary: Register or update Face Profile portrait (enters PENDING for Admin approval)
 *     description: Accepts `imageBase64` (JSON) or multipart `avatar`/`file`. Locked once APPROVED unless Admin enables `canChangeFace`.
 *     tags: [Users]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - imageBase64
 *             properties:
 *               imageBase64:
 *                 type: string
 *                 description: Base64-encoded JPEG/PNG portrait (data URI or raw base64)
 *     responses:
 *       200:
 *         description: Face profile submitted for admin approval
 *       400:
 *         description: No face detected or already pending
 *       403:
 *         description: Approved face profile is locked (FACE_CHANGE_LOCKED)
 */
router.post('/face-profile', authenticateToken, upload.single('file'), userController.registerFaceProfile);

/**
 * @swagger
 * /users/face-profile/request-change:
 *   post:
 *     summary: Request Admin permission to change an approved Face Profile
 *     tags: [Users]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: false
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               reason:
 *                 type: string
 *                 example: Đổi kiểu tóc và đeo kính mới
 *     responses:
 *       200:
 *         description: Change request submitted to admin
 */
router.post('/face-profile/request-change', authenticateToken, userController.requestFaceChange);

/**
 * @swagger
 * /users/admin/face-profiles:
 *   get:
 *     summary: "[Admin] List user Face Profile submissions and change requests"
 *     tags: [Users]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: status
 *         schema:
 *           type: string
 *           enum: [PENDING, APPROVED, REJECTED, CHANGE_REQUESTED, ALL]
 *           default: PENDING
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
 *         description: Face profiles retrieved successfully
 *       403:
 *         description: Admin role required
 */
router.get(
  '/admin/face-profiles',
  authenticateToken,
  authorizeRoles('ADMIN'),
  userController.adminListFaceProfiles
);

/**
 * @swagger
 * /users/admin/face-profiles/{userId}/review:
 *   patch:
 *     summary: "[Admin] Approve or reject a user's pending Face Profile"
 *     tags: [Users]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: userId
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
 *               - action
 *             properties:
 *               action:
 *                 type: string
 *                 enum: [APPROVE, REJECT]
 *               reason:
 *                 type: string
 *                 description: Required/recommended when action is REJECT
 *     responses:
 *       200:
 *         description: Face profile reviewed successfully
 *       403:
 *         description: Admin role required
 */
router.patch(
  '/admin/face-profiles/:userId/review',
  authenticateToken,
  authorizeRoles('ADMIN'),
  userController.adminReviewFaceProfile
);

/**
 * @swagger
 * /users/admin/face-profiles/{userId}/allow-change:
 *   patch:
 *     summary: "[Admin] Unlock or lock face change permission for a user"
 *     tags: [Users]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: userId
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
 *               allow:
 *                 type: boolean
 *                 default: true
 *     responses:
 *       200:
 *         description: Face change permission updated successfully
 *       403:
 *         description: Admin role required
 */
router.patch(
  '/admin/face-profiles/:userId/allow-change',
  authenticateToken,
  authorizeRoles('ADMIN'),
  userController.adminAllowFaceChange
);

module.exports = router;
