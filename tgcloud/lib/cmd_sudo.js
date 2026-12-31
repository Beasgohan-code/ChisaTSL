/**
 * Owner / sudo layer — mirrors `src/plugins/sudo/mod.rs`, `src/plugins/global_actions.rs`
 * and the assistant_controls plugin, persisted in the Serverless SQLite database.
 */

import { usage, resolveTarget, escapeHtmlText } from './cmd_helpers.js';
import { tr, trf } from './i18n.js';
import { pe } from './premium_emoji.js';
import {
  configWithDefault, ownerIds, envSnapshot, clipEnvValue, ENV_VALUE_MAX,
} from './config.js';
import { errorListCard, setErrorLogChannel } from './error_log.js';

async function say(ctx, text) {
  if (ctx.api?.sendMessage) {
    await ctx.api.sendMessage({ chat_id: ctx.chatId, text, parse_mode: 'HTML' });
  }
  return text;
}

async function allUsers(ctx, table) {
  if (!ctx.db?.all) return [];
  const rows = await ctx.db.all(`SELECT user_id FROM ${table} ORDER BY created_at ASC`);
  return rows.map((r) => Number(r.user_id));
}

export async function handleSudoUsers(ctx) {
  if (ctx.canonical === 'sudolist') {
    return { ok: true, action: 'sudolist', users: await allUsers(ctx, 'sudo_users') };
  }
  const target = resolveTarget(ctx.message, ctx.args, ctx.usernameLookup);
  if (!target) return { ok: false, action: ctx.canonical, error: 'usage', usage_key: 'sudo_usage_user_id' };
  if (ctx.canonical === 'delsudo') {
    await ctx.db?.run?.('DELETE FROM sudo_users WHERE user_id = ?', [target.userId]);
    return { ok: true, action: 'delsudo', user_id: target.userId, removed: true };
  }
  await ctx.db?.run?.(
    `INSERT INTO sudo_users (user_id, added_by, created_at) VALUES (?, ?, ?)
     ON CONFLICT(user_id) DO NOTHING`,
    [target.userId, ctx.userId, Date.now()],
  );
  return { ok: true, action: 'addsudo', user_id: target.userId, added: true };
}

export async function handleChatBlacklist(ctx) {
  if (ctx.canonical === 'blacklistedchat') {
    const rows = ctx.db?.all
      ? await ctx.db.all('SELECT chat_id FROM blacklisted_chats ORDER BY created_at ASC')
      : [];
    return { ok: true, action: 'blacklistedchat', chats: rows.map((r) => Number(r.chat_id)) };
  }
  // `sudo/mod.rs:688` — the chat id is required, never defaulted to this chat.
  const raw = ctx.args.trim().split(/\s+/)[0] ?? '';
  if (!/^-?\d+$/.test(raw)) {
    return { ok: false, action: ctx.canonical, error: 'usage', usage_key: 'sudo_usage_chat_id' };
  }
  const chatId = Number(raw);
  if (ctx.canonical === 'whitelistchat') {
    await ctx.db?.run?.('DELETE FROM blacklisted_chats WHERE chat_id = ?', [chatId]);
    return { ok: true, action: 'whitelistchat', chat_id: chatId, blacklisted: false };
  }
  await ctx.db?.run?.(
    `INSERT INTO blacklisted_chats (chat_id, reason, added_by, created_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(chat_id) DO UPDATE SET reason = excluded.reason`,
    [chatId, null, ctx.userId, Date.now()],
  );
  // Python parity: blacklisting also makes the bot leave that chat.
  let left = false;
  if (ctx.api?.leaveChat) {
    try {
      await ctx.api.leaveChat({ chat_id: chatId });
      left = true;
    } catch {
      left = false;
    }
  }
  return { ok: true, action: 'blacklistchat', chat_id: chatId, blacklisted: true, left };
}

/** `SECRET_NAME_PARTS` — secret-looking names never travel through chat. */
export const SECRET_NAME_PARTS = Object.freeze([
  'TOKEN', 'KEY', 'SECRET', 'PASSWORD', 'PASSWD', 'SESSION', 'URI',
  'API_HASH', 'APIHASH', 'HASH', 'AUTH', 'PRIVATE', 'CREDENTIAL', 'MONGO',
  'DSN', 'COOKIE',
]);

export function isSecretVarName(name) {
  const upper = String(name ?? '').toUpperCase();
  return SECRET_NAME_PARTS.some((part) => upper.includes(part));
}

/** `valid_var_name` — 1–64 ASCII alphanumerics/underscores. */
export function validVarName(name) {
  const value = String(name ?? '');
  return value.length > 0 && value.length <= 64 && /^[A-Za-z0-9_]+$/.test(value);
}

/**
 * `/get_var`, `/set_var`, `/del_var` — upstream normalizes names to upper case
 * (`Database::set_var`) and refuses secret-looking names before touching the DB.
 */
