const mongoose = require('mongoose');
const User = require('../models/User');
const Notification = require('../models/Notification');
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcrypt');
const { sendEmail } = require('../utils/email');
const { getJwtSecret } = require('../config/jwt');
const { buildInitialVerifyOtp, issueOtp, checkOtp, consumeOtp } = require('../utils/otp');
const { CLEARED_LOGIN_LIMIT, reserveLoginAttempt, clearLoginLimit } = require('../utils/loginLimit');
const { cloudinary, isCloudinaryConfigured } = require('../config/cloudinary');
const { clearUserCache } = require('../utils/cache');
const { emitToUser, emitNewNotification } = require('../utils/socket');
const { extractFaceProfileWithAI } = require('../utils/aiService');
const fs = require('fs');
const { OAuth2Client } = require('google-auth-library');
const googleClient = new OAuth2Client(process.env.GOOGLE_CLIENT_ID);

const JWT_ACCESS_SECRET = getJwtSecret();
const JWT_REFRESH_SECRET = process.env.JWT_REFRESH_SECRET || `${JWT_ACCESS_SECRET}_refresh`;
const ACCESS_TOKEN_EXPIRES_IN = '15m';
const ACCESS_TOKEN_EXPIRES_SECONDS = 15 * 60; // 900 seconds (15 minutes max)
const REFRESH_TOKEN_EXPIRES_IN = process.env.JWT_REFRESH_EXPIRES_IN || '7d';
const REFRESH_TOKEN_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const MAX_ACTIVE_SESSIONS = 10;

const sendOtpRateLimited = (res, retryAfterSeconds) => {
  res.set('Retry-After', String(retryAfterSeconds));
  return res.status(429).json({
    success: false,
    code: 'OTP_RATE_LIMITED',
    retryAfterSeconds,
    message: `Too many verification code requests. Please try again in ${retryAfterSeconds} second(s).`
  });
};

// An object such as { "$ne": "a" } would be run as a MongoDB query operator
const sendInvalidEmail = (res) => res.status(400).json({
  success: false,
  code: 'INVALID_EMAIL',
  message: 'Email must be a text value.'
});

const sendLoginRateLimited = (res, retryAfterSeconds) => {
  res.set('Retry-After', String(retryAfterSeconds));
  return res.status(429).json({
    success: false,
    code: 'LOGIN_RATE_LIMITED',
    retryAfterSeconds,
    message: `Too many failed login attempts. Please try again in ${Math.ceil(retryAfterSeconds / 60)} minute(s) or reset your password.`
  });
};

const MIN_PASSWORD_LENGTH = 6;

const isPasswordTooShort = (password) => typeof password !== 'string' || password.length < MIN_PASSWORD_LENGTH;

const sendPasswordTooShort = (res) => res.status(400).json({
  success: false,
  code: 'PASSWORD_TOO_SHORT',
  message: `Password must be at least ${MIN_PASSWORD_LENGTH} characters long.`
});

const sendOtpCheckFailure = (res, { status, remainingAttempts }) => {
  if (status === 'MAX_ATTEMPTS') {
    return res.status(429).json({
      success: false,
      code: 'OTP_MAX_ATTEMPTS',
      message: 'Too many failed OTP attempts. This code has been invalidated; please request a new one.'
    });
  }
  if (status === 'INVALID') {
    return res.status(400).json({
      success: false,
      code: 'INVALID_OTP',
      remainingAttempts,
      message: `Invalid OTP code. ${remainingAttempts} attempt(s) remaining.`
    });
  }
  return res.status(400).json({
    success: false,
    code: 'OTP_EXPIRED',
    message: 'Invalid or expired OTP code.'
  });
};

const hashToken = (token) => crypto.createHash('sha256').update(token).digest('hex');

const getClearRefreshCookieOptions = () => {
  const isProd = process.env.NODE_ENV === 'production' || Boolean(process.env.RENDER_EXTERNAL_URL);
  return {
    httpOnly: true,
    secure: isProd,
    sameSite: isProd ? 'none' : 'lax',
    path: '/users'
  };
};

const getRefreshCookieOptions = () => ({
  ...getClearRefreshCookieOptions(),
  maxAge: REFRESH_TOKEN_MAX_AGE_MS
});

// Helper to generate short-lived Access Token (max 15 minutes)
const generateAccessToken = (userId) => {
  return jwt.sign(
    { id: userId, type: 'access' },
    JWT_ACCESS_SECRET,
    { expiresIn: ACCESS_TOKEN_EXPIRES_IN }
  );
};

// Helper to generate long-lived Refresh Token (7 days)
const generateRefreshToken = (userId) => {
  return jwt.sign(
    { id: userId, jti: crypto.randomUUID(), type: 'refresh' },
    JWT_REFRESH_SECRET,
    { expiresIn: REFRESH_TOKEN_EXPIRES_IN }
  );
};

