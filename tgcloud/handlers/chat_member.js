/**
 * Telegram Serverless update handlers for member/membership changes.
 *
 * Exact port of `handle_chat_member` + `handle_my_chat_member`
 * (`src/core/bot/mod.rs:1426` and `:1560`):
 *  - `chat_member` only handles **human** joins/leaves (bots return early),
 *  - greetings use `format_member_template` with the same `{first}`/`{last}`/
 *    `{fullname}`/`{username}`/`{mention}`/`{id}`/`{chatname}`/`{chatid}`/
 *    `{count}`/`{botuser}` slots, HTML-escaped and truncated to 4096,
 *  - `welcomemute` restricts first and posts a `verify:<id>` button,
 *  - `cleanwelcome`/`cleangoodbye` delete the previous greeting,
 *  - `my_chat_member` emits `#Bot_Added`/`#Bot_Removed` cards and registers the
 *    served chat on add.
 */
import { activityEventCard } from '../lib/logger.js';
import { tr } from '../lib/i18n.js';
import { truncateHtml } from '../lib/rich_msg.js';
import { escapeHtml } from '../lib/premium_emoji.js';
import { pbtn } from '../lib/panels.js';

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

const truthy = (value) => value === '1' || value === 'true';

/** `user_mention_html` — escaped name inside a `tg://user?id=` link. */
function userMentionHtml(user) {
  const name = [user?.first_name, user?.last_name].filter(Boolean).join(' ').trim() || 'User';
  return `<a href="tg://user?id=${user?.id ?? 0}">${escapeHtml(name)}</a>`;
}

/**
 * `saved_filters::fill_named` — one left-to-right scan: a substituted value is
 * never re-scanned for placeholders (so a first name of `{chatid}` stays
 * literal), and an unknown `{name}` or an unterminated `{` is copied through.
 */
function fillNamed(template, pairs) {
  const lookup = new Map(pairs);
  let out = '';
  let rest = String(template ?? '');
  while (true) {
    const open = rest.indexOf('{');
    if (open < 0) break;
    out += rest.slice(0, open);
    rest = rest.slice(open);
    const close = rest.indexOf('}');
    if (close < 0) break;
    const name = rest.slice(1, close);
    out += lookup.has(name) ? lookup.get(name) : rest.slice(0, close + 1);
    rest = rest.slice(close + 1);
  }
  return out + rest;
}

/**
 * `format_member_template` — every substituted value is escaped except the
 * pre-built mention link, and user text is never re-scanned for placeholders.
 */
export function formatMemberTemplate(template, user, chatTitle, chatId, count, botUsername) {
  const fullName = [user?.first_name, user?.last_name].filter(Boolean).join(' ').trim();
  return fillNamed(template, [
    ['first', escapeHtml(user?.first_name ?? '')],
    ['last', escapeHtml(user?.last_name ?? '')],
    ['fullname', escapeHtml(fullName)],
    ['username', user?.username ? `@${escapeHtml(user.username)}` : ''],
    ['mention', userMentionHtml(user)],
    ['id', String(user?.id ?? 0)],
    ['chatname', escapeHtml(chatTitle)],
    ['chatid', String(chatId)],
    ['count', count === null || count === undefined ? '?' : String(count)],
    ['botuser', `@${escapeHtml(botUsername ?? '')}`],
  ]);
}

const ACTIVE = new Set(['member', 'administrator', 'creator', 'restricted']);
const OWNER_LIKE = new Set(['member', 'administrator', 'creator']);

/**
 * `chat_member` update: greetings, goodbye, welcome-mute, clean-welcome.
 */
