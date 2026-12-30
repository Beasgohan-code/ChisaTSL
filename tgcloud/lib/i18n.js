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
  unknown_callback: 'Action expired or unavailable.',
});

const LOCALES = Object.freeze({
  en: EN,
});

export function t(key, lang = 'en', vars = {}) {
  const dict = LOCALES[lang] || EN;
  let template = dict[key] ?? EN[key] ?? key;
  for (const [k, v] of Object.entries(vars)) {
    template = template.replaceAll(`{${k}}`, String(v));
  }
  return template;
}