// Issue a fresh Access + Refresh token pair, persist hashed refresh token, and set HttpOnly cookie
const issueAuthTokens = async (userId, res, { excludeTokenHash = null } = {}) => {
  const token = generateAccessToken(userId);
  const refreshToken = generateRefreshToken(userId);
  const decodedRefresh = jwt.decode(refreshToken);
  const expiresAt = decodedRefresh?.exp
    ? new Date(decodedRefresh.exp * 1000)
    : new Date(Date.now() + REFRESH_TOKEN_MAX_AGE_MS);

  const now = new Date();
  const userDoc = await User.findById(userId).select('refreshTokens');
  const existingTokens = Array.isArray(userDoc?.refreshTokens) ? userDoc.refreshTokens : [];

  const activeTokens = existingTokens.filter((entry) => {
    if (!entry || !entry.tokenHash || !entry.expiresAt) return false;
    if (entry.expiresAt <= now) return false;
    if (excludeTokenHash && entry.tokenHash === excludeTokenHash) return false;
    return true;
  });

  activeTokens.push({
    tokenHash: hashToken(refreshToken),
    expiresAt,
    createdAt: now
  });

  const trimmedTokens = activeTokens.slice(-MAX_ACTIVE_SESSIONS);
  await User.updateOne({ _id: userId }, { $set: { refreshTokens: trimmedTokens } });

  if (res && typeof res.cookie === 'function') {
    res.cookie('refreshToken', refreshToken, getRefreshCookieOptions());
  }

  return {
    token,
    refreshToken,
    expiresIn: ACCESS_TOKEN_EXPIRES_SECONDS
  };
};

// Helper to send verification OTP email
const sendOtpEmail = async (email, otp) => {
  return await sendEmail({
    to: email,
    subject: 'LifeOS Email Verification Code',
    text: `Your 6-digit email verification code is: ${otp}. It will expire in 10 minutes.`,
    html: `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #e0e0e0; border-radius: 8px;">
        <h2 style="color: #333; text-align: center;">Welcome to LifeOS!</h2>
        <p style="font-size: 16px; color: #555;">Thank you for registering. Please use the following 6-digit verification code to verify your email address:</p>
        <div style="font-size: 24px; font-weight: bold; text-align: center; color: #4CAF50; letter-spacing: 4px; padding: 15px; background-color: #f9f9f9; border-radius: 4px; margin: 20px 0;">
          ${otp}
        </div>
        <p style="font-size: 14px; color: #777; text-align: center;">This code is valid for 10 minutes. If you did not request this code, please ignore this email.</p>
      </div>
    `
  });
};

// Helper to send welcome email
const sendWelcomeEmail = async (email, name) => {
  return await sendEmail({
    to: email,
    subject: 'Welcome to LifeOS - Account Verified!',
    text: `Hello ${name}, your LifeOS account has been verified successfully. Welcome aboard!`,
    html: `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #e0e0e0; border-radius: 8px;">
        <h2 style="color: #4CAF50; text-align: center;">Account Verified!</h2>
        <p style="font-size: 16px; color: #555;">Hello <strong>${name}</strong>,</p>
        <p style="font-size: 16px; color: #555;">Your LifeOS account has been verified successfully. You can now log in and access all the premium dashboard features!</p>
        <p style="font-size: 14px; color: #777; text-align: center;">If you did not create this account, please contact our support team immediately.</p>
      </div>
    `
  });
};

// Register user
exports.register = async (req, res) => {
  try {
    const { name, email, password, confirmPassword } = req.body;

    // Validate inputs
    if (!name || !email || !password || !confirmPassword) {
      return res.status(400).json({
        success: false,
        message: 'Name, email, password, and confirm password are required.'
      });
    }

    if (typeof email !== 'string') return sendInvalidEmail(res);

    // Check if password and confirmPassword match
    if (password !== confirmPassword) {
      return res.status(400).json({
        success: false,
        message: 'Password and confirm password do not match.'
      });
    }

    if (isPasswordTooShort(password)) return sendPasswordTooShort(res);

    // Check if user already exists
    let user = await User.findOne({ email });
    if (user) {
      if (user.isVerified) {
        return res.status(400).json({
          success: false,
          message: 'A user with this email already exists.'
        });
      }
    }

    const salt = await bcrypt.genSalt(10);
    const hashedPassword = await bcrypt.hash(password, salt);
    let otp;

    if (user) {
      // Unverified account: replace its info only together with a newly issued OTP
      const issued = await issueOtp(user._id, 'verify', {
        extraSet: { name, password: hashedPassword },
        extraFilter: { isVerified: false }
      });
      if (!issued.ok) return sendOtpRateLimited(res, issued.retryAfterSeconds);
      otp = issued.otp;
    } else {
      user = new User({
        name,
        email,
        password: hashedPassword,
        ...buildInitialVerifyOtp()
      });
      await user.save();
      otp = user.otpCode;
    }

    // Send OTP in background (do not block API response)
    sendOtpEmail(email, otp).catch(err => console.error('Failed to send OTP email in background:', err));

    return res.status(201).json({
      success: true,
      message: 'Registration successful. Please check your email for the verification code.'
    });

  } catch (error) {
    console.error('Register error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error during registration.',
      error: error.message
    });
  }
};

// Verify OTP / Email
exports.verifyEmail = async (req, res) => {
  try {
    const { email, otp } = req.body;

    if (!email || !otp) {
      return res.status(400).json({
        success: false,
        message: 'Email and OTP code are required.'
      });
    }

    if (typeof email !== 'string') return sendInvalidEmail(res);

    const user = await User.findOne({ email });
    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'User not found.'
      });
    }

    if (user.isVerified) {
      return res.status(400).json({
        success: false,
        message: 'Email is already verified.'
      });
    }

    const check = await checkOtp(user._id, 'verify', otp);
    if (check.status !== 'OK') return sendOtpCheckFailure(res, check);

    const verified = await consumeOtp(user._id, 'verify', check.code, { isVerified: true });
    if (!verified) return sendOtpCheckFailure(res, { status: 'EXPIRED' });

    // Send welcome email notification in background (do not block API response)
    sendWelcomeEmail(user.email, user.name).catch(emailError => {
      console.error('Failed to send welcome email in background:', emailError);
    });

    // Generate access & refresh tokens
    const { token, refreshToken, expiresIn } = await issueAuthTokens(user._id, res);

    return res.status(200).json({
      success: true,
      message: 'Email verified successfully.',
      token,
      refreshToken,
      expiresIn
    });

  } catch (error) {
    console.error('Email verification error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error during email verification.',
      error: error.message
    });
  }
};

