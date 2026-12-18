const jwt = require('jsonwebtoken');

const getLiveKitConfig = () => {
  const url = (process.env.LIVEKIT_URL || '').trim();
  const apiKey = (process.env.LIVEKIT_API_KEY || '').trim();
  const apiSecret = (process.env.LIVEKIT_API_SECRET || '').trim();
  return { url, apiKey, apiSecret };
};

const isLiveKitConfigured = () => {
  const { url, apiKey, apiSecret } = getLiveKitConfig();
  return Boolean(url && apiKey && apiSecret);
};

/**
 * Create a standard LiveKit HS256 JWT room access token for a participant.
 * Follows the official LiveKit AccessToken JWT specification (no external SDK needed).
 * Reused by both Chat Calls (Audio/Video) and Group Video Meetings (Phase 4).
 */
const createLiveKitToken = async ({
  roomName,
  participantIdentity,
  participantName,
  metadata = {},
  ttlSeconds = 2 * 60 * 60, // 2 hours
  canPublish = true,
  canSubscribe = true,
  canPublishData = true
}) => {
  const { url, apiKey, apiSecret } = getLiveKitConfig();
  if (!url || !apiKey || !apiSecret) {
    const err = new Error('LiveKit is not configured. Please set LIVEKIT_URL, LIVEKIT_API_KEY, and LIVEKIT_API_SECRET.');
    err.status = 503;
    throw err;
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const identityStr = String(participantIdentity);

  const payload = {
    iss: apiKey,
    sub: identityStr,
    jti: identityStr,
    nbf: nowSec,
    exp: nowSec + ttlSeconds,
    name: participantName || 'LifeOS User',
    metadata: typeof metadata === 'string' ? metadata : JSON.stringify(metadata),
    video: {
      roomJoin: true,
      room: roomName,
      canPublish,
      canSubscribe,
      canPublishData
    }
  };

  const token = jwt.sign(payload, apiSecret, { algorithm: 'HS256' });

  return {
    url,
    token,
    roomName
  };
};

module.exports = {
  getLiveKitConfig,
  isLiveKitConfigured,
  createLiveKitToken
};
