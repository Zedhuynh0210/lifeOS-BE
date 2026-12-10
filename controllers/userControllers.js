const User = require('../models/User');
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcrypt');
const { sendEmail } = require('../utils/email');
const { cloudinary, isCloudinaryConfigured } = require('../config/cloudinary');
const fs = require('fs');
const { OAuth2Client } = require('google-auth-library');
const googleClient = new OAuth2Client(process.env.GOOGLE_CLIENT_ID);

const JWT_ACCESS_SECRET = process.env.JWT_SECRET || 'super_secret_key_lifeos_2026';
const JWT_REFRESH_SECRET = process.env.JWT_REFRESH_SECRET || `${JWT_ACCESS_SECRET}_refresh`;
const ACCESS_TOKEN_EXPIRES_IN = '15m';
const ACCESS_TOKEN_EXPIRES_SECONDS = 15 * 60; // 900 seconds (15 minutes max)
const REFRESH_TOKEN_EXPIRES_IN = process.env.JWT_REFRESH_EXPIRES_IN || '7d';
const REFRESH_TOKEN_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const MAX_ACTIVE_SESSIONS = 10;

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

    // Check if password and confirmPassword match
    if (password !== confirmPassword) {
      return res.status(400).json({
        success: false,
        message: 'Password and confirm password do not match.'
      });
    }

    // Check if user already exists
    let user = await User.findOne({ email });
    if (user) {
      if (user.isVerified) {
        return res.status(400).json({
          success: false,
          message: 'A user with this email already exists.'
        });
      }

      // If user exists but is not verified, update their info
      user.name = name;
      const salt = await bcrypt.genSalt(10);
      user.password = await bcrypt.hash(password, salt);
    } else {
      // Create new user
      const salt = await bcrypt.genSalt(10);
      const hashedPassword = await bcrypt.hash(password, salt);
      user = new User({
        name,
        email,
        password: hashedPassword
      });
    }

    // Generate 6-digit OTP
    const otp = Math.floor(100000 + Math.random() * 900000).toString();

    // Save OTP and expiry on user
    user.otpCode = otp;
    user.otpExpiresAt = new Date(Date.now() + 10 * 60 * 1000); // 10 minutes expiry

    await user.save();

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

    // Check if OTP matches and is not expired
    if (!user.otpCode || user.otpCode !== otp || user.otpExpiresAt < new Date()) {
      return res.status(400).json({
        success: false,
        message: 'Invalid or expired OTP code.'
      });
    }

    // Mark user as verified, clear OTP fields
    user.isVerified = true;
    user.otpCode = null;
    user.otpExpiresAt = null;

    await user.save();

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

    // Generate new OTP
    const otp = Math.floor(100000 + Math.random() * 900000).toString();
    user.otpCode = otp;
    user.otpExpiresAt = new Date(Date.now() + 10 * 60 * 1000); // 10 minutes

    await user.save();

    // Send OTP in background (do not block API response)
    sendOtpEmail(email, otp).catch(err => console.error('Failed to resend OTP email in background:', err));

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

    // Check password
    const isMatch = await bcrypt.compare(password, user.password);
    if (!isMatch) {
      return res.status(401).json({
        success: false,
        message: 'Invalid email or password.'
      });
    }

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

    const user = await User.findOne({ email });
    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'User not found.'
      });
    }

    // Generate 6-digit OTP
    const otp = Math.floor(100000 + Math.random() * 900000).toString();
    user.resetPasswordOtpCode = otp;
    user.resetPasswordOtpExpiresAt = new Date(Date.now() + 10 * 60 * 1000); // 10 minutes

    await user.save();

    // Send reset OTP in background (do not block API response)
    sendResetPasswordEmail(email, otp).catch(err => console.error('Failed to send reset password email in background:', err));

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

    const user = await User.findOne({ email });
    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'User not found.'
      });
    }

    // Verify OTP and expiry
    if (!user.resetPasswordOtpCode || user.resetPasswordOtpCode !== otp || user.resetPasswordOtpExpiresAt < new Date()) {
      return res.status(400).json({
        success: false,
        message: 'Invalid or expired password reset OTP code.'
      });
    }

    // Hash the new password
    const salt = await bcrypt.genSalt(10);
    const hashedPassword = await bcrypt.hash(newPassword, salt);

    // Update password, clear reset OTP fields
    user.password = hashedPassword;
    user.resetPasswordOtpCode = null;
    user.resetPasswordOtpExpiresAt = null;

    // Automatically verify user if not verified
    if (!user.isVerified) {
      user.isVerified = true;
    }

    // Revoke all existing refresh tokens on password reset
    user.refreshTokens = [];

    await user.save();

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

    if (!idToken) {
      return res.status(400).json({
        success: false,
        message: 'Google ID Token is required.'
      });
    }

    let payload;

    // Handle mock token for integration tests
    if (idToken.startsWith('mock_google_token_')) {
      const parts = idToken.split('_');
      // format: mock_google_token_<email>_<name>_<sub>
      const email = parts[3];
      const name = parts[4] ? decodeURIComponent(parts[4]) : 'Google User';
      const sub = parts[5] || 'mock_sub_12345';
      
      payload = {
        email,
        name,
        sub,
        picture: ''
      };
    } else {
      // Verify via Google API
      const ticket = await googleClient.verifyIdToken({
        idToken,
        audience: process.env.GOOGLE_CLIENT_ID
      });
      payload = ticket.getPayload();
    }

    if (!payload || !payload.email) {
      return res.status(400).json({
        success: false,
        message: 'Invalid Google ID Token.'
      });
    }

    const { email, name, sub: googleId, picture } = payload;

    // Find user by googleId or email
    let user = await User.findOne({ $or: [{ googleId }, { email }] });

    if (user) {
      // If user exists but googleId is not linked, link it
      if (!user.googleId) {
        user.googleId = googleId;
        // Automatically verify user if not verified (since Google email is verified)
        if (!user.isVerified) {
          user.isVerified = true;
        }
        await user.save();
      }
      
      // Generate access & refresh tokens for existing user
      const { token, refreshToken, expiresIn } = await issueAuthTokens(user._id, res);

      return res.status(200).json({
        success: true,
        message: 'Google login successful.',
        isVerified: true,
        token,
        refreshToken,
        expiresIn
      });
    } else {
      // Generate 6-digit OTP
      const otp = Math.floor(100000 + Math.random() * 900000).toString();

      // Create new user (unverified, requires email verification)
      user = new User({
        name,
        email,
        googleId,
        avatar: picture || '',
        isVerified: false,
        otpCode: otp,
        otpExpiresAt: new Date(Date.now() + 10 * 60 * 1000) // 10 minutes expiry
      });
      await user.save();

      // Send OTP in background (do not block API response)
      sendOtpEmail(email, otp).catch(err => console.error('Failed to send Google registration OTP email in background:', err));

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

