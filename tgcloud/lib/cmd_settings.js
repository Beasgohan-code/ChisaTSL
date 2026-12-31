/**
 * Group settings, greetings, rules, logging, flood, locks, filters, notes,
 * blacklists, approvals and tag commands — behaviour-compatible with
 * `src/plugins/manage/mod.rs` on top of the Serverless SQLite database.
 */

import { setChatSetting } from './moderation.js';
import { setLocks } from './moderation.js';
import { parseLockTypes, VALID_LOCK_TYPES } from './permissions.js';
import { parseOnOff, escapeHtmlText, usage, resolveTarget, displayName } from './cmd_helpers.js';
import {
  loadFloodConfig,
  saveFloodConfig,
  validFloodConfig,
  defaultFloodConfig,
  parseFloodDuration,
} from './antiflood.js';
import {
  saveFilter, removeFilter, listFilters,
  saveNote, getNote, listNotes, deleteNote,
  captureFilterCopy, requestFilterClear,
} from './content.js';
import { t, tr } from './i18n.js';
import { activityEventCard, shouldEmit } from './logger.js';
import { handleGroupPhoto } from './cmd_media.js';

/** Upstream antiflood literals (`manage/mod.rs:1864`) — sent as HTML. */
export const FLOOD_USAGE_TEXT = '🌊 Usage: /setflood &lt;2–100/off/no&gt;; /setfloodtimer &lt;2–100&gt; &lt;1s–1h&gt; (or off); '
  + '/floodmode ban|mute|kick|delete OR tban|tmute &lt;1m–365d&gt;; /clearflood yes|no. '
  + 'Example: /floodmode tban 3d';
export const FLOOD_SAVED_TEXT = '🌊 Antiflood settings saved to MongoDB. Use /flood to inspect.';
export const FLOOD_SAVE_FAILED_TEXT = '⚠️ Antiflood settings were not confirmed saved. '
  + 'Please check MongoDB availability and use /flood before retrying.';

async function getSetting(ctx, key, fallback = null) {
  if (!ctx.db?.get) return fallback;
  const row = await ctx.db.get('SELECT value FROM chat_settings WHERE chat_id = ? AND key = ?', [ctx.chatId, key]);
  return row ? row.value : fallback;
}

async function setSetting(ctx, key, value) {
  await setChatSetting(ctx.db, ctx.chatId, key, value);
  const result = { ok: true, action: ctx.canonical, key, value };
  if (value === '1' || value === '0') result.enabled = value === '1';
  return result;
}

async function toggleSetting(ctx, key) {
  const value = parseOnOff(ctx.args);
  if (value === null) return usage(ctx.canonical, `${ctx.canonical} <on|off>`);
  return setSetting(ctx, key, value ? '1' : '0');
}

async function textSetting(ctx, key) {
  const text = ctx.args?.trim();
  if (!text) {
    const current = await getSetting(ctx, key);
    return { ok: true, action: ctx.canonical, key, value: current };
  }
  return setSetting(ctx, key, text);
}

/** Greeting commands (welcome / goodbye family). */
export async function handleGreeting(ctx) {
  const map = {
    welcome: ['welcome_on', 'toggle'],
    setwelcome: ['welcome_text', 'text'],
    resetwelcome: ['welcome_text', 'reset'],
    cleanwelcome: ['cleanwelcome', 'toggle'],
    goodbye: ['goodbye_on', 'toggle'],
    setgoodbye: ['goodbye_text', 'text'],
    resetgoodbye: ['goodbye_text', 'reset'],
    cleangoodbye: ['cleangoodbye', 'toggle'],
    cleanservice: ['clean_service', 'toggle'],
    welcomemute: ['welcomemute', 'toggle'],
  };
  const [key, kind] = map[ctx.canonical];
  if (kind === 'toggle') return toggleSetting(ctx, key);
  if (kind === 'text') return textSetting(ctx, key);
  await setSetting(ctx, key, '');
  return { ok: true, action: ctx.canonical, key, value: '', reset: true };
}

export async function handleRules(ctx) {
  if (ctx.canonical === 'clearrules') {
    await setSetting(ctx, 'rules', '');
    return { ok: true, action: 'clearrules', cleared: true };
  }
  if (ctx.canonical === 'setrules') return textSetting(ctx, 'rules');
  const rules = await getSetting(ctx, 'rules');
  return { ok: true, action: 'rules', rules };
}

/**
 * `/setflood`, `/setfloodtimer`, `/setfloodmode`|`/floodmode`, `/clearflood`,
 * `/flood` — the `antiflood_v2` family from `src/plugins/manage/mod.rs:1864`.
 * Replies are the upstream English literals (sent with `parse_mode: HTML`).
 */