// Resend OTP
exports.resendOtp = async (req, res) => {
  try {
    const { email } = req.body;

    if (!email) {
      return res.status(400).json({
        success: false,
        message: 'Email is required.'
      });
    }

    if (typeof email !== 'string') return sendInvalidEmail(res);

    const user = await User.findOne({ email });
    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'User not found.'
      });
    }

    if (user.isVerified) {
      return res.status(400).json({
        success: false,
        message: 'Email is already verified.'
      });
    }

    const issued = await issueOtp(user._id, 'verify');
    if (!issued.ok) return sendOtpRateLimited(res, issued.retryAfterSeconds);

    // Send OTP in background (do not block API response)
    sendOtpEmail(email, issued.otp).catch(err => console.error('Failed to resend OTP email in background:', err));

    return res.status(200).json({
      success: true,
      message: 'A new verification code has been sent to your email.'
    });

  } catch (error) {
    console.error('Resend OTP error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while resending OTP.',
      error: error.message
    });
  }
};

// Login user
exports.login = async (req, res) => {
  try {
    const { email, password } = req.body;

    // Validate inputs
    if (!email || !password) {
      return res.status(400).json({
        success: false,
        message: 'Email and password are required.'
      });
    }

    if (typeof email !== 'string') return sendInvalidEmail(res);
    if (typeof password !== 'string') {
      return res.status(400).json({
        success: false,
        message: 'Password must be a text value.'
      });
    }

    // Find user by email
    const user = await User.findOne({ email });
    if (!user) {
      return res.status(401).json({
        success: false,
        message: 'Invalid email or password.'
      });
    }

    // Check if user registered via Google but has not set a password yet
    if (!user.password) {
      return res.status(400).json({
        success: false,
        message: 'This account was registered via Google and does not have a password set. Please log in with Google or set a password first.'
      });
    }

    const attempt = await reserveLoginAttempt(user._id);
    if (!attempt.ok) return sendLoginRateLimited(res, attempt.retryAfterSeconds);

    // Check password
    const isMatch = await bcrypt.compare(password, user.password);
    if (!isMatch) {
      return res.status(401).json({
        success: false,
        message: 'Invalid email or password.'
      });
    }

    await clearLoginLimit(user._id);

    // Check if user has verified their email
    if (!user.isVerified) {
      return res.status(403).json({
        success: false,
        isVerified: false,
        message: 'Email is not verified. Please verify your email first.'
      });
    }

    // Generate access & refresh tokens
    const { token, refreshToken, expiresIn } = await issueAuthTokens(user._id, res);

    return res.status(200).json({
      success: true,
      message: 'Login successful.',
      token,
      refreshToken,
      expiresIn
    });

  } catch (error) {
    console.error('Login error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error during login.',
      error: error.message
    });
  }
};

// Helper to send forgot password OTP email
const sendResetPasswordEmail = async (email, otp) => {
  return await sendEmail({
    to: email,
    subject: 'LifeOS Password Reset Code',
    text: `Your 6-digit password reset code is: ${otp}. It will expire in 10 minutes.`,
    html: `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #e0e0e0; border-radius: 8px;">
        <h2 style="color: #d93025; text-align: center;">Reset Your Password</h2>
        <p style="font-size: 16px; color: #555;">We received a request to reset your password. Please use the following 6-digit code to complete the process:</p>
        <div style="font-size: 24px; font-weight: bold; text-align: center; color: #d93025; letter-spacing: 4px; padding: 15px; background-color: #f9f9f9; border-radius: 4px; margin: 20px 0;">
          ${otp}
        </div>
        <p style="font-size: 14px; color: #777; text-align: center;">This code is valid for 10 minutes. If you did not request this, you can safely ignore this email.</p>
      </div>
    `
  });
};

// Forgot password
exports.forgotPassword = async (req, res) => {
  try {
    const { email } = req.body;

    if (!email) {
      return res.status(400).json({
        success: false,
        message: 'Email is required.'
      });
    }

    if (typeof email !== 'string') return sendInvalidEmail(res);

    const user = await User.findOne({ email });
    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'User not found.'
      });
    }

    const issued = await issueOtp(user._id, 'reset');
    if (!issued.ok) return sendOtpRateLimited(res, issued.retryAfterSeconds);

    // Send reset OTP in background (do not block API response)
    sendResetPasswordEmail(email, issued.otp).catch(err => console.error('Failed to send reset password email in background:', err));

    return res.status(200).json({
      success: true,
      message: 'Password reset code has been sent to your email.'
    });

  } catch (error) {
    console.error('Forgot password error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error during forgot password process.',
      error: error.message
    });
  }
};

