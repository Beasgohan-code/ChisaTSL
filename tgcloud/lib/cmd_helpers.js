/**
 * Shared helpers for the Multi-MusicBot command surface inside Telegram Serverless.
 */

export const BOT_API_LIMITS = Object.freeze({
  maxPurgeMessages: 100,
  maxTagUsers: 50,
  maxBroadcastPerRun: 25,
});

/** True for group / supergroup chats. */
export function isGroupChat(message) {
  const type = message?.chat?.type;
  return type === 'group' || type === 'supergroup';
}

/** Extract a display name for a Telegram user object. */
export function displayName(user) {
  if (!user) return 'Unknown';
  const name = [user.first_name, user.last_name].filter(Boolean).join(' ').trim();
  return name || (user.username ? `@${user.username}` : String(user.id ?? 'Unknown'));
}

/**
 * Resolve the moderation target: the replied-to user, otherwise the first
 * argument when it is a numeric id or an `@username` already seen by the bot.
 */
export function resolveTarget(message, args, usernameLookup = null) {
  const replied = message?.reply_to_message?.from;
  if (replied && !replied.is_bot) {
    return { userId: replied.id, name: displayName(replied), reason: args.trim(), viaReply: true };
  }
  const tokens = (args || '').trim().split(/\s+/).filter(Boolean);
  if (!tokens.length) return null;
  const [head, ...rest] = tokens;
  const reason = rest.join(' ');
  if (/^\d+$/.test(head)) {
    return { userId: Number(head), name: head, reason, viaReply: false };
  }
  if (head.startsWith('@') && typeof usernameLookup === 'function') {
    const id = usernameLookup(head.slice(1));
    if (id) return { userId: Number(id), name: head, reason, viaReply: false };
  }
  return null;
}

/** Parse an on/off style toggle exactly like `parse_on_off` in manage/mod.rs. */
export function parseOnOff(token) {
  const value = String(token ?? '').trim().toLowerCase();
  if (['on', 'enable', 'enabled', 'yes', 'true', '1'].includes(value)) return true;
  if (['off', 'disable', 'disabled', 'no', 'false', '0'].includes(value)) return false;
  return null;
}

/** Human description of a duration in seconds (e.g. `2h 30m`). */
export function formatDuration(seconds) {
  if (!Number.isFinite(seconds) || seconds <= 0) return '0s';
  const parts = [];
  let remaining = Math.floor(seconds);
  const units = [
    ['d', 86400],
    ['h', 3600],
    ['m', 60],
    ['s', 1],
  ];
  for (const [suffix, size] of units) {
    const value = Math.floor(remaining / size);
    if (value) {
      parts.push(`${value}${suffix}`);
      remaining -= value * size;
    }
  }
  return parts.join(' ') || '0s';
}

/** Build a mention link for a user id. */
export function mention(userId, name) {
  return `<a href="tg://user?id=${userId}">${escapeHtmlText(name)}</a>`;
}

/** Minimal HTML escaping matching Telegram's `parse_mode=HTML`. */
export function escapeHtmlText(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/** Result helper for "the command needs a reply / arguments". */
export function usage(action, expected) {
  return { ok: false, action, error: 'usage', expected };
}

/** Result helper for permission failures. */
export function denied(action, reason = 'admin_required') {
  return { ok: false, action, error: reason };
}

/** Map of lock type → message content key checked by the Guardian sweep. */
export const LOCK_CONTENT_KEYS = Object.freeze({
  url: 'has_url',
  photo: 'photo',
  video: 'video',
  voice: 'voice',
  audio: 'audio',
  document: 'document',
  sticker: 'sticker',
  gif: 'animation',
  forward: 'forward',
  edit: 'edit',
  media: 'media',
  bot: 'bot',
  inline: 'inline',
  game: 'game',
  poll: 'poll',
});
