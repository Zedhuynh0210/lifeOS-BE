const crypto = require('crypto');
const User = require('../models/User');

const MAX_OTP_ATTEMPTS = 5;
const OTP_TTL_MS = 10 * 60 * 1000;
const OTP_RESEND_COOLDOWN_MS = 60 * 1000;
const OTP_SEND_WINDOW_MS = 60 * 60 * 1000;
const MAX_OTP_SENDS_PER_WINDOW = 5;

const OTP_FIELDS = {
  verify: {
    code: 'otpCode',
    expiresAt: 'otpExpiresAt',
    attempts: 'otpAttempts',
    sendCount: 'otpSendCount',
    windowAt: 'otpSendWindowAt',
    lastSentAt: 'otpLastSentAt'
  },
  reset: {
    code: 'resetPasswordOtpCode',
    expiresAt: 'resetPasswordOtpExpiresAt',
    attempts: 'resetPasswordOtpAttempts',
    sendCount: 'resetPasswordOtpSendCount',
    windowAt: 'resetPasswordOtpSendWindowAt',
    lastSentAt: 'resetPasswordOtpLastSentAt'
  }
};

const generateSecureOtp = () => String(crypto.randomInt(100000, 1000000));

/** Verification OTP fields for a user document that is about to be created. */
const buildInitialVerifyOtp = () => {
  const now = new Date();
  return {
    otpCode: generateSecureOtp(),
    otpExpiresAt: new Date(now.getTime() + OTP_TTL_MS),
    otpAttempts: 0,
    otpSendCount: 1,
    otpSendWindowAt: now,
    otpLastSentAt: now
  };
};

/**
 * Atomically issue a new OTP, limited to one per minute and five per hour per account.
 * `extraSet` is only written when the OTP is actually issued.
 */
const issueOtp = async (userId, kind, { extraSet = {}, extraFilter = {} } = {}) => {
  const f = OTP_FIELDS[kind];
  const now = new Date();

  // Open a new send window if the previous one is over
  await User.updateOne(
    {
      _id: userId,
      $or: [
        { [f.windowAt]: null },
        { [f.windowAt]: { $lte: new Date(now.getTime() - OTP_SEND_WINDOW_MS) } }
      ]
    },
    { $set: { [f.windowAt]: now, [f.sendCount]: 0 } }
  );

  const otp = generateSecureOtp();
  // $not also matches accounts created before these fields existed
  const updated = await User.findOneAndUpdate(
    {
      ...extraFilter,
      _id: userId,
      [f.sendCount]: { $not: { $gte: MAX_OTP_SENDS_PER_WINDOW } },
      [f.lastSentAt]: { $not: { $gt: new Date(now.getTime() - OTP_RESEND_COOLDOWN_MS) } }
    },
    {
      $set: {
        ...extraSet,
        [f.code]: otp,
        [f.expiresAt]: new Date(now.getTime() + OTP_TTL_MS),
        [f.attempts]: 0,
        [f.lastSentAt]: now
      },
      $inc: { [f.sendCount]: 1 }
    },
    { returnDocument: 'after' }
  );
  if (updated) return { ok: true, otp };

  const user = await User.findById(userId);
  const cooldownEnds = user?.[f.lastSentAt] ? user[f.lastSentAt].getTime() + OTP_RESEND_COOLDOWN_MS : 0;
  const windowEnds = user?.[f.sendCount] >= MAX_OTP_SENDS_PER_WINDOW && user[f.windowAt]
    ? user[f.windowAt].getTime() + OTP_SEND_WINDOW_MS
    : 0;
  const retryAfterSeconds = Math.max(1, Math.ceil((Math.max(cooldownEnds, windowEnds) - now.getTime()) / 1000));
  return { ok: false, retryAfterSeconds };
};

/**
 * Check an OTP. The attempt is reserved atomically BEFORE comparing, so parallel
 * requests cannot get more than MAX_OTP_ATTEMPTS guesses per code.
 */
const checkOtp = async (userId, kind, input) => {
  const f = OTP_FIELDS[kind];
  const user = await User.findOneAndUpdate(
    {
      _id: userId,
      [f.code]: { $ne: null },
      [f.expiresAt]: { $gt: new Date() },
      [f.attempts]: { $not: { $gte: MAX_OTP_ATTEMPTS } }
    },
    { $inc: { [f.attempts]: 1 } },
    { returnDocument: 'after' }
  );

  if (!user) {
    const current = await User.findById(userId);
    const isLocked = Boolean(current?.[f.code])
      && current[f.expiresAt] > new Date()
      && current[f.attempts] >= MAX_OTP_ATTEMPTS;
    return { status: isLocked ? 'MAX_ATTEMPTS' : 'EXPIRED' };
  }

  if (user[f.code] === String(input).trim()) {
    return { status: 'OK', code: user[f.code] };
  }

  const remainingAttempts = Math.max(0, MAX_OTP_ATTEMPTS - user[f.attempts]);
  return { status: remainingAttempts === 0 ? 'MAX_ATTEMPTS' : 'INVALID', remainingAttempts };
};

/** Use up a code that passed checkOtp and apply `set`. Returns null if it was already used or replaced. */
const consumeOtp = async (userId, kind, code, set) => {
  const f = OTP_FIELDS[kind];
  return User.findOneAndUpdate(
    { _id: userId, [f.code]: code },
    { $set: { ...set, [f.code]: null, [f.expiresAt]: null, [f.attempts]: 0 } },
    { returnDocument: 'after' }
  );
};

module.exports = {
  MAX_OTP_ATTEMPTS,
  MAX_OTP_SENDS_PER_WINDOW,
  buildInitialVerifyOtp,
  issueOtp,
  checkOtp,
  consumeOtp
};
