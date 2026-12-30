import { verifyRuntimePayload } from '../lib/runtime_client.js';
import {
  advancePlaybackPersistent,
  stopPlaybackPersistent,
  setPlaybackStatusPersistent,
  getQueueItems,
} from '../lib/playback.js';
import { buildPlayerCaption, buildPlayerKeyboard } from '../lib/ui.js';

/**
 * Telegram Serverless endpoint: `endpoints/runtime_event.js`
 * Processes signed lifecycle events from the Persistent Rust Music Runtime:
 *   - worker.heartbeat
 *   - playback.started
 *   - playback.paused
 *   - playback.resumed
 *   - playback.advanced
 *   - playback.stopped
 *   - playback.error
 */
export default async function handleRuntimeEvent(req, ctx = {}) {
  const bodyString = typeof req?.rawBody === 'string'
    ? req.rawBody
    : JSON.stringify(req?.body || {});

  const verification = await verifyRuntimePayload({
    bodyString,
    timestampHeader: req?.headers?.['x-chisa-timestamp'],
    signatureHeader: req?.headers?.['x-chisa-signature'],
    secret: ctx.runtimeSecret,
  });

  if (!verification.ok) {
    return { ok: false, status: 401, error: verification.reason };
  }

  const event = typeof req?.body === 'object' && req.body ? req.body : JSON.parse(bodyString);
  const now = Date.now();
  const db = ctx.db;

  // Duplicate event protection (when event_id is numeric or hashed)
  if (db?.run && event.event_id !== undefined && event.event_id !== null) {
    const dedupId = Number(event.event_id);
    if (Number.isFinite(dedupId)) {
      const existing = await db.get(
        'SELECT update_id FROM processed_updates WHERE update_id = ?',
        [dedupId],
      );
      if (existing) {
        return { ok: true, duplicate: true, accepted: event.type };
      }
      await db.run(
        'INSERT INTO processed_updates (update_id, handler, processed_at) VALUES (?, ?, ?)',
        [dedupId, `runtime:${event.type}`, now],
      );
    }
  }

  if (event.type === 'worker.heartbeat' && db?.run) {
    await db.run(
      `INSERT INTO runtime_registry (worker_id, endpoint_url, active_sessions, status, last_heartbeat_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(worker_id) DO UPDATE SET
         endpoint_url = COALESCE(excluded.endpoint_url, runtime_registry.endpoint_url),
         active_sessions = excluded.active_sessions,
         status = excluded.status,
         last_heartbeat_at = excluded.last_heartbeat_at`,
      [event.worker_id, event.endpoint_url || null, event.active_sessions || 0, 'healthy', now],
    );
    return { ok: true, accepted: event.type };
  }

  const chatId = Number(event.chat_id);
  const expectedFence = event.fence_token !== undefined ? Number(event.fence_token) : null;

  if (db && Number.isFinite(chatId)) {
    if (event.type === 'playback.started') {
      const res = await setPlaybackStatusPersistent(db, chatId, 'playing', {
        expectedFence,
        positionSec: event.position_sec ?? 0,
        now,
      });
      if (!res.ok) return { ok: false, status: 409, error: res.reason, current_fence: res.current_fence };
      return { ok: true, accepted: event.type, fence_token: res.fence_token };
    }

    if (event.type === 'playback.paused' || event.type === 'playback.resumed') {
      const targetStatus = event.type === 'playback.paused' ? 'paused' : 'playing';
      const res = await setPlaybackStatusPersistent(db, chatId, targetStatus, {
        expectedFence,
        positionSec: event.position_sec ?? null,
        now,
      });
      if (!res.ok) return { ok: false, status: 409, error: res.reason, current_fence: res.current_fence };
      return { ok: true, accepted: event.type, status: targetStatus };
    }

    if (event.type === 'playback.advanced') {
      const res = await advancePlaybackPersistent(db, chatId, { expectedFence, now });
      if (!res.ok) return { ok: false, status: 409, error: res.reason, current_fence: res.current_fence };

      // Update Now Playing UI on auto-advance when Bot API is provided
      if (ctx.api?.sendMessage && res.track) {
        const upcoming = await getQueueItems(db, chatId, 1);
        const caption = buildPlayerCaption({
          status: 'playing',
          track: res.track,
          upNext: upcoming[0] || null,
          autoplay: true,
        });
        await ctx.api.sendMessage({
          chat_id: chatId,
          text: caption,
          parse_mode: 'HTML',
          reply_markup: buildPlayerKeyboard({
            chatId,
            vidid: String(res.track?.vidid ?? res.track?.track_id ?? '0'),
            paused: false,
            autoplay: true,
            positionSec: Number(res.session?.position_sec ?? 0),
            durationSec: Number(res.track?.duration_sec ?? 0),
          }),
        });
      }
      return { ok: true, accepted: event.type, track: res.track, fence_token: res.fence_token };
    }

    if (event.type === 'playback.stopped') {
      const res = await stopPlaybackPersistent(db, chatId, { expectedFence, now });
      if (!res.ok) return { ok: false, status: 409, error: res.reason, current_fence: res.current_fence };
      return { ok: true, accepted: event.type, fence_token: res.fence_token };
    }
  }

  return { ok: true, accepted: event.type };
}