export async function handleVars(ctx) {
  const [name, ...rest] = ctx.args.trim().split(/\s+/).filter(Boolean);
  const isSet = ctx.canonical === 'set_var';
  if (!name || !validVarName(name)) {
    return {
      ok: false,
      action: ctx.canonical,
      error: 'usage',
      cmd: ctx.canonical,
      value_suffix: isSet ? ' &lt;value&gt;' : '',
    };
  }
  if (isSecretVarName(name)) {
    return { ok: false, action: ctx.canonical, error: 'secret_var', name: name.toUpperCase() };
  }

  const key = name.toUpperCase();
  if (isSet) {
    const value = rest.join(' ');
    if (!value) {
      return { ok: false, action: 'set_var', error: 'usage', cmd: 'set_var', value_suffix: ' &lt;value&gt;' };
    }
    await ctx.db?.run?.(
      `INSERT INTO sudo_vars (key, value, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      [key, value, Date.now()],
    );
    return { ok: true, action: 'set_var', key, name: key, saved: true, state: 'set' };
  }
  if (ctx.canonical === 'del_var') {
    const existing = ctx.db?.get
      ? await ctx.db.get('SELECT value FROM sudo_vars WHERE key = ?', [key])
      : null;
    await ctx.db?.run?.('DELETE FROM sudo_vars WHERE key = ?', [key]);
    return {
      ok: true,
      action: 'del_var',
      key,
      name: key,
      deleted: Boolean(existing),
      state: existing ? 'deleted' : 'was_not_set',
    };
  }
  const row = ctx.db?.get ? await ctx.db.get('SELECT value FROM sudo_vars WHERE key = ?', [key]) : null;
  return row
    ? { ok: true, action: 'get_var', key, name: key, value: row.value, state: 'value' }
    : { ok: true, action: 'get_var', key, name: key, value: null, state: 'not_set' };
}

/** `global_actions::HELP` — one line, 240 characters, HTML comes from the caller. */
export const GLOBAL_REASON_MAX = 240;

/** Normalise a free-text global-action reason (`global_actions.rs` target_input). */
export function globalReason(raw) {
  const line = String(raw ?? '').replace(/\s+/g, ' ').trim();
  if (!line) return null;
  return line.length > GLOBAL_REASON_MAX ? line.slice(0, GLOBAL_REASON_MAX) : line;
}

/** Sudoers and configured owners are protected from global actions. */
async function isProtectedTarget(ctx, userId) {
  if (ctx.db?.get) {
    const sudo = await ctx.db.get('SELECT user_id FROM sudo_users WHERE user_id = ?', [userId]);
    if (sudo) return true;
  }
  return (await ownerIds(ctx.db)).includes(Number(userId));
}

/** How many groups this bot serves — the `{1}` of `gban_6`/`gban_9`. */
async function servedChats(ctx) {
  if (!ctx.db?.get) return 0;
  const row = await ctx.db.get('SELECT COUNT(*) AS c FROM chats WHERE chat_id < 0');
  return Number(row?.c ?? 0);
}

/**
 * `/gban`, `/ungban`, `/gbanned`, `/gmute`, `/ungmute`, `/gmuted`,
 * `/ungmuteall`, `/ungbanall`, `/globalstatus`, `/globalactions`.
 *
 * `global_actions.rs` keeps one policy row per user, protects owners/sudoers
 * and the bot, records a one-line reason (240 chars) and refuses a
 * self-target. The answers are the upstream `gban_*` strings.
 */
export async function handleGlobalPolicies(ctx) {
  const { canonical, args } = ctx;
  const kind = canonical === 'gmute' || canonical === 'ungmute' || canonical === 'gmuted'
    ? 'mute'
    : 'ban';
  const table = kind === 'mute' ? 'global_mutes' : 'global_bans';

  if (canonical === 'globalactions') {
    const bans = await allUsers(ctx, 'global_bans');
    const mutes = await allUsers(ctx, 'global_mutes');
    return { ok: true, action: canonical, gbanned: bans.length, gmuted: mutes.length };
  }

  if (canonical === 'globalstatus') {
    const target = resolveTarget(ctx.message, args, ctx.usernameLookup);
    if (!target) {
      const bans = await allUsers(ctx, 'global_bans');
      const mutes = await allUsers(ctx, 'global_mutes');
      return { ok: true, action: canonical, gbanned: bans.length, gmuted: mutes.length };
    }
    const rows = ctx.db?.all
      ? await ctx.db.all(
        `SELECT user_id, reason, added_by, created_at FROM ${table} WHERE user_id = ?`,
        [target.userId],
      )
      : [];
    const row = rows[0] ?? null;
    return {
      ok: true,
      action: canonical,
      kind,
      user_id: target.userId,
      state: row ? 'active' : 'absent',
      reason: row?.reason ?? null,
      added_by: row ? Number(row.added_by) : null,
      created_at: row ? Number(row.created_at) : null,
    };
  }

  if (canonical === 'gbanned' || canonical === 'gmuted') {
    return { ok: true, action: canonical, users: await allUsers(ctx, table) };
  }

  // Bulk clear keeps upstream's one-use confirmation token: the first call
  // hands out a token, the second (same chat, same operator, 120s) clears.
  if (canonical === 'ungmuteall' || canonical === 'ungbanall') {
    const confirmKey = `bulk_confirm:${kind}`;
    const stored = ctx.db?.get
      ? await ctx.db.get('SELECT value FROM chat_settings WHERE chat_id = ? AND key = ?', [ctx.chatId, confirmKey])
      : null;
    let pending = null;
    try {
      pending = stored?.value ? JSON.parse(stored.value) : null;
    } catch {
      pending = null;
    }
    const token = args.trim();
    const valid = Boolean(
      token && pending
      && pending.token === token
      && Number(pending.owner) === Number(ctx.userId)
      && Number(pending.expires) > Date.now(),
    );
    if (!valid) {
      const fresh = String(Math.floor(Math.random() * 0xffffffff).toString(16).padStart(8, '0'));
      await ctx.db?.run?.(
        `INSERT INTO chat_settings (chat_id, key, value, updated_at) VALUES (?, ?, ?, ?)
         ON CONFLICT(chat_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
        [ctx.chatId, confirmKey, JSON.stringify({
          token: fresh, owner: Number(ctx.userId), expires: Date.now() + 120_000, kind,
        }), Date.now()],
      );
      return {
        ok: false, action: canonical, state: 'confirm', kind, token: fresh, expires_sec: 120,
      };
    }
    const before = await allUsers(ctx, table);
    await ctx.db?.run?.(`DELETE FROM ${table}`);
    await ctx.db?.run?.('DELETE FROM chat_settings WHERE chat_id = ? AND key = ?', [ctx.chatId, confirmKey]);
    return { ok: true, action: canonical, state: 'cleared', kind, cleared: before.length };
  }

  const target = resolveTarget(ctx.message, args, ctx.usernameLookup);
  // `sudo/mod.rs:826` — missing target answers `sudo_usage_user_id`.
  if (!target) return { ok: false, action: canonical, error: 'usage', usage_key: 'sudo_usage_user_id' };

  const reason = globalReason(target.reason);
  const isRemoval = canonical === 'ungban' || canonical === 'ungmute';
  if (isRemoval) {
    const existing = ctx.db?.get
      ? await ctx.db.get(`SELECT user_id FROM ${table} WHERE user_id = ?`, [target.userId])
      : null;
    if (!existing) {
      return { ok: false, action: canonical, state: 'not_banned', user_id: target.userId };
    }
    await ctx.db?.run?.(`DELETE FROM ${table} WHERE user_id = ?`, [target.userId]);
    return {
      ok: true, action: canonical, state: 'removed', user_id: target.userId, chats: await servedChats(ctx),
    };
  }

  // Guards mirror `global_actions.rs` target_input: self, the bot, and
  // protected owner/sudo users.
  if (Number(target.userId) === Number(ctx.userId)) {
    return { ok: false, action: canonical, state: 'self', user_id: target.userId };
  }
  const me = await ctx.api?.getMe?.();
  if (me?.id && Number(target.userId) === Number(me.id)) {
    return { ok: false, action: canonical, state: 'bot', user_id: target.userId };
  }
  if (await isProtectedTarget(ctx, target.userId)) {
    return { ok: false, action: canonical, state: 'protected', user_id: target.userId };
  }

  const existing = ctx.db?.get
    ? await ctx.db.get(`SELECT user_id FROM ${table} WHERE user_id = ?`, [target.userId])
    : null;
  if (existing) {
    return { ok: false, action: canonical, state: 'already', user_id: target.userId };
  }
  await ctx.db?.run?.(
    `INSERT INTO ${table} (user_id, reason, added_by, created_at) VALUES (?, ?, ?, ?)`,
    [target.userId, reason, ctx.userId, Date.now()],
  );
  return {
    ok: true,
    action: canonical,
    state: 'applied',
    user_id: target.userId,
    reason,
    chats: await servedChats(ctx),
  };
}