// Reset password
exports.resetPassword = async (req, res) => {
  try {
    const { email, otp, newPassword } = req.body;

    if (!email || !otp || !newPassword) {
      return res.status(400).json({
        success: false,
        message: 'Email, OTP, and new password are required.'
      });
    }

    if (isPasswordTooShort(newPassword)) return sendPasswordTooShort(res);

    if (typeof email !== 'string') return sendInvalidEmail(res);

    const user = await User.findOne({ email });
    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'User not found.'
      });
    }

    const check = await checkOtp(user._id, 'reset', otp);
    if (check.status !== 'OK') return sendOtpCheckFailure(res, check);

    const salt = await bcrypt.genSalt(10);
    const hashedPassword = await bcrypt.hash(newPassword, salt);

    // The OTP proves email ownership, so verify the account and revoke all existing sessions
    const updated = await consumeOtp(user._id, 'reset', check.code, {
      password: hashedPassword,
      isVerified: true,
      refreshTokens: [],
      ...CLEARED_LOGIN_LIMIT
    });
    if (!updated) return sendOtpCheckFailure(res, { status: 'EXPIRED' });

    return res.status(200).json({
      success: true,
      message: 'Password reset successfully. You can now login with your new password.'
    });

  } catch (error) {
    console.error('Reset password error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error during password reset.',
      error: error.message
    });
  }
};

// Get profile
exports.getProfile = async (req, res) => {
  try {
    // req.user has already been populated by authenticateToken middleware (excluding password)
    const hasPassword = Boolean(await User.exists({ _id: req.user._id, password: { $nin: [null, ''] } }));
    const profileResponse = {
      _id: req.user._id,
      name: req.user.name,
      email: req.user.email,
      age: req.user.age,
      phone: req.user.phone,
      avatar: req.user.avatar,
      role: req.user.role,
      settings: req.user.settings,
      isVerified: req.user.isVerified,
      hasPassword,
      createdAt: req.user.createdAt,
      updatedAt: req.user.updatedAt
    };

    return res.status(200).json({
      success: true,
      data: profileResponse
    });
  } catch (error) {
    console.error('Get profile error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while fetching profile.',
      error: error.message
    });
  }
};

// Update profile
exports.updateProfile = async (req, res) => {
  try {
    const { name, settings, age, phone } = req.body;
    const user = await User.findById(req.user._id);

    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'User not found.'
      });
    }

    // Update name if provided
    if (name !== undefined) {
      user.name = name;
    }

    // Update age if provided
    if (age !== undefined) {
      user.age = age;
    }

    // Update phone if provided (with duplicate check)
    if (phone !== undefined) {
      const trimmedPhone = phone !== null ? String(phone).trim() : '';

      if (trimmedPhone === '') {
        user.phone = null;
      } else {
        const existingPhoneUser = await User.findOne({
          phone: trimmedPhone,
          _id: { $ne: req.user._id },
          status: { $ne: 'DELETED' }
        });

        if (existingPhoneUser) {
          if (req.file && fs.existsSync(req.file.path)) {
            fs.unlinkSync(req.file.path);
          }
          return res.status(409).json({
            success: false,
            message: 'Phone number is already in use by another account.'
          });
        }

        user.phone = trimmedPhone;
      }
    }

    // Update settings if provided (handle JSON parsing if sent as form-data)
    if (settings !== undefined) {
      try {
        if (typeof settings === 'string') {
          user.settings = JSON.parse(settings);
        } else {
          user.settings = settings;
        }
      } catch (err) {
        return res.status(400).json({
          success: false,
          message: 'Invalid settings JSON format.'
        });
      }
    }

    // Handle avatar upload if file is present
    if (req.file) {
      if (isCloudinaryConfigured) {
        try {
          const uploadResult = await cloudinary.uploader.upload(req.file.path, {
            folder: 'lifeos/avatars',
            resource_type: 'image'
          });
          user.avatar = uploadResult.secure_url;
          // Delete temporary local file
          if (fs.existsSync(req.file.path)) {
            fs.unlinkSync(req.file.path);
          }
        } catch (uploadError) {
          console.error('Cloudinary upload error, falling back to local storage:', uploadError);
          user.avatar = `/uploads/avatars/${req.file.filename}`;
        }
      } else {
        user.avatar = `/uploads/avatars/${req.file.filename}`;
      }
    }

    await user.save();

    // Prepare response (exclude password)
    const userResponse = {
      _id: user._id,
      name: user.name,
      email: user.email,
      age: user.age,
      phone: user.phone,
      avatar: user.avatar,
      role: user.role,
      settings: user.settings,
      isVerified: user.isVerified,
      hasPassword: Boolean(user.password),
      createdAt: user.createdAt,
      updatedAt: user.updatedAt
    };

    return res.status(200).json({
      success: true,
      message: 'Profile updated successfully.',
      data: userResponse
    });

  } catch (error) {
    console.error('Update profile error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while updating profile.',
      error: error.message
    });
  }
};

// Change password
exports.changePassword = async (req, res) => {
  try {
    const { currentPassword, newPassword, confirmNewPassword } = req.body;

    if (!currentPassword || !newPassword || !confirmNewPassword) {
      return res.status(400).json({
        success: false,
        message: 'Current password, new password, and confirm new password are required.'
      });
    }

    if (newPassword !== confirmNewPassword) {
      return res.status(400).json({
        success: false,
        message: 'New password and confirm new password do not match.'
      });
    }

    if (isPasswordTooShort(newPassword)) return sendPasswordTooShort(res);

    // Find user by ID (need password field)
    const user = await User.findById(req.user._id);
    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'User not found.'
      });
    }

    // Check if current password is correct
    const isMatch = await bcrypt.compare(currentPassword, user.password);
    if (!isMatch) {
      return res.status(400).json({
        success: false,
        message: 'Incorrect current password.'
      });
    }

    // Hash the new password
    const salt = await bcrypt.genSalt(10);
    user.password = await bcrypt.hash(newPassword, salt);
    // Revoke all existing refresh tokens on password change
    user.refreshTokens = [];

    await user.save();

    return res.status(200).json({
      success: true,
      message: 'Password changed successfully.'
    });

  } catch (error) {
    console.error('Change password error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error during password change.',
      error: error.message
    });
  }
};

