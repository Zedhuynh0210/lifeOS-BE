const express = require('express');
const router = express.Router();
const paymentController = require('../controllers/paymentControllers');
const { authenticateToken, authorizeRoles } = require('../middleware/auth');

/**
 * @swagger
 * tags:
 *   name: Payments
 *   description: Subscription plans (FREE / PLUS / PRO) and PayOS VietQR payments
 */

/**
 * @swagger
 * /payments/plans:
 *   get:
 *     summary: Retrieve available subscription tiers (FREE, PLUS, PRO) and billing plans
 *     tags: [Payments]
 *     responses:
 *       200:
 *         description: Plans retrieved successfully
 */
router.get('/plans', paymentController.getPlans);

/**
 * @swagger
 * /payments/my-subscription:
 *   get:
 *     summary: Retrieve current user's active subscription, limits, features, and live resource usage
 *     tags: [Payments]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Subscription and usage retrieved successfully
 *       401:
 *         description: Unauthorized
 */
router.get('/my-subscription', authenticateToken, paymentController.getMySubscription);

/**
 * @swagger
 * /payments/checkout:
 *   post:
 *     summary: Create a PayOS VietQR checkout link for upgrading to PLUS or PRO
 *     tags: [Payments]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - planCode
 *             properties:
 *               planCode:
 *                 type: string
 *                 enum: [PLUS_MONTHLY, PLUS_YEARLY, PRO_MONTHLY, PRO_YEARLY]
 *                 example: PRO_MONTHLY
 *               returnUrl:
 *                 type: string
 *                 description: Optional frontend redirect URL after successful payment
 *               cancelUrl:
 *                 type: string
 *                 description: Optional frontend redirect URL if payment is cancelled
 *     responses:
 *       201:
 *         description: Checkout created with checkoutUrl and VietQR qrCode
 *       400:
 *         description: Invalid planCode
 */
router.post('/checkout', authenticateToken, paymentController.createCheckout);

/**
 * @swagger
 * /payments/webhook:
 *   post:
 *     summary: PayOS webhook endpoint (called automatically by PayOS on payment completion)
 *     tags: [Payments]
 *     responses:
 *       200:
 *         description: Webhook acknowledged and processed
 *       400:
 *         description: Invalid PayOS HMAC-SHA256 signature
 */
router.post('/webhook', paymentController.handlePayOSWebhook);

/**
 * @swagger
 * /payments/status/{orderCode}:
 *   get:
 *     summary: Check payment transaction status (with live PayOS sync fallback)
 *     tags: [Payments]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: orderCode
 *         required: true
 *         schema:
 *           type: integer
 *     responses:
 *       200:
 *         description: Transaction status and current subscription returned
 *       404:
 *         description: Transaction not found
 */
router.get('/status/:orderCode', authenticateToken, paymentController.getPaymentStatus);

/**
 * @swagger
 * /payments/cancel/{orderCode}:
 *   post:
 *     summary: Cancel a pending payment transaction
 *     tags: [Payments]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: orderCode
 *         required: true
 *         schema:
 *           type: integer
 *     responses:
 *       200:
 *         description: Payment cancelled successfully
 *       400:
 *         description: Transaction is not pending
 *       404:
 *         description: Transaction not found
 */
router.post('/cancel/:orderCode', authenticateToken, paymentController.cancelPayment);

/**
 * @swagger
 * /payments/mock-confirm/{orderCode}:
 *   post:
 *     summary: Simulate payment confirmation for MOCK orders (when PayOS keys are not yet configured)
 *     tags: [Payments]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: orderCode
 *         required: true
 *         schema:
 *           type: integer
 *     responses:
 *       200:
 *         description: Mock payment confirmed and subscription activated
 *       403:
 *         description: Only allowed for MOCK provider orders
 */
router.post('/mock-confirm/:orderCode', authenticateToken, paymentController.mockConfirmPayment);