/**
 * `/sh <command>` — `sudo/mod.rs:784`. A Telegram Serverless isolate has no
 * subprocesses, so the command is acknowledged with the upstream usage string
 * and then refused with the upstream error template instead of pretending to
 * run it.
 */
export async function handleShell(ctx) {
  const command = ctx.args.trim();
  if (!command) {
    return { ok: false, action: 'sh', error: 'usage', usage_key: 'sudo_usage_sh' };
  }
  return {
    ok: false,
    action: 'sh',
    state: 'unavailable',
    detail: 'no subprocess support in the serverless isolate',
  };
}

/**
 * `/errors [page]` — the staff error log (`lib/error_log.js`).
 *
 * Sudo/owner only (the dispatcher's `sudo` scope answers `sudo_only` before the
 * handler runs). `/errors` alone opens page 1; `/errors <n>` jumps to that page
 * (clamped, so a stale button never errors). `/errors channel [chat_id]` points
 * the alert channel at another chat; without an id it reports the current one.
 */
export async function handleErrors(ctx) {
  const args = ctx.args.trim();
  if (/^channel\b/i.test(args)) {
    const target = Number(args.split(/\s+/)[1]) || ctx.chatId;
    if (!target) return { ok: false, action: 'errors', error: 'usage' };
    await setErrorLogChannel(ctx.db, target);
    return { ok: true, action: 'errors', state: 'channel', channel_id: target };
  }
  const page = Math.max(0, (Number.parseInt(args, 10) || 1) - 1);
  const card = await errorListCard(ctx.db, page);
  return { ok: true, action: 'errors', ...card };
}

