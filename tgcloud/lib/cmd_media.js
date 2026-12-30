/**
 * Sticker, quote and group-photo commands — mirrors `src/plugins/stickers.rs`,
 * `src/plugins/quotes.rs` and the `setgpic`/`delgpic` branch of
 * `src/plugins/manage/mod.rs`.
 *
 * The decision logic (reply scope, protected content, size limits, pack-link
 * validation, captions) is in-isolate and exact. Work that needs bytes — PNG
 * conversion, MP4 extraction, multipart chat-photo upload — is handed to the
 * persistent runtime as a signed job, because a V8 isolate has neither the bot
 * token for `getFile` downloads nor an image codec.
 */
import { usage } from './cmd_helpers.js';
import { escapeHtml, pe } from './premium_emoji.js';
import { pbtnUrl } from './panels.js';

/** 8 MiB, the upstream `LIMIT`. */
export const MAX_MEDIA_BYTES = 8 * 1024 * 1024;

/** Verbatim `stickers.rs::HELP`. */
export const STICKERS_HELP = '<b>Stickers &amp; extraction</b>\n\nReply to a sticker:\n'
  + '• <code>/stickerid</code> — copy its file ID\n'
  + '• <code>/stickerinfo</code> or <code>/stinfo</code> — details and validated pack link\n'
  + '• <code>/getsticker</code> — static sticker to PNG (512px maximum)\n\n'
  + 'Reply to a Telegram MP4 animation:\n'
  + '• <code>/getvideo</code> — extract its existing MP4 as video; no transcoding\n\n'
  + 'Protected content is refused. Maximum input: 8 MiB, two jobs at a time.\n\n'
  + '<i>/kang, /unkang, /getvidsticker and /mmf are not yet available. Pack editing, '
  + 'GIF/WebM transcoding and meme rendering are not advertised as working.</i>';

/** `source_allowed` — same chat, and no protected content anywhere in the chain. */
export function sourceAllowed(message = {}, reply = {}) {
  if (reply?.chat?.id === undefined || message?.chat?.id === undefined) return false;
  if (reply.chat.id !== message.chat.id) return false;
  return !message.has_protected_content
    && !reply.has_protected_content
    && !message.chat.has_protected_content;
}

/**
 * `pack_link` — only `[A-Za-z0-9_]{1,64}` pack names become links, and custom
 * emoji packs use `addemoji` instead of `addstickers`.
 */
export function packLink(name, customEmoji = false) {
  const value = String(name ?? '');
  if (!value || value.length > 64) return null;
  if (!/^[A-Za-z0-9_]+$/.test(value)) return null;
  return `https://t.me/${customEmoji ? 'addemoji' : 'addstickers'}/${value}`;
}

function isCustomEmojiSticker(sticker) {
  return sticker?.type === 'custom_emoji' || sticker?.is_custom_emoji === true;
}

/** `field` — 128-character clip used by the details caption. */
function clipped(value) {
  const text = value === undefined || value === null || value === '' ? '—' : String(value);
  return escapeHtml(text.slice(0, 128));
}

function stickerKind(sticker) {
  if (sticker?.is_video) return 'Video / WebM';
  if (sticker?.is_animated) return 'Animated / TGS';
  return 'Static';
}

/** `/stickerinfo` caption, verbatim from `stickers.rs`. */
export function stickerInfoCaption(sticker) {
  const id = escapeHtml(String(sticker?.file_id ?? ''));
  return `${pe('EDIT_PENCIL')} <b>Sticker details</b>\n\n`
    + `<blockquote><b>Type:</b> ${stickerKind(sticker)}\n`
    + `<b>Emoji:</b> ${clipped(sticker?.emoji)}\n`
    + `<b>Dimensions:</b> ${clipped(sticker?.width)} × ${clipped(sticker?.height)}\n`
    + `<b>Bytes:</b> ${Number(sticker?.file_size ?? sticker?.file?.size ?? 0)}\n`
    + `<b>Pack:</b> ${clipped(sticker?.set_name)}\n`
    + `<b>Unique ID:</b> ${clipped(sticker?.file_unique_id)}</blockquote>\n\n`
    + `<b>File ID</b>\n<code>${id}</code>`;
}

function note(action, text) {
  return { ok: true, action, text };
}

async function enqueue(ctx, name, payload) {
  if (typeof ctx.enqueueJob !== 'function') return null;
  return ctx.enqueueJob(name, payload);
}

