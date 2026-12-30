/**
 * Mobile-friendly heading + key/value cards using Telegram HTML.
 * Exact port of `src/utils/ui_cards.rs` (compatible fallback layout, not native tables).
 */
import { escapeHtml, premiumEnabled } from './premium_emoji.js';

/** Quote trusted, already-escaped HTML without nesting quotes/code blocks. */
export function blockquoteHtml(html) {
  const text = String(html ?? '');
  const lower = text.toLowerCase();
  if (!text.trim() || lower.includes('<blockquote') || lower.includes('<pre')) return text;
  return `<blockquote>${text}</blockquote>`;
}

/** AFK status templates contain trusted HTML; display names/reasons never do. */
export function afkCard(template, userId, name, elapsed, reasonTemplate, reason, t) {
  const translate = typeof t === 'function' ? t : (key) => key;
  const user = `<a href="tg://user?id=${userId}">${escapeHtml(name)}</a>`;
  let card = translate(template, [user, elapsed]);
  const trimmed = String(reason ?? '').trim();
  if (trimmed) card += `\n\n${translate(reasonTemplate, [escapeHtml(trimmed)])}`;
  return card;
}

/** Native Bot API rich HTML; use only with sendRichMessage, never parse_mode HTML. */
export function nativeTableCard(title, rows) {
  let result = `<h2>${escapeHtml(title)}</h2><table>`;
  for (const [label, value] of rows) {
    result += `<tr><th>${escapeHtml(label)}</th><td>${escapeHtml(value)}</td></tr>`;
  }
  return `${result}</table>`;
}

export function statusCard(title, rows) {
  return statusCardLayout(title, rows, false);
}

export function expandableStatusCard(title, rows) {
  return statusCardLayout(title, rows, true);
}

function statusCardLayout(title, rows, expandable) {
  const opening = expandable ? '<blockquote expandable>' : '<blockquote>';
  let result = `<b>${escapeHtml(title)}</b>\n\n${opening}`;
  rows.forEach(([label, value], index) => {
    if (index > 0) result += '\n';
    result += `<b>${escapeHtml(label)}</b>  ${escapeHtml(value)}`;
  });
  return `${result}</blockquote>`;
}

export { premiumEnabled };
