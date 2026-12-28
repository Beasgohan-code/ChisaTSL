/**
 * Chisa Telegram UI builders preserving exact Multi-MusicBot layout & callbacks.
 */

export const DEFAULT_SUPPORT_URL = 'https://t.me/ChisaSupport';
export const DEFAULT_UPDATES_URL = 'https://t.me/ChisaUpdates';
export const STOP_CUSTOM_EMOJI_ID = '6066654031588107383';

export const HELP_CATEGORIES = Object.freeze([
  ['play', 'Play'], ['playlist', 'Playlist'], ['queue', 'Queue'], ['controls', 'Controls'],
  ['channel', 'Channel'], ['lyrics', 'Lyrics'], ['search', 'Search'], ['radio', 'Radio'],
  ['admin', 'Admin'], ['bans', 'Bans'], ['warns', 'Warns'], ['locks', 'Locks'],
  ['flood', 'Flood'], ['guardian', 'Guardian'], ['filters', 'Filters'], ['notes', 'Notes'],
  ['greetings', 'Greetings'], ['afk', 'AFK'], ['tagall', 'Tag All'], ['stickers', 'Stickers'],
  ['quotly', 'Quotly'], ['dev', 'Dev'],
]);

export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function buildStartKeyboard({ botUsername = 'ChisaBot', updatesUrl = DEFAULT_UPDATES_URL, supportUrl = DEFAULT_SUPPORT_URL } = {}) {
  // Exact 4-row Dev-free layout from Multi-MusicBot
  return {
    inline_keyboard: [
      [{ text: 'Add Me', url: `https://t.me/${botUsername}?startgroup=true`, style: 'primary' }],
      [
        { text: 'Updates', url: updatesUrl },
        { text: 'Support', url: supportUrl },
      ],
      [{ text: 'Language', callback_data: 'lang_menu', style: 'primary' }],
      [{ text: 'Commands', callback_data: 'help_menu' }],
    ],
  };
}

export function buildHelpGridKeyboard() {
  // 22 categories in 4 columns (6 rows, last row partial) + separate navigation row
  const rows = [];
  for (let i = 0; i < HELP_CATEGORIES.length; i += 4) {
    rows.push(
      HELP_CATEGORIES.slice(i, i + 4).map(([key, label]) => ({
        text: label,
        callback_data: `help_cat:${key}`,
      })),
    );
  }
  rows.push([
    { text: 'Back', callback_data: 'settings_back', style: 'primary' },
    { text: 'Close', callback_data: 'close', style: 'danger' },
  ]);
  return { inline_keyboard: rows };
}

export function formatDuration(seconds, isLive = false) {
  if (isLive) return 'LIVE';
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds < 0) {
    return 'Unknown';
  }
  const total = Math.floor(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

export function buildProgressBar(positionSec, durationSec, width = 10) {
  if (!Number.isFinite(positionSec) || !Number.isFinite(durationSec) || durationSec <= 0) {
    return '━━━━━━━━━━';
  }
  const ratio = Math.min(1, Math.max(0, positionSec / durationSec));
  const pos = Math.min(width - 1, Math.floor(ratio * width));
  return `${'━'.repeat(pos)}●${'─'.repeat(Math.max(0, width - 1 - pos))}`;
}

export function buildPlayerCaption({
  status = 'playing',
  track,
  upNext = null,
  positionSec = 0,
  autoplay = true,
}) {
  const heading = status === 'paused' ? 'Chisa · Paused' : 'Chisa · Playing';
  const title = escapeHtml(String(track?.title || 'Unknown Track').slice(0, 72));
  const dur = formatDuration(track?.duration_sec, track?.is_live);
  const mediaMode = escapeHtml(track?.media_mode === 'video' ? 'Video' : 'Audio');
  const requesterName = escapeHtml(track?.requested_by_name || 'User');
  const requesterId = track?.requested_by || 0;
  const requesterLink = requesterId
    ? `<a href="tg://user?id=${requesterId}">${requesterName}</a>`
    : requesterName;

  const lines = [
    `<b>${heading}</b>`,
    `<b>${title}</b>`,
    `<blockquote>▸ Duration: <code>${dur}</code>\n▸ Type: <i>${mediaMode}</i>\n▸ Requested by: ${requesterLink}</blockquote>`,
  ];

  if (upNext) {
    const nextTitle = escapeHtml(String(upNext.title || 'Unknown Track').slice(0, 60));
    const nextDur = formatDuration(upNext.duration_sec, upNext.is_live);
    lines.push(
      `<blockquote><b>Up Next</b>\n${nextTitle}\n<code>${nextDur}</code></blockquote>`,
    );
  } else {
    lines.push(
      autoplay
        ? '<blockquote><b>Up Next</b>\nAutoplay enabled</blockquote>'
        : '<blockquote>Queue empty · /play</blockquote>',
    );
  }

  return lines.join('\n');
}

export function buildPlayerKeyboard({
  paused = false,
  autoplay = true,
  positionSec = 0,
  durationSec = 0,
  premiumEmojis = true,
} = {}) {
  const stopBtn = {
    text: premiumEmojis ? 'Stop' : '⏹ Stop',
    callback_data: 'player:stop',
    style: 'danger',
  };
  if (premiumEmojis) {
    stopBtn.icon_custom_emoji_id = STOP_CUSTOM_EMOJI_ID;
  }

  // Exact 6-row layout from Multi-MusicBot
  return {
    inline_keyboard: [
      [
        {
          text: `${buildProgressBar(positionSec, durationSec)}`,
          callback_data: 'player:progress',
          style: paused ? 'primary' : 'success',
        },
      ],
      [
        paused
          ? { text: 'Resume', callback_data: 'player:resume', style: 'success' }
          : { text: 'Pause', callback_data: 'player:pause', style: 'primary' },
        { text: 'Skip', callback_data: 'player:skip', style: 'primary' },
      ],
      [
        { text: 'Replay', callback_data: 'player:replay', style: 'primary' },
        stopBtn,
      ],
      [
        { text: 'Playlist', callback_data: 'player:playlist', style: 'success' },
        {
          text: autoplay ? 'Autoplay: ON' : 'Autoplay: OFF',
          callback_data: 'player:autoplay',
          style: autoplay ? 'success' : 'primary',
        },
      ],
      [
        { text: 'Controls', callback_data: 'player:controls', style: 'primary' },
        { text: 'Suggestions', callback_data: 'player:suggestions', style: 'primary' },
      ],
      [
        { text: 'Queue', callback_data: 'player:queue', style: 'primary' },
        { text: 'Close', callback_data: 'player:close', style: 'danger' },
      ],
    ],
  };
}