export async function handleStickers(ctx) {
  const canonical = ctx.canonical;

  if (canonical === 'stickers') {
    const enabled = ctx.db?.get
      ? await ctx.db.get('SELECT value FROM chat_settings WHERE chat_id = ? AND key = ?', [ctx.chatId, 'sticker_kang'])
      : null;
    return { ok: true, action: 'stickers', enabled: enabled?.value === '1', text: STICKERS_HELP };
  }

  if (canonical === 'setsticker') {
    const value = ['on', 'off'].includes(ctx.args.trim().toLowerCase()) ? ctx.args.trim().toLowerCase() === 'on' : null;
    if (value === null) return usage('setsticker', 'setsticker <on|off>');
    await ctx.db?.run?.(
      `INSERT INTO chat_settings (chat_id, key, value, updated_at) VALUES (?, 'sticker_kang', ?, ?)
       ON CONFLICT(chat_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      [ctx.chatId, value ? '1' : '0', Date.now()],
    );
    return { ok: true, action: 'setsticker', enabled: value };
  }

  const message = ctx.message ?? {};
  const reply = message.reply_to_message;
  if (!reply) {
    return note(canonical, 'Reply to a sticker (or MP4 animation for /getvideo). See /stickers.');
  }
  if (!sourceAllowed(message, reply)) {
    return note(canonical, 'Protected or cross-chat content cannot be extracted.');
  }
  if (String(ctx.args ?? '').trim()) {
    return note(canonical, 'This command takes no arguments. Reply to the media; see /stickers.');
  }

  if (canonical === 'getvideo') {
    const animation = reply.animation;
    if (!animation) {
      return note(canonical, 'Reply to a Telegram MP4 animation. Actual GIF transcoding is not yet available.');
    }
    const size = Number(animation.file_size ?? animation.file?.size ?? 0);
    if (size > MAX_MEDIA_BYTES) return note(canonical, 'Media exceeds the 8 MiB limit.');
    // Byte work needs the runtime: no bot token and no demuxer inside an isolate.
    const job = await enqueue(ctx, 'runtime.media_upload', {
      kind: 'animation_extract',
      chat_id: ctx.chatId,
      reply_to_message_id: message.message_id,
      source_message_id: reply.message_id,
      file_id: animation.file_id,
      file_unique_id: animation.file_unique_id ?? null,
    });
    return {
      ok: true,
      action: canonical,
      job_id: job?.job_id ?? null,
      text: '🎬 Extraction queued for the media worker — it returns the existing MP4; nothing is transcoded.',
    };
  }

  const sticker = reply.sticker;
  if (!sticker) return note(canonical, 'Reply to a sticker; see /stickers.');

  if (canonical === 'getsticker') {
    if (sticker.is_video || sticker.is_animated) {
      return note(canonical, '/getsticker supports static stickers only. WebM/TGS conversion is not yet available.');
    }
    const size = Number(sticker.file_size ?? sticker.file?.size ?? 0);
    if (size > MAX_MEDIA_BYTES) return note(canonical, 'Sticker exceeds the 8 MiB limit.');
    const job = await enqueue(ctx, 'runtime.media_upload', {
      kind: 'sticker_png',
      chat_id: ctx.chatId,
      reply_to_message_id: message.message_id,
      source_message_id: reply.message_id,
      file_id: sticker.file_id,
      max_pixels: 512,
      max_bytes: MAX_MEDIA_BYTES,
    });
    return {
      ok: true,
      action: canonical,
      job_id: job?.job_id ?? null,
      text: '🖼️ PNG conversion queued for the media worker (512px maximum).',
    };
  }

  const id = escapeHtml(String(sticker.file_id ?? ''));
  if (canonical === 'stickerid') {
    return note(canonical, `${pe('COPY')} <b>Sticker file ID</b>\n<code>${id}</code>`);
  }

  const url = packLink(sticker.set_name, isCustomEmojiSticker(sticker));
  return {
    ok: true,
    action: canonical,
    text: stickerInfoCaption(sticker),
    ...(url
      ? {
        markup: {
          inline_keyboard: [[pbtnUrl('Open sticker pack', url, 'primary', 'LINK')]],
        },
      }
      : {}),
  };
}

/**
 * `setgpic` / `delgpic` — upstream downloads the replied photo and uploads the
 * bytes (`setChatPhoto` refuses a reused file_id), so the job carries the file
 * reference to the worker.
 */
export async function handleGroupPhoto(ctx) {
  const message = ctx.message ?? {};
  if (ctx.canonical === 'setgpic') {
    const photos = message.reply_to_message?.photo;
    if (!Array.isArray(photos) || !photos.length) {
      return usage('setgpic', 'setgpic (reply to a photo)');
    }
    const largest = photos[photos.length - 1];
    const job = await enqueue(ctx, 'runtime.media_upload', {
      kind: 'set_chat_photo',
      chat_id: ctx.chatId,
      source_message_id: message.reply_to_message.message_id,
      file_id: largest.file_id,
      file_unique_id: largest.file_unique_id ?? null,
      width: largest.width ?? null,
      height: largest.height ?? null,
      file_name: 'group.jpg',
    });
    return {
      ok: true,
      action: 'setgpic',
      job_id: job?.job_id ?? null,
      text: `${pe('CHECK_CIRCLE')} Group photo update queued for the media worker.`,
    };
  }

  const job = await enqueue(ctx, 'runtime.media_upload', {
    kind: 'delete_chat_photo',
    chat_id: ctx.chatId,
  });
  return {
    ok: true,
    action: 'delgpic',
    job_id: job?.job_id ?? null,
    text: `${pe('CHECK_CIRCLE')} Group photo removal queued for the media worker.`,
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
