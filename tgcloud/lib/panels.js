/**
 * Exact port of upstream `src/utils/rich_panels.rs` + `src/utils/inline.rs`
 * panel builders: Now Playing caption, player/main keyboard, 3-page controls
 * menu, settings panel and every settings sub-menu.
 *
 * Labels resolve through the string packs (`panel_btn_*`, `ST_B_*`,
 * `BACK_BUTTON`, `CLOSE_BUTTON`) so localized packs keep working.
 */
import { tr } from './i18n.js';
import { BLANK_BTN_TEXT, emojiId, pe } from './premium_emoji.js';
import { formatLang } from './rich_msg.js';

/** `PanelTexts::get` — localized value, else the hard-coded default. */
export function panelText(key, fallback, lang = 'en') {
  const value = tr(key, lang);
  return value === key || value === '' || value === undefined ? fallback : value;
}

/** `pbtn` — labelled button with an optional premium icon. */
export function pbtn(text, callbackData, style = null, emojiKey = null) {
  const button = { text: String(text), callback_data: String(callbackData) };
  if (style) button.style = style;
  const icon = emojiKey ? emojiId(emojiKey) : null;
  if (icon) button.icon_custom_emoji_id = icon;
  return button;
}

/** `pbtn_icon` — icon-only button. */
export function pbtnIcon(callbackData, style = null, emojiKey = null) {
  return pbtn(BLANK_BTN_TEXT, callbackData, style, emojiKey);
}

/** `pbtn_url` — styled URL button. */
export function pbtnUrl(text, url, style = null, emojiKey = null) {
  const button = { text: String(text), url: String(url) };
  if (style) button.style = style;
  const icon = emojiKey ? emojiId(emojiKey) : null;
  if (icon) button.icon_custom_emoji_id = icon;
  return button;
}

