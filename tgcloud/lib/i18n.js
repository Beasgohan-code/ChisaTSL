/**
 * Localized message helper with safe English fallback.
 *
 * The English catalogue is ported verbatim from the upstream bot
 * (`strings/langs/en.yml`) so captions, emoji and wording match 1:1. The
 * remaining 49 locales are selectable and persisted; their bodies still fall
 * back to English until `strings/langs/*.yml` are ported.
 */

import { EN_UPSTREAM_TEXT, markdownToHtml, stripPremiumEmoji } from './texts_en.js';

const EN = Object.freeze({
  // Upstream templates (verbatim, premium emoji preserved)
  start_headline: EN_UPSTREAM_TEXT.welcome_headline,
  start_caption: markdownToHtml(EN_UPSTREAM_TEXT.start_1),
  start_alive: EN_UPSTREAM_TEXT.start_7,
  help_private_caption: EN_UPSTREAM_TEXT.help_1,
  help_group_caption: EN_UPSTREAM_TEXT.help_2,
  help_menu_title: EN_UPSTREAM_TEXT.help_menu_title,
  settings_caption: markdownToHtml(EN_UPSTREAM_TEXT.setting_1),
  language_caption: markdownToHtml(EN_UPSTREAM_TEXT.lang_1),
  language_changed: EN_UPSTREAM_TEXT.lang_2,
  language_invalid: EN_UPSTREAM_TEXT.lang_invalid,
  ping_check_title: EN_UPSTREAM_TEXT.ping_check_title,
  help_caption: `${EN_UPSTREAM_TEXT.help_menu_title}\n\n${EN_UPSTREAM_TEXT.help_2}`,

  // Bot-authored strings
  play_usage: 'Usage: <code>/{cmd} &lt;song name or URL&gt;</code> (or reply to audio/video).',
  pong: '<b>Pong!</b> Chisa Serverless control plane is online.',
  sudo_only: 'This command is for the bot owner / sudo users only.',
  admin_only: 'This command is for chat admins only.',
  queue_empty: 'The queue is empty.',
  track_removed: 'Track removed from the queue.',
  unknown_callback: 'Action expired or unavailable.',
});

const LOCALES = Object.freeze({
  en: EN,
});

/**
 * Translate a key.
 *
 * `vars` may be an object (`{chat: 'x'}`) or an array for positional
 * `{0}` / `{1}` templates exactly like the Rust `format_lang` helper.
 * `options.premium === false` strips `<tg-emoji>` tags.
 */
export function t(key, lang = 'en', vars = {}, options = {}) {
  // Allow `t(key, { vars })` as a shorthand for `t(key, 'en', vars)`.
  if (lang && typeof lang === 'object') {
    options = vars && typeof vars === 'object' ? vars : {};
    vars = lang;
    lang = 'en';
  }
  const dict = LOCALES[lang] || EN;
  let template = dict[key] ?? EN[key] ?? key;

  if (Array.isArray(vars)) {
    vars.forEach((value, index) => {
      template = template.replaceAll(`{${index}}`, String(value));
    });
  } else if (vars && typeof vars === 'object') {
    for (const [k, v] of Object.entries(vars)) {
      template = template.replaceAll(`{${k}}`, String(v));
    }
  }

  if (options?.premium === false) {
    template = stripPremiumEmoji(template);
  }
  return template;
}

/** True when a locale has a real catalogue (currently only English). */
export function hasLocale(lang) {
  return Object.prototype.hasOwnProperty.call(LOCALES, lang);
}

export { stripPremiumEmoji, markdownToHtml };
