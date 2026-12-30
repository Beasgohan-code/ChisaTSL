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
  saveFilter, removeFilter, listFilters,
  saveNote, getNote, listNotes, deleteNote,
  captureFilterCopy, requestFilterClear,
} from './content.js';
import { t } from './i18n.js';
import { activityEventCard, shouldEmit } from './logger.js';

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

export async function handleFlood(ctx) {
  switch (ctx.canonical) {
    case 'setflood': {
      const value = Number(ctx.args.trim());
      if (!Number.isFinite(value) || value < 1 || value > 20) return usage('setflood', 'setflood <1-20>');
      return setSetting(ctx, 'flood_limit', String(value));
    }
    case 'setfloodtimer': {
      const [count, seconds] = ctx.args.trim().split(/\s+/);
      const n = Number(count);
      const s = Number(seconds);
      if (!Number.isFinite(n) || !Number.isFinite(s)) return usage('setfloodtimer', 'setfloodtimer <count> <seconds>');
      await setSetting(ctx, 'flood_timer_count', String(n));
      await setSetting(ctx, 'flood_timer_seconds', String(s));
      return { ok: true, action: 'setfloodtimer', count: n, seconds: s };
    }
    case 'floodmode': {
      const mode = ctx.args.trim().toLowerCase();
      if (!['ban', 'kick', 'mute', 'tban', 'tmute'].includes(mode)) {
        return usage('floodmode', 'floodmode <ban|kick|mute|tban|tmute>');
      }
      return setSetting(ctx, 'flood_mode', mode);
    }
    case 'clearflood':
      await setSetting(ctx, 'flood_count', '0');
      return { ok: true, action: 'clearflood', cleared: true };
    default: {
      const enabled = await getSetting(ctx, 'flood_enabled', '0');
      const limit = await getSetting(ctx, 'flood_limit', '5');
      return { ok: true, action: 'flood', enabled: enabled === '1', limit: Number(limit) };
    }
  }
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
  const { valid, unknown } = parseLockTypes(ctx.args);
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
  if (!word) {
    if (ctx.canonical === 'blacklistmode') {
      const mode = ctx.args.trim().toLowerCase() || 'delete';
      await setSetting(ctx, 'blacklist_mode', mode);
      return { ok: true, action: 'blacklistmode', mode };
    }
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
    const mode = ctx.args.trim().toLowerCase() || 'delete';
    await setSetting(ctx, 'blsticker_mode', mode);
    return { ok: true, action: 'blstickermode', mode };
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
  nsfwfree: 'nsfw_free',
  nsfwunfree: 'nsfw_free',
  biofree: 'bio_free',
  biounfree: 'bio_free',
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

export async function handleListSimple(ctx) {
  const map = {
    nsfwlist: ['nsfw_free', 'free chats'],
    biofreelist: ['bio_free', 'bio-free chats'],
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
  // setgpic / delgpic need multipart photo uploads — routed to the media worker.
  return { ok: false, action: ctx.canonical, error: 'media_worker_required' };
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
    // "logger")`), and the only argument-less answer upstream gives is the
    // usage line — there is no status readout.
    const arg = ctx.args.trim().toLowerCase();
    const truthy = ['on', 'enable', 'enabled', 'true', 'yes', '1'];
    const falsy = ['off', 'disable', 'disabled', 'false', 'no', '0'];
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
    return { ok: true, action: 'logger', enabled: next, destination: Number(ctx.logChatId ?? 0) || 0 };
  }
  const channel = await getSetting(ctx, 'log_channel');
  return { ok: true, action: ctx.canonical, log_channel: channel };
}

export async function handleDisableCommands(ctx) {
  if (ctx.canonical === 'disabled') {
    const rows = ctx.db?.all
      ? await ctx.db.all('SELECT command FROM disabled_commands WHERE chat_id = ? ORDER BY command ASC', [ctx.chatId])
      : [];
    return { ok: true, action: 'disabled', commands: rows.map((r) => r.command) };
  }
  const name = ctx.args.trim().toLowerCase();
  if (!name) return usage(ctx.canonical, `${ctx.canonical} <command>`);
  if (ctx.canonical === 'enable') {
    await ctx.db?.run?.('DELETE FROM disabled_commands WHERE chat_id = ? AND command = ?', [ctx.chatId, name]);
    return { ok: true, action: 'enable', command: name };
  }
  await ctx.db?.run?.(
    `INSERT INTO disabled_commands (chat_id, command, disabled_by, created_at)
     VALUES (?, ?, ?, ?) ON CONFLICT(chat_id, command) DO NOTHING`,
    [ctx.chatId, name, ctx.userId, Date.now()],
  );
  return { ok: true, action: 'disable', command: name };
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
  nsfwfree: handleToggle,
  nsfwunfree: handleToggle,
  biofree: handleToggle,
  biounfree: handleToggle,
  raid: handleRaid,
  joinrequest: handleToggle,
  nsfwlist: handleListSimple,
  biofreelist: handleListSimple,
  listblue: handleListSimple,
  setmsgdelay: handleDelays,
  setmediadelay: handleDelays,
  title: handleTitle,
  setgtitle: handleTitle,
  setdescription: handleTitle,
  setgpic: handleTitle,
  delgpic: handleTitle,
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
