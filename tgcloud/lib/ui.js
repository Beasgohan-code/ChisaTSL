/**
 * Chisa Telegram UI builders preserving exact Multi-MusicBot layout & callbacks.
 */

import { helpKeyboardRows } from './help.js';

export const DEFAULT_SUPPORT_URL = 'https://t.me/ChisaSupport';
export const DEFAULT_UPDATES_URL = 'https://t.me/ChisaUpdates';
export const STOP_CUSTOM_EMOJI_ID = '6066654031588107383';

/** Re-exported so callers keep a single import site for help metadata. */
export { ALL_HELP_CATEGORIES as HELP_CATEGORIES } from './help.js';

export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Private `/start` panel — exact `inline::private_panel` layout:
 * Add Me / Updates+Support / Language / Commands. No Dev button.
 */
export function buildStartKeyboard({ botUsername = 'ChisaBot', updatesUrl = DEFAULT_UPDATES_URL, supportUrl = DEFAULT_SUPPORT_URL } = {}) {
  return {
    inline_keyboard: [
      [{ text: 'Add Me', url: `https://t.me/${botUsername}?startgroup=true`, style: 'primary' }],
      [
        { text: 'Updates', url: updatesUrl, style: 'success' },
        { text: 'Support', url: supportUrl, style: 'success' },
      ],
      [{ text: 'Language', callback_data: 'LG', style: 'primary' }],
      [{ text: 'Commands', callback_data: 'settings_back_helper', style: 'primary' }],
    ],
  };
}

/**
 * Group `/start` panel — exact `inline::start_pannel` layout:
 * [Add Me, Settings] plus a support row when the URLs are configured.
 */
export function buildGroupStartPanel({ botUsername = 'ChisaBot', updatesUrl = DEFAULT_UPDATES_URL, supportUrl = DEFAULT_SUPPORT_URL } = {}) {
  const rows = [[
    { text: 'Add Me', url: `https://t.me/${botUsername}?startgroup=true`, style: 'primary' },
    { text: 'Settings', callback_data: 'settings_helper', style: 'primary' },
  ]];
  const support = [];
  if (String(updatesUrl).startsWith('http')) support.push({ text: 'Updates', url: updatesUrl, style: 'success' });
  if (String(supportUrl).startsWith('http')) support.push({ text: 'Support', url: supportUrl, style: 'success' });
  if (support.length) rows.push(support);
  return { inline_keyboard: rows };
}

/** `inline::support_group_markup` — single Support button used on `/ping`. */
export function buildSupportGroupMarkup({ supportUrl = DEFAULT_SUPPORT_URL } = {}) {
  return { inline_keyboard: [[{ text: 'Support', url: supportUrl, style: 'success' }]] };
}

/** `inline::private_help_panel` — group `/help` deep-link to the private menu. */
export function buildPrivateHelpPanel({ botUsername = 'ChisaBot' } = {}) {
  return {
    inline_keyboard: [[
      {
        text: 'Open Help Menu',
        url: `https://t.me/${botUsername}?start=help`,
        style: 'primary',
      },
    ]],
  };
}

/**
 * Help grid — exact `paginate_help_keyboard` layout: 25 categories (9 music +
 * 16 management) in 4 columns, 6 category rows per page, then a Prev/Close/Next
 * navigation row. Page 0 shows 24 cells + navigation.
 */
