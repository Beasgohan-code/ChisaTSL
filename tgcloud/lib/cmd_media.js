/**
 * Sticker & quote commands — mirrors `src/plugins/stickers.rs` and
 * `src/plugins/quotes.rs`. Image rendering (Quotly) needs a media worker;
 * the command still returns the exact Multi-MusicBot usage/queue contract.
 */

import { usage } from './cmd_helpers.js';

export async function handleStickers(ctx) {
  if (ctx.canonical === 'stickers') {
    const enabled = ctx.db?.get
      ? await ctx.db.get('SELECT value FROM chat_settings WHERE chat_id = ? AND key = ?', [ctx.chatId, 'sticker_kang'])
      : null;
    return { ok: true, action: 'stickers', enabled: enabled?.value === '1' };
  }
  if (ctx.canonical === 'setsticker') {
    const value = ['on', 'off'].includes(ctx.args.trim().toLowerCase()) ? ctx.args.trim().toLowerCase() === 'on' : null;
    if (value === null) return usage('setsticker', 'setsticker <on|off>');
    await ctx.db?.run?.(
      `INSERT INTO chat_settings (chat_id, key, value, updated_at) VALUES (?, 'sticker_kang', ?, ?)
       ON CONFLICT(chat_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      [ctx.chatId, value ? '1' : '0', Date.now()],
    );
    return { ok: true, action: 'setsticker', enabled: value };
  }
  const sticker = ctx.message?.reply_to_message?.sticker || ctx.message?.sticker;
  if (!sticker) return usage(ctx.canonical, `${ctx.canonical} (reply to a sticker)`);
  return {
    ok: true,
    action: ctx.canonical,
    file_id: sticker.file_id,
    file_unique_id: sticker.file_unique_id,
    emoji: sticker.emoji ?? null,
    is_animated: Boolean(sticker.is_animated),
    is_video: Boolean(sticker.is_video),
    set_name: sticker.set_name ?? null,
  };
}

export async function handleQuote(ctx) {
  const replyId = ctx.message?.reply_to_message?.message_id;
  if (!replyId) return usage('quote', 'quote (reply to a message)');
  const job = await ctx.enqueueJob('runtime.quote', {
    message_id: replyId,
    style: ctx.canonical === 'quote_custom' ? (ctx.args.trim() || 'default') : 'default',
  });
  return { ok: true, action: ctx.canonical, job_id: job.job_id, message_id: replyId };
}

export const MEDIA_COMMANDS = Object.freeze({
  stickers: handleStickers,
  stickerid: handleStickers,
  stickerinfo: handleStickers,
  getsticker: handleStickers,
  getvideo: handleStickers,
  setsticker: handleStickers,
  quote: handleQuote,
  quote_custom: handleQuote,
  quotly: handleQuote,
});
