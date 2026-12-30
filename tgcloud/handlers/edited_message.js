/**
 * Telegram Serverless update handler: `handlers/edited_message.js`
 *
 * Exact port of `handle_edited_message` (`src/core/bot/mod.rs:1375`):
 *  1. groups/supergroups only,
 *  2. `global_actions::enforce_message` — a globally banned or muted sender's
 *     edit is deleted (bans also run the global ban change),
 *  3. `guardian::on_edit` — schedule the Guardian *edit* timer,
 *  4. `/antiedit` — delete the edited message unless the sender is a bot, the
 *     owner/sudo, approved in this chat, the chat itself, or an admin.
 */
import { enqueueGuardianJob, getGuardianSettings, guardianPermitted } from '../lib/moderation.js';

async function getSetting(db, chatId, key, fallback = null) {
  if (!db?.get) return fallback;
  const row = await db.get(
    'SELECT value FROM chat_settings WHERE chat_id = ? AND key = ?',
    [chatId, key],
  );
  return row ? row.value : fallback;
}

async function isSudo(db, userId) {
  if (!db?.get) return false;
  return Boolean(await db.get('SELECT user_id FROM sudo_users WHERE user_id = ?', [userId]));
}

async function isApproved(db, chatId, userId) {
  if (!db?.get) return false;
  return Boolean(await db.get(
    'SELECT user_id FROM approved_users WHERE chat_id = ? AND user_id = ?',
    [chatId, userId],
  ));
}

async function globalPolicy(db, table, userId) {
  if (!db?.get) return false;
  return Boolean(await db.get(`SELECT user_id FROM ${table} WHERE user_id = ?`, [userId]));
}

async function isAdmin(api, chatId, userId) {
  if (!api?.getChatMember) return false;
  try {
    const member = await api.getChatMember({ chat_id: chatId, user_id: userId });
    return member?.status === 'creator' || member?.status === 'administrator';
  } catch {
    return false;
  }
}

/** `schedule(msg, edited=true)` — only the Guardian edit timer applies here. */
async function scheduleEditDeletion(db, chatId, messageId, senderId, now = Date.now()) {
  const config = await getGuardianSettings(db, chatId);
  if (!config?.enabled) return null;
  if (Number(config.edit_delay_sec) <= 0) return null;
  if (await guardianPermitted(db, chatId, senderId, now)) return null;
  return enqueueGuardianJob(db, {
    chatId,
    messageId,
    kind: 'edit',
    delaySec: Number(config.edit_delay_sec),
    revision: config.revision,
    now,
  });
}

export default async function handleEditedMessage(update, ctx = {}) {
  const message = update?.edited_message ?? update?.message ?? update;
  const chat = message?.chat;
  const chatId = chat?.id;
  if (!chat?.type || !['group', 'supergroup'].includes(chat.type)) {
    return { ok: true, ignored: true, reason: 'not_group' };
  }
  const api = ctx.api;
  const db = ctx.db;
  const sender = message.from;
  if (!sender?.id) return { ok: true, ignored: true, reason: 'no_sender', chat_id: chatId };
  if (sender.is_bot) return { ok: true, ignored: true, reason: 'bot_sender', chat_id: chatId };

  const sudo = await isSudo(db, sender.id);

  // 1. Global actions: bans and global mutes delete the edit outright.
  if (!sudo) {
    const banned = await globalPolicy(db, 'global_bans', sender.id);
    const muted = await globalPolicy(db, 'global_mutes', sender.id);
    if (banned || muted) {
      try {
        await api?.deleteMessage?.({ chat_id: chatId, message_id: message.message_id });
      } catch {
        return { ok: false, action: 'global_blocked', chat_id: chatId, user_id: sender.id, deleted: false };
      }
      return {
        ok: true,
        action: 'global_blocked',
        reason: banned ? 'gban' : 'gmute',
        chat_id: chatId,
        user_id: sender.id,
        deleted: true,
      };
    }
  }

  // 2. Guardian edit timer (best effort — failures never delete anything).
  let guardianJob = null;
  try {
    guardianJob = await scheduleEditDeletion(db, chatId, message.message_id, sender.id);
  } catch {
    guardianJob = null;
  }

  // 3. `/antiedit` — off by default, exactly like `setting_bool(antiedit, false)`.
  const antiedit = (await getSetting(db, chatId, 'antiedit', '0')) === '1';
  if (!antiedit) {
    return {
      ok: true,
      action: 'guardian_scheduled',
      chat_id: chatId,
      guardian_job: guardianJob,
      antiedit: false,
    };
  }
  if (sudo || sender.id === chatId) {
    return { ok: true, action: 'exempt', reason: 'sudo', chat_id: chatId, guardian_job: guardianJob };
  }
  if (await isApproved(db, chatId, sender.id)) {
    return { ok: true, action: 'exempt', reason: 'approved', chat_id: chatId, guardian_job: guardianJob };
  }
  if (await isAdmin(api, chatId, sender.id)) {
    return { ok: true, action: 'exempt', reason: 'admin', chat_id: chatId, guardian_job: guardianJob };
  }
  try {
    await api?.deleteMessage?.({ chat_id: chatId, message_id: message.message_id });
  } catch {
    return { ok: false, action: 'antiedit', error: 'delete_unconfirmed', chat_id: chatId, guardian_job: guardianJob };
  }
  return {
    ok: true,
    action: 'antiedit',
    chat_id: chatId,
    user_id: sender.id,
    message_id: message.message_id,
    guardian_job: guardianJob,
    deleted: true,
  };
}