export function buildHelpGridKeyboard(page = 0, { close = true } = {}) {
  const { rows } = helpKeyboardRows(page, { close });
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
  chatId = 0,
  vidid = '0',
  paused = false,
  autoplay = true,
  positionSec = 0,
  durationSec = 0,
  premiumEmojis = true,
} = {}) {
  const stopBtn = {
    text: premiumEmojis ? 'sᴛᴏᴘ' : '⏹ sᴛᴏᴘ',
    callback_data: `ADMIN Stop|${chatId}`,
    style: 'danger',
  };
  if (premiumEmojis) {
    stopBtn.icon_custom_emoji_id = STOP_CUSTOM_EMOJI_ID;
  }

  // Exact `rich_panels::main_rows` — 6 rows, upstream callback IDs.
  return {
    inline_keyboard: [
      [{
        text: `${formatClock(positionSec)} ${buildProgressBar(positionSec, durationSec)} ${formatClock(durationSec)}`,
        callback_data: 'GetTimer',
        style: paused ? 'primary' : 'success',
      }],
      [
        paused
          ? { text: 'ʀᴇsᴜᴍᴇ', callback_data: `ADMIN Pp|${chatId}`, style: 'success' }
          : { text: 'ᴘᴀᴜsᴇ', callback_data: `ADMIN Pp|${chatId}`, style: 'primary' },
        { text: 'sᴋɪᴘ', callback_data: `ADMIN Skip|${chatId}`, style: 'primary' },
      ],
      [
        { text: 'ʀᴇᴘʟᴀʏ', callback_data: `ADMIN Replay|${chatId}`, style: 'primary' },
        stopBtn,
      ],
      [
        { text: 'ᴘʟᴀʏʟɪsᴛ', callback_data: `add_playlist ${vidid}`, style: 'success' },
        {
          text: autoplay ? 'ᴀᴜᴛᴏ : ᴏɴ' : 'ᴀᴜᴛᴏ : ᴏғғ',
          callback_data: `AutoplayToggle|${chatId}`,
          style: autoplay ? 'success' : 'primary',
        },
      ],
      [
        { text: 'ᴍᴇɴᴜ', callback_data: `PanelMarkup ${vidid}|${chatId}`, style: 'primary' },
        { text: 'sᴜɢɢᴇsᴛ', callback_data: `GetSuggestions|${chatId}`, style: 'primary' },
      ],
      [
        { text: 'ǫᴜᴇᴜᴇ', callback_data: `GetQueued g|${vidid}`, style: 'primary' },
        { text: 'ᴄʟᴏsᴇ', callback_data: 'close', style: 'danger' },
      ],
    ],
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
} = {}) {
  const p = ((page % 3) + 3) % 3;
  const nav = (pageIndex) => [
    { text: 'ᴘʀᴇᴠ', callback_data: `Pages Back|${pageIndex}|${vidid}|${chatId}`, style: 'primary' },
    { text: 'ʙᴀᴄᴋ', callback_data: `MainMarkup ${vidid}|${chatId}`, style: 'primary' },
    { text: 'ɴᴇxᴛ', callback_data: `Pages Forw|${pageIndex}|${vidid}|${chatId}`, style: 'primary' },
  ];

  if (p === 0) {
    return {
      inline_keyboard: [
        [
          paused
            ? { text: 'ʀᴇsᴜᴍᴇ', callback_data: `ADMIN Pp|${chatId}`, style: 'success' }
            : { text: 'ᴘᴀᴜsᴇ', callback_data: `ADMIN Pp|${chatId}`, style: 'primary' },
          { text: 'sᴋɪᴘ', callback_data: `ADMIN Skip|${chatId}`, style: 'primary' },
          { text: 'sᴛᴏᴘ', callback_data: `ADMIN Stop|${chatId}`, style: 'danger' },
        ],
        [
          { text: 'ǫᴜᴇᴜᴇ', callback_data: `GetQueued g|${vidid}`, style: 'primary' },
          { text: 'ʟᴏᴏᴘ', callback_data: `ADMIN Loop|${chatId}`, style: 'primary' },
        ],
        nav(0),
      ],
    };
  }
  if (p === 1) {
    return {
      inline_keyboard: [
        [
          { text: 'ᴍᴜᴛᴇ', callback_data: `ADMIN Mute|${chatId}`, style: 'danger' },
          { text: 'ᴜɴᴍᴜᴛᴇ', callback_data: `ADMIN Unmute|${chatId}`, style: 'success' },
        ],
        [
          { text: 'sʜᴜғғʟᴇ', callback_data: `ADMIN Shuffle|${chatId}`, style: 'primary' },
          { text: 'ᴠᴏᴛᴇ-sᴋɪᴘ', callback_data: `VSkip|${chatId}`, style: 'primary' },
        ],
        nav(1),
      ],
    };
  }
  return {
    inline_keyboard: [
      [
        { text: '-10s', callback_data: `ADMIN 1|${chatId}`, style: 'primary' },
        { text: '+10s', callback_data: `ADMIN 2|${chatId}`, style: 'primary' },
      ],
      [
        { text: '-30s', callback_data: `ADMIN 3|${chatId}`, style: 'primary' },
        { text: '+30s', callback_data: `ADMIN 4|${chatId}`, style: 'primary' },
      ],
      nav(2),
    ],
  };
}

