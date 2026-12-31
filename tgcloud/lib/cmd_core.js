/**
 * Core utility commands — mirrors `src/plugins/tools/mod.rs`,
 * `src/plugins/manage/mod.rs` informational commands and assistant controls.
 */

import { usage, displayName, escapeHtmlText } from './cmd_helpers.js';

export async function handleId(ctx) {
  const reply = ctx.message?.reply_to_message?.from;
  return {
    ok: true,
    action: 'id',
    chat_id: ctx.chatId,
    user_id: reply?.id ?? ctx.userId,
    message_id: ctx.message?.message_id ?? null,
    reply_used: Boolean(reply),
  };
}

export async function handleInfo(ctx) {
  const target = ctx.message?.reply_to_message?.from || ctx.message?.from;
  return {
    ok: true,
    action: 'info',
    chat_id: ctx.chatId,
    user: {
      user_id: target?.id ?? null,
      name: displayName(target),
      username: target?.username ?? null,
      is_bot: Boolean(target?.is_bot),
    },
  };
}

export async function handleAdmins(ctx) {
  const chatAdmins = ctx.api?.getChatAdministrators
    ? await ctx.api.getChatAdministrators({ chat_id: ctx.chatId })
    : [];
  const list = (chatAdmins || []).filter((member) => {
    if (ctx.canonical === 'bots') return member.user?.is_bot;
    if (ctx.canonical === 'staff') return !member.user?.is_bot && member.status !== 'creator';
    return true;
  });
  return {
    ok: true,
    action: ctx.canonical,
    admins: list.map((m) => ({
      user_id: m.user?.id,
      name: displayName(m.user),
      status: m.status,
    })),
  };
}

export async function handlePinned(ctx) {
  const chat = ctx.api?.getChat ? await ctx.api.getChat({ chat_id: ctx.chatId }) : null;
  return { ok: true, action: 'pinned', pinned_message: chat?.pinned_message ?? null };
}

export async function handleInvitelink(ctx) {
  const link = ctx.api?.exportChatInviteLink
    ? await ctx.api.exportChatInviteLink({ chat_id: ctx.chatId })
    : null;
  return { ok: Boolean(link), action: 'invitelink', invite_link: link };
}

export async function handleKickme(ctx) {
  if (ctx.api?.banChatMember) {
    await ctx.api.banChatMember({ chat_id: ctx.chatId, user_id: ctx.userId });
    await ctx.api.unbanChatMember?.({ chat_id: ctx.chatId, user_id: ctx.userId, only_if_banned: true });
  }
  return { ok: true, action: 'kickme', user_id: ctx.userId };
}

