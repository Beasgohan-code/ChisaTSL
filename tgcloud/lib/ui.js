/**
 * Chisa Telegram UI builders preserving exact Multi-MusicBot layout & callbacks.
 */

import { helpKeyboardRows } from './help.js';
import {
  audioQualityRows,
  authUsersRows,
  cleanmodeRows,
  fmtSecs,
  instantplayRows,
  languageRows,
  mainRows,
  menuPagesRows,
  nowPlayingStateBody,
  pbtn,
  pbtnUrl,
  playmodeUsersRows,
  settingRows,
} from './panels.js';
import { emojiId } from './premium_emoji.js';
import { languageList, tr } from './i18n.js';
import { videoQualityRows } from './panels.js';

export const DEFAULT_SUPPORT_URL = 'https://t.me/ChisaSupport';
export const DEFAULT_UPDATES_URL = 'https://t.me/ChisaUpdates';
/** `emoji_id("STOP")` — Fiona pack id, exactly what `pbtn(.., Some("STOP"))` sends. */
export const STOP_CUSTOM_EMOJI_ID = emojiId('STOP');

/** Re-exported so callers keep a single import site for help metadata. */
export { ALL_HELP_CATEGORIES as HELP_CATEGORIES } from './help.js';

export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** Premium-emoji labelled button using the localized `S_B_*` keys. */
function sbtn(key, callbackDataOrUrl, { lang = 'en', style = null, icon = null, url = false } = {}) {
  const label = tr(key, lang);
  return url
    ? pbtnUrl(label, callbackDataOrUrl, style, icon)
    : pbtn(label, callbackDataOrUrl, style, icon);
}

/**
 * Private `/start` panel — exact `inline::private_panel`:
 * [Add Me] / [Updates, Support] / [Language `LG`] / [Commands `settings_back_helper`].
 */
export function buildStartKeyboard({
  botUsername = 'ChisaBot',
  updatesUrl = DEFAULT_UPDATES_URL,
  supportUrl = DEFAULT_SUPPORT_URL,
  lang = 'en',
} = {}) {
  return {
    inline_keyboard: [
      [sbtn('S_B_5', `https://t.me/${botUsername}?startgroup=true`, { lang, style: 'primary', icon: 'BOT', url: true })],
      [
        sbtn('S_B_4', updatesUrl, { lang, style: 'success', icon: 'MEGAPHONE', url: true }),
        sbtn('S_B_3', supportUrl, { lang, style: 'success', icon: 'CHAT_BUBBLE', url: true }),
      ],
      [sbtn('ST_B_6', 'LG', { lang, style: 'primary', icon: 'GLOBE_LANG' })],
      [sbtn('S_B_8', 'settings_back_helper', { lang, style: 'primary', icon: 'GRID' })],
    ],
  };
}

/**
 * Group `/start` panel — exact `inline::start_pannel`:
 * [Add Me, Settings `settings_helper`] plus the support row when configured.
 */
export function buildGroupStartPanel({
  botUsername = 'ChisaBot',
  updatesUrl = DEFAULT_UPDATES_URL,
  supportUrl = DEFAULT_SUPPORT_URL,
  lang = 'en',
} = {}) {
  const rows = [[
    sbtn('S_B_5', `https://t.me/${botUsername}?startgroup=true`, { lang, style: 'primary', icon: 'BOT', url: true }),
    sbtn('S_B_2', 'settings_helper', { lang, style: 'primary', icon: 'SETTINGS' }),
  ]];
  const support = [];
  if (String(updatesUrl).startsWith('http')) {
    support.push(sbtn('S_B_4', updatesUrl, { lang, style: 'success', icon: 'MEGAPHONE', url: true }));
  }
  if (String(supportUrl).startsWith('http')) {
    support.push(sbtn('S_B_3', supportUrl, { lang, style: 'success', icon: 'CHAT_BUBBLE', url: true }));
  }
  if (support.length) rows.push(support);
  return { inline_keyboard: rows };
}

/** `inline::support_group_markup` — the single Support button used by `/ping`. */
export function buildSupportGroupMarkup({ supportUrl = DEFAULT_SUPPORT_URL, lang = 'en' } = {}) {
  return {
    inline_keyboard: [[sbtn('S_B_3', supportUrl, { lang, style: 'success', icon: 'CHAT_BUBBLE', url: true })]],
  };
}

