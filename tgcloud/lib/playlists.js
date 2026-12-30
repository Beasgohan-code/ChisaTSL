/**
 * Per-user playlists (`tgcloud/lib/playlists.js`).
 *
 * Upstream keeps one flat list per user, `Vec<(vidid, title)>`, in the
 * `playlist` collection: `src/core/database/mod.rs` `add_to_playlist` /
 * `get_playlist` / `remove_from_playlist` / `clear_playlist`. There are no named
 * playlists and no per-track rows — the `playlists` table already has that exact
 * shape (`user_id`, `track_id` = video id, `title`), so this module is a thin,
 * upstream-faithful wrapper around it.
 */

/** Playlist rows as `[{ vidid, title }]`, oldest first — `/playlist` order. */
export async function getPlaylist(db, userId) {
  if (!db?.all) return [];
  const rows = await db.all(
    'SELECT track_id, title FROM playlists WHERE user_id = ? ORDER BY created_at ASC, id ASC',
    [userId],
  );
  return rows.map((row) => ({ vidid: String(row.track_id), title: String(row.title ?? '') }));
}

export async function playlistCount(db, userId) {
  if (!db?.get) return 0;
  const row = await db.get('SELECT COUNT(*) AS total FROM playlists WHERE user_id = ?', [userId]);
  return Number(row?.total ?? 0);
}

/**
 * `add_to_playlist` — `added` is false when the user already saved that video id,
 * exactly like upstream (`entry.iter().any(|(id, _)| id == &vidid)`).
 */
export async function addToPlaylist(db, userId, vidid, title, now = Date.now()) {
  const id = String(vidid ?? '').trim();
  if (!id) return { ok: false, error: 'missing_vidid', added: false };
  const existing = await db.get(
    'SELECT id FROM playlists WHERE user_id = ? AND track_id = ?',
    [userId, id],
  );
  if (existing) return { ok: true, added: false, vidid: id };
  await db.run(
    `INSERT INTO playlists (user_id, track_id, title, source, created_at)
     VALUES (?, ?, ?, ?, ?)`,
    [userId, id, String(title ?? id).slice(0, 200), 'youtube', now],
  );
  return { ok: true, added: true, vidid: id };
}

export async function removeFromPlaylist(db, userId, vidid) {
  const res = await db.run(
    'DELETE FROM playlists WHERE user_id = ? AND track_id = ?',
    [userId, String(vidid ?? '').trim()],
  );
  return { ok: res.changes > 0, removed: res.changes > 0 };
}

export async function clearPlaylist(db, userId) {
  const total = await playlistCount(db, userId);
  await db.run('DELETE FROM playlists WHERE user_id = ?', [userId]);
  return { ok: true, deleted: total };
}

/**
 * `/deleteplaylist [number|vidid|all]` — a 1:1 port of upstream
 * `parse_playlist_delete_arg` (`play/mod.rs:954`).
 *
 * - empty, or the number `0` → `usage`
 * - `all` / `whole` (case-insensitive) → `all`
 * - any other positive integer → 1-based `index`
 * - anything else is treated as a video id; a full watch URL is trimmed down to
 *   its `v=` id part.
 */
export function parsePlaylistDeleteArg(arg) {
  const raw = String(arg ?? '').trim();
  if (!raw) return { kind: 'usage' };
  if (/^(all|whole)$/i.test(raw)) return { kind: 'all' };
  if (/^\d+$/.test(raw)) {
    const n = Number(raw);
    return n === 0 ? { kind: 'usage' } : { kind: 'index', index: n };
  }
  const afterWatch = raw.includes('watch?v=') ? raw.slice(raw.lastIndexOf('watch?v=') + 8) : raw;
  const vidid = afterWatch.split(/[&?#]/)[0].trim();
  return vidid ? { kind: 'vidid', vidid } : { kind: 'usage' };
}
