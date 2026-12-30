/**
 * Owner / sudo layer — mirrors `src/plugins/sudo/mod.rs`, `src/plugins/global_actions.rs`
 * and the assistant_controls plugin, persisted in the Serverless SQLite database.
 */

import { usage, resolveTarget, escapeHtmlText } from './cmd_helpers.js';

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
  if (!target) return usage(ctx.canonical, `${ctx.canonical} (reply to a user)`);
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
  const chatId = Number(ctx.args.trim().split(/\s+/)[0]) || ctx.chatId;
  if (ctx.canonical === 'whitelistchat') {
    await ctx.db?.run?.('DELETE FROM blacklisted_chats WHERE chat_id = ?', [chatId]);
    return { ok: true, action: 'whitelistchat', chat_id: chatId, blacklisted: false };
  }
  await ctx.db?.run?.(
    `INSERT INTO blacklisted_chats (chat_id, reason, added_by, created_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(chat_id) DO UPDATE SET reason = excluded.reason`,
    [chatId, null, ctx.userId, Date.now()],
  );
  return { ok: true, action: 'blacklistchat', chat_id: chatId, blacklisted: true };
}

export async function handleVars(ctx) {
  const [key, ...rest] = ctx.args.trim().split(/\s+/).filter(Boolean);
  if (!key) return usage(ctx.canonical, `${ctx.canonical} <key> [value]`);
  if (ctx.canonical === 'set_var') {
    const value = rest.join(' ');
    if (!value) return usage('set_var', 'set_var <key> <value>');
    await ctx.db?.run?.(
      `INSERT INTO sudo_vars (key, value, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      [key, value, Date.now()],
    );
    return { ok: true, action: 'set_var', key, saved: true };
  }
  if (ctx.canonical === 'del_var') {
    await ctx.db?.run?.('DELETE FROM sudo_vars WHERE key = ?', [key]);
    return { ok: true, action: 'del_var', key, deleted: true };
  }
  const row = ctx.db?.get ? await ctx.db.get('SELECT value FROM sudo_vars WHERE key = ?', [key]) : null;
  return { ok: true, action: 'get_var', key, value: row?.value ?? null };
}

export async function handleGlobalPolicies(ctx) {
  const { canonical, args } = ctx;
  if (canonical === 'globalstatus' || canonical === 'globalactions') {
    const bans = await allUsers(ctx, 'global_bans');
    const mutes = await allUsers(ctx, 'global_mutes');
    return { ok: true, action: canonical, gbanned: bans, gmuted: mutes };
  }
  const table = canonical === 'gmute' || canonical === 'ungmute' || canonical === 'gmuted'
    ? 'global_mutes'
    : 'global_bans';
  if (canonical === 'gbanned' || canonical === 'gmuted') {
    return { ok: true, action: canonical, users: await allUsers(ctx, table) };
  }
  if (canonical === 'ungmuteall' || canonical === 'ungbanall') {
    await ctx.db?.run?.(`DELETE FROM ${table}`);
    return { ok: true, action: canonical, cleared: true };
  }
  const target = resolveTarget(ctx.message, args, ctx.usernameLookup);
  if (!target) return usage(canonical, `${canonical} (reply to a user)`);
  const isRemoval = canonical === 'ungban' || canonical === 'ungmute';
  if (isRemoval) {
    await ctx.db?.run?.(`DELETE FROM ${table} WHERE user_id = ?`, [target.userId]);
    return { ok: true, action: canonical, user_id: target.userId, removed: true };
  }
  await ctx.db?.run?.(
    `INSERT INTO ${table} (user_id, reason, added_by, created_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET reason = excluded.reason`,
    [target.userId, null, ctx.userId, Date.now()],
  );
  return { ok: true, action: canonical, user_id: target.userId, applied: true };
}

export async function handleBlockUsers(ctx) {
  if (ctx.canonical === 'blockedusers') {
    return { ok: true, action: 'blockedusers', users: await allUsers(ctx, 'blocked_users') };
  }
  const target = resolveTarget(ctx.message, ctx.args, ctx.usernameLookup);
  if (!target) return usage(ctx.canonical, `${ctx.canonical} (reply to a user)`);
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

export async function handleBroadcast(ctx) {
  const text = ctx.message?.reply_to_message?.text || ctx.args.trim();
  if (!text) return usage('broadcast', 'broadcast <text> (or reply to a message)');
  const rows = ctx.db?.all ? await ctx.db.all('SELECT chat_id FROM chats ORDER BY chat_id ASC') : [];
  const delivered = [];
  const failed = [];
  for (const row of rows.slice(0, 25)) {
    try {
      await ctx.api?.sendMessage?.({ chat_id: row.chat_id, text, parse_mode: 'HTML' });
      delivered.push(Number(row.chat_id));
    } catch {
      failed.push(Number(row.chat_id));
    }
  }
  return { ok: true, action: 'broadcast', delivered, failed, truncated: rows.length > 25 };
}

export async function handleRuntimeAdmin(ctx) {
  // Commands that need the persistent Rust voice runtime rather than an isolate.
  const map = {
    reboot: 'runtime.reboot',
    restart: 'runtime.restart',
    update: 'runtime.update',
    get_log: 'runtime.logs',
    usage: 'runtime.usage',
    speedtest: 'runtime.speedtest',
    autoend: 'runtime.autoend',
    activevc: 'runtime.active_voice',
    activevideo: 'runtime.active_video',
    ac: 'runtime.active_calls',
    assistant: 'runtime.assistant',
    assistants: 'runtime.assistants',
    assistantcheck: 'runtime.assistant_check',
    assistanthelp: 'runtime.assistant_help',
  };
  return { ok: true, action: ctx.canonical, delegated: map[ctx.canonical], layer: 'runtime' };
}

export const SUDO_COMMANDS = Object.freeze({
  addsudo: handleSudoUsers,
  delsudo: handleSudoUsers,
  sudolist: handleSudoUsers,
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
  block: handleBlockUsers,
  unblock: handleBlockUsers,
  blockedusers: handleBlockUsers,
  authorize: handleAuthorizedChats,
  unauthorize: handleAuthorizedChats,
  authorized: handleAuthorizedChats,
  maintenance: handleMaintenance,
  broadcast: handleBroadcast,
  reboot: handleRuntimeAdmin,
  restart: handleRuntimeAdmin,
  update: handleRuntimeAdmin,
  get_log: handleRuntimeAdmin,
  usage: handleRuntimeAdmin,
  speedtest: handleRuntimeAdmin,
  autoend: handleRuntimeAdmin,
  activevc: handleRuntimeAdmin,
  activevideo: handleRuntimeAdmin,
  ac: handleRuntimeAdmin,
  assistant: handleRuntimeAdmin,
  assistants: handleRuntimeAdmin,
  assistantcheck: handleRuntimeAdmin,
  assistanthelp: handleRuntimeAdmin,
});
