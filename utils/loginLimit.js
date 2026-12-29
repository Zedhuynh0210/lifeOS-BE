const User = require('../models/User');

const MAX_LOGIN_FAILURES = 10;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;

/** Fields that clear the counter, for updates that also change other fields. */
const CLEARED_LOGIN_LIMIT = { loginAttempts: 0, loginWindowAt: null };

/**
 * Atomically count a login attempt before the password is checked, so parallel guesses
 * cannot get past the limit. Call clearLoginLimit once the password turns out to be right.
 */
const reserveLoginAttempt = async (userId) => {
  const now = new Date();

  // Open a new window if the previous one is over
  await User.updateOne(
    {
      _id: userId,
      $or: [
        { loginWindowAt: null },
        { loginWindowAt: { $lte: new Date(now.getTime() - LOGIN_WINDOW_MS) } }
      ]
    },
    { $set: { loginWindowAt: now, loginAttempts: 0 } }
  );

  // $not also matches accounts created before these fields existed
  const reserved = await User.updateOne(
    { _id: userId, loginAttempts: { $not: { $gte: MAX_LOGIN_FAILURES } } },
    { $inc: { loginAttempts: 1 } }
  );
  if (reserved.modifiedCount === 1) return { ok: true };

  const current = await User.findById(userId).select('+loginWindowAt');
  const windowEndsAt = (current?.loginWindowAt || now).getTime() + LOGIN_WINDOW_MS;
  return { ok: false, retryAfterSeconds: Math.max(1, Math.ceil((windowEndsAt - now.getTime()) / 1000)) };
};

const clearLoginLimit = (userId) => User.updateOne({ _id: userId }, { $set: CLEARED_LOGIN_LIMIT });

module.exports = { MAX_LOGIN_FAILURES, CLEARED_LOGIN_LIMIT, reserveLoginAttempt, clearLoginLimit };
