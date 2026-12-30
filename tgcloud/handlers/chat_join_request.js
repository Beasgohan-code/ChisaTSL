/**
 * Telegram Serverless update handler: `handlers/chat_join_request.js`
 *
 * Exact port of `handle_chat_join_request` (`src/core/bot/mod.rs:1578`):
 *  - `/raid on` declines every request unless the user is owner/sudo/approved,
 *  - `/joinrequest on` posts a request card with `joinreq:approve:<id>` and
 *    `joinreq:dismiss:<id>` buttons plus the optional bio line.
 */
import { tr, trf } from '../lib/i18n.js';
import { escapeHtml } from '../lib/premium_emoji.js';
import { pbtn } from '../lib/panels.js';

async function getSetting(db, chatId, key, fallback = null) {
  if (!db?.get) return fallback;
  const row = await db.get('SELECT value FROM chat_settings WHERE chat_id = ? AND key = ?', [chatId, key]);
  return row ? row.value : fallback;
}

const truthy = (value) => value === '1' || value === 'true';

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

export default async function handleChatJoinRequest(request, ctx = {}) {
  const chatId = request?.chat?.id;
  const user = request?.from;
  if (!chatId || !user?.id) return { ok: true, ignored: true };
  const lang = ctx.lang || 'en';
  const db = ctx.db;
  const api = ctx.api;

  // Opt-in raid shield. Exemptions are not automatic approval grants.
  if (truthy(await getSetting(db, chatId, 'raid', '0'))
    && !(await isSudo(db, user.id))
    && !(await isApproved(db, chatId, user.id))) {
    try {
      await api?.declineChatJoinRequest?.({ chat_id: chatId, user_id: user.id });
      return { ok: true, action: 'declined', chat_id: chatId, user_id: user.id };
    } catch {
      return { ok: false, action: 'decline_unconfirmed', chat_id: chatId, user_id: user.id };
    }
  }

  if (!truthy(await getSetting(db, chatId, 'joinrequest', '0'))) {
    return { ok: true, action: 'allowed', chat_id: chatId, user_id: user.id };
  }

  const mention = `<a href="tg://user?id=${user.id}">${escapeHtml(
    [user.first_name, user.last_name].filter(Boolean).join(' ').trim() || 'User',
  )}</a>`;
  const bio = String(request.bio ?? '').trim();
  const bioLine = bio ? trf('joinreq_bio', lang, [escapeHtml(bio)]) : '';
  const text = trf('joinreq_new', lang, [mention, String(user.id), bioLine]);
  const replyMarkup = {
    inline_keyboard: [[
      pbtn(tr('joinreq_approve_btn', lang), `joinreq:approve:${user.id}`, 'success', 'CHECK_CIRCLE'),
      pbtn(tr('joinreq_dismiss_btn', lang), `joinreq:dismiss:${user.id}`, 'danger', 'CLOSE'),
    ]],
  };
  if (api?.sendMessage) {
    await api.sendMessage({ chat_id: chatId, text, parse_mode: 'HTML', reply_markup: replyMarkup });
  }
  return { ok: true, action: 'join_request_prompt', chat_id: chatId, user_id: user.id, reply_markup: replyMarkup };
}
