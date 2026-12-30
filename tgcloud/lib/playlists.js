/**
 * Persistent Playlist Management (`tgcloud/lib/playlists.js`).
 * Enforces strict per-user ownership on mutations.
 */

export async function createPlaylist(db, userId, name, now = Date.now()) {
  const cleanName = String(name || '').trim().slice(0, 64);
  if (!cleanName) return { ok: false, error: 'invalid_name' };
  try {
    const res = await db.run(
      'INSERT INTO user_playlists (user_id, name, created_at, updated_at) VALUES (?, ?, ?, ?)',
      [userId, cleanName, now, now],
    );
    return { ok: true, id: res.lastInsertRowid, name: cleanName };
  } catch {
    return { ok: false, error: 'playlist_exists' };
  }
}

export async function listPlaylists(db, userId, { page = 1, pageSize = 8 } = {}) {
  const safePage = Math.max(1, Math.floor(page));
  const offset = (safePage - 1) * pageSize;
  const rows = await db.all(
    'SELECT * FROM user_playlists WHERE user_id = ? ORDER BY updated_at DESC LIMIT ? OFFSET ?',
    [userId, pageSize, offset],
  );
  const countRow = await db.get(
    'SELECT COUNT(*) AS total FROM user_playlists WHERE user_id = ?',
    [userId],
  );
  return {
    items: rows,
    page: safePage,
    pageSize,
    total: Number(countRow?.total || 0),
  };
}

export async function renamePlaylist(db, userId, playlistId, newName, now = Date.now()) {
  const cleanName = String(newName || '').trim().slice(0, 64);
  if (!cleanName) return { ok: false, error: 'invalid_name' };
  const res = await db.run(
    'UPDATE user_playlists SET name = ?, updated_at = ? WHERE id = ? AND user_id = ?',
    [cleanName, now, playlistId, userId],
  );
  return res.changes > 0 ? { ok: true, name: cleanName } : { ok: false, error: 'not_found_or_forbidden' };
}

export async function deletePlaylist(db, userId, playlistId) {
  const existing = await db.get(
    'SELECT id FROM user_playlists WHERE id = ? AND user_id = ?',
    [playlistId, userId],
  );
  if (!existing) return { ok: false, error: 'not_found_or_forbidden' };
  await db.run('DELETE FROM playlist_tracks WHERE playlist_id = ?', [playlistId]);
  await db.run('DELETE FROM user_playlists WHERE id = ? AND user_id = ?', [playlistId, userId]);
  return { ok: true };
}

export async function addTrackToPlaylist(db, userId, playlistId, track, now = Date.now()) {
  const existing = await db.get(
    'SELECT id FROM user_playlists WHERE id = ? AND user_id = ?',
    [playlistId, userId],
  );
  if (!existing) return { ok: false, error: 'not_found_or_forbidden' };

  const maxRow = await db.get(
    'SELECT COALESCE(MAX(position), 0) AS max_pos FROM playlist_tracks WHERE playlist_id = ?',
    [playlistId],
  );
  const nextPos = Number(maxRow?.max_pos || 0) + 1;
  const res = await db.run(
    `INSERT INTO playlist_tracks (playlist_id, position, track_id, title, duration_sec, source, added_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [
      playlistId,
      nextPos,
      String(track.track_id || `trk_${now}`),
      String(track.title || 'Unknown Track').slice(0, 120),
      typeof track.duration_sec === 'number' ? track.duration_sec : null,
      String(track.source || 'youtube'),
      now,
    ],
  );
  await db.run('UPDATE user_playlists SET updated_at = ? WHERE id = ?', [now, playlistId]);
  return { ok: true, id: res.lastInsertRowid, position: nextPos };
}

export async function removeTrackFromPlaylist(db, userId, playlistId, trackRowId, now = Date.now()) {
  const existing = await db.get(
    'SELECT id FROM user_playlists WHERE id = ? AND user_id = ?',
    [playlistId, userId],
  );
  if (!existing) return { ok: false, error: 'not_found_or_forbidden' };
  const res = await db.run(
    'DELETE FROM playlist_tracks WHERE id = ? AND playlist_id = ?',
    [trackRowId, playlistId],
  );
  await db.run('UPDATE user_playlists SET updated_at = ? WHERE id = ?', [now, playlistId]);
  return res.changes > 0 ? { ok: true } : { ok: false, error: 'track_not_found' };
}

export async function getPlaylistTracks(db, playlistId) {
  return db.all(
    'SELECT * FROM playlist_tracks WHERE playlist_id = ? ORDER BY position ASC',
    [playlistId],
  );
}
