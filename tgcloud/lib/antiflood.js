/**
 * Opt-in antiflood upgrade — port of `src/utils/antiflood.rs` (`antiflood_v2`).
 *
 * Upstream keeps counters in a process-local `DashMap` and warns that they are
 * lost on restart. Every Telegram update may land in a *fresh* isolate here, so
 * the same counters live in SQLite (`flood_state` + `flood_events`); the scoring
 * rules, config validation and action application are the upstream ones.
 */
import { escapeHtml } from './premium_emoji.js';

export const FLOOD_KEY = 'antiflood_v2';

const ACTIONS = new Set(['ban', 'mute', 'kick', 'tban', 'tmute', 'delete']);
const UNITS = { s: 1, m: 60, h: 3600, d: 86400, w: 604800 };
const MAX_CHAT_ENTRIES = 4096;

/** `Config` — defaults plus validation bounds. */
export function defaultFloodConfig() {
  return { consecutive: 0, timed_count: 0, window: 30, action: 'delete', duration: 3600, clear: false };
}

export function floodEnabled(config) {
  return Boolean(config) && ((config.consecutive ?? 0) >= 2 || (config.timed_count ?? 0) >= 2);
}

export function validFloodConfig(config) {
  if (!config) return false;
  const countOk = [config.consecutive, config.timed_count]
    .every((n) => Number(n) === 0 || (Number(n) >= 2 && Number(n) <= 100));
  return countOk
    && Number(config.window) >= 1 && Number(config.window) <= 3600
    && ACTIONS.has(String(config.action))
    && Number(config.duration) >= 60 && Number(config.duration) <= 365 * 86400;
}

/** `antiflood::duration` — strict units, never clamped. */
export function parseFloodDuration(token, min, max) {
  const value = String(token ?? '').trim().toLowerCase();
  if (!value) return null;
  const unit = value.slice(-1);
  const digits = value.slice(0, -1);
  if (!(unit in UNITS) || !/^\d+$/.test(digits)) return null;
  const seconds = Number(digits) * UNITS[unit];
  if (!Number.isSafeInteger(seconds)) return null;
  return seconds >= min && seconds <= max ? seconds : null;
}

/**
 * `antiflood::load` — invalid stored data fails closed: no config, no new
 * punishment, and it is never silently enabled.
 */
export async function loadFloodConfig(db, chatId) {
  if (!db?.get) return null;
  const row = await db.get(
    'SELECT value FROM chat_settings WHERE chat_id = ? AND key = ?',
    [chatId, FLOOD_KEY],
  );
  if (!row?.value) return null;
  try {
    const parsed = JSON.parse(row.value);
    const config = {
      consecutive: Number(parsed.consecutive ?? 0),
      timed_count: Number(parsed.timed_count ?? 0),
      window: Number(parsed.window ?? 30),
      action: String(parsed.action ?? 'delete'),
      duration: Number(parsed.duration ?? 3600),
      clear: Boolean(parsed.clear),
    };
    return validFloodConfig(config) ? config : null;
  } catch {
    return null;
  }
}

