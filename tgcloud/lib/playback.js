/**
 * Persistent Music Playback & Queue Engine (`tgcloud/lib/playback.js`).
 * Single authoritative source of playback state stored in SQLite with
 * monotonic fencing tokens for safe multi-worker coordination.
 */

export async function getSession(db, chatId) {
  return db.get('SELECT * FROM playback_sessions WHERE chat_id = ?', [chatId]);
}

export async function ensureSession(db, chatId, now = Date.now()) {
  const existing = await getSession(db, chatId);
  if (existing) return existing;
  await db.run(
    `INSERT OR IGNORE INTO playback_sessions
     (chat_id, status, current_track_json, position_sec, loop_count, autoplay, volume, fence_token, updated_at)
     VALUES (?, 'idle', NULL, 0, 0, 1, 100, 0, ?)`,
    [chatId, now],
  );
  return getSession(db, chatId);
}

export async function getQueueItems(db, chatId, limit = 50) {
  return db.all(
    'SELECT * FROM queues WHERE chat_id = ? ORDER BY position ASC LIMIT ?',
    [chatId, limit],
  );
}

export async function enqueueTrackPersistent(db, chatId, track, { force = false, now = Date.now() } = {}) {
  const session = await ensureSession(db, chatId, now);
  const normalized = {
    track_id: String(track.track_id || `trk_${now}`),
    title: String(track.title || 'Unknown Track').slice(0, 120),
    duration_sec: typeof track.duration_sec === 'number' ? track.duration_sec : null,
    is_live: track.is_live ? 1 : 0,
    source: String(track.source || 'youtube'),
    media_mode: track.media_mode === 'video' ? 'video' : 'audio',
    requested_by: Number(track.requested_by || 0),
    requested_by_name: String(track.requested_by_name || 'User').slice(0, 64),
  };

  if (force || !session.current_track_json || session.status === 'idle') {
    const nextFence = (session.fence_token || 0) + 1;
    await db.run(
      `UPDATE playback_sessions
       SET status = 'playing',
           current_track_json = ?,
           position_sec = 0,
           fence_token = ?,
           updated_at = ?
       WHERE chat_id = ?`,
      [JSON.stringify(normalized), nextFence, now, chatId],
    );
    return { startedImmediately: true, slot: 0, fence_token: nextFence, track: normalized };
  }

  const maxRow = await db.get('SELECT COALESCE(MAX(position), 0) AS max_pos FROM queues WHERE chat_id = ?', [chatId]);
  const nextPos = Number(maxRow?.max_pos || 0) + 1;

  await db.run(
    `INSERT INTO queues
     (chat_id, position, track_id, title, duration_sec, is_live, source, media_mode, requested_by, requested_by_name, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      chatId, nextPos, normalized.track_id, normalized.title,
      normalized.duration_sec, normalized.is_live, normalized.source,
      normalized.media_mode, normalized.requested_by, normalized.requested_by_name, now,
    ],
  );

  return { startedImmediately: false, slot: nextPos, fence_token: session.fence_token, track: normalized };
}

export async function advancePlaybackPersistent(db, chatId, { expectedFence = null, now = Date.now() } = {}) {
  const session = await ensureSession(db, chatId, now);
  if (expectedFence !== null && Number(expectedFence) !== Number(session.fence_token)) {
    return { ok: false, reason: 'stale_fence', current_fence: session.fence_token };
  }

  const nextFence = (session.fence_token || 0) + 1;

  if ((session.loop_count || 0) > 0 && session.current_track_json) {
    const track = JSON.parse(session.current_track_json);
    await db.run(
      `UPDATE playback_sessions
       SET status = 'playing', position_sec = 0, loop_count = loop_count - 1, fence_token = ?, updated_at = ?
       WHERE chat_id = ?`,
      [nextFence, now, chatId],
    );
    return { ok: true, looped: true, fence_token: nextFence, track };
  }

  const nextRow = await db.get(
    'SELECT * FROM queues WHERE chat_id = ? ORDER BY position ASC LIMIT 1',
    [chatId],
  );

  if (!nextRow) {
    await db.run(
      `UPDATE playback_sessions
       SET status = 'idle', current_track_json = NULL, position_sec = 0, fence_token = ?, updated_at = ?
       WHERE chat_id = ?`,
      [nextFence, now, chatId],
    );
    return { ok: true, looped: false, fence_token: nextFence, track: null };
  }

  await db.run('DELETE FROM queues WHERE id = ?', [nextRow.id]);

  const track = {
    track_id: nextRow.track_id,
    title: nextRow.title,
    duration_sec: nextRow.duration_sec,
    is_live: Boolean(nextRow.is_live),
    source: nextRow.source,
    media_mode: nextRow.media_mode,
    requested_by: nextRow.requested_by,
    requested_by_name: nextRow.requested_by_name,
  };

  await db.run(
    `UPDATE playback_sessions
     SET status = 'playing', current_track_json = ?, position_sec = 0, fence_token = ?, updated_at = ?
     WHERE chat_id = ?`,
    [JSON.stringify(track), nextFence, now, chatId],
  );

  return { ok: true, looped: false, fence_token: nextFence, track };
}

export async function stopPlaybackPersistent(db, chatId, { expectedFence = null, now = Date.now() } = {}) {
  const session = await ensureSession(db, chatId, now);
  if (expectedFence !== null && Number(expectedFence) !== Number(session.fence_token)) {
    return { ok: false, reason: 'stale_fence', current_fence: session.fence_token };
  }
  const nextFence = (session.fence_token || 0) + 1;
  await db.run('DELETE FROM queues WHERE chat_id = ?', [chatId]);
  await db.run(
    `UPDATE playback_sessions
     SET status = 'idle', current_track_json = NULL, position_sec = 0, loop_count = 0, fence_token = ?, updated_at = ?
     WHERE chat_id = ?`,
    [nextFence, now, chatId],
  );
  return { ok: true, fence_token: nextFence };
}

export async function setPlaybackStatusPersistent(db, chatId, status, { expectedFence = null, positionSec = null, now = Date.now() } = {}) {
  const session = await ensureSession(db, chatId, now);
  if (expectedFence !== null && Number(expectedFence) !== Number(session.fence_token)) {
    return { ok: false, reason: 'stale_fence', current_fence: session.fence_token };
  }
  const nextPos = positionSec !== null ? Math.max(0, Math.floor(positionSec)) : session.position_sec;
  await db.run(
    'UPDATE playback_sessions SET status = ?, position_sec = ?, updated_at = ? WHERE chat_id = ?',
    [status, nextPos, now, chatId],
  );
  return { ok: true, status, position_sec: nextPos, fence_token: session.fence_token };
}