/** `inline::private_help_panel` — group `/help` deep link into the private menu. */
export function buildPrivateHelpPanel({ botUsername = 'ChisaBot', lang = 'en' } = {}) {
  return {
    inline_keyboard: [[
      sbtn('S_B_1', `https://t.me/${botUsername}?start=help`, { lang, style: 'primary', icon: 'GRID', url: true }),
    ]],
  };
}

/**
 * Help grid — exact `paginate_help_keyboard` layout: 25 categories (9 music +
 * 16 management) in 4 columns, 6 category rows per page, then a Prev/Close/Next
 * navigation row. Page 0 shows 24 cells + navigation.
 */
export function buildHelpGridKeyboard(page = 0, { close = true, lang = 'en' } = {}) {
  const { rows } = helpKeyboardRows(page, { close, lang });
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

/** `fmt_secs`-style clock used by the player timer button. */
export function formatClock(seconds) {
  return fmtSecs(Number(seconds) || 0);
}

export function buildProgressBar(positionSec, durationSec, width = 10) {
  if (!Number.isFinite(positionSec) || !Number.isFinite(durationSec) || durationSec <= 0) {
    return '━━━━━━━━━━';
  }
  const ratio = Math.min(1, Math.max(0, positionSec / durationSec));
  const pos = Math.min(width - 1, Math.floor(ratio * width));
  return `${'━'.repeat(pos)}●${'─'.repeat(Math.max(0, width - 1 - pos))}`;
}

/**
 * Now Playing caption — exact `rich_panels::now_playing_state_body`.
 * Accepts the queued-track shape used across this port and maps it onto the
 * upstream fields before rendering.
 */
export function buildPlayerCaption({
  status = 'playing',
  track,
  tracks = null,
  upNext = null,
  autoplay = true,
  lang = 'en',
}) {
  const normalized = (() => {
    if (!track) return {};
    const requestedBy = track.requested_by_name ?? track.requested_by ?? 'User';
    return {
      ...track,
      kind: track.kind ?? (track.media_mode === 'video' ? 'Video' : 'Audio'),
      requested_by: requestedBy,
      requested_by_id: Number(track.requested_by_id ?? track.requested_by ?? 0),
      duration_label: track.duration_label ?? formatDuration(track.duration_sec, track.is_live),
      source_url: track.source_url ?? null,
    };
  })();
  const list = Array.isArray(tracks) && tracks.length ? tracks : (upNext ? [normalized, upNext] : [normalized]);
  return nowPlayingStateBody({
    track: normalized,
    tracks: list,
    autoplay,
    paused: status === 'paused',
    lang,
  });
}

export function buildPlayerKeyboard({
  chatId = 0,
  vidid = '0',
  paused = false,
  autoplay = true,
  positionSec = 0,
  durationSec = 0,
  lang = 'en',
} = {}) {
  return {
    inline_keyboard: mainRows({
      chatId,
      vidid,
      played: formatClock(positionSec),
      duration: formatClock(durationSec),
      percent: durationSec > 0 ? (positionSec / durationSec) * 100 : 0,
      paused,
      autoplay,
      lang,
    }),
  };
}

/**
 * Exact `rich_panels::menu_pages_rows` — the 3-page Controls menu
 * (`PanelMarkup`), each page with Prev / Back / Next navigation.
 */
export function buildControlsMenuKeyboard({
  chatId = 0,
  vidid = '0',
  page = 0,
  paused = false,
  lang = 'en',
} = {}) {
  return { inline_keyboard: menuPagesRows({ chatId, vidid, page, paused, lang }) };
}

export function buildSettingMarkup(lang = 'en') {
  return { inline_keyboard: settingRows(lang) };
}

/** Exact `audio_quality_markup`. */
export function buildAudioQualityMarkup(current = 'HIGH', lang = 'en') {
  return { inline_keyboard: audioQualityRows(lang, current) };
}

/** Exact `video_quality_markup`. */
export function buildVideoQualityMarkup(current = 'HD_720p', lang = 'en') {
  return { inline_keyboard: videoQualityRows(lang, current) };
}

/** Exact `auth_users_markup`. */
export function buildAuthUsersMarkup(everyoneMode = false, lang = 'en') {
  return { inline_keyboard: authUsersRows(lang, everyoneMode) };
}

/** Exact `playmode_users_markup`. */
export function buildPlaymodeUsersMarkup({ direct = true, groupAuth = false, playtypeEveryone = true, lang = 'en' } = {}) {
  return { inline_keyboard: playmodeUsersRows(lang, { direct, groupAuth, playtypeEveryone }) };
}

/** Exact `cleanmode_settings_markup`. */
export function buildCleanmodeSettingsMarkup({ cleanmode = false, commanddelete = false, lang = 'en' } = {}) {
  return { inline_keyboard: cleanmodeRows(lang, { cleanmode, commanddelete }) };
}

/** Exact `instantplay_markup`. */
export function buildInstantplayMarkup(enabled = true, lang = 'en') {
  return { inline_keyboard: instantplayRows(lang, enabled) };
}

export function buildStatsButtons(isSudo = false) {
  const topRow = isSudo
    ? [
        { text: 'Top Overall', callback_data: 'TopOverall', style: 'primary' },
        { text: 'Bot Stats', callback_data: 'bot_stats_sudo', style: 'primary' },
      ]
    : [{ text: 'Top Overall', callback_data: 'TopOverall', style: 'primary' }];

  return {
    inline_keyboard: [
      topRow,
      [{ text: 'Close', callback_data: 'close', style: 'danger' }],
    ],
  };
}

/**
 * Exact `get_stats_markup` from `src/utils/inline.rs`.
 */
export function buildGetStatsMarkup() {
  return {
    inline_keyboard: [
      [{ text: 'Top Stats', callback_data: 'TOPMARKUPGET', style: 'primary' }],
      [
        { text: 'Tracks', callback_data: 'GetStatsNow Tracks|Global' },
        { text: 'Chats', callback_data: 'GetStatsNow Chats|Global' },
      ],
      [
        { text: 'Users', callback_data: 'GetStatsNow Users|Global' },
        { text: 'Here', callback_data: 'GetStatsNow Here|Global' },
      ],
      [
        { text: 'Back', callback_data: 'GlobalStats' },
        { text: 'Close', callback_data: 'close', style: 'danger' },
      ],
    ],
  };
}

/**
 * Exact `back_stats_buttons` from `src/utils/inline.rs`.
 */
export function buildBackStatsButtons() {
  return {
    inline_keyboard: [
      [
        { text: 'Back', callback_data: 'GlobalStats' },
        { text: 'Close', callback_data: 'close', style: 'danger' },
      ],
    ],
  };
}

/**
 * Exact `queue_markup` from `src/utils/inline.rs`.
 */
export function buildQueueMarkup(vidid, cplay) {
  return {
    inline_keyboard: [
      [
        { text: 'Queue List', callback_data: `GetQueued ${cplay}|${vidid}`, style: 'primary' },
        { text: 'Close', callback_data: 'close', style: 'danger' },
      ],
    ],
  };
}

/**
 * Exact `queue_back_markup` from `src/utils/inline.rs`.
 */
export function buildQueueBackMarkup(cplay) {
  return {
    inline_keyboard: [
      [
        { text: 'Back', callback_data: `queue_back_timer ${cplay}` },
        { text: 'Close', callback_data: 'close', style: 'danger' },
      ],
    ],
  };
}

/**
 * Exact `autoplay_markup` from `src/utils/inline.rs`.
 */
export function buildAutoplayMarkup(chatId, enabled = true) {
  return {
    inline_keyboard: [
      [
        {
          text: enabled ? 'Turn Off Autoplay' : 'Turn On Autoplay',
          callback_data: `AutoplayToggle|${chatId}`,
          style: enabled ? 'danger' : 'success',
        },
      ],
      [{ text: 'Close', callback_data: 'close', style: 'danger' }],
    ],
  };
}

/** Native language names straight from the shipped string packs. */
export const AVAILABLE_LANGUAGES = Object.freeze(languageList());

/**
 * Exact 2-column `languages_keyboard` (`inline::languages_keyboard`): native
 * names, current locale marked success, then Back + Close.
 */
export function buildLanguagesKeyboard(currentLang = 'en', lang = 'en') {
  return { inline_keyboard: languageRows(languageList(), currentLang, lang) };
}

/**
 * Compact Queue Card matching Multi-MusicBot's Chat info / Requested by / Track details layout.
 */
export function buildQueueCard({
  chatTitle = 'Unavailable',
  chatId,
  chatUsername = null,
  requesterName = 'User',
  requesterId = 0,
  requesterUsername = null,
  trackTitle = 'Unknown Track',
  source = 'youtube',
  slot = 1,
  mediaMode = 'audio',
  premiumEmojis = true,
} = {}) {
  const safeChat = escapeHtml(chatTitle || 'Unavailable');
  const safeUser = escapeHtml(requesterName || 'User');
  const safeTitle = escapeHtml(String(trackTitle || 'Unknown Track').slice(0, 72));
  const chatUser = chatUsername ? `@${escapeHtml(chatUsername)}` : '—';
  const reqUser = requesterUsername ? `@${escapeHtml(requesterUsername)}` : '—';
  const reqLink = requesterId ? `<a href="tg://user?id=${requesterId}">${safeUser}</a>` : safeUser;
  const modeLabel = mediaMode === 'video' ? 'Video' : 'Audio';
  const emojiLabel = premiumEmojis ? 'Premium' : 'Unicode';

  return [
    `<b>Added to Queue (#${slot})</b>`,
    `<blockquote><b>Chat info</b>\n▸ Name: ${safeChat}\n▸ ID: <code>${chatId}</code>\n▸ Username: ${chatUser}</blockquote>`,
    `<blockquote><b>Requested by</b>\n▸ Name: ${reqLink}\n▸ ID: <code>${requesterId}</code>\n▸ Username: ${reqUser}</blockquote>`,
    `<blockquote><b>Track details</b>\n▸ Title: <b>${safeTitle}</b>\n▸ Source: <i>${escapeHtml(source)}</i>\n▸ Slot: <code>#${slot}</code></blockquote>`,
    `<i>Requested mode: ${modeLabel} · Emoji: ${emojiLabel}</i>`,
  ].join('\n');
}

/**
 * Classic Ping card caption.
 */
export function buildPingCard({ latencyMs = 0, uptimeLabel = '0m', hostMemPct = null } = {}) {
  const lines = [
    '<b>Chisa · Ping</b>',
    `<blockquote>▸ Latency: <code>${Math.round(latencyMs)}ms</code>`,
    `▸ Uptime: <code>${escapeHtml(uptimeLabel)}</code>`,
  ];
  if (hostMemPct !== null) {
    lines.push(`▸ Memory: <code>${hostMemPct}%</code>`);
  }
  lines.push('▸ Runtime: <i>Telegram Serverless</i></blockquote>');
  return lines.join('\n');
}

/**
 * Global Stats card caption.
 */
export function buildStatsCard({ users = 0, chats = 0, tracks = 0, activeSessions = 0 } = {}) {
  return [
    '<b>Chisa Statistics</b>',
    `<blockquote>▸ Users: <code>${users}</code>\n▸ Chats: <code>${chats}</code>\n▸ Queued Tracks: <code>${tracks}</code>\n▸ Active Sessions: <code>${activeSessions}</code></blockquote>`,
  ].join('\n');
}

/**
 * Startup notification card caption (playback explicitly marked Not checked).
 */
export function buildStartupCard({ botName = 'Chisa', botUsername = 'ChisaBot', version = '1.0.0' } = {}) {
  return [
    '<b>#BotStarted</b>',
    `<blockquote>▸ Bot: ${escapeHtml(botName)} (@${escapeHtml(botUsername)})\n▸ Version: <code>${escapeHtml(version)}</code>\n▸ Control Plane: <i>Telegram Serverless</i>\n▸ Playback: <b>Not checked</b></blockquote>`,
  ].join('\n');
}

/**
 * Shutdown notification card caption.
 */
export function buildShutdownCard({ botName = 'Chisa', botUsername = 'ChisaBot', uptimeLabel = '0m', stoppedAt = '' } = {}) {
  return [
    '<b>#BotStopped</b>',
    `<blockquote>▸ Bot: ${escapeHtml(botName)} (@${escapeHtml(botUsername)})\n▸ Uptime: <code>${escapeHtml(uptimeLabel)}</code>\n▸ Stopped at: <code>${escapeHtml(stoppedAt)}</code></blockquote>`,
  ].join('\n');
}
