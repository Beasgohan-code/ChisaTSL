/**
 * Message enforcement loop — mirrors `src/plugins/global_actions.rs::enforce_message`
 * and the filter / AFK / lock handlers that run before command dispatch.
 */

import { enqueueGuardianJob, getGuardianSettings, guardianPermitted } from './moderation.js';
import { decodeFilterCopy } from './content.js';

const URL_PATTERN = /(https?:\/\/|www\.|t\.me\/|telegram\.me\/)\S+/i;

const LOCK_MEDIA_CHECKS = Object.freeze({
  photo: (m) => Boolean(m.photo),
  video: (m) => Boolean(m.video || m.video_note),
  audio: (m) => Boolean(m.audio),
  voice: (m) => Boolean(m.voice),
  document: (m) => Boolean(m.document),
  sticker: (m) => Boolean(m.sticker),
  gif: (m) => Boolean(m.animation),
  poll: (m) => Boolean(m.poll),
  forward: (m) => Boolean(m.forward_origin || m.forward_from || m.forward_from_chat),
  game: (m) => Boolean(m.game),
});

async function enabledLocks(db, chatId) {
  if (!db?.all) return new Set();
  const rows = await db.all(
    'SELECT lock_type FROM chat_locks WHERE chat_id = ? AND enabled = 1',
    [chatId],
  );
  return new Set(rows.map((r) => r.lock_type));
}

async function isAdminUser(api, chatId, userId) {
  if (!api?.getChatMember) return false;
  try {
    const member = await api.getChatMember({ chat_id: chatId, user_id: userId });
    return member?.status === 'creator' || member?.status === 'administrator';
  } catch {
    return false;
  }
}

async function isSudo(db, userId) {
  if (!db?.get) return false;
  return Boolean(await db.get('SELECT user_id FROM sudo_users WHERE user_id = ?', [userId]));
}

/** Returns `{ violated: lockType } | null` for the first violated lock. */
export function violatedLock(locks, message) {
  if (!locks.size) return null;
  if (locks.has('all')) return { violated: 'all' };
  const text = message.text || message.caption || '';
  if (locks.has('url') && URL_PATTERN.test(text)) return { violated: 'url' };
  for (const [lockType, check] of Object.entries(LOCK_MEDIA_CHECKS)) {
    if (locks.has(lockType) && check(message)) return { violated: lockType };
  }
  if (locks.has('media') && (message.photo || message.video || message.audio || message.document)) {
    return { violated: 'media' };
  }
  return null;
}

/** Case-insensitive keyword match for a chat's saved filters. */
export async function matchFilter(db, chatId, text) {
  if (!db?.all || !text) return null;
  const rows = await db.all('SELECT keyword, content FROM filters WHERE chat_id = ?', [chatId]);
  if (!rows.length) return null;
  const haystack = text.toLowerCase();
  for (const row of rows) {
    const keyword = String(row.keyword || '').toLowerCase();
    if (keyword && new RegExp(`(^|\\W)${keyword.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|\\W)`).test(haystack)) {
      return row;
    }
  }
  return null;
}

/** Look up an active AFK record for a user in a chat. */
export async function afkFor(db, chatId, userId) {
  if (!db?.get) return null;
  return db.get('SELECT reason, started_at FROM afk_state WHERE chat_id = ? AND user_id = ?', [chatId, userId]);
}

/**
 * Run pre-command enforcement. Returns a structured verdict so the caller can
 * delete the offending message, reply with a filter/AFK notice, or continue.
 */
