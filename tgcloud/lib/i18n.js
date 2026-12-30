/**
 * Localized message helper with safe English fallback.
 */

const EN = Object.freeze({
  start_caption:
    '<b>Chisa</b> — <i>Your group. Your soundtrack.</i>\n' +
    '<blockquote>▸ Instant group &amp; channel music playback\n' +
    '▸ Playlists, autoplay &amp; mobile music-room controls\n' +
    '▸ Moderation, Guardian, filters, AFK &amp; stickers</blockquote>\n' +
    'Tap <b>Commands</b> to explore all 22 categories.',
  help_caption: '<b>Chisa Commands</b>\nSelect a category below:',
  play_usage: 'Usage: <code>/{cmd} &lt;song name or URL&gt;</code> (or reply to audio/video).',
  pong: '<b>Pong!</b> Chisa Serverless control plane is online.',
  settings_caption: '<b>{chat} Settings</b>\nTap any button to change it instantly:',
  language_caption: '<b>Select Language</b>\n50 languages supported — English is used as a fallback.',
  sudo_only: 'This command is for the bot owner / sudo users only.',
  queue_empty: 'The queue is empty.',
  track_removed: 'Track removed from the queue.',
  unknown_callback: 'Action expired or unavailable.',
});

const LOCALES = Object.freeze({
  en: EN,
});

export function t(key, lang = 'en', vars = {}) {
  // Allow `t(key, { vars })` as a shorthand for `t(key, 'en', vars)`.
  if (lang && typeof lang === 'object') {
    vars = lang;
    lang = 'en';
  }
  const dict = LOCALES[lang] || EN;
  let template = dict[key] ?? EN[key] ?? key;
  for (const [k, v] of Object.entries(vars)) {
    template = template.replaceAll(`{${k}}`, String(v));
  }
  return template;
}