/** `mm:ss` clock label used inside the progress button. */
export function formatClock(seconds) {
  if (!Number.isFinite(seconds) || seconds <= 0) return '00:00';
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

/**
 * Exact `setting_markup` from `src/utils/inline.rs`.
 */
export function buildSettingMarkup() {
  return {
    inline_keyboard: [
      [
        { text: 'Audio Quality', callback_data: 'AQ', style: 'primary' },
        { text: 'Video Quality', callback_data: 'VQ', style: 'primary' },
      ],
      [
        { text: 'Auth Users', callback_data: 'AU', style: 'primary' },
        { text: 'Language', callback_data: 'LG', style: 'primary' },
      ],
      [
        { text: 'Play Mode', callback_data: 'PM', style: 'primary' },
        { text: 'Clean Mode', callback_data: 'CM', style: 'primary' },
      ],
      [{ text: 'Instant Play', callback_data: 'IP', style: 'success' }],
      [{ text: 'Close', callback_data: 'close', style: 'danger' }],
    ],
  };
}

function qualityBtn(label, cb, selected) {
  return selected
    ? { text: label, callback_data: cb, style: 'success' }
    : { text: label, callback_data: cb };
}

/**
 * Exact `audio_quality_markup` from `src/utils/inline.rs`.
 */
export function buildAudioQualityMarkup(current = 'HIGH') {
  return {
    inline_keyboard: [
      [
        qualityBtn('Low', 'LOW', current === 'LOW'),
        qualityBtn('Medium', 'MEDIUM', current === 'MEDIUM'),
      ],
      [
        qualityBtn('High', 'HIGH', current === 'HIGH'),
        qualityBtn('Studio', 'STUDIO', current === 'STUDIO'),
      ],
      [
        { text: 'Back', callback_data: 'settingsback_helper' },
        { text: 'Close', callback_data: 'close', style: 'danger' },
      ],
    ],
  };
}

/**
 * Exact `video_quality_markup` from `src/utils/inline.rs`.
 */
export function buildVideoQualityMarkup(current = 'HD_720p') {
  return {
    inline_keyboard: [
      [
        qualityBtn('360p', 'SD_360p', current === 'SD_360p'),
        qualityBtn('480p', 'SD_480p', current === 'SD_480p'),
      ],
      [
        qualityBtn('720p', 'HD_720p', current === 'HD_720p'),
        qualityBtn('1080p', 'FHD_1080p', current === 'FHD_1080p'),
      ],
      [
        qualityBtn('2K', 'QHD_2K', current === 'QHD_2K'),
        qualityBtn('4K', 'UHD_4K', current === 'UHD_4K'),
      ],
      [
        { text: 'Back', callback_data: 'settingsback_helper' },
        { text: 'Close', callback_data: 'close', style: 'danger' },
      ],
    ],
  };
}

/**
 * Exact `auth_users_markup` from `src/utils/inline.rs`.
 */
export function buildAuthUsersMarkup(everyoneMode = false) {
  return {
    inline_keyboard: [
      [
        {
          text: everyoneMode ? 'Auth: Everyone' : 'Auth: Admins Only',
          callback_data: 'AUTH',
          style: 'primary',
        },
      ],
      [{ text: 'Auth List', callback_data: 'AUTHLIST', style: 'primary' }],
      [
        { text: 'Back', callback_data: 'settingsback_helper' },
        { text: 'Close', callback_data: 'close', style: 'danger' },
      ],
    ],
  };
}

/**
 * Exact `playmode_users_markup` from `src/utils/inline.rs`.
 */
export function buildPlaymodeUsersMarkup({ direct = true, groupAuth = false, playtypeEveryone = true } = {}) {
  return {
    inline_keyboard: [
      [
        { text: 'Search Mode', callback_data: 'SEARCHANSWER' },
        { text: direct ? 'Direct' : 'Inline', callback_data: 'MODECHANGE', style: 'primary' },
      ],
      [
        { text: 'Auth Mode', callback_data: 'AUTHANSWER' },
        { text: groupAuth ? 'Everyone' : 'Admins Only', callback_data: 'CHANNELMODECHANGE', style: 'primary' },
      ],
      [
        { text: 'Play Type', callback_data: 'PLAYTYPEANSWER' },
        { text: playtypeEveryone ? 'Everyone' : 'Admins Only', callback_data: 'PLAYTYPECHANGE', style: 'primary' },
      ],
      [
        { text: 'Back', callback_data: 'settingsback_helper' },
        { text: 'Close', callback_data: 'close', style: 'danger' },
      ],
    ],
  };
}

/**
 * Exact `cleanmode_settings_markup` from `src/utils/inline.rs`.
 */
export function buildCleanmodeSettingsMarkup({ cleanmode = false, commanddelete = false } = {}) {
  return {
    inline_keyboard: [
      [
        { text: 'Clean Mode', callback_data: 'CMANSWER' },
        { text: cleanmode ? 'Enabled' : 'Disabled', callback_data: 'CLEANMODE', style: cleanmode ? 'success' : 'danger' },
      ],
      [
        { text: 'Command Delete', callback_data: 'COMMANDANSWER' },
        { text: commanddelete ? 'Enabled' : 'Disabled', callback_data: 'COMMANDELMODE', style: commanddelete ? 'success' : 'danger' },
      ],
      [
        { text: 'Back', callback_data: 'settingsback_helper' },
        { text: 'Close', callback_data: 'close', style: 'danger' },
      ],
    ],
  };
}

/**
 * Exact `instantplay_markup` from `src/utils/inline.rs`.
 */
export function buildInstantplayMarkup(enabled = true) {
  return {
    inline_keyboard: [
      [{ text: 'Instant Play', callback_data: 'INSTANTPLAYANSWER' },
        { text: enabled ? 'Enabled' : 'Disabled', callback_data: 'INSTANTPLAYCHANGE', style: enabled ? 'success' : 'danger' },
      ],
      [
        { text: 'Back', callback_data: 'settingsback_helper' },
        { text: 'Close', callback_data: 'close', style: 'danger' },
      ],
    ],
  };
}

/**
 * Exact `stats_buttons` from `src/utils/inline.rs`.
 */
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

export const AVAILABLE_LANGUAGES = Object.freeze([
  ['en', 'English'], ['ar', 'العربية'], ['as', 'অসমীয়া'], ['bg', 'Български'],
  ['bn', 'বাংলা'], ['ckb', 'کوردی'], ['cs', 'Čeština'], ['da', 'Dansk'],
  ['de', 'Deutsch'], ['el', 'Ελληνικά'], ['es', 'Español'], ['fa', 'فارسی'],
  ['fi', 'Suomi'], ['fil', 'Filipino'], ['fr', 'Français'], ['gu', 'ગુજરાતી'],
  ['he', 'עברית'], ['hi', 'हिन्दी'], ['hu', 'Magyar'], ['id', 'Indonesia'],
  ['it', 'Italiano'], ['ja', '日本語'], ['kn', 'ಕನ್ನಡ'], ['ko', '한국어'],
  ['ml', 'മലയാളം'], ['mr', 'मराठी'], ['ms', 'Melayu'], ['my', 'မြန်မာ'],
  ['ne', 'नेपाली'], ['nl', 'Nederlands'], ['no', 'Norsk'], ['or', 'ଓଡ଼ିଆ'],
  ['pa', 'ਪੰਜਾਬੀ'], ['pl', 'Polski'], ['ps', 'پښتو'], ['pt', 'Português'],
  ['ro', 'Română'], ['ru', 'Русский'], ['si', 'සිංහල'], ['sk', 'Slovenčina'],
  ['sv', 'Svenska'], ['sw', 'Kiswahili'], ['ta', 'தமிழ்'], ['te', 'తెలుగు'],
  ['th', 'ไทย'], ['tr', 'Türkçe'], ['uk', 'Українська'], ['ur', 'اردو'],
  ['vi', 'Tiếng Việt'], ['zh', '中文'],
]);

/**
 * Exact 2-column `languages_keyboard` from `src/utils/inline.rs`.
 */
export function buildLanguagesKeyboard(currentLang = 'en') {
  const rows = [];
  for (let i = 0; i < AVAILABLE_LANGUAGES.length; i += 2) {
    rows.push(
      AVAILABLE_LANGUAGES.slice(i, i + 2).map(([code, name]) => ({
        text: name,
        callback_data: `languages:${code}`,
        ...(code === currentLang ? { style: 'success' } : {}),
      })),
    );
  }
  rows.push([
    { text: 'Back', callback_data: 'settingsback_helper' },
    { text: 'Close', callback_data: 'close', style: 'danger' },
  ]);
  return { inline_keyboard: rows };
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