export async function enforceMessage(api, db, message, { isAdminOverride = null, isSudoOverride = null } = {}) {
  const chatId = message?.chat?.id;
  const userId = message?.from?.id;
  const isGroup = message?.chat?.type === 'group' || message?.chat?.type === 'supergroup';
  if (!isGroup || !userId) return { action: 'pass' };

  const privileged = isSudoOverride ?? (await isSudo(db, userId));
  if (privileged) return { action: 'pass' };

  const admin = isAdminOverride ?? (await isAdminUser(api, chatId, userId));
  if (admin) return { action: 'pass' };

  // 1. Blacklisted words
  const text = (message.text || message.caption || '').toLowerCase();
  if (text && db?.all) {
    const words = await db.all('SELECT word FROM chat_blacklist_words WHERE chat_id = ?', [chatId]);
    for (const row of words) {
      const word = String(row.word || '').toLowerCase();
      if (word && new RegExp(`(^|\\W)${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|\\W)`).test(text)) {
        await api?.deleteMessage?.({ chat_id: chatId, message_id: message.message_id });
        return { action: 'deleted', reason: 'blacklist_word', word };
      }
    }
  }

  // 2. Blacklisted stickers
  const stickerId = (message.sticker || message.reply_to_message?.sticker)?.file_unique_id;
  if (stickerId && db?.get) {
    const blocked = await db.get(
      'SELECT file_unique_id FROM chat_blacklist_stickers WHERE chat_id = ? AND file_unique_id = ?',
      [chatId, stickerId],
    );
    if (blocked) {
      await api?.deleteMessage?.({ chat_id: chatId, message_id: message.message_id });
      return { action: 'deleted', reason: 'blacklist_sticker', file_unique_id: stickerId };
    }
  }

  // 3. Locks
  const locks = await enabledLocks(db, chatId);
  const violation = violatedLock(locks, message);
  if (violation) {
    await api?.deleteMessage?.({ chat_id: chatId, message_id: message.message_id });
    return { action: 'deleted', reason: 'lock', lock_type: violation.violated };
  }

  // 4. Saved filters respond (`saved_filters::send`)
  const filter = await matchFilter(db, chatId, message.text || message.caption);
  if (filter) {
    const copy = decodeFilterCopy(filter.content);
    if (copy) {
      // A saved message copy keeps media/entities/custom emoji and its URL
      // buttons; `copyMessage` is the only faithful way to replay it.
      if (copy.chat !== chatId) {
        return { action: 'filter_failed', keyword: filter.keyword, error: 'source_scope_mismatch' };
      }
      try {
        await api?.copyMessage?.({
          chat_id: chatId,
          from_chat_id: copy.chat,
          message_id: copy.message,
          reply_to_message_id: message.message_id,
          ...(copy.keyboard ? { reply_markup: copy.keyboard } : {}),
        });
      } catch {
        return { action: 'filter_failed', keyword: filter.keyword, error: 'copy_unconfirmed' };
      }
      return { action: 'filter_reply', keyword: filter.keyword, kind: 'copy' };
    }
    // Legacy text filters keep plain-text semantics — stored HTML is never
    // reinterpreted (`send_message(..., html=false)` upstream).
    await api?.sendMessage?.({
      chat_id: chatId,
      text: filter.content || filter.keyword,
      reply_to_message_id: message.message_id,
    });
    return { action: 'filter_reply', keyword: filter.keyword, kind: 'text' };
  }

  // 5. Guardian delayed deletion for ordinary member messages
  const guardian = await getGuardianSettings(db, chatId);
  // Media messages use the media timer; anything else only arms the edit timer.
  const hasMedia = Boolean(
    message.photo || message.video || message.audio || message.document
    || message.voice || message.sticker || message.animation,
  );
  if (guardian?.enabled && hasMedia && !(await guardianPermitted(db, chatId, userId))) {
    const delay = guardian.media_delay_sec;
    if (delay) {
      await enqueueGuardianJob(db, {
        chatId,
        messageId: message.message_id,
        kind: hasMedia ? 'media' : 'message',
        delaySec: delay,
        revision: guardian.revision,
      });
      return { action: 'guardian_scheduled', delay_sec: delay, kind: hasMedia ? 'media' : 'message' };
    }
  }

  // 6. AFK notice on reply
  const repliedTo = message.reply_to_message?.from?.id;
  if (repliedTo) {
    const afk = await afkFor(db, chatId, repliedTo);
    if (afk) {
      await api?.sendMessage?.({
        chat_id: chatId,
        text: `💤 That user is AFK: ${afk.reason || 'AFK'}`,
        reply_to_message_id: message.message_id,
      });
      return { action: 'afk_reply', user_id: repliedTo };
    }
  }

  return { action: 'pass' };
}
