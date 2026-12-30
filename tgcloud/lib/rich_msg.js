/**
 * Rich message helpers — exact port of `src/utils/rich_msg.rs`:
 * legacy Markdown → Telegram HTML, premium emoji promotion, blockquote
 * wrapping, and tag-safe HTML truncation for 1024-char captions.
 */
import { normalizeEmojiHtmlMode, premiumEnabled, promoteMode } from './premium_emoji.js';
import { blockquoteHtml } from './ui_cards.js';

const RE_MD_LINK = /\[([^\]]+)\]\(([^)\s]+)\)/g;
const RE_MD_BOLD = /\*\*([^*]+)\*\*/g;
const RE_MD_ITALIC = /__([^_]+)__/g;
const RE_MD_CODE = /`([^`]+)`/g;

/** `format_lang` — `{0}`/`{1}` plus sequential `{}` placeholders. */
export function formatLang(template, args = []) {
  const text = String(template ?? '');
  let out = '';
  let rest = text;
  let sequential = 0;
  while (rest.includes('{')) {
    const open = rest.indexOf('{');
    out += rest.slice(0, open);
    rest = rest.slice(open);
    const close = rest.indexOf('}');
    if (close === -1) break;
    const key = rest.slice(1, close);
    let index = null;
    if (key === '') {
      index = sequential;
      sequential += 1;
    } else if (/^\d+$/.test(key) && (key === '0' || !key.startsWith('0'))) {
      index = Number(key);
    }
    const value = index === null ? undefined : args[index];
    out += value === undefined ? rest.slice(0, close + 1) : String(value);
    rest = rest.slice(close + 1);
  }
  return out + rest;
}

/** Legacy Markdown used by `strings/langs/*.yml` → Telegram HTML, emoji normalized. */
export function richMd(input, premium = premiumEnabled()) {
  const text = String(input ?? '');
  const s = text
    .replace(RE_MD_LINK, '<a href="$2">$1</a>')
    .replace(RE_MD_BOLD, '<b>$1</b>')
    .replace(RE_MD_ITALIC, '<i>$1</i>')
    .replace(RE_MD_CODE, '<code>$1</code>');
  return normalizeEmojiHtmlMode(s, premium);
}

const VOID_TAGS = new Set(['br', 'hr', 'img', 'input', 'meta', 'link']);

function tagName(token) {
  if (!token.startsWith('<') || !token.endsWith('>')) return null;
  let inner = token.slice(1, -1).trim();
  if (inner.startsWith('!') || inner.startsWith('?')) return null;
  let closing = false;
  if (inner.startsWith('/')) {
    closing = true;
    inner = inner.slice(1).trimStart();
  }
  const match = /^[A-Za-z0-9-]+/.exec(inner);
  if (!match) return null;
  return [closing, match[0].toLowerCase(), inner.endsWith('/')];
}

function tokenize(html) {
  const tokens = [];
  let index = 0;
  while (index < html.length) {
    const ch = html[index];
    if (ch === '<') {
      let cursor = index + 1;
      let quote = null;
      let end = -1;
      while (cursor < html.length) {
        const c = html[cursor];
        if (quote) { if (c === quote) quote = null; }
        else if (c === '"' || c === "'") quote = c;
        else if (c === '>') { end = cursor; break; }
        cursor += 1;
      }
      if (end !== -1) {
        tokens.push(html.slice(index, end + 1));
        index = end + 1;
        continue;
      }
      tokens.push(ch);
      index += 1;
    } else if (ch === '&') {
      let cursor = index + 1;
      while (cursor < html.length && cursor - index <= 10 && /[A-Za-z0-9#]/.test(html[cursor])) cursor += 1;
      if (cursor < html.length && html[cursor] === ';' && cursor > index + 1) {
        tokens.push(html.slice(index, cursor + 1));
        index = cursor + 1;
      } else {
        tokens.push(ch);
        index += 1;
      }
    } else {
      tokens.push(ch);
      index += 1;
    }
  }
  return tokens;
}

/**
 * Truncate HTML to `limit` chars without breaking tags or entities; open tags
 * are closed in reverse order and room is reserved for closers + ellipsis.
 */
export function truncateHtml(html, limit) {
  const normalized = normalizeEmojiHtmlMode(html, premiumEnabled());
  const promoted = promoteMode(normalized);
  const quoted = blockquoteHtml(promoted);
  if ([...quoted].length <= limit) return quoted;
  if (limit === 0) return '';
  const chars = [...quoted];

  // Re-tokenize from the char array so astral characters count as one unit.
  const tokens = [];
  let index = 0;
  while (index < chars.length) {
    const ch = chars[index];
    if (ch === '<') {
      let cursor = index + 1;
      let quote = null;
      let end = -1;
      while (cursor < chars.length) {
        const c = chars[cursor];
        if (quote) { if (c === quote) quote = null; }
        else if (c === '"' || c === "'") quote = c;
        else if (c === '>') { end = cursor; break; }
        cursor += 1;
      }
      if (end !== -1) {
        tokens.push(chars.slice(index, end + 1).join(''));
        index = end + 1;
        continue;
      }
      tokens.push(ch);
      index += 1;
    } else if (ch === '&') {
      let cursor = index + 1;
      while (cursor < chars.length && cursor - index <= 10 && /[A-Za-z0-9#]/.test(chars[cursor])) cursor += 1;
      if (cursor < chars.length && chars[cursor] === ';' && cursor > index + 1) {
        tokens.push(chars.slice(index, cursor + 1).join(''));
        index = cursor + 1;
      } else {
        tokens.push(ch);
        index += 1;
      }
    } else {
      tokens.push(ch);
      index += 1;
    }
  }

  let out = '';
  let outLen = 0;
  const stack = [];
  const closingLen = (names) => names.reduce((sum, name) => sum + [...name].length + 3, 0);
  for (const token of tokens) {
    const tokLen = [...token].length;
    const tag = tagName(token);
    if (tag) {
      const [closing, name, selfClosing] = tag;
      if (closing) {
        const pos = stack.lastIndexOf(name);
        if (pos === -1) continue;
        const reserve = 1 + closingLen(stack.slice(0, pos));
        if (outLen + tokLen + reserve > limit) break;
        out += token;
        outLen += tokLen;
        stack.length = pos;
      } else {
        const opens = !selfClosing && !VOID_TAGS.has(name);
        const reserve = 1 + closingLen(stack) + (opens ? [...name].length + 3 : 0);
        if (outLen + tokLen + reserve > limit) break;
        out += token;
        outLen += tokLen;
        if (opens) stack.push(name);
      }
    } else {
      if (outLen + tokLen + 1 + closingLen(stack) > limit) break;
      out += token;
      outLen += tokLen;
    }
  }
  const closers = [...stack].reverse().map((name) => `</${name}>`).join('');
  return `${out}…${closers}`;
}

/** Caption pipeline: `rich_md` → `promote` → `blockquote` → `truncate(1024)`. */
export function caption(html, limit = 1024) {
  return truncateHtml(richMd(html), limit);
}

export { tokenize };