export async function handleFlood(ctx) {
  const current = await loadFloodConfig(ctx.db, ctx.chatId) ?? await legacyFloodConfig(ctx);
  const words = String(ctx.args ?? '').trim().toLowerCase().split(/\s+/).filter(Boolean);
  const off = words.length === 1 && ['off', 'no', '0', 'disable'].includes(words[0]);

  if (ctx.canonical === 'flood' || (ctx.canonical === 'setflood' && words.length === 0)) {
    return { ok: true, action: 'flood_status', config: current, text: floodStatusText(current) };
  }

  // Working copy — nothing is persisted unless every field validates.
  const config = { ...current };
  let valid = false;

  if (ctx.canonical === 'setflood') {
    if (off) {
      config.consecutive = 0;
      config.timed_count = 0;
      valid = true;
    } else if (words.length === 1 && /^\d+$/.test(words[0])) {
      // Rust `parse::<usize>()` rejects `4x` outright.
      const count = Number.parseInt(words[0], 10);
      config.consecutive = count;
      valid = count >= 2 && count <= 100;
    }
  } else if (ctx.canonical === 'setfloodtimer') {
    if (off) {
      config.timed_count = 0;
      valid = true;
    } else if (words.length === 2 && /^\d+$/.test(words[0])) {
      const count = Number.parseInt(words[0], 10);
      const window = parseFloodDuration(words[1], 1, 3600);
      if (Number.isFinite(count) && window !== null && count >= 2 && count <= 100) {
        config.timed_count = count;
        config.window = window;
        valid = true;
      }
    }
  } else if (ctx.canonical === 'clearflood') {
    if (words.length === 1) {
      const value = parseOnOff(words[0]);
      if (value !== null) {
        config.clear = value;
        valid = true;
      }
    }
  } else {
    // `/floodmode` and its `/setfloodmode` alias.
    const temporary = ['tban', 'tmute'].includes(words[0]);
    const actionOk = ['ban', 'mute', 'kick', 'tban', 'tmute', 'delete'].includes(words[0]);
    if (temporary && words.length === 2) {
      const seconds = parseFloodDuration(words[1], 60, 365 * 86400);
      if (seconds !== null) {
        config.action = words[0];
        config.duration = seconds;
        valid = true;
      }
    } else if (!temporary && actionOk && words.length === 1) {
      config.action = words[0];
      valid = true;
    }
  }

  if (!valid || !validFloodConfig(config)) {
    return { ok: false, error: 'usage', action: ctx.canonical, text: FLOOD_USAGE_TEXT };
  }

  const saved = await saveFloodConfig(ctx.db, ctx.chatId, config);
  if (saved.ok) {
    return {
      ok: true, action: ctx.canonical, saved: true, config, text: FLOOD_SAVED_TEXT,
    };
  }
  return {
    ok: false,
    error: 'save_unconfirmed',
    action: ctx.canonical,
    text: FLOOD_SAVE_FAILED_TEXT,
  };
}

/** `antiflood::load().unwrap_or_else(legacy)` — migrate only on explicit save. */
async function legacyFloodConfig(ctx) {
  const limit = Number.parseInt(String(await getSetting(ctx, 'flood_limit', '0') ?? '0'), 10);
  if (!(limit >= 2 && limit <= 100)) return defaultFloodConfig();
  return {
    ...defaultFloodConfig(),
    timed_count: limit,
    window: 10,
    action: (await getSetting(ctx, 'flood_mode', 'mute')) || 'mute',
  };
}

function floodStatusText(config) {
  return `🌊 <b>Antiflood</b>\nConsecutive: ${config.consecutive}\n`
    + `Timer: ${config.timed_count} messages / ${config.window}s\n`
    + `Action: ${escapeHtmlText(config.action)} (temporary: ${config.duration}s)\n`
    + `Clear tracked flood messages: ${config.clear}\n`
    + 'Counters are process-local; admins and approved users are exempt.';
}

export async function handleLockFamily(ctx) {
  if (ctx.canonical === 'locktypes') {
    return { ok: true, action: 'locktypes', types: [...VALID_LOCK_TYPES].sort() };
  }
  if (ctx.canonical === 'lockdown') {
    const value = parseOnOff(ctx.args);
    if (value === null) return usage('lockdown', 'lockdown <on|off>');
    await setSetting(ctx, 'lockdown', value ? '1' : '0');
    return { ok: true, action: 'lockdown', enabled: value };
  }
  if (ctx.canonical === 'locks') {
    const rows = ctx.db?.all
      ? await ctx.db.all('SELECT lock_type FROM chat_locks WHERE chat_id = ? AND enabled = 1 ORDER BY lock_type ASC', [ctx.chatId])
      : [];
    return { ok: true, action: 'locks', locks: rows.map((r) => r.lock_type) };
  }
  const { valid, unknown, error } = parseLockTypes(ctx.args);
  // `chat_locks::parse_types` errors turn into the usage reply, not a save.
  if (error || (!valid.length && !unknown.length)) {
    return { ok: false, action: ctx.canonical, error: 'usage', unknown: unknown ?? [] };
  }
  if (!valid.length) {
    return { ok: false, action: ctx.canonical, error: 'no_valid_lock_type', unknown };
  }
  await setLocks(ctx.db, ctx.chatId, valid, ctx.canonical === 'lock');
  return {
    ok: true,
    action: ctx.canonical,
    lock_types: valid,
    saved: valid,
    unknown,
    enabled: ctx.canonical === 'lock',
  };
}

