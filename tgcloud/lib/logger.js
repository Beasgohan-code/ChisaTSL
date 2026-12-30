/**
 * Bounded, redacted activity logger mirroring Multi-MusicBot's `activity_logger.rs`.
 * Omits raw URLs, search queries, and secret-like metadata.
 */

const URL_RE = /https?:\/\/\S+/gi;
const SECRET_RE = /(token|secret|password|api[_-]?hash|session|mongodb(\+srv)?)\s*[:=]\s*\S+/gi;

export function redactText(value, maxLen = 120) {
  if (typeof value !== 'string') return '';
  return value
    .replace(URL_RE, '[redacted-url]')
    .replace(SECRET_RE, '[redacted]')
    .replace(/[\r\n\t]+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

export function formatActivityCard(eventType, details = {}) {
  const safeTitle = details.title ? redactText(details.title, 72) : null;
  const lines = [`<b>#${redactText(eventType, 32)}</b>`];
  if (details.chat_id !== undefined) lines.push(`▸ Chat: <code>${details.chat_id}</code>`);
  if (details.user_id !== undefined) lines.push(`▸ User: <code>${details.user_id}</code>`);
  if (safeTitle) lines.push(`▸ Track: ${safeTitle}`);
  if (details.duration) lines.push(`▸ Duration: <code>${redactText(details.duration, 16)}</code>`);
  return lines.join('\n');
}