export async function handleReport(ctx) {
  if (ctx.canonical === 'reports') {
    // `manage::handle_toggle(..., "reports", ...)`: no argument is a status read.
    const raw = ctx.args.trim().toLowerCase();
    const requested = ['on', 'enable', 'enabled', 'true', 'yes', '1'].includes(raw)
      ? true
      : ['off', 'disable', 'disabled', 'false', 'no', '0'].includes(raw) ? false : null;
    if (requested === null) {
      const row = ctx.db?.get
        ? await ctx.db.get('SELECT value FROM chat_settings WHERE chat_id = ? AND key = ?', [ctx.chatId, 'reports_enabled'])
        : null;
      return {
        ok: true,
        action: 'reports',
        state: 'status',
        enabled: (row?.value ?? '1') === '1',
        report_chat: Number(row?.value_chat ?? ctx.chatId) || ctx.chatId,
      };
    }
    await ctx.db?.run?.(
      `INSERT INTO chat_settings (chat_id, key, value, updated_at) VALUES (?, 'reports_enabled', ?, ?)
       ON CONFLICT(chat_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      [ctx.chatId, requested ? '1' : '0', Date.now()],
    );
    return { ok: true, action: 'reports', state: 'set', enabled: requested };
  }
  const admins = ctx.api?.getChatAdministrators
    ? await ctx.api.getChatAdministrators({ chat_id: ctx.chatId })
    : [];
  const mentions = (admins || [])
    .filter((m) => !m.user?.is_bot)
    .slice(0, 10)
    .map((m) => `<a href="tg://user?id=${m.user.id}">${escapeHtmlText(displayName(m.user))}</a>`)
    .join(' ');
  return {
    ok: true,
    action: 'report',
    reason: ctx.args?.trim() || null,
    notified: admins.length,
    mentions,
  };
}

export async function handleConnect(ctx) {
  if (ctx.canonical === 'connection') {
    const rows = ctx.db?.all
      ? await ctx.db.all('SELECT chat_id FROM connected_chats WHERE user_id = ?', [ctx.userId])
      : [];
    return { ok: true, action: 'connection', connected: rows.map((r) => Number(r.chat_id)) };
  }
  if (ctx.canonical === 'disconnect') {
    await ctx.db?.run?.('DELETE FROM connected_chats WHERE user_id = ?', [ctx.userId]);
    return { ok: true, action: 'disconnect', disconnected: true };
  }
  const chatId = Number(ctx.args.trim().split(/\s+/)[0]);
  if (!Number.isFinite(chatId) || chatId === 0) return usage('connect', 'connect <chat id>');
  await ctx.db?.run?.(
    `INSERT INTO connected_chats (user_id, chat_id, connected_at) VALUES (?, ?, ?)
     ON CONFLICT(user_id, chat_id) DO UPDATE SET connected_at = excluded.connected_at`,
    [ctx.userId, chatId, Date.now()],
  );
  return { ok: true, action: 'connect', chat_id: chatId, connected: true };
}

export async function handlePrivacy(ctx) {
  return {
    ok: true,
    action: 'privacy',
    text: 'Chisa stores only chat settings, playlists, warns and playback jobs needed to serve your group.',
  };
}

export async function handleBotPerms(ctx) {
  // `manage/mod.rs:2398` — the current membership/permission snapshot as JSON.
  const me = ctx.api?.getMe ? await ctx.api.getMe() : null;
  const member = ctx.api?.getChatMember
    ? await ctx.api.getChatMember({ chat_id: ctx.chatId, user_id: me?.id ?? 0 }).catch(() => null)
    : null;
  if (!member) {
    return { ok: false, action: 'botperms', text: 'Bot permissions could not be fetched.' };
  }
  return {
    ok: true,
    action: 'botperms',
    status: member.status ?? 'unknown',
    bot_id: me?.id ?? null,
    member,
  };
}

export async function handleAdminCache(ctx) {
  const admins = ctx.api?.getChatAdministrators
    ? await ctx.api.getChatAdministrators({ chat_id: ctx.chatId })
    : [];
  return { ok: true, action: 'admincache', refreshed: true, admins: admins.length };
}

export async function handleAbuse(ctx) {
  if (ctx.canonical === 'abusestats') {
    const row = ctx.db?.get
      ? await ctx.db.get('SELECT COUNT(*) AS total FROM chat_warns WHERE chat_id = ?', [ctx.chatId])
      : null;
    return { ok: true, action: 'abusestats', warns: Number(row?.total ?? 0) };
  }
  return { ok: true, action: 'abuse', chat_id: ctx.chatId, limited: true };
}

export const CORE_COMMANDS = Object.freeze({
  id: handleId,
  info: handleInfo,
  admins: handleAdmins,
  staff: handleAdmins,
  bots: handleAdmins,
  pinned: handlePinned,
  invitelink: handleInvitelink,
  kickme: handleKickme,
  report: handleReport,
  reports: handleReport,
  connect: handleConnect,
  disconnect: handleConnect,
  connection: handleConnect,
  privacy: handlePrivacy,
  botperms: handleBotPerms,
  admincache: handleAdminCache,
  abuse: handleAbuse,
  abusestats: handleAbuse,
});