export async function handleBlacklistWords(ctx) {
  const word = ctx.args.trim().toLowerCase();
  if (ctx.canonical === 'blacklistmode') {
    return handleModeSetting(ctx, 'blacklist_mode', ctx.canonical, ['delete', 'mute', 'kick', 'ban']);
  }
  if (!word) {
    const rows = ctx.db?.all
      ? await ctx.db.all('SELECT word FROM chat_blacklist_words WHERE chat_id = ? ORDER BY word ASC', [ctx.chatId])
      : [];
    return { ok: true, action: ctx.canonical, words: rows.map((r) => r.word) };
  }
  if (ctx.canonical === 'unblacklist') {
    await ctx.db?.run?.('DELETE FROM chat_blacklist_words WHERE chat_id = ? AND word = ?', [ctx.chatId, word]);
    return { ok: true, action: 'unblacklist', word, removed: true };
  }
  await ctx.db?.run?.(
    `INSERT INTO chat_blacklist_words (chat_id, word, action, added_by, created_at)
     VALUES (?, ?, 'delete', ?, ?)
     ON CONFLICT(chat_id, word) DO UPDATE SET action = excluded.action`,
    [ctx.chatId, word, ctx.userId, Date.now()],
  );
  return { ok: true, action: ctx.canonical, word, saved: true };
}

export async function handleStickerBlacklist(ctx) {
  if (ctx.canonical === 'blstickermode') {
    return handleModeSetting(ctx, 'blsticker_mode', ctx.canonical, ['delete', 'mute', 'kick', 'ban']);
  }
  if (ctx.canonical === 'blsticker') {
    const rows = ctx.db?.all
      ? await ctx.db.all('SELECT file_unique_id FROM chat_blacklist_stickers WHERE chat_id = ?', [ctx.chatId])
      : [];
    return { ok: true, action: 'blsticker', stickers: rows.map((r) => r.file_unique_id) };
  }
  const sticker = ctx.message?.reply_to_message?.sticker || ctx.message?.sticker;
  const uniqueId = sticker?.file_unique_id || ctx.args.trim();
  if (!uniqueId) return usage(ctx.canonical, `${ctx.canonical} (reply to a sticker)`);
  if (ctx.canonical === 'rmblsticker' || ctx.canonical === 'unblsticker') {
    await ctx.db?.run?.('DELETE FROM chat_blacklist_stickers WHERE chat_id = ? AND file_unique_id = ?', [ctx.chatId, uniqueId]);
    return { ok: true, action: ctx.canonical, file_unique_id: uniqueId, removed: true };
  }
  await ctx.db?.run?.(
    `INSERT INTO chat_blacklist_stickers (chat_id, file_unique_id, added_by, created_at)
     VALUES (?, ?, ?, ?) ON CONFLICT(chat_id, file_unique_id) DO NOTHING`,
    [ctx.chatId, uniqueId, ctx.userId, Date.now()],
  );
  return { ok: true, action: 'addblsticker', file_unique_id: uniqueId, saved: true };
}

export async function handleApprovals(ctx) {
  const target = resolveTarget(ctx.message, ctx.args, ctx.usernameLookup);
  if (ctx.canonical === 'unapproveall') {
    await ctx.db?.run?.('DELETE FROM approved_users WHERE chat_id = ?', [ctx.chatId]);
    return { ok: true, action: 'unapproveall', cleared: true };
  }
  if (ctx.canonical === 'approval') {
    const enabled = await getSetting(ctx, 'approval_enabled', '0');
    return { ok: true, action: 'approval', enabled: enabled === '1' };
  }
  if (ctx.canonical === 'approved') {
    const rows = ctx.db?.all
      ? await ctx.db.all('SELECT user_id FROM approved_users WHERE chat_id = ? ORDER BY created_at ASC', [ctx.chatId])
      : [];
    return { ok: true, action: 'approved', users: rows.map((r) => r.user_id) };
  }
  if (!target) return usage(ctx.canonical, `${ctx.canonical} (reply to a user)`);
  if (ctx.canonical === 'unapprove') {
    await ctx.db?.run?.('DELETE FROM approved_users WHERE chat_id = ? AND user_id = ?', [ctx.chatId, target.userId]);
    return { ok: true, action: 'unapprove', user_id: target.userId };
  }
  await ctx.db?.run?.(
    `INSERT INTO approved_users (chat_id, user_id, added_by, created_at)
     VALUES (?, ?, ?, ?) ON CONFLICT(chat_id, user_id) DO NOTHING`,
    [ctx.chatId, target.userId, ctx.userId, Date.now()],
  );
  return { ok: true, action: 'approve', user_id: target.userId };
}