// Google login
exports.loginGoogle = async (req, res) => {
  try {
    const { idToken } = req.body;

    if (!idToken || typeof idToken !== 'string') {
      return res.status(400).json({
        success: false,
        message: 'Google ID Token is required.'
      });
    }

    if (!process.env.GOOGLE_CLIENT_ID) {
      return res.status(503).json({
        success: false,
        message: 'Google OAuth is not configured on the server.'
      });
    }

    let payload;
    try {
      const ticket = await googleClient.verifyIdToken({
        idToken,
        audience: process.env.GOOGLE_CLIENT_ID
      });
      payload = ticket.getPayload();
    } catch (verifyErr) {
      return res.status(401).json({
        success: false,
        code: 'INVALID_GOOGLE_TOKEN',
        message: 'Invalid or expired Google ID Token.'
      });
    }

    if (!payload || !payload.email || payload.email_verified !== true) {
      return res.status(401).json({
        success: false,
        code: 'INVALID_GOOGLE_TOKEN',
        message: 'Invalid Google ID Token or unverified Google email.'
      });
    }

    const { email, name, sub: googleId, picture } = payload;

    // Find user by googleId or email
    let user = await User.findOne({ $or: [{ googleId }, { email: email.toLowerCase() }] });

    if (user && user.status === 'DELETED') {
      return res.status(403).json({
        success: false,
        message: 'This account has been deactivated.'
      });
    }

    if (user) {
      let needsSave = false;
      if (!user.googleId) {
        user.googleId = googleId;
        needsSave = true;
      }
      if (!user.isVerified) {
        // Nobody has proven ownership of this email until now, so any password on the
        // account may have been planted by someone else: drop it with pending OTPs and sessions
        user.isVerified = true;
        user.password = undefined;
        user.otpCode = null;
        user.otpExpiresAt = null;
        user.resetPasswordOtpCode = null;
        user.resetPasswordOtpExpiresAt = null;
        user.refreshTokens = [];
        needsSave = true;
      }
      if (needsSave) {
        await user.save();
      }

      // Generate access & refresh tokens for existing user
      const { token, refreshToken, expiresIn } = await issueAuthTokens(user._id, res);

      return res.status(200).json({
        success: true,
        message: 'Google login successful.',
        isVerified: true,
        hasPassword: Boolean(user.password),
        token,
        refreshToken,
        expiresIn
      });
    } else {
      // Create new user (unverified, requires email verification)
      user = new User({
        name,
        email,
        googleId,
        avatar: picture || '',
        isVerified: false,
        ...buildInitialVerifyOtp()
      });
      await user.save();

      // Send OTP in background (do not block API response)
      sendOtpEmail(email, user.otpCode).catch(err => console.error('Failed to send Google registration OTP email in background:', err));

      return res.status(200).json({
        success: true,
        isVerified: false,
        message: 'Google registration successful. Please check your email for the verification code.',
        email
      });
    }

  } catch (error) {
    console.error('Google login error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error during Google login.',
      error: error.message
    });
  }
};

// Set password for Google registered users
exports.setPassword = async (req, res) => {
  try {
    const { password, confirmPassword } = req.body;

    if (!password || !confirmPassword) {
      return res.status(400).json({
        success: false,
        message: 'Password and confirm password are required.'
      });
    }

    if (password !== confirmPassword) {
      return res.status(400).json({
        success: false,
        message: 'Password and confirm password do not match.'
      });
    }

    if (isPasswordTooShort(password)) return sendPasswordTooShort(res);

    const user = await User.findById(req.user._id);
    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'User not found.'
      });
    }

    // Check if user already has a password set
    if (user.password) {
      return res.status(400).json({
        success: false,
        message: 'A password is already set for this account. Please use the change-password API to update it.'
      });
    }

    // Hash the password
    const salt = await bcrypt.genSalt(10);
    user.password = await bcrypt.hash(password, salt);

    await user.save();

    return res.status(200).json({
      success: true,
      message: 'Password set successfully. You can now login using either Google or your email/password.'
    });

  } catch (error) {
    console.error('Set password error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while setting password.',
      error: error.message
    });
  }
};

