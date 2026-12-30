/**
 * Localized message helper — exact port of `src/utils/i18n.rs`.
 *
 * All 50 upstream `strings/langs/*.yml` catalogues are shipped as string packs
 * (`tgcloud/data/strings/*.js`). English is eager; every other locale is a lazy
 * dynamic import. Lookup order matches upstream `I18n::get`:
 *   requested locale -> English -> the raw key itself.
 * A translation is only used when it declares the same `{0}`/`{1}` placeholder
 * set as English (`usable_translation`), so half-translated packs never break a
 * template.
 */
import { ENGLISH_PACK, LANGUAGE_CODES, LANGUAGE_NAMES, LOADERS, packFor, primePack } from '../data/strings/index.js';
import { markdownToHtml, stripPremiumEmoji } from './texts_en.js';
import { formatLang, richMd } from './rich_msg.js';
import { normalizeEmojiHtmlMode, premiumEnabled } from './premium_emoji.js';

/** Legacy keys the JS port used before the full catalogue was imported. */
const LEGACY_ALIASES = Object.freeze({
  start_headline: 'general_1',
  start_caption: 'start_1',
  start_alive: 'start_7',
  help_private_caption: 'help_1',
  help_group_caption: 'help_2',
  help_menu_title: 'help_menu_title',
  settings_caption: 'setting_1',
  language_caption: 'lang_1',
  language_changed: 'lang_2',
  language_invalid: 'lang_invalid',
  ping_check_title: 'ping_check_title',
});

const packCache = new Map([['en', ENGLISH_PACK]]);

function resolveKey(key) {
  if (ENGLISH_PACK[key] !== undefined) return key;
  return LEGACY_ALIASES[key] || key;
}

function placeholders(text) {
  const found = String(text ?? '').match(/\{\d+\}/g) || [];
  return [...new Set(found)].sort().join(',');
}

/** `usable_translation`: non-empty and the same `{n}` field set as English. */
function usableTranslation(text, english) {
  if (!text || !String(text).trim()) return false;
  if (english === undefined) return true;
  return placeholders(text) === placeholders(english);
}

/** Raw lookup: requested locale -> English -> key. Emoji tags normalized. */
export function tr(key, lang = 'en', options = {}) {
  const resolved = resolveKey(key);
  const english = ENGLISH_PACK[resolved];
  const pack = packCache.get(String(lang || 'en').toLowerCase());
  const translated = pack ? pack[resolved] : undefined;
  const text = usableTranslation(translated, english)
    ? translated
    : (english !== undefined && String(english).trim() ? english : resolved);
  return normalizeEmojiHtmlMode(text, options.premium ?? premiumEnabled());
}

/** `trf` — raw lookup plus `{0}`/`{1}` substitution (no Markdown pass). */
export function trf(key, lang = 'en', args = [], options = {}) {
  return formatLang(tr(key, lang, options), args);
}

/** Markdown-aware lookup used by every outgoing caption (`rich_md` upstream). */
export function tm(key, lang = 'en', args = [], options = {}) {
  return richMd(formatLang(tr(key, lang, options), args), options.premium ?? premiumEnabled());
}

/**
 * Translate a key (backwards-compatible signature).
 *
 * `t(key, vars)`, `t(key, lang, vars)` and `t(key, lang, vars, options)` are all
 * accepted. `vars` may be an object (`{chat: 'x'}`) or an array for positional
 * templates. `options.premium === false` strips `<tg-emoji>` wrappers.
 */
export function t(key, lang = 'en', vars = {}, options = {}) {
  if (lang && typeof lang === 'object') {
    options = vars && typeof vars === 'object' && !Array.isArray(vars) ? vars : {};
    vars = lang;
    lang = 'en';
  } else if (Array.isArray(lang)) {
    options = vars && typeof vars === 'object' ? vars : {};
    vars = lang;
    lang = 'en';
  }
  const premium = options?.premium ?? premiumEnabled();
  let text = tr(key, lang, { premium });
  if (Array.isArray(vars)) {
    vars.forEach((value, index) => {
      text = text.replaceAll(`{${index}}`, String(value));
    });
  } else if (vars && typeof vars === 'object') {
    for (const [name, value] of Object.entries(vars)) {
      text = text.replaceAll(`{${name}}`, String(value));
    }
  }
  // Upstream sends catalogue text through `rich_md` before Telegram.
  return richMd(text, premium);
}

/** True when a locale has a real catalogue (all 50 upstream locales do). */
export function hasLocale(lang) {
  return LANGUAGE_CODES.includes(String(lang || '').toLowerCase());
}

/** Sorted locale codes, exactly like `I18n::available_languages`. */
export function availableLanguages() {
  return [...LANGUAGE_CODES];
}

/** Native display name from each pack's `name` key (`🏴 English`). */
export function languageName(code) {
  const key = String(code || '').toLowerCase();
  const name = packCache.get(key)?.name ?? LANGUAGE_NAMES[key];
  return name && String(name).trim() ? name : key.toUpperCase();
}

/** All locales with their native names, for `/lang`. */
export function languageList() {
  return availableLanguages().map((code) => [code, languageName(code)]);
}

/** Preload a locale pack (used by `/lang` before rendering its own labels). */
export async function preloadLanguage(code) {
  const key = String(code || '').toLowerCase();
  if (packCache.has(key)) return packCache.get(key);
  const pack = await packFor(key);
  if (pack) packCache.set(key, pack);
  return pack;
}

/** Locale codes that failed to load (should always be empty). */
export function missingLoaders() {
  return availableLanguages().filter((code) => !LOADERS[code]);
}

export { ENGLISH_PACK as EN, stripPremiumEmoji, markdownToHtml, primePack };