/** `fmt_secs` — `MM:SS`, or `HH:MM:SS` past an hour. */
export function fmtSecs(secs) {
  const total = Math.max(0, Math.floor(Number(secs) || 0));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n) => String(n).padStart(2, '0');
  return h > 0 ? `${pad(h)}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

/** Exact 10-slot Xeno progress bar; non-finite percent is 0, never "complete". */
export function xenoBar(pct) {
  const value = Number.isFinite(Number(pct)) ? Math.min(100, Math.max(0, Number(pct))) : 0;
  const filled = value <= 10 ? 0
    : value <= 20 ? 1
      : value <= 30 ? 2
        : value <= 40 ? 3
          : value <= 50 ? 4
            : value <= 60 ? 5
              : value <= 70 ? 6
                : value <= 80 ? 7
                  : value <= 95 ? 8 : 9;
  return `${'—'.repeat(filled)}◉${'—'.repeat(9 - filled)}`;
}

/** `source_label` — localized stream kind label. */
export function sourceLabel(kind, lang = 'en') {
  const map = {
    Audio: ['panel_source_audio', 'ᴀᴜᴅɪᴏ sᴛʀᴇᴀᴍ'],
    Video: ['panel_source_video', 'ᴠɪᴅᴇᴏ sᴛʀᴇᴀᴍ'],
    LiveRadio: ['panel_source_live_stream', 'ʟɪᴠᴇ sᴛʀᴇᴀᴍ'],
    TelegramAudio: ['panel_source_telegram_audio', 'ᴛᴇʟᴇɢʀᴀᴍ ᴀᴜᴅɪᴏ'],
    TelegramVideo: ['panel_source_telegram_video', 'ᴛᴇʟᴇɢʀᴀᴍ ᴠɪᴅᴇᴏ'],
  };
  const [key, fallback] = map[kind] || map.Audio;
  return panelText(key, fallback, lang);
}

/** Bound visible metadata by Unicode scalar values before escaping. */
export function compactText(text, limit) {
  const chars = [...String(text ?? '').trim()].map((c) => (/[\u0000-\u001F\u007F]/.test(c) ? ' ' : c));
  const head = chars.slice(0, limit).join('');
  return chars.length > limit ? `${head}…` : head;
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** Only ordinary http(s) links are rendered; anything else stays plain text. */
export function trackTitleHtml(title, sourceUrl) {
  const raw = String(title ?? '').trim() || 'Untitled track';
  const label = escapeHtml(compactText(raw, 72));
  const url = String(sourceUrl ?? '');
  if (url && url.length <= 256) {
    try {
      const parsed = new URL(url);
      if ((parsed.protocol === 'https:' || parsed.protocol === 'http:')
        && parsed.hostname && !parsed.username && !parsed.password) {
        return `<a href="${escapeHtml(parsed.toString())}">${label}</a>`;
      }
    } catch {
      /* not a URL — keep plain text */
    }
  }
  return label;
}

/** A missing duration is not the same as a zero-second live broadcast. */
export function durationLabel(track, lang = 'en') {
  if (track?.kind === 'LiveRadio') return panelText('panel_duration_live', 'LIVE', lang);
  const label = String(track?.duration_label ?? '').trim();
  if (label) return compactText(label, 16);
  const secs = Number(track?.duration_secs ?? track?.duration_sec ?? 0);
  if (secs > 0) return fmtSecs(secs);
  return panelText('panel_duration_unknown', 'Unknown', lang);
}

export function requesterHtml(track) {
  const name = String(track?.requested_by ?? '').trim()
    || (Number(track?.requested_by_id ?? 0) === 0 ? 'Autoplay' : 'Unknown requester');
  const label = escapeHtml(compactText(name, 32));
  const id = Number(track?.requested_by_id ?? 0);
  return id > 0 ? `<a href="tg://user?id=${id}">${label}</a>` : label;
}

function nextPreviewBlock(content) {
  return `<blockquote>${content}</blockquote>`;
}

/** `next_html` — the Up Next block inside the same caption. */
export function nextHtml(tracks = [], autoplay = true, lang = 'en') {
  if (tracks.length <= 1) {
    return autoplay
      ? nextPreviewBlock(formatLang(panelText('panel_up_next_autoplay', '{0} <i>ᴜᴘ ɴᴇxᴛ : ᴀᴜᴛᴏᴘʟᴀʏ ᴡɪʟʟ ᴀᴅᴅ ᴀ sɪᴍɪʟᴀʀ sᴏɴɢ</i>', lang), [pe('SPARKLES_AI')]))
      : nextPreviewBlock(formatLang(panelText('panel_up_next_empty', '{0} <i>ǫᴜᴇᴜᴇ ᴇᴍᴘᴛʏ · /play</i>', lang), [pe('QUEUE_LIST')]));
  }
  const next = tracks[1];
  const template = panelText('panel_up_next', '{0} <b>ᴜᴘ ɴᴇxᴛ :</b> {1}\n⏱ {2}  ·  👤 {3}', lang)
    .replaceAll('⏱', pe('CLOCK_DURATION'))
    .replaceAll('👤', pe('USER'));
  return nextPreviewBlock(formatLang(template, [
    pe('NEXT_TRACK'),
    `\n<b>${trackTitleHtml(next?.title, next?.source_url)}</b>`,
    `<code>${escapeHtml(durationLabel(next, lang))}</code>`,
    requesterHtml(next),
  ]));
}

/**
 * `now_playing_state_body` — the live Now Playing caption.
 * `track`/`tracks` accept the queued-track shape used across this port.
 */
export function nowPlayingStateBody({
  track = {},
  tracks = null,
  autoplay = true,
  paused = false,
  lang = 'en',
} = {}) {
  const list = Array.isArray(tracks) ? tracks : [track];
  const titleLink = trackTitleHtml(track.title, track.source_url);
  const dur = escapeHtml(durationLabel(track, lang));
  const baseRequester = requesterHtml(track);
  const user = Number(track.requested_by_id ?? 0) === 0 ? `${pe('SPARKLES_AI')} ${baseRequester}` : baseRequester;
  const src = sourceLabel(track.kind, lang);
  const started = paused
    ? panelText('panel_paused', 'sᴛʀᴇᴀᴍ ᴘᴀᴜsᴇᴅ', lang)
    : panelText('panel_started_streaming', 'sᴛᴀʀᴛᴇᴅ sᴛʀᴇᴀᴍɪɴɢ', lang);
  const notes = pe(paused ? 'PAUSE' : 'DOUBLE_MUSIC_NOTES');
  const durLabel = panelText('panel_duration_label', 'ᴅᴜʀᴀᴛɪᴏɴ :', lang);
  const reqLabel = panelText('panel_requested_by_label', 'ʀᴇǫᴜᴇsᴛᴇᴅ ʙʏ :', lang);
  return `${notes} <b>Chisa</b> · <i>${escapeHtml(started)}</i>\n\n`
    + `${pe('MUSIC_NOTE')} <b>${titleLink}</b>\n\n`
    + `<blockquote>${pe('CLOCK_DURATION')} <b>${escapeHtml(durLabel)}</b> <code>${dur}</code> · <i>${escapeHtml(src)}</i>\n`
    + `${pe('USER')} <b>${escapeHtml(reqLabel)}</b> ${user}</blockquote>\n\n`
    + nextHtml(list, autoplay, lang);
}

/** `main_rows` — 6-row live player keyboard. */
export function mainRows({
  chatId = 0,
  vidid = '0',
  played = '00:00',
  duration = '00:00',
  percent = 0,
  paused = false,
  autoplay = true,
  lang = 'en',
} = {}) {
  const bar = xenoBar(percent);
  const ppStyle = paused ? 'success' : 'primary';
  const ppEmoji = paused ? 'PLAY' : 'PAUSE';
  const autoLabel = autoplay
    ? panelText('panel_btn_auto_on', 'ᴀᴜᴛᴏ : ᴏɴ', lang)
    : panelText('panel_btn_auto_off', 'ᴀᴜᴛᴏ : ᴏғғ', lang);
  return [
    [pbtn(`${played} ${bar} ${duration}`, 'GetTimer', paused ? 'primary' : 'success', 'TIMER')],
    [
      pbtn(panelText(paused ? 'panel_btn_resume' : 'panel_btn_pause', paused ? 'ʀᴇsᴜᴍᴇ' : 'ᴘᴀᴜsᴇ', lang), `ADMIN Pp|${chatId}|m`, ppStyle, ppEmoji),
      pbtn(panelText('panel_btn_skip', 'sᴋɪᴘ', lang), `ADMIN Skip|${chatId}|m`, 'primary', 'NEXT_TRACK'),
    ],
    [
      pbtn(panelText('panel_btn_replay', 'ʀᴇᴘʟᴀʏ', lang), `ADMIN Replay|${chatId}|m`, 'primary', 'REPEAT'),
      pbtn(panelText('panel_btn_stop', 'sᴛᴏᴘ', lang), `ADMIN Stop|${chatId}|m`, 'danger', 'STOP'),
    ],
    [
      pbtn(panelText('panel_btn_playlist', 'ᴘʟᴀʏʟɪsᴛ', lang), `add_playlist ${vidid}`, 'success', 'PLUS'),
      pbtn(autoLabel, `AutoplayToggle|${chatId}`, autoplay ? 'success' : 'primary', autoplay ? 'SPARKLES_AI' : 'BAN_BLOCK'),
    ],
    [
      pbtn(panelText('panel_btn_menu', 'ᴍᴇɴᴜ', lang), `PanelMarkup ${vidid}|${chatId}`, 'primary', 'SLIDERS_EQ'),
      pbtn(panelText('panel_btn_suggest', 'sᴜɢɢᴇsᴛ', lang), `GetSuggestions|${chatId}`, 'primary', 'SPARKLES_AI'),
    ],
    [
      pbtn(panelText('panel_btn_queue', 'ǫᴜᴇᴜᴇ', lang), `GetQueued g|${vidid}`, 'primary', 'QUEUE_LIST'),
      pbtn(panelText('CLOSE_BUTTON', 'ᴄʟᴏsᴇ', lang), 'close', 'danger', 'CLOSE'),
    ],
  ];
}

/** `menu_pages_rows` — one page of the Controls menu (0..2). */
export function menuPagesRows({
  chatId = 0,
  vidid = '0',
  page = 0,
  paused = false,
  lang = 'en',
} = {}) {
  // `ᴘʀᴇᴠ` / `ʙᴀᴄᴋ`(HOME icon, returns to the player) / `ɴᴇxᴛ`.
  const nav = [
    pbtn(panelText('panel_btn_prev', 'ᴘʀᴇᴠ', lang), `Pages Back|${page % 3}|${vidid}|${chatId}`, 'primary', 'BACK_ARROW'),
    pbtn(panelText('BACK_BUTTON', 'ʙᴀᴄᴋ', lang), `MainMarkup ${vidid}|${chatId}`, 'primary', 'HOME'),
    pbtn(panelText('panel_btn_next', 'ɴᴇxᴛ', lang), `Pages Forw|${page % 3}|${vidid}|${chatId}`, 'primary', 'FORWARD_ARROW'),
  ];
  if (page === 0) {
    return [
      [
        pbtn(panelText(paused ? 'panel_btn_resume' : 'panel_btn_pause', paused ? 'ʀᴇsᴜᴍᴇ' : 'ᴘᴀᴜsᴇ', lang), `ADMIN Pp|${chatId}|${page}`, paused ? 'success' : 'primary', paused ? 'PLAY' : 'PAUSE'),
        pbtn(panelText('panel_btn_skip', 'sᴋɪᴘ', lang), `ADMIN Skip|${chatId}|${page}`, 'primary', 'NEXT_TRACK'),
        pbtn(panelText('panel_btn_stop', 'sᴛᴏᴘ', lang), `ADMIN Stop|${chatId}|${page}`, 'danger', 'STOP'),
      ],
      [
        pbtn(panelText('panel_btn_queue', 'ǫᴜᴇᴜᴇ', lang), `GetQueued g|${vidid}`, 'primary', 'QUEUE_LIST'),
        pbtn(panelText('panel_btn_loop', 'ʟᴏᴏᴘ', lang), `ADMIN Loop|${chatId}|${page}`, 'primary', 'REPEAT'),
      ],
      nav,
    ];
  }
  if (page === 1) {
    return [
      [
        pbtn(panelText('panel_btn_mute', 'ᴍᴜᴛᴇ', lang), `ADMIN Mute|${chatId}|${page}`, 'danger', 'VOLUME_MUTE'),
        pbtn(panelText('panel_btn_unmute', 'ᴜɴᴍᴜᴛᴇ', lang), `ADMIN Unmute|${chatId}|${page}`, 'success', 'VOLUME_UP'),
      ],
      [
        pbtn(panelText('panel_btn_shuffle', 'sʜᴜғғʟᴇ', lang), `ADMIN Shuffle|${chatId}|${page}`, 'primary', 'SHUFFLE'),
        pbtn(panelText('panel_btn_vote_skip', 'ᴠᴏᴛᴇ-sᴋɪᴘ', lang), `VSkip|${chatId}`, 'primary', 'USERS_GROUP'),
      ],
      nav,
    ];
  }
  return [
    [
      pbtn('-10s', `ADMIN 1|${chatId}|${page}`, 'primary', 'PREVIOUS_TRACK'),
      pbtn('+10s', `ADMIN 2|${chatId}|${page}`, 'primary', 'NEXT_TRACK'),
    ],
    [
      pbtn('-30s', `ADMIN 3|${chatId}|${page}`, 'primary', 'BACK_ARROW'),
      pbtn('+30s', `ADMIN 4|${chatId}|${page}`, 'primary', 'FORWARD_ARROW'),
    ],
    nav,
  ];
}

/** `setting_markup` — the 5-row settings panel (7 sub-menus + Close). */
export function settingRows(lang = 'en') {
  return [
    [
      pbtn(panelText('ST_B_1', 'Audio Quality', lang), 'AQ', 'primary', 'VOLUME_UP'),
      pbtn(panelText('ST_B_2', 'Video Quality', lang), 'VQ', 'primary', 'VIDEO_STREAM'),
    ],
    [
      pbtn(panelText('ST_B_3', "Auth User's", lang), 'AU', 'primary', 'SHIELD_ADMIN'),
      pbtn(panelText('ST_B_6', 'ʟᴀɴɢᴜᴀɢᴇ', lang), 'LG', 'primary', 'GLOBE_LANG'),
    ],
    [
      pbtn(panelText('ST_B_5', 'Play Mode', lang), 'PM', 'primary', 'SLIDERS_EQ'),
      pbtn(panelText('ST_B_7', 'Clean Mode', lang), 'CM', 'primary', 'TRASH_DELETE'),
    ],
    [pbtn(panelText('ST_B_32', 'Instant Play', lang), 'IP', 'success', 'BOLT_FAST')],
    [pbtn(panelText('CLOSE_BUTTON', 'ᴄʟᴏsᴇ', lang), 'close', 'danger', 'CLOSE')],
  ];
}

/** `quality_btn` — `{0}` marker slot removed; style marks the selection. */
function qualityBtn(label, callbackData, selected) {
  const text = String(label).replaceAll('{0}', '').trim();
  return selected
    ? pbtn(text, callbackData, 'success', 'CHECK_CIRCLE')
    : pbtn(text, callbackData, null, 'SLIDERS_EQ');
}

const BACK_CLOSE = (lang) => [
  pbtn(panelText('BACK_BUTTON', 'ʙᴀᴄᴋ', lang), 'settingsback_helper', null, 'BACK_ARROW'),
  pbtn(panelText('CLOSE_BUTTON', 'ᴄʟᴏsᴇ', lang), 'close', 'danger', 'CLOSE'),
];

/** `audio_quality_markup`. */
export function audioQualityRows(lang = 'en', current = 'HIGH') {
  return [
    [
      qualityBtn(panelText('ST_B_8', '{0} Low Quality', lang), 'LOW', current === 'LOW'),
      qualityBtn(panelText('ST_B_9', '{0} Medium Quality', lang), 'MEDIUM', current === 'MEDIUM'),
    ],
    [
      qualityBtn(panelText('ST_B_10', '{0} High Quality', lang), 'HIGH', current === 'HIGH'),
      qualityBtn(panelText('ST_B_11', '{0} Studio Quality', lang), 'STUDIO', current === 'STUDIO'),
    ],
    BACK_CLOSE(lang),
  ];
}

/** `video_quality_markup`. */
export function videoQualityRows(lang = 'en', current = 'HD_720p') {
  return [
    [
      qualityBtn(panelText('ST_B_12', '{0} SD-360p Quality', lang), 'SD_360p', current === 'SD_360p'),
      qualityBtn(panelText('ST_B_13', '{0} SD-480p Quality', lang), 'SD_480p', current === 'SD_480p'),
    ],
    [
      qualityBtn(panelText('ST_B_14', '{0} HD-720p Quality', lang), 'HD_720p', current === 'HD_720p'),
      qualityBtn(panelText('ST_B_15', '{0} FHD-1080p Quality', lang), 'FHD_1080p', current === 'FHD_1080p'),
    ],
    [
      qualityBtn(panelText('ST_B_16', '{0} QHD-2k Quality', lang), 'QHD_2K', current === 'QHD_2K'),
      qualityBtn(panelText('ST_B_17', '{0} QHD-4k Quality', lang), 'UHD_4K', current === 'UHD_4K'),
    ],
    BACK_CLOSE(lang),
  ];
}

/** `auth_users_markup`. */
export function authUsersRows(lang = 'en', everyoneMode = false) {
  return [
    [pbtn(panelText(everyoneMode ? 'ST_B_21' : 'ST_B_20', everyoneMode ? 'Everyone' : 'Admins', lang), 'AUTH', 'primary', 'SHIELD_ADMIN')],
    [pbtn(panelText('ST_B_22', 'Authorized User List', lang), 'AUTHLIST', null, 'USERS_GROUP')],
    BACK_CLOSE(lang),
  ];
}

/** `playmode_users_markup`. */
export function playmodeUsersRows(lang = 'en', { direct = true, groupAuth = false, playtypeEveryone = true } = {}) {
  const everyone = (on) => panelText(on ? 'ST_B_21' : 'ST_B_20', on ? 'Everyone' : 'Admins', lang);
  return [
    [
      pbtn(panelText('ST_B_23', 'Search Mode', lang), 'SEARCHANSWER', null, 'SEARCH'),
      pbtn(panelText(direct ? 'ST_B_24' : 'ST_B_25', direct ? 'Direct' : 'Inline', lang), 'MODECHANGE', 'primary', 'SLIDERS_EQ'),
    ],
    [
      pbtn(panelText('ST_B_26', 'Admin Commands', lang), 'AUTHANSWER', null, 'SHIELD_ADMIN'),
      pbtn(everyone(groupAuth), 'CHANNELMODECHANGE', 'primary', 'USERS_GROUP'),
    ],
    [
      pbtn(panelText('ST_B_29', 'Play Type', lang), 'PLAYTYPEANSWER', null, 'PLAY'),
      pbtn(everyone(playtypeEveryone), 'PLAYTYPECHANGE', 'primary', 'BOLT_FAST'),
    ],
    BACK_CLOSE(lang),
  ];
}

/** `cleanmode_settings_markup`. */
export function cleanmodeRows(lang = 'en', { cleanmode = false, commanddelete = false } = {}) {
  const toggle = (on) => panelText(on ? 'ST_B_18' : 'ST_B_19', on ? 'Enabled' : 'Disabled', lang);
  return [
    [
      pbtn(panelText('ST_B_7', 'Clean Mode', lang), 'CMANSWER', null, 'TRASH_DELETE'),
      pbtn(toggle(cleanmode), 'CLEANMODE', cleanmode ? 'success' : 'danger', cleanmode ? 'CHECK_CIRCLE' : 'CLOSE'),
    ],
    [
      pbtn(panelText('ST_B_30', 'Command Clean', lang), 'COMMANDANSWER', null, 'TERMINAL_DEV'),
      pbtn(toggle(commanddelete), 'COMMANDELMODE', commanddelete ? 'success' : 'danger', commanddelete ? 'CHECK_CIRCLE' : 'CLOSE'),
    ],
    BACK_CLOSE(lang),
  ];
}

/** `instantplay_markup`. */
export function instantplayRows(lang = 'en', enabled = false) {
  return [
    [
      pbtn(panelText('ST_B_33', 'Instant Play', lang), 'INSTANTPLAYANSWER', null, 'BOLT_FAST'),
      pbtn(
        panelText(enabled ? 'ST_B_18' : 'ST_B_19', enabled ? 'Enabled' : 'Disabled', lang),
        'INSTANTPLAYCHANGE',
        enabled ? 'success' : 'danger',
        enabled ? 'CHECK_CIRCLE' : 'CLOSE',
      ),
    ],
    BACK_CLOSE(lang),
  ];
}

/** `languages_keyboard` — 2 columns of native names, current locale marked. */
export function languageRows(languages, current = 'en', lang = 'en') {
  const rows = [];
  let row = [];
  for (const [code, name] of languages) {
    row.push(pbtn(name, `languages:${code}`, code === current ? 'success' : null, null));
    if (row.length === 2) {
      rows.push(row);
      row = [];
    }
  }
  if (row.length) rows.push(row);
  rows.push(BACK_CLOSE(lang));
  return rows;
}