export async function handleAuth(ctx) {
  const target = resolveTarget(ctx.message, ctx.args, ctx.usernameLookup);
  if (ctx.canonical === 'authusers') {
    const rows = ctx.db?.all
      ? await ctx.db.all(
        "SELECT key FROM chat_settings WHERE chat_id = ? AND key LIKE 'auth_user:%'",
        [ctx.chatId],
      )
      : [];
    return { ok: true, action: 'authusers', users: rows.map((r) => Number(r.key.split(':')[1])) };
  }
  if (!target) return usage(ctx.canonical, `${ctx.canonical} (reply to a user)`);
  if (ctx.canonical === 'unauth') {
    await ctx.db?.run?.('DELETE FROM chat_settings WHERE chat_id = ? AND key = ?', [ctx.chatId, `auth_user:${target.userId}`]);
    return { ok: true, action: 'unauth', user_id: target.userId };
  }
  await setChatSetting(ctx.db, ctx.chatId, `auth_user:${target.userId}`, '1');
  return { ok: true, action: 'auth', user_id: target.userId };
}

const TOGGLE_KEYS = Object.freeze({
  antiedit: 'antiedit',
  nightmode: 'night_mode',
  rmnight: 'night_mode',
  autodemote: 'auto_demote',
  setautodemote: 'auto_demote',
  msgdelete: 'msg_delete',
  msgstatus: 'msg_delete',
  mediadelete: 'media_delete',
  mediastatus: 'media_delete',
  cleanblue: 'clean_blue',
  ignoreblue: 'ignore_blue',
  unignoreblue: 'ignore_blue',
  nsfw: 'nsfw',
  joinrequest: 'joinrequest',
  lockdown: 'lockdown',
});

/**
 * `/raid on|off` — `src/plugins/manage/mod.rs:1571`.
 *
 * Turning the shield on first proves the bot may actually decline requests
 * (owner, or admin with Invite users); a failed check leaves the setting alone.
 * The upstream text names MongoDB because upstream is Mongo-backed — this port
 * says "saved" without naming a store it does not use.
 */
export async function handleRaid(ctx) {
  const current = (await getSetting(ctx, 'raid', '0')) === '1';
  const want = parseOnOff(ctx.args);
  if (want === null) {
    return {
      ok: true,
      action: 'raid',
      enabled: current,
      text: `🛡️ Join-request raid shield: <b>${current ? 'on' : 'off'}</b>. `
        + 'Usage: /raid on|off. When on, new unapproved join requests are declined; '
        + 'existing members/direct invite joins are unaffected.',
    };
  }
  const botId = ctx.botId ?? ctx.botUserId;
  if (want && botId && ctx.api?.getChatMember) {
    let canInvite = false;
    try {
      const member = await ctx.api.getChatMember({ chat_id: ctx.chatId, user_id: botId });
      canInvite = member?.status === 'creator'
        || (member?.status === 'administrator' && Boolean(member.can_invite_users));
    } catch {
      canInvite = false;
    }
    if (!canInvite) {
      return {
        ok: false,
        action: 'raid',
        error: 'missing_invite_rights',
        enabled: current,
        text: '⚠️ Bot needs Invite users administrator permission to decline join requests. Shield was not changed.',
      };
    }
  }
  try {
    await setChatSetting(ctx.db, ctx.chatId, 'raid', want ? '1' : '0');
  } catch {
    return {
      ok: false,
      action: 'raid',
      error: 'unconfirmed',
      enabled: current,
      text: '⚠️ Raid setting not confirmed saved; inspect /raid before retrying.',
    };
  }
  const stored = (await getSetting(ctx, 'raid', '0')) === '1';
  return {
    ok: true,
    action: 'raid',
    enabled: stored,
    text: `🛡️ Join-request raid shield <b>${stored ? 'on' : 'off'}</b>. `
      + 'Saved. No existing members were removed.',
  };
}

export async function handleToggle(ctx) {
  const key = TOGGLE_KEYS[ctx.canonical];
  if (ctx.canonical === 'rmnight') {
    await setSetting(ctx, key, '0');
    return { ok: true, action: 'rmnight', enabled: false };
  }
  const value = parseOnOff(ctx.args);
  if (value === null) {
    const current = await getSetting(ctx, key, '0');
    return { ok: true, action: ctx.canonical, key, enabled: current === '1' };
  }
  return setSetting(ctx, key, value ? '1' : '0');
}

/**
 * `csv_add`/`csv_remove` from `src/plugins/manage/mod.rs` — ids are kept in
 * first-seen order and an empty list deletes the setting.
 */