/**
 * @swagger
 * /payments/history:
 *   get:
 *     summary: Retrieve paginated payment transaction history for the authenticated user
 *     tags: [Payments]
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
 *         description: Payment history retrieved successfully
 */
router.get('/history', authenticateToken, paymentController.getPaymentHistory);

/**
 * @swagger
 * /payments/admin/plans:
 *   get:
 *     summary: "[Admin] List all subscription plans (including inactive)"
 *     tags: [Payments]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: All plans retrieved successfully
 *       401:
 *         description: Unauthorized
 *       403:
 *         description: Admin role required
 */
router.get('/admin/plans', authenticateToken, authorizeRoles('ADMIN'), paymentController.adminGetPlans);

/**
 * @swagger
 * /payments/admin/plans/{tier}:
 *   put:
 *     summary: "[Admin] Update a plan's name, description, limits, features, or pricing live"
 *     description: Changes take effect immediately across the system without redeploying. Set any limit field to `null` for Unlimited.
 *     tags: [Payments]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: tier
 *         required: true
 *         schema:
 *           type: string
 *           enum: [FREE, PLUS, PRO]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               name:
 *                 type: string
 *                 example: Plus
 *               description:
 *                 type: string
 *                 example: Nâng cấp không gian cá nhân lên giới hạn 50
 *               isActive:
 *                 type: boolean
 *                 example: true
 *               limits:
 *                 type: object
 *                 properties:
 *                   maxActiveHabits:
 *                     type: integer
 *                     nullable: true
 *                     example: 50
 *                   maxNoteFolders:
 *                     type: integer
 *                     nullable: true
 *                     example: 50
 *                   maxCategories:
 *                     type: integer
 *                     nullable: true
 *                     example: 50
 *                   maxGroupChats:
 *                     type: integer
 *                     nullable: true
 *                     example: 5
 *                   maxChatFilesPerMessage:
 *                     type: integer
 *                     example: 5
 *               features:
 *                 type: object
 *                 properties:
 *                   canCreateGroupChat:
 *                     type: boolean
 *                   canHostMeeting:
 *                     type: boolean
 *                   canUseAiTaskAnalysis:
 *                     type: boolean
 *                   canUseFaceAttendance:
 *                     type: boolean
 *               billingOptions:
 *                 type: array
 *                 items:
 *                   type: object
 *                   properties:
 *                     code:
 *                       type: string
 *                       example: PLUS_MONTHLY
 *                     name:
 *                       type: string
 *                       example: LifeOS Plus (Tháng)
 *                     billingCycle:
 *                       type: string
 *                       enum: [MONTHLY, YEARLY]
 *                     price:
 *                       type: number
 *                       example: 49000
 *                     durationDays:
 *                       type: integer
 *                       example: 30
 *                     discountPercent:
 *                       type: number
 *                       example: 0
 *                     isActive:
 *                       type: boolean
 *                       example: true
 *     responses:
 *       200:
 *         description: Plan updated successfully
 *       400:
 *         description: Validation error
 *       403:
 *         description: Admin role required
 */
router.put('/admin/plans/:tier', authenticateToken, authorizeRoles('ADMIN'), paymentController.adminUpdatePlan);

/**
 * @swagger
 * /payments/admin/plans/{tier}/toggle:
 *   patch:
 *     summary: "[Admin] Enable or disable a paid plan (PLUS or PRO)"
 *     tags: [Payments]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: tier
 *         required: true
 *         schema:
 *           type: string
 *           enum: [PLUS, PRO]
 *     requestBody:
 *       required: false
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               isActive:
 *                 type: boolean
 *                 description: Optional explicit boolean; if omitted, toggles current state
 *     responses:
 *       200:
 *         description: Plan status toggled successfully
 *       400:
 *         description: Cannot disable FREE tier or invalid tier
 *       403:
 *         description: Admin role required
 */
router.patch('/admin/plans/:tier/toggle', authenticateToken, authorizeRoles('ADMIN'), paymentController.adminTogglePlan);

module.exports = router;