/**
 * `/env` — the effective configuration card.
 *
 * Upstream reads everything from the process environment, so nothing in the bot
 * could tell a self-hoster *which* value won. The isolate resolves each key from
 * `sudo_vars` → `process.env` → the upstream default, and this card prints the
 * winner plus its origin. Read-only by construction: it only reports the
 * allowlist in `lib/config.js`, refuses secret-looking names, and never echoes
 * a value it was not asked about — the File-Sharing-Bot-Serverless `/env` dump
 * is exactly the command that should not be ported line for line.
 */
export async function handleEnv(ctx) {
  const entries = (await envSnapshot(ctx.db))
    .filter((entry) => !isSecretVarName(entry.key));
  const lines = entries.map((entry) => {
    const value = clipEnvValue(entry.value);
    // Nothing configured: one `unset` reads better than `unset · unset`.
    if (value === null) return `• <code>${entry.key}</code> · <i>unset</i>`;
    return `• <code>${entry.key}</code> · <i>${entry.source}</i> · <code>${escapeHtmlText(value)}</code>`;
  });
  const text = [
    '🧩 <b>Effective configuration</b>',
    '<i>chat</i> = <code>/set_var</code> · <i>env</i> = deploy environment · <i>default</i> = upstream',
    ...lines,
    '',
    `Secrets are never listed: names containing TOKEN/KEY/SECRET/SESSION are refused by <code>/get_var</code> too. Change a value with <code>/set_var KEY value</code>; values clip at ${ENV_VALUE_MAX} characters.`,
  ].join('\n');
  return {
    ok: true,
    action: 'env',
    text,
    entries,
    set: entries.filter((entry) => entry.source === 'chat').length,
    total: entries.length,
  };
}

export async function handleBlockUsers(ctx) {
  if (ctx.canonical === 'blockedusers') {
    return { ok: true, action: 'blockedusers', users: await allUsers(ctx, 'blocked_users') };
  }
  const target = resolveTarget(ctx.message, ctx.args, ctx.usernameLookup);
  if (!target) {
    return { ok: false, action: ctx.canonical, error: 'usage', usage_key: 'sudo_usage_user_id' };
  }
  if (ctx.canonical === 'unblock') {
    await ctx.db?.run?.('DELETE FROM blocked_users WHERE user_id = ?', [target.userId]);
    return { ok: true, action: 'unblock', user_id: target.userId, blocked: false };
  }
  await ctx.db?.run?.(
    `INSERT INTO blocked_users (user_id, reason, added_by, created_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(user_id) DO NOTHING`,
    [target.userId, null, ctx.userId, Date.now()],
  );
  return { ok: true, action: 'block', user_id: target.userId, blocked: true };
}

export async function handleAuthorizedChats(ctx) {
  if (ctx.canonical === 'authorized') {
    const rows = ctx.db?.all ? await ctx.db.all('SELECT chat_id FROM authorized_chats ORDER BY created_at ASC') : [];
    return { ok: true, action: 'authorized', chats: rows.map((r) => Number(r.chat_id)) };
  }
  const chatId = Number(ctx.args.trim().split(/\s+/)[0]) || ctx.chatId;
  if (ctx.canonical === 'unauthorize') {
    await ctx.db?.run?.('DELETE FROM authorized_chats WHERE chat_id = ?', [chatId]);
    return { ok: true, action: 'unauthorize', chat_id: chatId, authorized: false };
  }
  await ctx.db?.run?.(
    `INSERT INTO authorized_chats (chat_id, added_by, created_at) VALUES (?, ?, ?)
     ON CONFLICT(chat_id) DO NOTHING`,
    [chatId, ctx.userId, Date.now()],
  );
  return { ok: true, action: 'authorize', chat_id: chatId, authorized: true };
}

