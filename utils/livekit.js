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
  canPublishData = true,
  canPublishSources = null
}) => {
  const { url, apiKey, apiSecret } = getLiveKitConfig();
  if (!url || !apiKey || !apiSecret) {
    const err = new Error('LiveKit is not configured. Please set LIVEKIT_URL, LIVEKIT_API_KEY, and LIVEKIT_API_SECRET.');
    err.status = 503;
    throw err;
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const identityStr = String(participantIdentity);

  const videoGrant = {
    roomJoin: true,
    room: roomName,
    canPublish,
    canSubscribe,
    canPublishData
  };

  if (Array.isArray(canPublishSources)) {
    videoGrant.canPublishSources = canPublishSources;
  }

  const payload = {
    iss: apiKey,
    sub: identityStr,
    jti: identityStr,
    nbf: nowSec,
    exp: nowSec + ttlSeconds,
    name: participantName || 'LifeOS User',
    metadata: typeof metadata === 'string' ? metadata : JSON.stringify(metadata),
    video: videoGrant
  };

  const token = jwt.sign(payload, apiSecret, { algorithm: 'HS256' });

  return {
    url,
    token,
    roomName
  };
};

// ======================== LIVEKIT ROOM SERVICE REST API (PHASE 4 HOST CONTROLS) ========================

const getLiveKitHttpUrl = () => {
  const { url } = getLiveKitConfig();
  return url
    .replace(/^wss:\/\//i, 'https://')
    .replace(/^ws:\/\//i, 'http://')
    .replace(/\/+$/, '');
};

const createLiveKitAdminToken = (roomName) => {
  const { apiKey, apiSecret } = getLiveKitConfig();
  const nowSec = Math.floor(Date.now() / 1000);
  const payload = {
    iss: apiKey,
    nbf: nowSec,
    exp: nowSec + 300,
    video: {
      roomAdmin: true,
      roomList: true,
      room: roomName
    }
  };
  return jwt.sign(payload, apiSecret, { algorithm: 'HS256' });
};

const callLiveKitRoomService = async (method, roomName, body = {}) => {
  if (!isLiveKitConfigured()) {
    return { ok: false, skipped: true, reason: 'LIVEKIT_NOT_CONFIGURED' };
  }

  const httpUrl = getLiveKitHttpUrl();
  const token = createLiveKitAdminToken(roomName);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);

  try {
    const res = await fetch(`${httpUrl}/twirp/livekit.RoomService/${method}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`
      },
      body: JSON.stringify(body),
      signal: controller.signal
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        error: data?.msg || data?.code || `HTTP ${res.status}`
      };
    }
    return { ok: true, data };
  } catch (err) {
    return { ok: false, error: err.message };
  } finally {
    clearTimeout(timeout);
  }
};

const listLiveKitParticipants = async (roomName) => {
  const res = await callLiveKitRoomService('ListParticipants', roomName, { room: roomName });
  if (!res.ok) return [];
  return Array.isArray(res.data?.participants) ? res.data.participants : [];
};

const muteLiveKitParticipantTracks = async ({
  roomName,
  identities = [],
  muteAudio = true,
  muteVideo = false
}) => {
  if (!isLiveKitConfigured() || identities.length === 0) {
    return { mutedTracks: 0 };
  }

  const targetSet = new Set(identities.map((id) => String(id)));
  const participants = await listLiveKitParticipants(roomName);
  let mutedTracks = 0;

  for (const participant of participants) {
    const identity = String(participant.identity || '');
    if (!targetSet.has(identity)) continue;

    const tracks = Array.isArray(participant.tracks) ? participant.tracks : [];
    for (const track of tracks) {
      const trackType = String(track.type ?? '').toUpperCase();
      const isAudio = trackType === '0' || trackType === 'AUDIO';
      const isVideo = trackType === '1' || trackType === 'VIDEO';

      if ((muteAudio && isAudio) || (muteVideo && isVideo)) {
        const res = await callLiveKitRoomService('MutePublishedTrack', roomName, {
          room: roomName,
          identity,
          track_sid: track.sid,
          muted: true
        });
        if (res.ok) mutedTracks += 1;
      }
    }
  }

  return { mutedTracks };
};

const removeLiveKitParticipant = async ({ roomName, identity }) => {
  return callLiveKitRoomService('RemoveParticipant', roomName, {
    room: roomName,
    identity: String(identity)
  });
};

const buildAllowedPublishSources = (controls = {}) => {
  const sources = [];
  if (controls.allowMemberMic !== false) sources.push('microphone');
  if (controls.allowMemberCamera !== false) sources.push('camera');
  if (controls.allowMemberScreenShare !== false) {
    sources.push('screen_share', 'screen_share_audio');
  }
  return sources;
};

const buildAllowedPublishSourceEnums = (controls = {}) => {
  // LiveKit TrackSource proto enum: CAMERA=1, MICROPHONE=2, SCREEN_SHARE=3, SCREEN_SHARE_AUDIO=4
  const enums = [];
  if (controls.allowMemberCamera !== false) enums.push(1);
  if (controls.allowMemberMic !== false) enums.push(2);
  if (controls.allowMemberScreenShare !== false) enums.push(3, 4);
  return enums;
};

const syncLiveKitMemberPermissions = async ({ roomName, memberIdentities = [], controls = {} }) => {
  if (!isLiveKitConfigured() || memberIdentities.length === 0) return;

  const canPublishSources = buildAllowedPublishSourceEnums(controls);
  const canPublish = canPublishSources.length > 0;
  const activeParticipants = await listLiveKitParticipants(roomName);
  const activeSet = new Set(activeParticipants.map((p) => String(p.identity || '')));

  await Promise.all(
    memberIdentities
      .map((id) => String(id))
      .filter((id) => activeSet.has(id))
      .map((identity) =>
        callLiveKitRoomService('UpdateParticipant', roomName, {
          room: roomName,
          identity,
          permission: {
            can_publish: canPublish,
            can_subscribe: true,
            can_publish_data: true,
            can_publish_sources: canPublishSources
          }
        })
      )
  );
};

module.exports = {
  getLiveKitConfig,
  isLiveKitConfigured,
  createLiveKitToken,
  listLiveKitParticipants,
  muteLiveKitParticipantTracks,
  removeLiveKitParticipant,
  buildAllowedPublishSources,
  syncLiveKitMemberPermissions
};