export async function handleChatMemberUpdate(update, ctx = {}) {
  const chat = update?.chat;
  const chatId = chat?.id;
  if (!chat?.type || !['group', 'supergroup'].includes(chat.type)) {
    return { ok: true, ignored: true, reason: 'not_group' };
  }
  const lang = ctx.lang || 'en';
  const db = ctx.db;
  const api = ctx.api;
  const user = update?.new_chat_member?.user;
  if (user?.is_bot) return { ok: true, ignored: true, reason: 'bot_member', chat_id: chatId };

  const oldStatus = update?.old_chat_member?.status;
  const newStatus = update?.new_chat_member?.status;
  const joined = (!ACTIVE.has(oldStatus) || oldStatus === 'restricted')
    && ACTIVE.has(newStatus) && newStatus !== 'restricted';
  const leftMembership = ACTIVE.has(oldStatus) && newStatus === 'left';
  if (!joined && !leftMembership) return { ok: true, ignored: true, chat_id: chatId };

  const chatTitle = chat.title || tr('this_group', lang);

  if (joined) {
    const welcomeOn = truthy(await getSetting(db, chatId, 'welcome_on', '1'));
    const welcomeMute = truthy(await getSetting(db, chatId, 'welcomemute', '0'));
    if (!welcomeOn && !welcomeMute) {
      return { ok: true, action: 'noop', chat_id: chatId, reason: 'welcome_off' };
    }
    let markup = null;
    if (welcomeMute) {
      try {
        await api?.restrictChatMember?.({
          chat_id: chatId,
          user_id: user.id,
          permissions: { can_send_messages: false },
        });
        markup = {
          inline_keyboard: [[pbtn(tr('verify_btn', lang), `verify:${user.id}`, 'success', 'CHECK_CIRCLE')]],
        };
      } catch {
        markup = null;
      }
    }
    if (truthy(await getSetting(db, chatId, 'cleanwelcome', '0'))) {
      const last = Number(await getSetting(db, chatId, 'last_welcome_msg', '0'));
      if (last > 0) await api?.deleteMessage?.({ chat_id: chatId, message_id: last });
    }
    const configured = await getSetting(db, chatId, 'welcome_text', '');
    const template = configured && configured.trim() ? configured : tr('welcome_default', lang);
    const count = template.includes('{count')
      ? Number((await api?.getChatMemberCount?.({ chat_id: chatId })) ?? 0) || null
      : null;
    let text = formatMemberTemplate(template, user, chatTitle, chatId, count, ctx.botUsername);
    if (welcomeMute && markup) text += tr('verify_tap', lang);
    let sentId = null;
    if (api?.sendMessage) {
      const sent = await api.sendMessage({
        chat_id: chatId,
        text: truncateHtml(text, 4096),
        parse_mode: 'HTML',
        ...(markup ? { reply_markup: markup } : {}),
      });
      sentId = sent?.message_id ?? null;
      if (sentId) await setSetting(db, chatId, 'last_welcome_msg', sentId);
    }
    return {
      ok: true,
      action: 'welcome',
      chat_id: chatId,
      user_id: user.id,
      message_id: sentId,
      welcome_mute: welcomeMute,
    };
  }

  if (!truthy(await getSetting(db, chatId, 'goodbye_on', '1'))) {
    return { ok: true, action: 'noop', chat_id: chatId, reason: 'goodbye_off' };
  }
  const configured = await getSetting(db, chatId, 'goodbye_text', '');
  const template = configured && configured.trim() ? configured : tr('goodbye_default', lang);
  const leaving = update?.old_chat_member?.user ?? user;
  const count = template.includes('{count')
    ? Number((await api?.getChatMemberCount?.({ chat_id: chatId })) ?? 0) || null
    : null;
  const text = formatMemberTemplate(template, leaving, chatTitle, chatId, count, ctx.botUsername);
  if (truthy(await getSetting(db, chatId, 'cleangoodbye', '0'))) {
    const last = Number(await getSetting(db, chatId, 'last_goodbye_msg', '0'));
    if (last > 0) await api?.deleteMessage?.({ chat_id: chatId, message_id: last });
  }
  let sentId = null;
  if (api?.sendMessage) {
    const sent = await api.sendMessage({ chat_id: chatId, text: truncateHtml(text, 4096), parse_mode: 'HTML' });
    sentId = sent?.message_id ?? null;
    if (sentId) await setSetting(db, chatId, 'last_goodbye_msg', sentId);
  }
  return { ok: true, action: 'goodbye', chat_id: chatId, user_id: leaving?.id, message_id: sentId };
}

/**
 * `my_chat_member` update: bot added/removed cards + served-chat registration.
 */
export async function handleMyChatMemberUpdate(update, ctx = {}) {
  const chat = update?.chat;
  const chatId = chat?.id;
  if (!chat?.type || !['group', 'supergroup'].includes(chat.type)) {
    return { ok: true, ignored: true, reason: 'not_group' };
  }
  const was = OWNER_LIKE.has(update?.old_chat_member?.status);
  const now = OWNER_LIKE.has(update?.new_chat_member?.status);
  if (was === now) return { ok: true, ignored: true, chat_id: chatId };

  const title = chat.title || 'Group';
  const card = activityEventCard({ type: 'GroupMembership', chat_id: chatId, title, added: now });
  if (ctx.logChatId && ctx.api?.sendMessage) {
    await ctx.api.sendMessage({ chat_id: ctx.logChatId, text: card, parse_mode: 'HTML' });
  }
  if (now && ctx.db?.run) {
    await ctx.db.run(
      `INSERT INTO chats (chat_id, title, username, lang, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(chat_id) DO UPDATE SET title = excluded.title, updated_at = excluded.updated_at`,
      [chatId, title, chat.username ?? null, ctx.lang || 'en', Date.now(), Date.now()],
    );
  }
  return { ok: true, action: now ? 'bot_added' : 'bot_removed', chat_id: chatId, card };
}

/**
 * Default export: `chat_member` and `my_chat_member` share the exact same update
 * shape, so the runtime tells them apart. Either pass the wrapped payload
 * (`{ chat_member: {...} }` / `{ my_chat_member: {...} }`) or supply `ctx.botId`
 * (the subject of a `my_chat_member` update is the bot itself).
 */
export default async function handleChatMember(update, ctx = {}) {
  if (update?.my_chat_member) return handleMyChatMemberUpdate(update.my_chat_member, ctx);
  if (update?.chat_member) return handleChatMemberUpdate(update.chat_member, ctx);
  const subjectId = update?.new_chat_member?.user?.id ?? update?.old_chat_member?.user?.id;
  const botId = ctx.botId ?? ctx.botUserId;
  if (botId && subjectId === botId) return handleMyChatMemberUpdate(update, ctx);
  return handleChatMemberUpdate(update, ctx);
}

export { formatMemberTemplate as renderMemberTemplate };