// Refresh Access Token using Refresh Token (with rotation)
exports.refreshToken = async (req, res) => {
  try {
    const incomingRefreshToken = req.body?.refreshToken || req.cookies?.refreshToken;

    if (!incomingRefreshToken || typeof incomingRefreshToken !== 'string') {
      return res.status(400).json({
        success: false,
        code: 'REFRESH_TOKEN_REQUIRED',
        message: 'Refresh token is required.'
      });
    }

    let decoded;
    try {
      decoded = jwt.verify(incomingRefreshToken, JWT_REFRESH_SECRET);
    } catch (err) {
      res.clearCookie('refreshToken', getClearRefreshCookieOptions());
      return res.status(401).json({
        success: false,
        code: err.name === 'TokenExpiredError' ? 'REFRESH_TOKEN_EXPIRED' : 'REFRESH_TOKEN_INVALID',
        message: err.name === 'TokenExpiredError'
          ? 'Refresh token has expired. Please log in again.'
          : 'Invalid refresh token.'
      });
    }

    if (decoded.type !== 'refresh' || !decoded.id) {
      res.clearCookie('refreshToken', getClearRefreshCookieOptions());
      return res.status(401).json({
        success: false,
        code: 'REFRESH_TOKEN_INVALID',
        message: 'Invalid refresh token.'
      });
    }

    const user = await User.findById(decoded.id).select('+refreshTokens');
    if (!user || user.status === 'DELETED') {
      res.clearCookie('refreshToken', getClearRefreshCookieOptions());
      return res.status(401).json({
        success: false,
        code: 'REFRESH_TOKEN_INVALID',
        message: 'User not found or account is inactive.'
      });
    }

    const incomingHash = hashToken(incomingRefreshToken);
    const now = new Date();
    const matchedSession = (user.refreshTokens || []).find(
      (entry) => entry.tokenHash === incomingHash && entry.expiresAt > now
    );

    if (!matchedSession) {
      res.clearCookie('refreshToken', getClearRefreshCookieOptions());
      return res.status(401).json({
        success: false,
        code: 'REFRESH_TOKEN_REVOKED',
        message: 'Refresh token has been revoked or already used. Please log in again.'
      });
    }

    // Rotate refresh token: revoke old token and issue a fresh pair
    const { token, refreshToken, expiresIn } = await issueAuthTokens(user._id, res, {
      excludeTokenHash: incomingHash
    });

    return res.status(200).json({
      success: true,
      message: 'Token refreshed successfully.',
      token,
      refreshToken,
      expiresIn
    });
  } catch (error) {
    console.error('Refresh token error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while refreshing token.',
      error: error.message
    });
  }
};

// Log out the current user and revoke refresh token(s)
exports.logout = async (req, res) => {
  try {
    const incomingRefreshToken = req.body?.refreshToken || req.cookies?.refreshToken;
    const allDevices = req.body?.allDevices === true;

    if (allDevices || !incomingRefreshToken) {
      await User.updateOne(
        { _id: req.user._id },
        { $set: { refreshTokens: [] } }
      );
    } else {
      const incomingHash = hashToken(incomingRefreshToken);
      await User.updateOne(
        { _id: req.user._id },
        { $pull: { refreshTokens: { tokenHash: incomingHash } } }
      );
    }

    res.clearCookie('refreshToken', getClearRefreshCookieOptions());

    return res.status(200).json({
      success: true,
      message: 'Logged out successfully.'
    });
  } catch (error) {
    console.error('Logout error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error during logout.',
      error: error.message
    });
  }
};

// ======================== PHASE 5: ANTI-CHEAT FACE PROFILE (USER & ADMIN) ========================

const formatFaceProfile = (fp = {}) => ({
  status: fp?.status || 'NONE',
  facePhotoUrl: fp?.facePhotoUrl || '',
  pendingPhotoUrl: fp?.pendingPhotoUrl || '',
  canChangeFace: Boolean(fp?.canChangeFace),
  changeRequested: Boolean(fp?.changeRequested),
  changeRequestReason: fp?.changeRequestReason || '',
  changeRequestedAt: fp?.changeRequestedAt || null,
  submittedAt: fp?.submittedAt || null,
  reviewedAt: fp?.reviewedAt || null,
  rejectionReason: fp?.rejectionReason || ''
});

const notifyAdminsFaceEvent = async ({ title, message, type, metadata }) => {
  try {
    const admins = await User.find({ role: 'ADMIN', status: 'ACTIVE' }).select('_id');
    await Promise.all(
      admins.map(async (admin) => {
        const notification = new Notification({
          userId: admin._id,
          title,
          message,
          type,
          metadata
        });
        await notification.save();
        await clearUserCache('notifications', admin._id);
        await emitNewNotification(admin._id, notification);
      })
    );
  } catch (err) {
    console.error('[FaceProfile]: Failed to notify admins:', err.message);
  }
};

// GET /users/face-profile (Current user's face profile status)
exports.getMyFaceProfile = async (req, res) => {
  try {
    const user = await User.findById(req.user._id).select('name email avatar faceProfile');
    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found.' });
    }
    return res.status(200).json({
      success: true,
      message: 'Face profile retrieved successfully.',
      data: formatFaceProfile(user.faceProfile)
    });
  } catch (error) {
    console.error('Get my face profile error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while retrieving face profile.',
      error: error.message
    });
  }
};

