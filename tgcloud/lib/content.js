/**
 * SQLite-backed warns, filters, notes, and Guardian permit helpers.
 */

export async function addWarn(db, chatId, userId, warnedBy, reason = null, now = Date.now()) {
  if (!db?.run) return { count: 1 };
  await db.run(
    'INSERT INTO chat_warns (chat_id, user_id, reason, warned_by, created_at) VALUES (?, ?, ?, ?, ?)',
    [chatId, userId, reason ? String(reason).slice(0, 240) : null, warnedBy, now],
  );
  const row = await db.get(
    'SELECT COUNT(*) AS count FROM chat_warns WHERE chat_id = ? AND user_id = ?',
    [chatId, userId],
  );
  return { count: Number(row?.count || 0) };
}

export async function removeLatestWarn(db, chatId, userId) {
  if (!db?.get) return { removed: false };
  const row = await db.get(
    'SELECT id FROM chat_warns WHERE chat_id = ? AND user_id = ? ORDER BY id DESC LIMIT 1',
    [chatId, userId],
  );
  if (!row) return { removed: false };
  await db.run('DELETE FROM chat_warns WHERE id = ?', [row.id]);
  return { removed: true };
}

export async function resetWarns(db, chatId, userId) {
  if (!db?.run) return { cleared: 0 };
  const res = await db.run('DELETE FROM chat_warns WHERE chat_id = ? AND user_id = ?', [chatId, userId]);
  return { cleared: res.changes };
}

export async function getWarns(db, chatId, userId) {
  if (!db?.all) return [];
  return db.all('SELECT * FROM chat_warns WHERE chat_id = ? AND user_id = ? ORDER BY id ASC', [chatId, userId]);
}

export async function saveFilter(db, chatId, keyword, content, sourceMessageId = null, now = Date.now()) {
  const key = String(keyword || '').trim().toLowerCase();
  if (!key) return { ok: false };
  await db.run(
    `INSERT INTO filters (chat_id, keyword, content, source_message_id, updated_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(chat_id, keyword) DO UPDATE SET
       content = excluded.content,
       source_message_id = excluded.source_message_id,
       updated_at = excluded.updated_at`,
    [chatId, key, content || null, sourceMessageId, now],
  );
  return { ok: true, keyword: key };
}

export async function removeFilter(db, chatId, keyword) {
  const key = String(keyword || '').trim().toLowerCase();
  const res = await db.run('DELETE FROM filters WHERE chat_id = ? AND keyword = ?', [chatId, key]);
  return { ok: res.changes > 0, keyword: key };
}

export async function listFilters(db, chatId) {
  if (!db?.all) return [];
  return db.all('SELECT keyword FROM filters WHERE chat_id = ? ORDER BY keyword ASC', [chatId]);
}

export async function saveNote(db, chatId, name, content, now = Date.now()) {
  const key = String(name || '').trim().toLowerCase();
  if (!key) return { ok: false };
  await db.run(
    `INSERT INTO notes (chat_id, name, content, updated_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(chat_id, name) DO UPDATE SET
       content = excluded.content,
       updated_at = excluded.updated_at`,
    [chatId, key, String(content || ''), now],
  );
  return { ok: true, name: key };
}

export async function getNote(db, chatId, name) {
  const key = String(name || '').trim().toLowerCase();
  if (!db?.get) return null;
  return db.get('SELECT * FROM notes WHERE chat_id = ? AND name = ?', [chatId, key]);
}

export async function listNotes(db, chatId) {
  if (!db?.all) return [];
  return db.all('SELECT name FROM notes WHERE chat_id = ? ORDER BY name ASC', [chatId]);
}

export async function deleteNote(db, chatId, name) {
  const key = String(name || '').trim().toLowerCase();
  const res = await db.run('DELETE FROM notes WHERE chat_id = ? AND name = ?', [chatId, key]);
  return { ok: res.changes > 0, name: key };
}