function csvAdd(current, id) {
  const items = String(current ?? '').split(',').map((p) => p.trim()).filter(Boolean);
  if (items.includes(String(id))) return { value: items.join(','), changed: false };
  items.push(String(id));
  return { value: items.join(','), changed: true };
}

function csvRemove(current, id) {
  const items = String(current ?? '').split(',').map((p) => p.trim()).filter(Boolean);
  const next = items.filter((entry) => entry !== String(id));
  return { value: next.join(','), changed: next.length !== items.length };
}

/**
 * `/biofree`, `/biounfree`, `/nsfwfree`, `/nsfwunfree` — add or remove a
 * replied/mentioned user from a CSV exemption list (`manage/mod.rs:1932`).
 */
export async function handleFreeUser(ctx) {
  const key = ['biofree', 'biounfree'].includes(ctx.canonical) ? 'biofree' : 'nsfwfree';
  const family = key === 'biofree' ? 'biofree' : 'nsfwfree';
  const target = resolveTarget(ctx.message, ctx.args, ctx.usernameLookup);
  if (!target) return usage(ctx.canonical, `${ctx.canonical} (reply)`);
  const adding = ['biofree', 'nsfwfree'].includes(ctx.canonical);
  const current = await getSetting(ctx, key);
  const { value, changed } = adding ? csvAdd(current, target.userId) : csvRemove(current, target.userId);
  if (value) {
    await setSetting(ctx, key, value);
  } else if (ctx.db?.run) {
    await ctx.db.run('DELETE FROM chat_settings WHERE chat_id = ? AND key = ?', [ctx.chatId, key]);
  }
  const state = !adding
    ? (changed ? `${family}_removed` : `${family}_not_present`)
    : (changed ? `${family}_added` : `${family}_already`);
  return {
    ok: true, action: ctx.canonical, key, user_id: target.userId, changed, state,
  };
}

/** `/biofreelist`, `/nsfwlist` — the CSV exemption lists (`manage/mod.rs:1978`). */
export async function handleFreeList(ctx) {
  const key = ctx.canonical === 'biofreelist' ? 'biofree' : 'nsfwfree';
  const raw = await getSetting(ctx, key);
  const users = String(raw ?? '').split(',').map((p) => p.trim()).filter(Boolean);
  return {
    ok: true,
    action: ctx.canonical,
    key,
    users,
    empty_state: `${key}_empty`,
    label: key === 'biofree' ? 'manage_title_biolink_exempt' : 'manage_title_nsfw_exempt',
  };
}

export async function handleListSimple(ctx) {
  const map = {
    listblue: ['clean_blue', 'blue-text clean chats'],
  };
  const [key, label] = map[ctx.canonical];
  const rows = ctx.db?.all
    ? await ctx.db.all('SELECT chat_id FROM chat_settings WHERE key = ? AND value = ?', [key, '1'])
    : [];
  return { ok: true, action: ctx.canonical, label, chats: rows.map((r) => r.chat_id) };
}

export async function handleDelays(ctx) {
  if (ctx.canonical === 'setmsgdelay') {
    const value = Number(ctx.args.trim());
    if (!Number.isFinite(value) || value < 0 || value > 3600) return usage('setmsgdelay', 'setmsgdelay <0-3600>');
    return setSetting(ctx, 'msg_delay_sec', String(value));
  }
  const value = Number(ctx.args.trim());
  if (!Number.isFinite(value) || value < 0 || value > 3600) return usage('setmediadelay', 'setmediadelay <0-3600>');
  return setSetting(ctx, 'media_delay_sec', String(value));
}

export async function handleTitle(ctx) {
  if (ctx.canonical === 'title') {
    const t = await getSetting(ctx, 'chat_title');
    return { ok: true, action: 'title', title: t };
  }
  if (ctx.canonical === 'setgtitle') {
    const title = ctx.args.trim();
    if (!title) return usage('setgtitle', 'setgtitle <text>');
    if (ctx.api?.setChatTitle) await ctx.api.setChatTitle({ chat_id: ctx.chatId, title });
    return setSetting(ctx, 'chat_title', title);
  }
  if (ctx.canonical === 'setdescription') {
    const description = ctx.args.trim();
    if (ctx.api?.setChatDescription) await ctx.api.setChatDescription({ chat_id: ctx.chatId, description });
    return setSetting(ctx, 'chat_description', description);
  }
  // `setgpic`/`delgpic` are their own handler (`handleGroupPhoto`).
  return { ok: false, action: ctx.canonical, error: 'usage' };
}

