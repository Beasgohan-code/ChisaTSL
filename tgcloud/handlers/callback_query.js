import { buildHelpGridKeyboard, buildStartKeyboard } from '../lib/ui.js';
import { t } from '../lib/i18n.js';

/**
 * Telegram Serverless update handler: `handlers/callback_query.js`
 * Preserves all existing callback identifiers & authorization boundaries.
 */
export default async function handleCallbackQuery(query, ctx = {}) {
  if (!query?.data) return { ok: true, ignored: true };

  const data = query.data;
  const chatId = query.message?.chat?.id;
  const messageId = query.message?.message_id;
  const api = ctx.api;
  const botUsername = ctx.botUsername || 'ChisaBot';

  if (data === 'help_menu') {
    if (api?.editMessageReplyMarkup) {
      await api.editMessageReplyMarkup({
        chat_id: chatId,
        message_id: messageId,
        reply_markup: buildHelpGridKeyboard(),
      });
    }
    if (api?.answerCallbackQuery) {
      await api.answerCallbackQuery({ callback_query_id: query.id });
    }
    return { ok: true, action: 'help_menu' };
  }

  if (data.startsWith('help_cat:')) {
    const category = data.slice('help_cat:'.length);
    if (api?.answerCallbackQuery) {
      await api.answerCallbackQuery({
        callback_query_id: query.id,
        text: `Category: ${category}`,
      });
    }
    return { ok: true, action: 'help_cat', category };
  }

  if (data === 'settings_back') {
    if (api?.editMessageReplyMarkup) {
      await api.editMessageReplyMarkup({
        chat_id: chatId,
        message_id: messageId,
        reply_markup: buildStartKeyboard({ botUsername }),
      });
    }
    if (api?.answerCallbackQuery) {
      await api.answerCallbackQuery({ callback_query_id: query.id });
    }
    return { ok: true, action: 'settings_back' };
  }

  if (data === 'close' || data === 'player:close') {
    if (api?.deleteMessage) {
      await api.deleteMessage({ chat_id: chatId, message_id: messageId });
    }
    if (api?.answerCallbackQuery) {
      await api.answerCallbackQuery({ callback_query_id: query.id });
    }
    return { ok: true, action: 'close' };
  }

  if (data.startsWith('player:')) {
    const action = data.slice('player:'.length);
    if (api?.answerCallbackQuery) {
      await api.answerCallbackQuery({
        callback_query_id: query.id,
        text: `Player: ${action}`,
      });
    }
    return { ok: true, action: `player_${action}` };
  }

  if (api?.answerCallbackQuery) {
    await api.answerCallbackQuery({
      callback_query_id: query.id,
      text: t('unknown_callback'),
      show_alert: false,
    });
  }
  return { ok: true, action: 'unhandled', data };
}
