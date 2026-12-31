/**
 * Admin / moderation commands — 1:1 behaviour with `src/plugins/manage/mod.rs`
 * and `src/plugins/admins/mod.rs`, executed through the Telegram Serverless
 * Bot API binding against SQLite.
 */

import { parseDuration } from './permissions.js';
import {
  resolveTarget,
  isGroupChat,
  displayName,
  usage,
  denied,
  escapeHtmlText,
  formatDuration,
  parseOnOff,
} from './cmd_helpers.js';
import { addWarn, removeLatestWarn, getWarns, resetWarns } from './content.js';
import { setChatSetting } from './moderation.js';

const DEFAULT_WARN_LIMIT = 3;

async function say(ctx, text, extra = {}) {
  if (ctx.api?.sendMessage) {
    await ctx.api.sendMessage({
      chat_id: ctx.chatId,
      text,
      parse_mode: 'HTML',
      ...extra,
    });
  }
  return text;
}

async function warnLimitFor(ctx) {
  const row = ctx.db?.get
    ? await ctx.db.get('SELECT value FROM chat_settings WHERE chat_id = ? AND key = ?', [ctx.chatId, 'warn_limit'])
    : null;
  const parsed = Number(row?.value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_WARN_LIMIT;
}

async function applyWarnPunishment(ctx, target) {
  const limit = await warnLimitFor(ctx);
  const warns = await getWarns(ctx.db, ctx.chatId, target.userId);
  if (warns.length < limit) return { punished: false, count: warns.length, limit };
  if (ctx.api?.restrictChatMember) {
    const until = Math.floor(Date.now() / 1000) + 24 * 3600;
    await ctx.api.restrictChatMember({
      chat_id: ctx.chatId,
      user_id: target.userId,
      permissions: { can_send_messages: false },
      until_date: until,
    });
  }
  await resetWarns(ctx.db, ctx.chatId, target.userId);
  return { punished: true, count: warns.length, limit };
}

const BAN_COMMANDS = new Set(['ban', 'sban', 'tban', 'rban', 'runban', 'kick', 'rkick']);

function banDuration(cmd, args) {
  if (cmd === 'sban' || cmd === 'kick' || cmd === 'rkick') return null;
  const token = (args || '').trim().split(/\s+/)[1];
  if (!token) return null;
  return parseDuration(token, { minSec: 30, maxSec: 366 * 86400 });
}

export async function handleBanFamily(ctx) {
  const { canonical, args } = ctx;
  const target = resolveTarget(ctx.message, args, ctx.usernameLookup);
  if (!target) return usage(canonical, `${canonical} <user> [duration] [reason]`);
  const seconds = banDuration(canonical, args);
  const until = seconds ? Math.floor(Date.now() / 1000) + seconds : 0;

  if (canonical === 'unban') {
    if (ctx.api?.unbanChatMember) {
      await ctx.api.unbanChatMember({ chat_id: ctx.chatId, user_id: target.userId, only_if_banned: true });
    }
    return { ok: true, action: 'unban', user_id: target.userId, banned: false };
  }
  if (canonical === 'kick' || canonical === 'rkick') {
    if (ctx.api?.banChatMember) {
      await ctx.api.banChatMember({ chat_id: ctx.chatId, user_id: target.userId });
      await ctx.api.unbanChatMember?.({ chat_id: ctx.chatId, user_id: target.userId, only_if_banned: true });
    }
    return { ok: true, action: canonical, user_id: target.userId, banned: false, kicked: true };
  }
  if (ctx.api?.banChatMember) {
    await ctx.api.banChatMember({
      chat_id: ctx.chatId,
      user_id: target.userId,
      ...(until ? { until_date: until } : {}),
    });
  }
  return {
    ok: true,
    action: canonical,
    user_id: target.userId,
    banned: true,
    duration_sec: seconds,
  };
}

export async function handleMuteFamily(ctx) {
  const { canonical, args } = ctx;
  const target = resolveTarget(ctx.message, args, ctx.usernameLookup);
  if (!target) return usage(canonical, `${canonical} <user> [duration]`);
  const isUnmute = canonical === 'unmute';
  let seconds = null;
  if (!isUnmute) {
    const token = (args || '').trim().split(/\s+/).slice(1).find((t) => /^\d+[smhdw]$/.test(t));
    seconds = token ? parseDuration(token, { minSec: 60, maxSec: 366 * 86400 }) : null;
  }
  const until = seconds ? Math.floor(Date.now() / 1000) + seconds : 0;
  if (ctx.api?.restrictChatMember) {
    await ctx.api.restrictChatMember({
      chat_id: ctx.chatId,
      user_id: target.userId,
      permissions: { can_send_messages: !isUnmute },
      ...(until ? { until_date: until } : {}),
    });
  }
  return { ok: true, action: canonical, user_id: target.userId, muted: !isUnmute, duration_sec: seconds };
}

export async function handleVoiceChatMute(ctx) {
  const target = resolveTarget(ctx.message, ctx.args, ctx.usernameLookup);
  if (!target) return usage(ctx.canonical, `${ctx.canonical} <user>`);
  const muted = ctx.canonical === 'vcmute';
  if (ctx.api?.restrictChatMember) {
    await ctx.api.restrictChatMember({
      chat_id: ctx.chatId,
      user_id: target.userId,
      permissions: muted
        ? { can_send_messages: true, can_send_audios: false, can_send_voice_notes: false }
        : { can_send_messages: true, can_send_audios: true, can_send_voice_notes: true },
    });
  }
  return { ok: true, action: ctx.canonical, user_id: target.userId, vc_muted: muted };
}

export async function handlePromoteFamily(ctx) {
  const target = resolveTarget(ctx.message, ctx.args, ctx.usernameLookup);
  if (!target) return usage(ctx.canonical, `${ctx.canonical} <user>`);
  const full = ctx.canonical === 'fullpromote';
  if (ctx.api?.promoteChatMember) {
    await ctx.api.promoteChatMember({
      chat_id: ctx.chatId,
      user_id: target.userId,
      can_delete_messages: full,
      can_manage_video_chats: full,
      can_invite_users: full,
      can_restrict_members: full,
      can_pin_messages: full,
      can_change_info: full,
    });
  }
  return { ok: true, action: ctx.canonical, user_id: target.userId, promoted: true, full };
}

export async function handleDemote(ctx) {
  const target = resolveTarget(ctx.message, ctx.args, ctx.usernameLookup);
  if (!target) return usage('demote', 'demote <user>');
  if (ctx.api?.promoteChatMember) {
    await ctx.api.promoteChatMember({
      chat_id: ctx.chatId,
      user_id: target.userId,
      can_delete_messages: false,
      can_manage_video_chats: false,
      can_invite_users: false,
      can_restrict_members: false,
      can_pin_messages: false,
      can_change_info: false,
    });
  }
  return { ok: true, action: 'demote', user_id: target.userId, demoted: true };
}

export async function handlePin(ctx) {
  const replyId = ctx.message?.reply_to_message?.message_id;
  if (!replyId) return usage('pin', 'pin (as a reply)');
  if (ctx.api?.pinChatMessage) {
    await ctx.api.pinChatMessage({ chat_id: ctx.chatId, message_id: replyId, disable_notification: true });
  }
  return { ok: true, action: 'pin', message_id: replyId };
}

export async function handleUnpin(ctx) {
  if (ctx.api?.unpinChatMessage) {
    await ctx.api.unpinChatMessage({ chat_id: ctx.chatId });
  }
  return { ok: true, action: 'unpin' };
}

export async function handlePurge(ctx) {
  const replyId = ctx.message?.reply_to_message?.message_id;
  const currentId = ctx.message?.message_id;
  if (!replyId || !currentId) return usage('purge', 'purge (as a reply)');
  const ids = [];
  for (let id = replyId; id <= currentId; id += 1) ids.push(id);
  const batch = ids.slice(0, 100);
  if (ctx.api?.deleteMessages) {
    await ctx.api.deleteMessages({ chat_id: ctx.chatId, message_ids: batch });
  } else if (ctx.api?.deleteMessage) {
    for (const id of batch) await ctx.api.deleteMessage({ chat_id: ctx.chatId, message_id: id });
  }
  return { ok: true, action: 'purge', deleted: batch.length };
}

export async function handleDel(ctx) {
  const replyId = ctx.message?.reply_to_message?.message_id;
  const currentId = ctx.message?.message_id;
  if (!replyId || !currentId) return usage('del', 'del (as a reply)');
  if (ctx.api?.deleteMessage) {
    await ctx.api.deleteMessage({ chat_id: ctx.chatId, message_id: replyId });
    await ctx.api.deleteMessage({ chat_id: ctx.chatId, message_id: currentId });
  }
  return { ok: true, action: 'del', deleted: 2 };
}

export async function handleWarnFamily(ctx) {
  const { canonical, args } = ctx;
  const target = resolveTarget(ctx.message, args, ctx.usernameLookup);
  if (!target) return usage(canonical, `${canonical} <user> [reason]`);

  if (canonical === 'warn') {
    await addWarn(ctx.db, ctx.chatId, target.userId, ctx.userId, target.reason || null);
    const punishment = await applyWarnPunishment(ctx, target);
    const count = punishment.count;
    const limit = punishment.limit;
    await say(
      ctx,
      `⚠️ ${escapeHtmlText(target.name)} warned (${count}/${limit}).` +
        (punishment.punished ? '\n🚫 Auto-restricted for 24h — warn limit reached.' : ''),
    );
    return { ok: true, action: 'warn', user_id: target.userId, count, limit, punished: punishment.punished };
  }
  if (canonical === 'unwarn') {
    const removed = await removeLatestWarn(ctx.db, ctx.chatId, target.userId);
    return { ok: removed, action: 'unwarn', user_id: target.userId, removed };
  }
  if (canonical === 'warns') {
    const list = await getWarns(ctx.db, ctx.chatId, target.userId);
    return { ok: true, action: 'warns', user_id: target.userId, warns: list };
  }
  // resetwarns
  const removed = await resetWarns(ctx.db, ctx.chatId, target.userId);
  return { ok: true, action: 'resetwarns', user_id: target.userId, removed };
}

export async function handleWarnLimit(ctx) {
  const value = Number((ctx.args || '').trim());
  if (!Number.isFinite(value) || value < 1 || value > 10) {
    return usage('warnlimit', 'warnlimit <1-10>');
  }
  await setChatSetting(ctx.db, ctx.chatId, 'warn_limit', value);
  return { ok: true, action: 'warnlimit', limit: value };
}

export async function handleStrongWarn(ctx) {
  const value = ctx.args.trim().toLowerCase() === 'on';
  await setChatSetting(ctx.db, ctx.chatId, 'strong_warn', value ? '1' : '0');
  return { ok: true, action: 'strongwarn', enabled: value };
}

export async function handleDWarn(ctx) {
  const target = resolveTarget(ctx.message, ctx.args, ctx.usernameLookup);
  const index = Number((ctx.args || '').trim().split(/\s+/)[1]);
  if (!target) return usage('dwarn', 'dwarn (reply) <index>');
  if (!Number.isFinite(index) || index <= 0) return usage('dwarn', 'dwarn (reply) <index>');
  const list = await getWarns(ctx.db, ctx.chatId, target.userId);
  const victim = list[index - 1];
  if (!victim) return { ok: false, action: 'dwarn', error: 'warn_not_found', index };
  await ctx.db?.run?.('DELETE FROM chat_warns WHERE id = ?', [victim.id]);
  return { ok: true, action: 'dwarn', user_id: target.userId, removed_id: victim.id, index };
}

/**
 * `/biolink <on|off>` — `handle_toggle(..., "biolink", ...)` in
 * `src/plugins/manage/mod.rs:1930`: a chat-wide toggle for the bio-link guard,
 * not a per-user URL editor.
 */
export async function handleBioLink(ctx) {
  const value = parseOnOff(ctx.args);
  if (value === null) return usage('biolink', 'biolink <on|off>');
  await setChatSetting(ctx.db, ctx.chatId, 'biolink', value ? '1' : '0');
  return { ok: true, action: 'biolink', enabled: value };
}

const ACTIVE_SESSION_STATUSES = ['playing', 'paused', 'buffering'];

/**
 * `activevoice|activevc|activevideo|activevd|ac` — `admins/mod.rs:460`. The
 * upstream voice manager keeps the live calls in memory; here the control plane
 * derives them from `playback_sessions` (status, queue head, media mode) plus the
 * assistant assignment for the chat.
 */
export async function handleActiveCalls(ctx) {
  const videoOnly = ctx.canonical === 'activevideo' || ctx.canonical === 'ac';
  if (!ctx.db?.all) {
    return { ok: true, action: videoOnly ? 'activevideo' : 'activevc', calls: [], video_only: videoOnly };
  }
  const sessions = await ctx.db.all(
    `SELECT chat_id, status, current_track_json FROM playback_sessions
     WHERE status IN (${ACTIVE_SESSION_STATUSES.map(() => '?').join(', ')})`,
    ACTIVE_SESSION_STATUSES,
  );
  const calls = [];
  for (const session of sessions) {
    const head = await ctx.db.get(
      'SELECT title, media_mode FROM queues WHERE chat_id = ? ORDER BY position ASC LIMIT 1',
      [session.chat_id],
    );
    let trackTitle = head?.title ?? null;
    let mediaMode = head?.media_mode ?? null;
    if (!trackTitle && session.current_track_json) {
      try {
        const parsed = JSON.parse(session.current_track_json);
        trackTitle = parsed?.title ?? null;
        mediaMode = parsed?.media_mode ?? mediaMode;
      } catch {
        /* a corrupt snapshot must not hide the call */
      }
    }
    const isVideo = String(mediaMode ?? 'audio') === 'video';
    if (videoOnly !== isVideo) continue;
    const assignment = await ctx.db.get(
      'SELECT assistant_index FROM assistant_assignments WHERE chat_id = ?',
      [session.chat_id],
    );
    calls.push({
      chat_id: Number(session.chat_id),
      title: String(trackTitle ?? '—'),
      assistant_index: Number(assignment?.assistant_index ?? 0),
      // Upstream renders the enum with `{:?}` — "Playing", "Paused", …
      status: String(session.status ?? '').replace(/^./, (c) => c.toUpperCase()),
      is_video: isVideo,
    });
  }
  calls.sort((a, b) => a.chat_id - b.chat_id);
  return { ok: true, action: videoOnly ? 'activevideo' : 'activevc', calls, video_only: videoOnly };
}

/**
 * `/reboot` — `admins/mod.rs:436`: a **chat-level** reboot for moderators, not a
 * process restart. Clears this chat's queue (and its linked channel's), stops the
 * stream, drops the active Now-Playing panel and answers `admin_rebooted`.
 */
export async function handleReboot(ctx) {
  // Upstream answers `admin_playback_only` — the generic gate is too coarse here.
  if (!ctx.isAdmin && !ctx.isSudo) {
    return { ok: false, action: 'reboot', error: 'admin_playback_only' };
  }
  const targets = [ctx.chatId];
  const linked = await ctx.db?.get?.(
    "SELECT value FROM chat_settings WHERE chat_id = ? AND key = 'linked_channel'",
    [ctx.chatId],
  );
  const linkedId = Number(linked?.value ?? 0);
  if (linkedId && linkedId !== ctx.chatId) targets.push(linkedId);

  for (const target of targets) {
    await ctx.db?.run?.('DELETE FROM queues WHERE chat_id = ?', [target]);
    await ctx.db?.run?.(
      `UPDATE playback_sessions SET status = 'idle', current_track_json = NULL, position_sec = 0, updated_at = ?
       WHERE chat_id = ?`,
      [Date.now(), target],
    );
    await ctx.enqueueJob('runtime.stop', { target_chat_id: target, reason: 'reboot' });
  }
  const name = ctx.message?.from?.first_name || ctx.message?.from?.username || 'User';
  return { ok: true, action: 'reboot', user_name: name, targets };
}

export const ADMIN_COMMANDS = Object.freeze({
  ban: handleBanFamily,
  sban: handleBanFamily,
  tban: handleBanFamily,
  rban: handleBanFamily,
  runban: handleBanFamily,
  unban: handleBanFamily,
  kick: handleBanFamily,
  rkick: handleBanFamily,
  mute: handleMuteFamily,
  tmute: handleMuteFamily,
  tempmute: handleMuteFamily,
  rmute: handleMuteFamily,
  runmute: handleMuteFamily,
  unmute: handleMuteFamily,
  vcmute: handleVoiceChatMute,
  vcunmute: handleVoiceChatMute,
  promote: handlePromoteFamily,
  fullpromote: handlePromoteFamily,
  lowpromote: handlePromoteFamily,
  demote: handleDemote,
  pin: handlePin,
  unpin: handleUnpin,
  purge: handlePurge,
  del: handleDel,
  warn: handleWarnFamily,
  unwarn: handleWarnFamily,
  warns: handleWarnFamily,
  resetwarns: handleWarnFamily,
  warnlimit: handleWarnLimit,
  strongwarn: handleStrongWarn,
  dwarn: handleDWarn,
  biolink: handleBioLink,
  reboot: handleReboot,
  activevc: handleActiveCalls,
  activevideo: handleActiveCalls,
  ac: handleActiveCalls,
});