export async function handleFilterFamily(ctx) {
  if (ctx.canonical === 'filters') {
    const rows = await listFilters(ctx.db, ctx.chatId);
    return { ok: true, action: 'filters', filters: rows.map((r) => r.keyword) };
  }
  if (ctx.canonical === 'unfilterall') {
    // `saved_filters::request_clear` — a destructive bulk delete is confirmed
    // by the requester and only the snapshotted filters are eligible.
    const request = await requestFilterClear(ctx.db, {
      chatId: ctx.chatId,
      messageId: ctx.message?.message_id ?? 0,
      requesterId: ctx.userId ?? 0,
      targetChatId: ctx.chatId,
    });
    if (!request?.ok) {
      return {
        ok: false,
        action: 'unfilterall',
        error: request?.error ?? 'confirmation_unavailable',
        text: 'Could not create filter deletion confirmation. Nothing was deleted.',
      };
    }
    return {
      ok: true,
      action: 'unfilterall',
      cleared: 0,
      pending: true,
      token: request.token,
      count: request.count,
      text: `Delete up to <b>${request.count}</b> filters from the selected group? `
        + 'Only this snapshot is eligible. Confirmation expires in 2 minutes.',
      markup: {
        inline_keyboard: [[
          {
            text: 'Delete saved filters',
            callback_data: `filterclear:${request.token}`,
            style: 'danger',
          },
          {
            text: 'Cancel',
            callback_data: `filtercancel:${request.token}`,
            style: 'primary',
          },
        ]],
      },
    };
  }
  const keyword = ctx.args.trim().split(/\s+/)[0]?.toLowerCase();
  if (ctx.canonical === 'unfilter' || ctx.canonical === 'delfilter' || ctx.canonical === 'stopfilter') {
    if (!keyword) return usage(ctx.canonical, `${ctx.canonical} <keyword>`);
    return removeFilter(ctx.db, ctx.chatId, keyword);
  }
  if (!keyword) return usage('filter', 'filter <keyword> <content>');
  const content = ctx.args.trim().slice(keyword.length).trim();
  if (content) {
    return saveFilter(ctx.db, ctx.chatId, keyword, content, ctx.message?.message_id ?? null);
  }
  // No explicit text: a replied-to message is captured as a real copy source.
  const reply = ctx.message?.reply_to_message;
  if (!reply) {
    return {
      ok: false,
      action: 'filter',
      error: 'usage',
      text: '/filter &lt;keyword&gt; (reply to a message) or /filter &lt;keyword&gt; &lt;text&gt;',
    };
  }
  const captured = captureFilterCopy(reply, ctx.chatId);
  if (!captured.ok) {
    return { ok: false, action: 'filter', error: 'capture_failed', text: escapeHtmlText(captured.error) };
  }
  return saveFilter(ctx.db, ctx.chatId, keyword, captured.stored, reply.message_id ?? null);
}

export async function handleNoteFamily(ctx) {
  if (ctx.canonical === 'notes') {
    const rows = await listNotes(ctx.db, ctx.chatId);
    return { ok: true, action: 'notes', notes: rows.map((r) => r.name) };
  }
  const name = ctx.args.trim().split(/\s+/)[0]?.toLowerCase();
  if (ctx.canonical === 'note_get') {
    if (!name) return usage('get', 'get or #name');
    const note = await getNote(ctx.db, ctx.chatId, name);
    return note ? { ok: true, action: 'get', note } : { ok: false, action: 'get', error: 'not_found' };
  }
  if (ctx.canonical === 'note_clear') {
    if (!name) return usage('clear', 'clear <name>');
    return deleteNote(ctx.db, ctx.chatId, name);
  }
  // save / note
  if (!name) return usage(ctx.canonical, `${ctx.canonical} <name>`);
  const content = ctx.message?.reply_to_message?.text || ctx.args.trim().slice(name.length).trim();
  return saveNote(ctx.db, ctx.chatId, name, content);
}