// POST /users/face-profile (Register or update face photo -> enters PENDING for Admin approval)
exports.registerFaceProfile = async (req, res) => {
  try {
    let imageBase64 = typeof req.body?.imageBase64 === 'string' ? req.body.imageBase64.trim() : '';

    if (!imageBase64 && req.file && req.file.path) {
      const fileBuf = fs.readFileSync(req.file.path);
      const mime = req.file.mimetype || 'image/jpeg';
      imageBase64 = `data:${mime};base64,${fileBuf.toString('base64')}`;
      try { fs.unlinkSync(req.file.path); } catch (_) { /* ignore */ }
    }

    if (!imageBase64) {
      return res.status(400).json({
        success: false,
        message: 'Please provide imageBase64 or upload a portrait image file.'
      });
    }

    const user = await User.findById(req.user._id).select('+faceProfile.descriptor +faceProfile.pendingDescriptor');
    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found.' });
    }

    const currentStatus = user.faceProfile?.status || 'NONE';
    const canChangeFace = Boolean(user.faceProfile?.canChangeFace);

    if (currentStatus === 'PENDING') {
      return res.status(400).json({
        success: false,
        code: 'FACE_PENDING_APPROVAL',
        message: 'Your face registration is already pending admin approval.'
      });
    }

    if (currentStatus === 'APPROVED' && !canChangeFace) {
      return res.status(403).json({
        success: false,
        code: 'FACE_CHANGE_LOCKED',
        message: 'Your approved face profile is locked. Please request admin approval before changing your face.'
      });
    }

    // 1. Validate & extract face descriptor via Python AI service
    const extracted = await extractFaceProfileWithAI({ imageBase64 });
    if (!extracted?.faceDetected || !Array.isArray(extracted.descriptor) || extracted.descriptor.length === 0) {
      return res.status(400).json({
        success: false,
        code: 'NO_FACE_DETECTED',
        message: extracted?.error || 'No clear frontal face detected. Please retake your photo in good lighting.'
      });
    }

    // 2. Upload portrait photo to Cloudinary so Admin & Host can visually verify
    let photoUrl = '';
    const dataUri = imageBase64.startsWith('data:')
      ? imageBase64
      : `data:image/jpeg;base64,${imageBase64}`;

    if (isCloudinaryConfigured) {
      const uploaded = await cloudinary.uploader.upload(dataUri, {
        folder: 'lifeos/face-profiles',
        resource_type: 'image',
        transformation: [{ width: 640, crop: 'limit', quality: 'auto:good' }]
      });
      photoUrl = uploaded.secure_url;
    }

    if (!user.faceProfile) {
      user.faceProfile = {};
    }

    user.faceProfile.status = 'PENDING';
    user.faceProfile.pendingPhotoUrl = photoUrl;
    user.faceProfile.pendingDescriptor = extracted.descriptor;
    user.faceProfile.canChangeFace = false;
    user.faceProfile.changeRequested = false;
    user.faceProfile.changeRequestReason = '';
    user.faceProfile.changeRequestedAt = null;
    user.faceProfile.submittedAt = new Date();
    user.faceProfile.rejectionReason = '';
    await user.save();

    await notifyAdminsFaceEvent({
      title: 'Hồ sơ khuôn mặt mới chờ duyệt',
      message: `${user.name} (${user.email}) vừa gửi ảnh đăng ký khuôn mặt chờ Admin phê duyệt.`,
      type: 'FACE_PROFILE_UPDATE',
      metadata: {
        userId: user._id,
        status: 'PENDING',
        pendingPhotoUrl: photoUrl
      }
    });

    return res.status(200).json({
      success: true,
      message: 'Face profile submitted successfully. Waiting for admin approval.',
      data: formatFaceProfile(user.faceProfile)
    });
  } catch (error) {
    console.error('Register face profile error:', error);
    return res.status(error.status || 500).json({
      success: false,
      message: error.message || 'Server error while registering face profile.'
    });
  }
};

// POST /users/face-profile/request-change (User asks Admin to unlock face change)
exports.requestFaceChange = async (req, res) => {
  try {
    const reason = String(req.body?.reason || '').trim();
    const user = await User.findById(req.user._id);
    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found.' });
    }

    if (user.faceProfile?.status !== 'APPROVED') {
      return res.status(400).json({
        success: false,
        message: 'Only users with an approved face profile need to request a face change.'
      });
    }

    if (user.faceProfile?.canChangeFace) {
      return res.status(200).json({
        success: true,
        message: 'Admin has already unlocked face change for your account. You can submit a new photo now.',
        data: formatFaceProfile(user.faceProfile)
      });
    }

    user.faceProfile.changeRequested = true;
    user.faceProfile.changeRequestReason = reason || 'User requested to update face photo.';
    user.faceProfile.changeRequestedAt = new Date();
    await user.save();

    await notifyAdminsFaceEvent({
      title: 'Yêu cầu mở khóa đổi khuôn mặt',
      message: `${user.name} xin phép đổi ảnh khuôn mặt: "${user.faceProfile.changeRequestReason}".`,
      type: 'FACE_CHANGE_REQUEST',
      metadata: {
        userId: user._id,
        reason: user.faceProfile.changeRequestReason
      }
    });

    return res.status(200).json({
      success: true,
      message: 'Face change request sent to admin.',
      data: formatFaceProfile(user.faceProfile)
    });
  } catch (error) {
    console.error('Request face change error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while requesting face change.',
      error: error.message
    });
  }
};

// GET /users/admin/face-profiles (Admin only — list face profile submissions & change requests)
exports.adminListFaceProfiles = async (req, res) => {
  try {
    const statusFilter = String(req.query.status || 'PENDING').toUpperCase();
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(50, Math.max(1, parseInt(req.query.limit, 10) || 20));
    const skip = (page - 1) * limit;

    const query = { status: 'ACTIVE' };
    if (statusFilter === 'CHANGE_REQUESTED') {
      query['faceProfile.changeRequested'] = true;
    } else if (['PENDING', 'APPROVED', 'REJECTED'].includes(statusFilter)) {
      query['faceProfile.status'] = statusFilter;
    } else {
      query['faceProfile.status'] = { $in: ['PENDING', 'APPROVED', 'REJECTED'] };
    }

    const [users, total] = await Promise.all([
      User.find(query)
        .select('name email avatar role faceProfile')
        .sort({ 'faceProfile.submittedAt': -1, updatedAt: -1 })
        .skip(skip)
        .limit(limit),
      User.countDocuments(query)
    ]);

    return res.status(200).json({
      success: true,
      message: 'Face profiles retrieved successfully.',
      data: users.map((u) => ({
        user: {
          _id: u._id,
          name: u.name,
          email: u.email,
          avatar: u.avatar || ''
        },
        faceProfile: formatFaceProfile(u.faceProfile)
      })),
      pagination: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit) || 1
      }
    });
  } catch (error) {
    console.error('Admin list face profiles error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while listing face profiles.',
      error: error.message
    });
  }
};

