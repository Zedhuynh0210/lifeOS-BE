const crypto = require('crypto');

// Former hardcoded default. It is public in the git history, so it must never be accepted.
const LEAKED_DEFAULT_SECRET = 'super_secret_key_lifeos_2026';

let testSecret = null;
let warnedWeakSecret = false;

/**
 * Return the access token secret. There is deliberately no hardcoded fallback:
 * anyone who can read the source could otherwise forge a token for any user.
 */
const getJwtSecret = () => {
  const secret = (process.env.JWT_SECRET || '').trim();
  if (secret === LEAKED_DEFAULT_SECRET) {
    throw new Error('JWT_SECRET is set to the old public default value. Please generate a new random secret.');
  }
  if (secret) {
    if (secret.length < 32 && process.env.NODE_ENV !== 'test' && !warnedWeakSecret) {
      warnedWeakSecret = true;
      console.warn('[Auth]: JWT_SECRET is shorter than 32 characters and can be brute-forced. Please use a longer random value.');
    }
    return secret;
  }

  if (process.env.NODE_ENV === 'test') {
    testSecret = testSecret || crypto.randomBytes(32).toString('hex');
    return testSecret;
  }

  throw new Error('JWT_SECRET environment variable is required. Refusing to start without it.');
};

module.exports = { getJwtSecret };