export async function handleLogFamily(ctx) {
  if (ctx.canonical === 'setlog') {
    // `/setlog <channel_id>`: verify reachability, persist, and announce there —
    // exactly `manage/mod.rs:setlog`.
    const target = ctx.args.trim();
    const parsedId = Number.parseInt(target, 10);
    if (!target || !Number.isFinite(parsedId) || parsedId === 0) {
      return { ok: false, action: 'setlog', error: 'usage' };
    }
    let chat = null;
    try {
      chat = await ctx.api?.getChat?.({ chat_id: parsedId });
    } catch (error) {
      return { ok: false, action: 'setlog', error: 'unreachable', detail: String(error?.message || error) };
    }
    await setSetting(ctx, 'log_channel', String(parsedId));
    if (ctx.api?.sendMessage) {
      try {
        await ctx.api.sendMessage({
          chat_id: parsedId,
          text: t('manage_modlog_set_announce', ctx.lang || 'en', [ctx.chatId]),
          parse_mode: 'HTML',
        });
      } catch {
        /* announcement failure must not undo a saved setting */
      }
    }
    return {
      ok: true,
      action: 'setlog',
      key: 'log_channel',
      value: String(parsedId),
      title: chat?.title ?? null,
    };
  }
  if (ctx.canonical === 'unsetlog') {
    await setSetting(ctx, 'log_channel', '');
    return { ok: true, action: 'unsetlog', cleared: true };
  }
  if (ctx.canonical === 'logger') {
    // `/logger on|off` is a GLOBAL toggle stored at chat 0 (`setting_bool(0,
    // "logger")`). No argument is the status readout (`toggle_arg` → None).
    const arg = ctx.args.trim().toLowerCase();
    const truthy = ['on', 'enable', 'enabled', 'true', 'yes', '1'];
    const falsy = ['off', 'disable', 'disabled', 'false', 'no', '0'];
    if (arg === '') {
      const row = ctx.db?.get
        ? await ctx.db.get("SELECT value FROM chat_settings WHERE chat_id = 0 AND key = 'logger'")
        : null;
      const enabled = ['1', 'true', 'on'].includes(String(row?.value ?? ''));
      return { ok: true, action: 'logger', state: 'status', enabled };
    }
    if (!truthy.includes(arg) && !falsy.includes(arg)) {
      return { ok: false, action: 'logger', error: 'usage' };
    }
    const next = truthy.includes(arg);
    await setChatSetting(ctx.db, 0, 'logger', next ? '1' : '0');
    if (next && ctx.api?.sendMessage) {
      // `activity_logger::emit(Enabled)` → LOGGER_ID, unless this chat *is* the
      // log channel (`should_emit`).
      const destination = Number(ctx.logChatId ?? ctx.loggerId ?? 0) || 0;
      if (shouldEmit(destination, true, ctx.chatId)) {
        try {
          await ctx.api.sendMessage({
            chat_id: destination,
            text: activityEventCard({ type: 'Enabled' }),
            parse_mode: 'HTML',
          });
        } catch {
          /* best-effort test delivery, mirrors upstream */
        }
      }
    }
    return {
      ok: true,
      action: 'logger',
      state: 'set',
      enabled: next,
      destination: Number(ctx.logChatId ?? 0) || 0,
    };
  }
  const channel = await getSetting(ctx, 'log_channel');
  return { ok: true, action: ctx.canonical, log_channel: channel };
}

/**
 * `/disable [cmd]`, `/enable [cmd]`, `/disabled` — `tools/mod.rs:871`. Moderators
 * only, and the bookkeeping commands can never be disabled themselves.
 */
/**
 * `manage::handle_mode` — no argument shows the current mode, a listed value is
 * saved, anything else answers `manage_usage_mode`.
 */
async function handleModeSetting(ctx, key, label, allowed, fallback = 'delete') {
  const current = (await getSetting(ctx, key)) ?? fallback;
  const raw = ctx.args.trim().toLowerCase();
  if (!raw) {
    return { ok: true, action: ctx.canonical, state: 'status', mode: current, label, allowed };
  }
  if (!allowed.includes(raw)) {
    return { ok: false, action: ctx.canonical, error: 'usage', mode_label: label, allowed };
  }
  await setSetting(ctx, key, raw);
  return { ok: true, action: ctx.canonical, state: 'set', mode: raw, label, allowed };
}

