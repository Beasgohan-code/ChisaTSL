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

/** `saved_filters::PREFIX` — a stored message-copy source, not user text. */
export const FILTER_COPY_PREFIX = '\u001eCHISA_FILTER_COPY_V1:';

const SAFE_BUTTON_PROTOCOLS = ['https://', 'http://', 'tg://'];

/**
 * `saved_filters::capture` — store a reference to the replied-to message so the
 * reply can be a real copy (media, entities, custom emoji, URL-only keyboard).
 * Rejects cross-chat sources, protected content and callback/payment buttons.
 */
export function captureFilterCopy(reply, targetChatId) {
  if (!reply?.chat?.id || reply.chat.id !== targetChatId) {
    return { ok: false, error: 'Save source must be in the target group, not a connected private chat' };
  }
  if (reply.has_protected_content) {
    return { ok: false, error: 'Protected messages cannot be saved as copies' };
  }
  const keyboard = reply.reply_markup ?? null;
  if (keyboard) {
    const rows = keyboard.inline_keyboard;
    if (!Array.isArray(rows)) return { ok: false, error: 'Unsupported keyboard' };
    for (const row of rows) {
      if (!Array.isArray(row)) return { ok: false, error: 'Invalid keyboard row' };
      for (const button of row) {
        const url = String(button?.url ?? '');
        if (!SAFE_BUTTON_PROTOCOLS.some((prefix) => url.startsWith(prefix))) {
          return { ok: false, error: 'Only URL buttons can be saved; callback/payment/login actions cannot be replayed safely' };
        }
      }
    }
  }
  return {
    ok: true,
    stored: `${FILTER_COPY_PREFIX}${JSON.stringify({ chat: targetChatId, message: reply.message_id, keyboard })}`,
  };
}

/** Decode a stored filter value: `{chat, message, keyboard}` or `null` for text. */
export function decodeFilterCopy(stored) {
  const text = String(stored ?? '');
  if (!text.startsWith(FILTER_COPY_PREFIX)) return null;
  try {
    const parsed = JSON.parse(text.slice(FILTER_COPY_PREFIX.length));
    if (!Number.isFinite(Number(parsed?.chat)) || Number(parsed.message) <= 0) return null;
    return { chat: Number(parsed.chat), message: Number(parsed.message), keyboard: parsed.keyboard ?? null };
  } catch {
    return null;
  }
}

/**
 * `saved_filters::request_clear` — snapshot the filters eligible for deletion and
 * hand back a requester-bound token valid for two minutes.
 */
export async function requestFilterClear(db, { chatId, messageId, requesterId, targetChatId, now = Date.now() }) {
  if (!db?.all || !db?.run) return null;
  const rows = await db.all(
    'SELECT keyword, content FROM filters WHERE chat_id = ? ORDER BY keyword ASC',
    [targetChatId],
  );
  if (rows.length > 1000) {
    return { ok: false, error: 'Too many filters for one confirmation; remove individually first' };
  }
  const token = `${now.toString(16)}${Math.random().toString(16).slice(2, 18)}`.slice(0, 32);
  const snapshot = rows.map((row) => [String(row.keyword), String(row.content ?? '')]);
  await db.run('DELETE FROM filter_clear_requests WHERE expires_at <= ?', [now]);
  await db.run(
    `INSERT INTO filter_clear_requests
     (token, chat_id, message_id, requester_id, target_chat_id, snapshot_json, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [token, chatId, messageId, requesterId, targetChatId, JSON.stringify(snapshot), now + 120_000],
  );
  return { ok: true, token, count: snapshot.length };
}

/** Load a live confirmation, enforcing requester + message + chat + expiry. */
export async function loadFilterClearRequest(db, token, { userId, chatId, messageId, now = Date.now() }) {
  if (!db?.get) return null;
  const row = await db.get('SELECT * FROM filter_clear_requests WHERE token = ?', [token]);
  if (!row) return null;
  if (Number(row.expires_at) <= now) return null;
  if (Number(row.requester_id) !== Number(userId)) return null;
  if (Number(row.chat_id) !== Number(chatId)) return null;
  if (Number(row.message_id) !== Number(messageId)) return null;
  let snapshot = [];
  try {
    snapshot = JSON.parse(row.snapshot_json) || [];
  } catch {
    snapshot = [];
  }
  return {
    token: row.token,
    targetChatId: Number(row.target_chat_id),
    snapshot: snapshot.map(([keyword, content]) => ({ keyword: String(keyword), content: String(content) })),
  };
}

/** Delete only the snapshotted rows; content added later is retained. */
export async function deleteFilterSnapshot(db, chatId, snapshot) {
  if (!db?.run) return 0;
  let deleted = 0;
  for (const entry of snapshot) {
    const res = await db.run(
      'DELETE FROM filters WHERE chat_id = ? AND keyword = ? AND content IS ?',
      [chatId, entry.keyword, entry.content],
    );
    deleted += Number(res?.changes ?? 0);
  }
  return deleted;
}

export async function dropFilterClearRequest(db, token) {
  if (!db?.run) return;
  await db.run('DELETE FROM filter_clear_requests WHERE token = ?', [token]);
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
