const Redis = require('ioredis');

let client = null;
let isConnected = false;

/**
 * Initialize Redis client.
 * Falls back gracefully if REDIS_URL is not set or connection fails.
 */
function initRedis() {
  if (!process.env.REDIS_URL) {
    console.log('[Cache] REDIS_URL not set — caching disabled.');
    return;
  }

  client = new Redis(process.env.REDIS_URL, {
    lazyConnect: true,
    connectTimeout: 5000,
    maxRetriesPerRequest: 1,
    retryStrategy(times) {
      // Stop retrying after 3 attempts so the app doesn't hang on startup
      if (times >= 3) return null;
      return Math.min(times * 500, 2000);
    },
    enableOfflineQueue: false,
  });

  client.on('connect', () => {
    isConnected = true;
    console.log('[Cache] Redis connected ✓');
  });

  client.on('error', (err) => {
    isConnected = false;
    // Only log the first error to avoid spam
    if (err.code === 'ECONNREFUSED' || err.code === 'ENOTFOUND') {
      console.warn('[Cache] Redis unavailable — running without cache.');
    }
  });

  client.on('close', () => {
    isConnected = false;
  });

  client.connect().catch(() => {
    // Silently ignore initial connection failure
    isConnected = false;
  });
}

/**
 * Get a cached value by key.
 * Returns parsed JSON object or null if not found / Redis unavailable.
 */
async function getCache(key) {
  if (!isConnected || !client) return null;
  try {
    const data = await client.get(key);
    return data ? JSON.parse(data) : null;
  } catch {
    return null;
  }
}

/**
 * Set a cache entry.
 * @param {string} key
 * @param {*} value  - will be JSON-stringified
 * @param {number} ttlSeconds - time to live in seconds (default: 60)
 */
async function setCache(key, value, ttlSeconds = 60) {
  if (!isConnected || !client) return;
  try {
    await client.set(key, JSON.stringify(value), 'EX', ttlSeconds);
  } catch {
    // Ignore set errors
  }
}

/**
 * Delete one or more cache keys.
 * Supports wildcard patterns via SCAN (e.g. "tasks:user123:*").
 */
async function deleteCache(...keys) {
  if (!isConnected || !client) return;
  try {
    const pipeline = client.pipeline();
    for (const key of keys) {
      pipeline.del(key);
    }
    await pipeline.exec();
  } catch {
    // Ignore delete errors
  }
}

/**
 * Delete all cache keys matching a pattern using SCAN (non-blocking).
 * @param {string} pattern - e.g. "tasks:*"
 */
async function deleteCachePattern(pattern) {
  if (!isConnected || !client) return;
  try {
    let cursor = '0';
    do {
      const [nextCursor, keys] = await client.scan(cursor, 'MATCH', pattern, 'COUNT', 100);
      cursor = nextCursor;
      if (keys.length > 0) {
        await client.del(...keys);
      }
    } while (cursor !== '0');
  } catch {
    // Ignore errors
  }
}

/**
 * Build a consistent cache key for list endpoints.
 * @param {string} resource - e.g. 'tasks', 'habits'
 * @param {string} userId
 * @param {object} query - req.query params
 */
function buildListKey(resource, userId, query = {}) {
  const sorted = Object.keys(query)
    .sort()
    .map((k) => `${k}=${query[k]}`)
    .join('&');
  return `${resource}:${userId}:list:${sorted || 'all'}`;
}

/**
 * Build a consistent cache key for a single resource.
 */
function buildItemKey(resource, id) {
  return `${resource}:${id}`;
}

const CALENDAR_LINKED_RESOURCES = new Set(['tasks', 'habits', 'notes', 'note-folders', 'expenses', 'categories']);

/**
 * Clear all cache entries for a specific resource and user.
 * @param {string} resource - e.g. 'tasks', 'categories', 'expenses', etc.
 * @param {string} userId
 */
async function clearUserCache(resource, userId) {
  if (!userId) return;
  await deleteCachePattern(`${resource}:${userId}:*`);
  if (CALENDAR_LINKED_RESOURCES.has(resource)) {
    await deleteCachePattern(`calendar:${userId}:*`);
  }
}

module.exports = {
  initRedis,
  getCache,
  setCache,
  deleteCache,
  deleteCachePattern,
  clearUserCache,
  buildListKey,
  buildItemKey,
};