// PATCH /users/admin/face-profiles/:userId/review (Admin approves or rejects a PENDING face profile)
exports.adminReviewFaceProfile = async (req, res) => {
  try {
    const { userId } = req.params;
    const action = String(req.body?.action || '').toUpperCase();
    const reason = String(req.body?.reason || '').trim();

    if (!mongoose.Types.ObjectId.isValid(userId)) {
      return res.status(400).json({ success: false, message: 'Invalid user ID.' });
    }

    if (!['APPROVE', 'REJECT'].includes(action)) {
      return res.status(400).json({
        success: false,
        message: 'action must be APPROVE or REJECT.'
      });
    }

    const user = await User.findById(userId).select('+faceProfile.descriptor +faceProfile.pendingDescriptor');
    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found.' });
    }

    if (user.faceProfile?.status !== 'PENDING') {
      return res.status(400).json({
        success: false,
        message: `User face profile is currently ${user.faceProfile?.status || 'NONE'}, not PENDING.`
      });
    }

    const now = new Date();
    if (action === 'APPROVE') {
      user.faceProfile.facePhotoUrl = user.faceProfile.pendingPhotoUrl || user.faceProfile.facePhotoUrl;
      user.faceProfile.descriptor = user.faceProfile.pendingDescriptor || [];
      user.faceProfile.pendingPhotoUrl = '';
      user.faceProfile.pendingDescriptor = [];
      user.faceProfile.status = 'APPROVED';
      user.faceProfile.canChangeFace = false;
      user.faceProfile.rejectionReason = '';
      user.faceProfile.reviewedAt = now;
      user.faceProfile.reviewedBy = req.user._id;
    } else {
      user.faceProfile.status = 'REJECTED';
      user.faceProfile.pendingPhotoUrl = '';
      user.faceProfile.pendingDescriptor = [];
      user.faceProfile.rejectionReason = reason || 'Ảnh khuôn mặt chưa đạt yêu cầu, vui lòng chụp lại rõ nét hơn.';
      user.faceProfile.reviewedAt = now;
      user.faceProfile.reviewedBy = req.user._id;
    }

    await user.save();

    const formatted = formatFaceProfile(user.faceProfile);
    const notifTitle = action === 'APPROVE'
      ? 'Hồ sơ khuôn mặt đã được duyệt'
      : 'Hồ sơ khuôn mặt bị từ chối';
    const notifMsg = action === 'APPROVE'
      ? 'Admin đã phê duyệt hồ sơ khuôn mặt của bạn. Bạn đã sẵn sàng điểm danh AI trong các cuộc họp.'
      : `Admin đã từ chối ảnh khuôn mặt của bạn. Lý do: ${formatted.rejectionReason}`;

    const notification = new Notification({
      userId: user._id,
      title: notifTitle,
      message: notifMsg,
      type: 'FACE_PROFILE_UPDATE',
      metadata: {
        status: formatted.status,
        rejectionReason: formatted.rejectionReason
      }
    });
    await notification.save();
    await clearUserCache('notifications', user._id);
    await emitNewNotification(user._id, notification);

    emitToUser(user._id, 'face_profile:updated', formatted);

    return res.status(200).json({
      success: true,
      message: action === 'APPROVE'
        ? 'Face profile approved successfully.'
        : 'Face profile rejected successfully.',
      data: {
        userId: user._id,
        faceProfile: formatted
      }
    });
  } catch (error) {
    console.error('Admin review face profile error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while reviewing face profile.',
      error: error.message
    });
  }
};

// PATCH /users/admin/face-profiles/:userId/allow-change (Admin unlocks or locks face change permission)
exports.adminAllowFaceChange = async (req, res) => {
  try {
    const { userId } = req.params;
    const allow = req.body?.allow !== false;

    if (!mongoose.Types.ObjectId.isValid(userId)) {
      return res.status(400).json({ success: false, message: 'Invalid user ID.' });
    }

    const user = await User.findById(userId);
    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found.' });
    }

    if (!user.faceProfile) {
      user.faceProfile = {};
    }

    user.faceProfile.canChangeFace = Boolean(allow);
    if (allow) {
      user.faceProfile.changeRequested = false;
    }
    await user.save();

    const formatted = formatFaceProfile(user.faceProfile);

    const notification = new Notification({
      userId: user._id,
      title: allow ? 'Đã mở khóa đổi khuôn mặt' : 'Đã khóa quyền đổi khuôn mặt',
      message: allow
        ? 'Admin đã cho phép bạn cập nhật ảnh khuôn mặt mới trong trang Profile (ảnh mới vẫn cần Admin duyệt).'
        : 'Admin đã khóa quyền thay đổi khuôn mặt của tài khoản bạn.',
      type: 'FACE_PROFILE_UPDATE',
      metadata: {
        canChangeFace: Boolean(allow)
      }
    });
    await notification.save();
    await clearUserCache('notifications', user._id);
    await emitNewNotification(user._id, notification);

    emitToUser(user._id, 'face_profile:updated', formatted);

    return res.status(200).json({
      success: true,
      message: allow
        ? 'Unlocked face change permission for user.'
        : 'Locked face change permission for user.',
      data: {
        userId: user._id,
        faceProfile: formatted
      }
    });
  } catch (error) {
    console.error('Admin allow face change error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while updating face change permission.',
      error: error.message
    });
  }
};

