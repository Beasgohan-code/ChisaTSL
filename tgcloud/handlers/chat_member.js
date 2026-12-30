/**
 * Telegram Serverless update handler: `handlers/chat_member.js`
 * Welcome / goodbye greetings, welcome-mute, clean-welcome and activity logging —
 * parity with the `chat_member` branch of `src/core/bot/mod.rs`.
 */

import { formatActivityCard } from '../lib/logger.js';

const DEFAULT_WELCOME = '👋 Welcome {mention} to <b>{chat}</b>!';
const DEFAULT_GOODBYE = '👋 {first} left <b>{chat}</b>.';

async function getSetting(db, chatId, key, fallback = null) {
  if (!db?.get) return fallback;
  const row = await db.get('SELECT value FROM chat_settings WHERE chat_id = ? AND key = ?', [chatId, key]);
  return row ? row.value : fallback;
}

async function setSetting(db, chatId, key, value) {
  if (!db?.run) return;
  await db.run(
    `INSERT INTO chat_settings (chat_id, key, value, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(chat_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    [chatId, key, String(value), Date.now()],
  );
}

function render(template, vars) {
  return String(template).replace(/\{(\w+)\}/g, (match, key) => (
    Object.prototype.hasOwnProperty.call(vars, key) ? String(vars[key]) : match
  ));
}

function displayName(user) {
  if (!user) return 'Someone';
  const name = [user.first_name, user.last_name].filter(Boolean).join(' ').trim();
  return name || (user.username ? `@${user.username}` : 'Someone');
}

export default async function handleChatMember(update, ctx = {}) {
  const chatId = update?.chat?.id;
  const chatTitle = update?.chat?.title || 'this chat';
  if (!chatId) return { ok: true, ignored: true };

  const db = ctx.db;
  const api = ctx.api;
  const oldStatus = update?.old_chat_member?.status;
  const newStatus = update?.new_chat_member?.status;
  const user = update?.new_chat_member?.user;
  if (!user) return { ok: true, chat_id: chatId, status: newStatus || 'unknown' };

  const wasMember = ['member', 'administrator', 'creator', 'restricted'].includes(oldStatus);
  const isMember = ['member', 'administrator', 'creator', 'restricted'].includes(newStatus);
  const joined = !wasMember && isMember;
  const left = wasMember && ['left', 'kicked'].includes(newStatus);

  let sent = null;
  let action = 'noop';

  if (joined) {
    action = 'welcome';
    const mention = `<a href="tg://user?id=${user.id}">${displayName(user)}</a>`;
    const count = db?.get
      ? Number((await db.get('SELECT COUNT(*) AS c FROM users'))?.c ?? 0)
      : 0;

    if (user.is_bot) {
      // Mirror the bot-added-to-group activity card.
      const card = formatActivityCard('New_Group', { chat_id: chatId, user_id: user.id, title: chatTitle });
      if (ctx.logChatId) {
        await api?.sendMessage?.({ chat_id: ctx.logChatId, text: card, parse_mode: 'HTML' });
      }
      action = 'bot_joined';
    } else {
      const enabled = await getSetting(db, chatId, 'welcome_enabled', '1');
      if (enabled === '1') {
        const template = (await getSetting(db, chatId, 'welcome_text', '')) || DEFAULT_WELCOME;
        const cleanMode = (await getSetting(db, chatId, 'clean_welcome', '0')) === '1';
        const text = render(template, {
          first: displayName(user),
          mention,
          username: user.username ? `@${user.username}` : displayName(user),
          id: user.id,
          chat: chatTitle,
          count,
        });
        if (cleanMode) {
          const previous = await getSetting(db, chatId, 'welcome_message_id', null);
          if (previous) {
            await api?.deleteMessage?.({ chat_id: chatId, message_id: Number(previous) });
          }
        }
        if (api?.sendMessage) {
          const message = await api.sendMessage({ chat_id: chatId, text, parse_mode: 'HTML' });
          // Always remember the latest greeting so /cleanwelcome can remove it later.
          if (message?.message_id) {
            await setSetting(db, chatId, 'welcome_message_id', message.message_id);
          }
        }
        sent = text;
      }
      if ((await getSetting(db, chatId, 'welcome_mute', '0')) === '1') {
        await api?.restrictChatMember?.({
          chat_id: chatId,
          user_id: user.id,
          permissions: { can_send_messages: false },
          until_date: Math.floor(Date.now() / 1000) + 3600,
        });
      }
      const card = formatActivityCard('New_User', { chat_id: chatId, user_id: user.id, title: displayName(user) });
      if (ctx.logChatId) {
        await api?.sendMessage?.({ chat_id: ctx.logChatId, text: card, parse_mode: 'HTML' });
      }
    }
  } else if (left) {
    action = 'goodbye';
    const enabled = await getSetting(db, chatId, 'goodbye_enabled', '1');
    if (enabled === '1') {
      const template = (await getSetting(db, chatId, 'goodbye_text', '')) || DEFAULT_GOODBYE;
      const cleanMode = (await getSetting(db, chatId, 'clean_goodbye', '0')) === '1';
      const text = render(template, {
        first: displayName(user),
        mention: displayName(user),
        username: user.username ? `@${user.username}` : displayName(user),
        id: user.id,
        chat: chatTitle,
      });
      if (cleanMode) {
        const previous = await getSetting(db, chatId, 'goodbye_message_id', null);
        if (previous) {
          await api?.deleteMessage?.({ chat_id: chatId, message_id: Number(previous) });
        }
      }
      if (api?.sendMessage) {
        const message = await api.sendMessage({ chat_id: chatId, text, parse_mode: 'HTML' });
        if (message?.message_id) {
          await setSetting(db, chatId, 'goodbye_message_id', message.message_id);
        }
      }
      sent = text;
    }
  }

  return { ok: true, action, chat_id: chatId, user_id: user.id, status: newStatus || 'unknown', sent };
}
