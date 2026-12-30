/**
 * Per-group DJ Role & Playback Authorization (`tgcloud/lib/dj.js`).
 */

export async function addDj(db, chatId, userId, addedBy, now = Date.now()) {
  await db.run(
    `INSERT OR IGNORE INTO dj_roles (chat_id, user_id, added_by, created_at)
     VALUES (?, ?, ?, ?)`,
    [chatId, userId, addedBy, now],
  );
  return { ok: true, chat_id: chatId, user_id: userId };
}

export async function removeDj(db, chatId, userId) {
  const res = await db.run(
    'DELETE FROM dj_roles WHERE chat_id = ? AND user_id = ?',
    [chatId, userId],
  );
  return { ok: res.changes > 0, chat_id: chatId, user_id: userId };
}

export async function listDjs(db, chatId) {
  return db.all(
    'SELECT user_id, added_by, created_at FROM dj_roles WHERE chat_id = ? ORDER BY created_at ASC',
    [chatId],
  );
}

export async function isDj(db, chatId, userId) {
  const row = await db.get(
    'SELECT user_id FROM dj_roles WHERE chat_id = ? AND user_id = ?',
    [chatId, userId],
  );
  return Boolean(row);
}

export async function isDjModeEnabled(db, chatId) {
  const row = await db.get(
    'SELECT value FROM chat_settings WHERE chat_id = ? AND key = ?',
    [chatId, 'dj_mode'],
  );
  return row?.value === '1';
}

export async function setDjMode(db, chatId, enabled, now = Date.now()) {
  await db.run(
    `INSERT INTO chat_settings (chat_id, key, value, updated_at)
     VALUES (?, 'dj_mode', ?, ?)
     ON CONFLICT(chat_id, key) DO UPDATE SET
       value = excluded.value,
       updated_at = excluded.updated_at`,
    [chatId, enabled ? '1' : '0', now],
  );
  return { ok: true, enabled: Boolean(enabled) };
}

/**
 * Admins and owners always retain playback control.
 * When DJ mode is enabled, regular members must hold a DJ role in the chat.
 */
export async function canControlPlayback(db, chatId, userId, { isAdmin = false, isOwner = false } = {}) {
  if (isOwner || isAdmin) return true;
  const djOnly = await isDjModeEnabled(db, chatId);
  if (!djOnly) return true;
  return isDj(db, chatId, userId);
}
