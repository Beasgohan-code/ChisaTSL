/**
 * Photo/video caption sends with a persisted file-id cache — the portable part
 * of upstream `RichSender::send_photo_cached` / `send_start_video`
 * (`src/utils/rich_msg.rs:417`).
 *
 * Upstream keeps `photo_file_ids` in process memory; an isolate may be replaced
 * between two updates, so the cache lives in SQLite (`media_cache`). The Telegram
 * Bot API accepts an HTTP URL in `photo`/`video`, which is why these cards work
 * without a media worker: the first send hands over the URL, every later send
 * reuses the returned `file_id`.
 */
import { truncateHtml } from './rich_msg.js';
import { isOff, mediaSource } from './config.js';

/** Telegram caps media captions at 1024 characters. */
export const CAPTION_LIMIT = 1024;

/** `error_code` from a Bot API rejection, when the binding exposes it. */
export function errorCode(error) {
  const value = error?.error_code ?? error?.errorCode ?? error?.code ?? error?.status;
  const code = Number(value);
  return Number.isFinite(code) ? code : null;
}

/** 400/404 means "this source is unusable" — upstream drops the cached id. */
function sourceRejected(error) {
  const code = errorCode(error);
  return code === 400 || code === 404;
}

export async function cachedFileId(db, cacheKey) {
  if (!db?.get) return null;
  const row = await db.get('SELECT file_id FROM media_cache WHERE cache_key = ?', [cacheKey]);
  return row?.file_id ?? null;
}

export async function storeFileId(db, cacheKey, fileId, now = Date.now()) {
  if (!db?.run || !fileId) return false;
  await db.run(
    `INSERT INTO media_cache (cache_key, file_id, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(cache_key) DO UPDATE SET file_id = excluded.file_id, updated_at = excluded.updated_at`,
    [cacheKey, String(fileId), now],
  );
  return true;
}

export async function forgetFileId(db, cacheKey) {
  if (!db?.run) return false;
  await db.run('DELETE FROM media_cache WHERE cache_key = ?', [cacheKey]);
  return true;
}

async function sendText(api, { chatId, caption, markup, replyTo }) {
  if (!api?.sendMessage) return null;
  try {
    const sent = await api.sendMessage({
      chat_id: chatId,
      text: caption,
      parse_mode: 'HTML',
      ...(markup ? { reply_markup: markup } : {}),
      ...(replyTo ? { reply_to_message_id: replyTo } : {}),
    });
    return sent ?? {};
  } catch {
    return null;
  }
}

/**
 * Send a captioned photo/video, falling back to a text message with the same
 * caption and keyboard (upstream `send_photo_or_text`). Never throws.
 *
 * @returns `{ ok, message_id, is_photo, source, fallback, text_only }`
 */
export async function sendCaptionMedia(api, db, {
  chatId,
  kind = 'start_img',
  caption,
  markup = null,
  replyTo = null,
  video = null,
} = {}) {
  const source = await mediaSource(db, kind);
  const text = truncateHtml(String(caption ?? ''), CAPTION_LIMIT);
  const wantsVideo = video === null ? kind.endsWith('_video') : Boolean(video);
  const base = { ok: false, message_id: null, is_photo: false, source, fallback: false };

  if (!source || isOff(source)) {
    const sent = await sendText(api, { chatId, caption: text, markup, replyTo });
    return { ...base, ok: Boolean(sent), message_id: sent?.message_id ?? null, fallback: true, text_only: true };
  }

  const cacheKey = `${wantsVideo ? 'video' : 'photo'}:${source}`;
  const cached = await cachedFileId(db, cacheKey);
  const method = wantsVideo ? 'sendVideo' : 'sendPhoto';
  const field = wantsVideo ? 'video' : 'photo';
  const sender = api?.[method];
  const payload = {
    chat_id: chatId,
    [field]: cached ?? source,
    caption: text,
    parse_mode: 'HTML',
    ...(wantsVideo ? { supports_streaming: true } : {}),
    ...(markup ? { reply_markup: markup } : {}),
    ...(replyTo ? { reply_to_message_id: replyTo } : {}),
  };

  if (typeof sender === 'function') {
    try {
      const sent = await sender.call(api, payload);
      const result = sent ?? {};
      // `photo` is an array of sizes; `video` is a single object.
      const fileId = wantsVideo
        ? result.video?.file_id
        : result.photo?.[result.photo.length - 1]?.file_id;
      if (fileId) await storeFileId(db, cacheKey, fileId);
      return {
        ...base,
        ok: true,
        message_id: result.message_id ?? null,
        is_photo: true,
        cached: Boolean(cached),
      };
    } catch (error) {
      if (cached && sourceRejected(error)) await forgetFileId(db, cacheKey);
    }
  }

  const sent = await sendText(api, { chatId, caption: text, markup, replyTo });
  return { ...base, ok: Boolean(sent), message_id: sent?.message_id ?? null, fallback: true, text_only: true };
}

/** `send_start_media` — the configured MP4, else the start image. */
export async function sendStartMedia(api, db, options) {
  const videoSource = await mediaSource(db, 'start_video');
  if (!isOff(videoSource)) {
    return sendCaptionMedia(api, db, { ...options, kind: 'start_video', video: true });
  }
  return sendCaptionMedia(api, db, { ...options, kind: 'start_img', video: false });
}

/** `send_help_media` — the configured MP4, else the help image. */
export async function sendHelpMedia(api, db, options) {
  const videoSource = await mediaSource(db, 'start_video');
  if (!isOff(videoSource)) {
    return sendCaptionMedia(api, db, { ...options, kind: 'help_video', video: true });
  }
  return sendCaptionMedia(api, db, { ...options, kind: 'help_img', video: false });
}