export async function saveFloodConfig(db, chatId, config, now = Date.now()) {
  if (!validFloodConfig(config) || !db?.run) {
    return { ok: false, error: 'invalid antiflood configuration' };
  }
  await db.run(
    `INSERT INTO chat_settings (chat_id, key, value, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(chat_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    [chatId, FLOOD_KEY, JSON.stringify(config), now],
  );
  // A configuration change resets the counters, exactly like `STATE.remove`.
  await resetFloodState(db, chatId);
  return { ok: true, config };
}

export async function resetFloodState(db, chatId) {
  if (!db?.run) return;
  await db.run('DELETE FROM flood_state WHERE chat_id = ?', [chatId]);
  await db.run('DELETE FROM flood_events WHERE chat_id = ?', [chatId]);
}

/**
 * `antiflood::interrupt` — an exempt or different sender breaks the consecutive
 * run but never erases the timer window. `userId === null` clears the run.
 */
export async function interruptFlood(db, chatId, userId) {
  if (!db?.get || !db?.run) return;
  const row = await db.get('SELECT last_user, consecutive_json FROM flood_state WHERE chat_id = ?', [chatId]);
  if (!row) return;
  if (userId !== null && userId !== undefined && Number(row.last_user) === Number(userId)) return;
  await db.run(
    "UPDATE flood_state SET consecutive_json = '[]' WHERE chat_id = ?",
    [chatId],
  );
}

function pruneWindow(entries, now, window) {
  return entries.filter((entry) => now - Number(entry.at) < window);
}

/**
 * `Tracker::observe` — returns the triggering message ids (or `null`).
 * Replays and out-of-order deliveries are ignored rather than counted twice.
 */
export async function observeFlood(db, { chatId, userId, messageId, now = Math.floor(Date.now() / 1000), config }) {
  if (!db?.get || !db?.run) return null;
  if (!validFloodConfig(config) || !floodEnabled(config)) return null;

  // Bound the number of tracked chats; dropping counters never punishes.
  const chatCount = await db.get('SELECT COUNT(*) AS c FROM flood_state');
  if (Number(chatCount?.c ?? 0) >= MAX_CHAT_ENTRIES) {
    const existing = await db.get('SELECT chat_id FROM flood_state WHERE chat_id = ?', [chatId]);
    if (!existing) {
      await db.run('DELETE FROM flood_state WHERE touched_at < ?', [now - 3600]);
      const after = await db.get('SELECT COUNT(*) AS c FROM flood_state');
      if (Number(after?.c ?? 0) >= MAX_CHAT_ENTRIES) return null;
    }
  }

  const stateRow = await db.get('SELECT * FROM flood_state WHERE chat_id = ?', [chatId]);
  let consecutive = [];
  let latestId = 0;
  let lastUser = null;
  let touched = 0;
  if (stateRow) {
    try {
      consecutive = JSON.parse(stateRow.consecutive_json || '[]');
    } catch {
      consecutive = [];
    }
    latestId = Number(stateRow.latest_id ?? 0);
    lastUser = stateRow.last_user === null ? null : Number(stateRow.last_user);
    touched = Number(stateRow.touched_at ?? 0);
  }
  if (messageId <= latestId || now < touched) return null;

  if (lastUser !== null && lastUser !== Number(userId)) consecutive = [];
  if (Number(config.consecutive) >= 2) consecutive.push(messageId);

  // Timer window: per-user events inside `window` seconds.
  const events = await db.all(
    'SELECT message_id, seen_at FROM flood_events WHERE chat_id = ? AND user_id = ? ORDER BY seen_at ASC, message_id ASC',
    [chatId, userId],
  );
  let window = pruneWindow(
    events.map((row) => ({ id: Number(row.message_id), at: Number(row.seen_at) })),
    now,
    Number(config.window),
  );
  const tracked = Number(config.timed_count) >= 2;
  if (tracked && window.length < 1000) {
    window.push({ id: messageId, at: now });
    await db.run(
      `INSERT INTO flood_events (chat_id, user_id, message_id, seen_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(chat_id, user_id, message_id) DO UPDATE SET seen_at = excluded.seen_at`,
      [chatId, userId, messageId, now],
    );
    await db.run(
      'DELETE FROM flood_events WHERE chat_id = ? AND user_id = ? AND seen_at <= ?',
      [chatId, userId, now - Number(config.window)],
    );
  }

  await db.run(
    `INSERT INTO flood_state (chat_id, last_user, consecutive_json, latest_id, touched_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(chat_id) DO UPDATE SET
       last_user = excluded.last_user,
       consecutive_json = excluded.consecutive_json,
       latest_id = excluded.latest_id,
       touched_at = excluded.touched_at`,
    [chatId, userId, JSON.stringify(consecutive), messageId, now],
  );

  const hitConsecutive = Number(config.consecutive) >= 2 && consecutive.length >= Number(config.consecutive);
  const hitTimed = tracked && window.length >= Number(config.timed_count);
  if (!hitConsecutive && !hitTimed) return null;

  const ids = hitConsecutive ? [...consecutive] : [];
  if (hitTimed) ids.push(...window.map((entry) => entry.id));
  // The run is consumed on a trigger, exactly like `run.consecutive.clear()`.
  await db.run("UPDATE flood_state SET consecutive_json = '[]' WHERE chat_id = ?", [chatId]);
  await db.run('DELETE FROM flood_events WHERE chat_id = ? AND user_id = ?', [chatId, userId]);
  return [...new Set(ids)].sort((a, b) => a - b).slice(0, 199);
}

/**
 * `apply_flood_action` — no retry on uncertain delivery; `kick` unbans only after
 * a confirmed ban; `clear` deletes the tracked ids (at most 199).
 */
export async function applyFloodAction(api, { chatId, userId, currentId, ids = [], config }) {
  if (!validFloodConfig(config)) return { ok: false, error: 'invalid antiflood configuration' };
  const untilDate = Math.floor(Date.now() / 1000) + Number(config.duration);
  const restrict = { can_send_messages: false };
  try {
    switch (config.action) {
      case 'ban':
        await api.banChatMember({ chat_id: chatId, user_id: userId });
        break;
      case 'tban':
        await api.banChatMember({ chat_id: chatId, user_id: userId, until_date: untilDate });
        break;
      case 'mute':
        await api.restrictChatMember({ chat_id: chatId, user_id: userId, permissions: restrict });
        break;
      case 'tmute':
        await api.restrictChatMember({
          chat_id: chatId, user_id: userId, permissions: restrict, until_date: untilDate,
        });
        break;
      case 'kick':
        await api.banChatMember({ chat_id: chatId, user_id: userId });
        await api.unbanChatMember({ chat_id: chatId, user_id: userId, only_if_banned: true });
        break;
      case 'delete':
        await api.deleteMessage({ chat_id: chatId, message_id: currentId });
        break;
      default:
        return { ok: false, error: 'invalid antiflood action' };
    }
  } catch {
    return { ok: false, error: 'unconfirmed' };
  }
  const cleanup = [];
  if (config.clear) {
    for (const id of ids) {
      if (config.action === 'delete' && id === currentId) continue;
      try {
        await api.deleteMessage({ chat_id: chatId, message_id: id });
        cleanup.push(id);
      } catch {
        /* cleanup failure must not misreport the acknowledged action */
      }
    }
  }
  return { ok: true, action: config.action, cleaned: cleanup };
}

/** `🌊 Antiflood action confirmed: <b>{action}</b> for {mention}.` */
export function floodNotice(action, mention) {
  return `🌊 Antiflood action confirmed: <b>${escapeHtml(action)}</b> for ${mention}.`;
}

/** Legacy fixed-window check: `flood_limit` messages in 10 seconds. */
export function legacyFloodTripped(previous, now, limit, window = 10) {
  const kept = previous.filter((time) => now - Number(time) < window);
  kept.push(now);
  return { tripped: kept.length >= limit, kept };
}