export async function handleMaintenance(ctx) {
  const value = ['on', 'off', 'enable', 'disable', 'true', 'false', '1', '0'].includes(ctx.args.trim().toLowerCase())
    ? ['on', 'enable', 'true', '1'].includes(ctx.args.trim().toLowerCase())
    : null;
  if (value === null) {
    const row = ctx.db?.get ? await ctx.db.get("SELECT value FROM chat_settings WHERE chat_id = 0 AND key = 'maintenance'") : null;
    return { ok: true, action: 'maintenance', enabled: row?.value === '1' };
  }
  await ctx.db?.run?.(
    `INSERT INTO chat_settings (chat_id, key, value, updated_at) VALUES (0, 'maintenance', ?, ?)
     ON CONFLICT(chat_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    [value ? '1' : '0', Date.now()],
  );
  return { ok: true, action: 'maintenance', enabled: value };
}

/**
 * `sudo::parse_broadcast` — flags may appear anywhere as whole tokens; when at
 * least one flag is present the text is re-joined from the remaining words
 * (whitespace collapsed), otherwise the argument text is kept verbatim so
 * newlines survive.
 */
export function parseBroadcast(args) {
  const flags = { pin: false, pin_loud: false, user: false, assistant: false, nobot: false };
  const words = [];
  let sawFlag = false;
  for (const token of String(args ?? '').split(/\s+/)) {
    if (!token) continue;
    switch (token.toLowerCase()) {
      case '-pin': flags.pin = true; sawFlag = true; break;
      case '-pinloud': flags.pin = true; flags.pin_loud = true; sawFlag = true; break;
      case '-user': flags.user = true; sawFlag = true; break;
      case '-assistant': flags.assistant = true; sawFlag = true; break;
      case '-nobot': flags.nobot = true; sawFlag = true; break;
      default: words.push(token);
    }
  }
  return {
    flags: {
      ...flags,
      wantsChats: !flags.user && !flags.nobot,
      wantsUsers: flags.user && !flags.nobot,
      wantsAssistant: flags.assistant || flags.nobot,
    },
    text: sawFlag ? words.join(' ') : String(args ?? '').trim(),
  };
}

/** `served_chat_ids()` — every known chat, capped at 1000 rows like upstream. */
async function servedChatIds(db) {
  if (!db?.all) return [];
  const rows = await db.all('SELECT chat_id FROM chats ORDER BY chat_id ASC LIMIT 1000');
  return rows.map((row) => Number(row.chat_id)).filter((id) => Number.isFinite(id));
}

/** `served_user_ids()` — positive user ids, sorted, deduped, capped at 1000. */
async function servedUserIds(db) {
  if (!db?.all) return [];
  const rows = await db.all('SELECT DISTINCT user_id FROM users WHERE user_id > 0 ORDER BY user_id ASC LIMIT 1000');
  return rows.map((row) => Number(row.user_id)).filter((id) => Number.isFinite(id) && id > 0);
}

/**
 * `/broadcast -pin|-pinloud -user|-assistant|-nobot <text>` — `sudo::do_broadcast`
 * (`sudo/mod.rs:270`). Targets are the first 500 served chats/users. The isolate
 * has no MTProto client, which is exactly upstream's non-`mtproto` build: asking
 * for an assistant broadcast answers `sudo_assistant_broadcast_unavailable`.
 *
 * Unlike upstream — a long-running process that sleeps 50 ms between sends — the
 * fan-out here runs inline within the request budget, so pacing is left to the
 * Telegram client layer instead of an artificial delay.
 */
export async function handleBroadcast(ctx) {
  const { flags, text: parsedText } = parseBroadcast(ctx.args);
  let text = parsedText;
  if (!text.trim()) {
    const reply = ctx.message?.reply_to_message;
    text = String(reply?.text ?? reply?.caption ?? '').trim();
  }
  if (!text.trim()) return { ok: false, action: 'broadcast', error: 'usage' };
  if (flags.wantsAssistant) {
    return { ok: false, action: 'broadcast', state: 'assistant_unavailable' };
  }

  const parts = [];
  if (flags.wantsChats) {
    const chats = await servedChatIds(ctx.db);
    const total = chats.length;
    let sent = 0;
    let failed = 0;
    let pinned = 0;
    let pinFailed = 0;
    for (const chatId of chats.slice(0, 500)) {
      try {
        const sentMessage = await ctx.api?.sendMessage?.({ chat_id: chatId, text, parse_mode: 'HTML' });
        sent += 1;
        if (flags.pin) {
          try {
            await ctx.api?.pinChatMessage?.({
              chat_id: chatId,
              message_id: sentMessage?.message_id,
              disable_notification: !flags.pin_loud,
            });
            pinned += 1;
          } catch {
            pinFailed += 1;
          }
        }
      } catch {
        failed += 1;
      }
    }
    parts.push({
      key: 'sudo_broadcast_chats',
      args: [sent, failed],
      pinned: flags.pin ? { pinned, pinFailed } : null,
      capped: total > 500 ? total : null,
    });
  }

  if (flags.wantsUsers) {
    const users = await servedUserIds(ctx.db);
    const total = users.length;
    let sent = 0;
    let failed = 0;
    for (const userId of users.slice(0, 500)) {
      try {
        await ctx.api?.sendMessage?.({ chat_id: userId, text, parse_mode: 'HTML' });
        sent += 1;
      } catch {
        failed += 1;
      }
    }
    parts.push({
      key: 'sudo_broadcast_users',
      args: [sent, failed],
      capped: total > 500 ? total : null,
    });
  }

  // `do_broadcast` sends the summary itself, after the fan-out.
  const lang = ctx.lang || 'en';
  const lines = parts.map((part) => {
    let line = trf(part.key, lang, part.args || []);
    if (part.pinned) {
      line += trf('sudo_broadcast_pinned', lang, [part.pinned.pinned, part.pinned.pinFailed]);
    }
    if (part.capped) line += trf(`${part.key}_cap`, lang, [part.capped]);
    return line;
  });
  if (flags.pin && !flags.wantsChats) lines.push(tr('sudo_broadcast_pin_note', lang));
  const summary = `${pe('CHECK_CIRCLE')} ${trf('sudo_broadcast_done', lang, [lines.join('\n')])}`;
  await say(ctx, summary);
  return {
    ok: true,
    action: 'broadcast',
    parts,
    pin_note: flags.pin && !flags.wantsChats,
    summary,
  };
}

/** `format_uptime` — the compact `2d 4h 12m` label used by `/start` and `/usage`. */
export function formatUptime(totalSeconds) {
  const seconds = Math.max(0, Math.floor(Number(totalSeconds) || 0));
  const units = [['d', 86400], ['h', 3600], ['m', 60], ['s', 1]];
  const parts = [];
  let rest = seconds;
  for (const [suffix, size] of units) {
    const value = Math.floor(rest / size);
    if (value) {
      parts.push(`${value}${suffix}`);
      rest -= value * size;
    }
  }
  return parts.join(' ') || '0m';
}

/** A small in-isolate ring buffer for `/logs`; a fresh isolate starts empty. */
const LOG_BUFFER = [];
const LOG_CAPACITY = 100;

/** Record one log line (used by the dispatcher and jobs). */
export function logLine(line) {
  if (!line) return;
  LOG_BUFFER.push(String(line));
  if (LOG_BUFFER.length > LOG_CAPACITY) LOG_BUFFER.splice(0, LOG_BUFFER.length - LOG_CAPACITY);
}

/** `utils::logbuf::recent(n)` — the last `n` lines, oldest first. */
export function recentLogLines(count) {
  const n = Number.isFinite(Number(count)) ? Number(count) : 50;
  const clamped = Math.min(Math.max(1, Math.floor(n)), LOG_CAPACITY);
  return LOG_BUFFER.slice(-clamped);
}

/**
 * `/logs`, `/log`, `/get_log(s)` — `sudo/mod.rs:975`. The isolate only has the
 * lines recorded during this instance, so an untouched buffer answers
 * `sudo_log_empty` exactly like upstream.
 */
export async function handleLogs(ctx) {
  const requested = Number.parseInt(String(ctx.args ?? '').trim(), 10);
  const lines = recentLogLines(Number.isFinite(requested) ? requested : 50);
  if (!lines.length) return { ok: true, action: 'get_log', state: 'empty' };
  return { ok: true, action: 'get_log', state: 'lines', lines, count: lines.length };
}

/**
 * `/usage` — `sudo_usage_stats` (`sudo/mod.rs:1003`). Host metrics come from
 * `node:os`; the voice/assistant columns come from the control-plane tables.
 */
export async function handleUsage(ctx) {
  const os = await import('node:os');
  const cpus = os.cpus()?.length || 1;
  const load = os.loadavg?.()[0] ?? 0;
  const loadPercent = Math.min(100, Math.max(0, (load / cpus) * 100));
  const totalMem = os.totalmem?.() ?? 0;
  const freeMem = os.freemem?.() ?? 0;
  const ramPercent = totalMem ? Math.min(100, Math.max(0, ((totalMem - freeMem) / totalMem) * 100)) : 0;

  let diskPercent = 0;
  try {
    const fs = await import('node:fs');
    const stats = fs.statfsSync?.('/');
    if (stats && Number(stats.blocks) > 0) {
      diskPercent = ((Number(stats.blocks) - Number(stats.bfree)) / Number(stats.blocks)) * 100;
    }
  } catch {
    /* no statfs in this runtime — keep the honest zero */
  }

  const activeVoice = ctx.db?.get
    ? await ctx.db.get(
      "SELECT COUNT(*) AS total FROM playback_sessions WHERE status IN ('playing','paused','buffering')",
    )
    : null;
  const registry = ctx.db?.all
    ? await ctx.db.all("SELECT status FROM runtime_registry")
    : [];
  const workersHealthy = registry.filter((row) => row.status === 'healthy').length;
  const assistants = ctx.db?.get
    ? await ctx.db.get('SELECT COUNT(DISTINCT assistant_index) AS total FROM assistant_assignments')
    : null;

  return {
    ok: true,
    action: 'usage',
    cpu: loadPercent.toFixed(1),
    ram: ramPercent.toFixed(1),
    disk: diskPercent.toFixed(1),
    uptime: ctx.uptimeLabel || formatUptime(ctx.uptimeSec ?? 0),
    active_vc: Number(activeVoice?.total ?? 0),
    assistants: Number(assistants?.total ?? 0),
    assistants_total: registry.length || workersHealthy,
  };
}

/** `tools::mbps` — megabits per second from a byte count and a duration. */
export function mbps(bytes, secs) {
  if (!(secs > 0)) return 0;
  return (Number(bytes) * 8) / Number(secs) / 1_000_000;
}

/** Called by the `/speedtest` handler before the 10 MB download starts. */
export async function speedtestRunning(ctx) {
  const lang = ctx.lang || 'en';
  await say(ctx, trf('speedtest_running', lang, [pe('LOADING')]));
}

/**
 * `/speedtest`, `/spt` — `tools/mod.rs:952`. Downloads 10 MB from Cloudflare's
 * speed endpoint and reports Mbps, transferred megabytes, duration and
 * time-to-first-byte, then the host panel with CPU/RAM/Disk/uptime.
 */
export async function handleSpeedtest(ctx) {
  const lang = ctx.lang || 'en';
  await speedtestRunning(ctx);
  const host = await handleUsage(ctx);

  // `speedtest_panel` slots: icon, speed block, then icon/percent pairs.
  const panel = (speedBlock) => trf('speedtest_panel', lang, [
    pe('BOLT_FAST'), speedBlock,
    pe('CPU_SERVER'), host.cpu,
    pe('DATABASE'), host.ram,
    pe('FOLDER'), host.disk,
    pe('CLOCK_DURATION'), host.uptime,
  ]);

  const fail = async (detail) => {
    const block = trf('speedtest_failed', lang, [pe('WARNING'), escapeHtmlText(String(detail ?? ''))]);
    const text = panel(block);
    await say(ctx, text);
    return { ok: false, action: 'speedtest', state: 'failed', detail: String(detail ?? ''), host, text };
  };

  if (typeof fetch !== 'function') return fail('fetch unavailable');
  const url = 'https://speed.cloudflare.com/__down?bytes=10000000';
  const started = Date.now();
  let response;
  try {
    response = await fetch(url, {
      signal: typeof AbortSignal?.timeout === 'function' ? AbortSignal.timeout(60000) : undefined,
    });
  } catch (error) {
    return fail(error?.message ?? 'request failed');
  }
  if (!response.ok) return fail(`HTTP ${response.status}`);
  const ttfb = Date.now() - started;

  let bytes = 0;
  try {
    const body = await response.arrayBuffer();
    bytes = body?.byteLength ?? 0;
  } catch (error) {
    return fail(error?.message ?? 'download interrupted');
  }
  if (!bytes) return fail('empty response');

  const secs = (Date.now() - started) / 1000;
  const measured = mbps(bytes, secs).toFixed(2);
  const block = trf('speedtest_download', lang, [
    pe('DOWNLOAD'), measured,
    pe('CLOCK_DURATION'), (bytes / 1_000_000).toFixed(1), secs.toFixed(2),
    pe('WIFI_PING'), ttfb,
  ]);
  const text = panel(block);
  await say(ctx, text);
  return {
    ok: true,
    action: 'speedtest',
    state: 'measured',
    mbps: measured,
    megabytes: (bytes / 1_000_000).toFixed(1),
    secs: secs.toFixed(2),
    ttfb_ms: ttfb,
    host,
    text,
  };
}

/**
 * `config::github_release_repo` — accepts `owner/repo` or a public
 * `https://github.com/owner/repo` URL, never credentials, ports, queries or
 * fragments, and always returns the bare `owner/repo` slug.
 */
export function githubReleaseRepo(value) {
  const raw = String(value ?? '').trim();
  if (!raw) return null;
  let path = raw;
  if (raw.includes('://')) {
    let url;
    try {
      url = new URL(raw);
    } catch {
      return null;
    }
    if (url.protocol !== 'https:' || url.hostname !== 'github.com') return null;
    if (url.username || url.password || url.port || url.search || url.hash) return null;
    path = url.pathname.replace(/^\/+|\/+$/g, '');
  } else {
    path = raw.replace(/\/+$/, '');
  }
  const parts = path.split('/');
  if (parts.length !== 2) return null;
  const owner = parts[0];
  const repo = parts[1].replace(/\.git$/, '');
  if (!owner || owner.length > 39 || !/^[A-Za-z0-9-]+$/.test(owner)) return null;
  if (!repo || repo.length > 100 || repo === '.' || repo === '..' || !/^[A-Za-z0-9._-]+$/.test(repo)) return null;
  return `${owner}/${repo}`;
}

/** `config::github_release_page` — the tag stays a single path segment of the repo. */
export function githubReleasePage(repo, tag) {
  const slug = githubReleaseRepo(repo);
  const value = String(tag ?? '');
  if (!slug) return null;
  if (!value.trim() || value.length > 128 || value === '.' || value === '..') return null;
  if (/[\u0000-\u001f\u007f]/.test(value)) return null;
  return `https://github.com/${slug}/releases/tag/${encodeURIComponent(value)}`;
}

/** Upstream's exact wording for a refused release lookup. */
export function releaseFailureMessage(status, remaining) {
  if (status === 429 || (status === 403 && remaining === '0')) {
    return 'GitHub API rate limit reached. Wait before checking again, or inspect your repository\'s releases page manually. Source deployment is independent of this check. No automatic retry or restart was performed.';
  }
  if (status === 403) {
    return 'GitHub API returned 403 Forbidden. Repository access or hosting/IP policy may be blocking the request; the cause is not confirmed. Inspect your repository\'s releases page or deploy through your host. No automatic retry or restart was performed.';
  }
  return 'GitHub refused the release check. Inspect your repository\'s releases page or deploy through your host. No automatic retry or restart was performed.';
}

/**
 * `/update`, `/gitpull`, `/up` — `sudo::do_gitpull` (`sudo/mod.rs:433`). This is a
 * release *check*: it never installs anything and never restarts the bot.
 */
export async function handleReleaseCheck(ctx) {
  const configured = await configWithDefault(ctx.db, 'GITHUB_REPO');
  const repo = githubReleaseRepo(configured);
  if (!repo) {
    return {
      ok: false,
      action: 'update',
      state: 'invalid_repo',
      text: 'Invalid GITHUB_REPO. Use owner/repo or a public https://github.com/owner/repo URL without credentials or query parameters. No restart was performed.',
    };
  }
  const url = `https://api.github.com/repos/${repo}/releases/latest`;
  const fail = (text) => ({ ok: false, action: 'update', state: 'unavailable', repo, text });
  if (typeof fetch !== 'function') {
    return fail('Release checker unavailable. No restart was performed.');
  }
  let response;
  try {
    response = await fetch(url, {
      headers: { accept: 'application/vnd.github+json', 'user-agent': 'Chisa-ReleaseCheck/1.0' },
      redirect: 'error',
      signal: typeof AbortSignal?.timeout === 'function' ? AbortSignal.timeout(15000) : undefined,
    });
  } catch {
    return fail('Release lookup failed or timed out. No restart was performed.');
  }
  if (response.status === 404) {
    return fail('No accessible published release found for the configured repository. Deploy from your source branch if it has no release. No restart was performed.');
  }
  if (!response.ok) {
    return fail(releaseFailureMessage(response.status, response.headers?.get?.('x-ratelimit-remaining') ?? null));
  }
  let body;
  try {
    body = await response.json();
  } catch {
    return fail('Invalid release response. No restart was performed.');
  }
  const tag = typeof body?.tag_name === 'string' ? body.tag_name : '';
  if (!tag || tag.length > 128) {
    return fail('Release tag missing or invalid. No restart was performed.');
  }
  const releaseUrl = githubReleasePage(repo, tag);
  if (!releaseUrl) {
    return fail('Release link metadata is invalid. No restart was performed.');
  }
  return {
    ok: true,
    action: 'update',
    state: 'release',
    repo,
    tag: tag.slice(0, 128),
    name: String(body?.name ?? tag).slice(0, 160),
    published: String(body?.published_at ?? '').slice(0, 40),
    url: releaseUrl,
    version: ctx.version ?? '1.0.0',
  };
}

export async function handleRuntimeAdmin(ctx) {
  // Commands that need the persistent Rust voice runtime rather than an isolate.
  const map = {
    restart: 'runtime.restart',
  };
  const type = map[ctx.canonical];
  let job = null;
  try {
    // The persistent worker owns the process; the isolate only dispatches.
    job = await ctx.enqueueJob(type, { command: ctx.canonical, args: ctx.args });
  } catch {
    job = null;
  }
  return {
    ok: true,
    action: ctx.canonical,
    delegated: type,
    job_id: job?.job_id ?? null,
    layer: 'runtime',
  };
}

/**
 * `/autoend on|off` — a global toggle (`setting_bool(0, "autoend")`) that also
 * tells the voice runtime to change behaviour immediately (`voice.set_autoend`).
 */
export async function handleAutoend(ctx) {
  const arg = String(ctx.args ?? '').trim().toLowerCase();
  const current = ctx.db?.get
    ? await ctx.db.get("SELECT value FROM chat_settings WHERE chat_id = 0 AND key = 'autoend'")
    : null;
  const enabled = ['1', 'true', 'on'].includes(String(current?.value ?? ''));

  if (arg === '') return { ok: true, action: 'autoend', state: 'status', enabled };
  const truthy = ['on', 'enable', 'enabled', 'true', 'yes', '1'];
  const falsy = ['off', 'disable', 'disabled', 'false', 'no', '0'];
  if (!truthy.includes(arg) && !falsy.includes(arg)) {
    return { ok: false, action: 'autoend', error: 'usage' };
  }
  const next = truthy.includes(arg);
  await ctx.db?.run?.(
    `INSERT INTO chat_settings (chat_id, key, value, updated_at) VALUES (0, 'autoend', ?, ?)
     ON CONFLICT(chat_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    [next ? '1' : '0', Date.now()],
  );
  const job = typeof ctx.enqueueJob === 'function'
    ? await ctx.enqueueJob('runtime.autoend', { enabled: next })
    : null;
  return {
    ok: true, action: 'autoend', state: 'set', enabled: next, job_id: job?.job_id ?? null,
  };
}

export const SUDO_COMMANDS = Object.freeze({
  addsudo: handleSudoUsers,
  delsudo: handleSudoUsers,
  sudolist: handleSudoUsers,
  errors: handleErrors,
  env: handleEnv,
  blacklistchat: handleChatBlacklist,
  whitelistchat: handleChatBlacklist,
  blacklistedchat: handleChatBlacklist,
  get_var: handleVars,
  set_var: handleVars,
  del_var: handleVars,
  gban: handleGlobalPolicies,
  ungban: handleGlobalPolicies,
  gbanned: handleGlobalPolicies,
  gmute: handleGlobalPolicies,
  ungmute: handleGlobalPolicies,
  gmuted: handleGlobalPolicies,
  ungmuteall: handleGlobalPolicies,
  ungbanall: handleGlobalPolicies,
  globalactions: handleGlobalPolicies,
  globalstatus: handleGlobalPolicies,
  sh: handleShell,
  block: handleBlockUsers,
  unblock: handleBlockUsers,
  blockedusers: handleBlockUsers,
  authorize: handleAuthorizedChats,
  unauthorize: handleAuthorizedChats,
  authorized: handleAuthorizedChats,
  maintenance: handleMaintenance,
  broadcast: handleBroadcast,
  update: handleReleaseCheck,
  restart: handleRuntimeAdmin,
  get_log: handleRuntimeAdmin,
  usage: handleRuntimeAdmin,
  speedtest: handleSpeedtest,
  autoend: handleAutoend,
  get_log: handleLogs,
  log: handleLogs,
  logs: handleLogs,
  usage: handleUsage,
});