export async function handleDisableCommands(ctx) {
  if (ctx.canonical === 'disabled') {
    const rows = ctx.db?.all
      ? await ctx.db.all('SELECT command FROM disabled_commands WHERE chat_id = ? ORDER BY command ASC', [ctx.chatId])
      : [];
    return { ok: true, action: 'disabled', commands: rows.map((r) => r.command) };
  }
  if (!ctx.isAdmin && !ctx.isSudo) {
    return { ok: false, action: ctx.canonical, text: tr('disable_admin_only', ctx.lang || 'en') };
  }
  const name = ctx.args.trim().replace(/^\//, '').toLowerCase();
  if (!name || !/^[a-z0-9_]+$/.test(name)) {
    return { ok: false, action: ctx.canonical, error: 'usage', usage_key: 'disable_usage' };
  }
  if (['disable', 'enable', 'disabled', 'help', 'start'].includes(name)) {
    return { ok: false, action: ctx.canonical, text: tr('disable_locked', ctx.lang || 'en') };
  }
  const existing = ctx.db?.get
    ? await ctx.db.get('SELECT command FROM disabled_commands WHERE chat_id = ? AND command = ?', [ctx.chatId, name])
    : null;
  if (ctx.canonical === 'enable') {
    if (!existing) {
      return { ok: true, action: 'enable', command: name, changed: false };
    }
    await ctx.db.run('DELETE FROM disabled_commands WHERE chat_id = ? AND command = ?', [ctx.chatId, name]);
    return { ok: true, action: 'enable', command: name, changed: true };
  }
  if (existing) return { ok: true, action: 'disable', command: name, changed: false };
  await ctx.db?.run?.(
    `INSERT INTO disabled_commands (chat_id, command, disabled_by, created_at)
     VALUES (?, ?, ?, ?) ON CONFLICT(chat_id, command) DO NOTHING`,
    [ctx.chatId, name, ctx.userId, Date.now()],
  );
  return { ok: true, action: 'disable', command: name, changed: true };
}

export async function handleTag(ctx) {
  if (ctx.canonical === 'tagstatus' || ctx.canonical === 'settag') {
    const value = ctx.args.trim() || null;
    if (ctx.canonical === 'settag') {
      await setSetting(ctx, 'tag_line', value || '');
      return { ok: true, action: 'settag', tag: value };
    }
    const tag = await getSetting(ctx, 'tag_line', '');
    return { ok: true, action: 'tagstatus', tag };
  }
  if (ctx.canonical === 'canceltag') {
    await setSetting(ctx, 'tag_running', '0');
    return { ok: true, action: 'canceltag', cancelled: true };
  }
  if (ctx.canonical === 'tagoff') {
    await setSetting(ctx, 'tag_line', '');
    return { ok: true, action: 'tagoff', cleared: true };
  }
  const adminsOnly = ctx.canonical === 'admintag';
  await setSetting(ctx, 'tag_running', '1');
  const tag = await getSetting(ctx, 'tag_line', '');
  return {
    ok: true,
    action: ctx.canonical,
    mention: true,
    admins_only: adminsOnly,
    note: ctx.args.trim() || null,
    tag_line: tag || null,
    max_users: 50,
  };
}

export const SETTINGS_COMMANDS = Object.freeze({
  welcome: handleGreeting,
  setwelcome: handleGreeting,
  resetwelcome: handleGreeting,
  cleanwelcome: handleGreeting,
  goodbye: handleGreeting,
  setgoodbye: handleGreeting,
  resetgoodbye: handleGreeting,
  cleangoodbye: handleGreeting,
  cleanservice: handleGreeting,
  welcomemute: handleGreeting,
  rules: handleRules,
  setrules: handleRules,
  clearrules: handleRules,
  flood: handleFlood,
  setflood: handleFlood,
  setfloodtimer: handleFlood,
  floodmode: handleFlood,
  clearflood: handleFlood,
  lock: handleLockFamily,
  unlock: handleLockFamily,
  locks: handleLockFamily,
  locktypes: handleLockFamily,
  lockdown: handleLockFamily,
  blacklist: handleBlacklistWords,
  addblacklist: handleBlacklistWords,
  unblacklist: handleBlacklistWords,
  blacklistmode: handleBlacklistWords,
  blsticker: handleStickerBlacklist,
  addblsticker: handleStickerBlacklist,
  rmblsticker: handleStickerBlacklist,
  unblsticker: handleStickerBlacklist,
  blstickermode: handleStickerBlacklist,
  approve: handleApprovals,
  unapprove: handleApprovals,
  unapproveall: handleApprovals,
  approval: handleApprovals,
  approved: handleApprovals,
  auth: handleAuth,
  unauth: handleAuth,
  authusers: handleAuth,
  antiedit: handleToggle,
  nightmode: handleToggle,
  rmnight: handleToggle,
  autodemote: handleToggle,
  setautodemote: handleToggle,
  msgdelete: handleToggle,
  msgstatus: handleToggle,
  mediadelete: handleToggle,
  mediastatus: handleToggle,
  cleanblue: handleToggle,
  ignoreblue: handleToggle,
  unignoreblue: handleToggle,
  nsfw: handleToggle,
  biofree: handleFreeUser,
  biounfree: handleFreeUser,
  nsfwfree: handleFreeUser,
  nsfwunfree: handleFreeUser,
  raid: handleRaid,
  joinrequest: handleToggle,
  nsfwlist: handleFreeList,
  biofreelist: handleFreeList,
  listblue: handleListSimple,
  setmsgdelay: handleDelays,
  setmediadelay: handleDelays,
  title: handleTitle,
  setgtitle: handleTitle,
  setdescription: handleTitle,
  setgpic: handleGroupPhoto,
  delgpic: handleGroupPhoto,
  filter: handleFilterFamily,
  filters: handleFilterFamily,
  delfilter: handleFilterFamily,
  unfilter: handleFilterFamily,
  unfilterall: handleFilterFamily,
  stopfilter: handleFilterFamily,
  notes: handleNoteFamily,
  note_get: handleNoteFamily,
  note_clear: handleNoteFamily,
  save: handleNoteFamily,
  saved: handleNoteFamily,
  export: handleNoteFamily,
  import: handleNoteFamily,
  setlog: handleLogFamily,
  unsetlog: handleLogFamily,
  logchannel: handleLogFamily,
  logger: handleLogFamily,
  disable: handleDisableCommands,
  enable: handleDisableCommands,
  disabled: handleDisableCommands,
  tagall: handleTag,
  mentionall: handleTag,
  admintag: handleTag,
  canceltag: handleTag,
  tagoff: handleTag,
  tagstatus: handleTag,
  settag: handleTag,
});
