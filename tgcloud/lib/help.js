/**
 * Help system — exact parity with `paginate_help_keyboard` and
 * `format_music_helper` in `src/plugins/tools/mod.rs`.
 *
 * 25 categories = 9 music helpers + 16 management modules, laid out 4 per row,
 * 6 rows per page, with `help_prev` / `help_next` pagination.
 */

import { tr } from './i18n.js';
import { emojiId } from './premium_emoji.js';
import { HELP_TEXTS, HELP_HELPERS, HELP_PLACEHOLDERS, HELP_SPECIAL_BODIES, HELP_EXTRAS } from './help_texts.js';
import { COMMAND_ALIASES } from './commands.js';

export const HELP_COLS = 4;
export const HELP_ROWS_PER_PAGE = 6;

/** 9 music categories, exact upstream order. */
export const MUSIC_HELPER_KEYS = Object.freeze([
  'Auth', 'Admin', 'Active', 'Play', 'G-cast', 'Bot', 'P-List', 'B-list', 'Dev',
]);

/** 16 group-management modules, exact upstream order. */
export const MANAGEMENT_MODULE_NAMES = Object.freeze([
  'Admins', 'AFK', 'Bans', 'Blacklists', 'Group Tools', 'Locks', 'Muting',
  'Notes & Filters', 'Purge', 'Security', 'Warns', 'Welcome', 'Guardian',
  'Stickers', 'Quotly', 'Global Actions',
]);

export const ALL_HELP_CATEGORIES = Object.freeze([
  ...MUSIC_HELPER_KEYS,
  ...MANAGEMENT_MODULE_NAMES,
]);

const SHORT_LABEL_ALIAS = Object.freeze({
  'notes & filters': 'notes',
  'group tools': 'tools',
  blacklists: 'blist',
  security: 'secure',
  muting: 'mute',
});

/** `to_small_caps` from the Rust helpers. */
export function toSmallCaps(text) {
  const map = {
    a: 'ᴀ', b: 'ʙ', c: 'ᴄ', d: 'ᴅ', e: 'ᴇ', f: 'ғ', g: 'ɢ', h: 'ʜ', i: 'ɪ', j: 'ᴊ',
    k: 'ᴋ', l: 'ʟ', m: 'ᴍ', n: 'ɴ', o: 'ᴏ', p: 'ᴘ', q: 'ǫ', r: 'ʀ', s: 's', t: 'ᴛ',
    u: 'ᴜ', v: 'ᴠ', w: 'ᴡ', x: 'x', y: 'ʏ', z: 'ᴢ',
  };
  // `to_small_caps` lowercases first, so already-uppercase titles map too.
  return String(text).replace(/[A-Za-z]/g, (c) => map[c] || map[c.toLowerCase()] || c);
}

/** Short label for a category, mirroring `short_help_label`. */
/** `short_help_label` — localized `help_cat_<short>` label, else small caps. */
export function categoryLabel(category, lang = 'en') {
  const lower = String(category).toLowerCase();
  const short = SHORT_LABEL_ALIAS[lower] || lower;
  const key = `help_cat_${short.replace(/-/g, '_')}`;
  const label = tr(key, lang);
  if (label && label !== key) return label;
  return HELP_TEXTS[key] ?? toSmallCaps(short);
}

/** `help_emoji_key` — premium icon per help cell. */
const HELP_EMOJI_KEYS = {
  admin: 'HEADPHONES',
  auth: 'KEY_ACCESS',
  active: 'BROADCAST_LIVE',
  play: 'PLAY',
  'g-cast': 'MEGAPHONE',
  bot: 'BOT',
  'p-list': 'QUEUE_LIST',
  'b-list': 'LOGOUT_EXIT',
  dev: 'TERMINAL_DEV',
  admins: 'CROWN',
  afk: 'CLOCK_DURATION',
  bans: 'BAN_BLOCK',
  blacklists: 'FOLDER',
  'group tools': 'SLIDERS_EQ',
  locks: 'LOCK',
  muting: 'VOLUME_MUTE',
  'notes & filters': 'NOTES',
  purge: 'TRASH_DELETE',
  security: 'SHIELD_CHECK',
  warns: 'WARNING',
  welcome: 'USERS_GROUP',
  guardian: 'TIMER_COOLDOWN',
  stickers: 'STICKER',
  quotly: 'IMAGE_PHOTO',
  'global actions': 'GLOBE_LANG',
};

export function helpEmojiKey(label) {
  return HELP_EMOJI_KEYS[String(label).toLowerCase()] ?? 'CHAT_BUBBLE';
}

/** Every alias for a command group, rendered like `cmd("X_COMMAND")`. */
export function commandAliasesFor(group) {
  const names = Object.entries(COMMAND_ALIASES)
    .filter(([, canonical]) => canonical === GROUP_TO_CANONICAL[group])
    .map(([alias]) => `/${alias}`);
  return names.length ? names.join(' ') : `/${group.replace(/_COMMAND$/, '').toLowerCase()}`;
}

/**
 * Map a `*_COMMAND` group name to the canonical command in `commands.js`,
 * derived from the first alias in the upstream `strings/cmds/en.yml` entry.
 */
const GROUP_TO_CANONICAL = Object.freeze({
  AUTH_COMMAND: 'auth',
  UNAUTH_COMMAND: 'unauth',
  AUTHUSERS_COMMAND: 'authusers',
  PAUSE_COMMAND: 'pause',
  RESUME_COMMAND: 'resume',
  MUTE_COMMAND: 'vcmute',
  UNMUTE_COMMAND: 'vcunmute',
  SKIP_COMMAND: 'skip',
  STOP_COMMAND: 'stop',
  SHUFFLE_COMMAND: 'shuffle',
  SEEK_COMMAND: 'seek',
  SEEK_BACK_COMMAND: 'seekback',
  REBOOT_COMMAND: 'reboot',
  LOOP_COMMAND: 'loop',
  ACTIVEVC_COMMAND: 'activevc',
  ACTIVEVIDEO_COMMAND: 'activevideo',
  AC_COMMAND: 'ac',
  STATS_COMMAND: 'stats',
  PLAY_COMMAND: 'play',
  PLAYMODE_COMMAND: 'playmode',
  CHANNELPLAY_COMMAND: 'cplay',
  STREAM_COMMAND: 'stream',
  BROADCAST_COMMAND: 'broadcast',
  GSTATS_COMMAND: 'gstats',
  SUDOUSERS_COMMAND: 'sudolist',
  LYRICS_COMMAND: 'lyrics',
  SONG_COMMAND: 'song',
  QUEUE_COMMAND: 'queue',
  AUTHORIZE_COMMAND: 'authorize',
  UNAUTHORIZE_COMMAND: 'unauthorize',
  AUTHORIZED_COMMAND: 'authorized',
  PLAYLIST_COMMAND: 'playlist',
  DELETE_PLAYLIST_COMMAND: 'delplaylist',
  BLACKLISTCHAT_COMMAND: 'blacklistchat',
  WHITELISTCHAT_COMMAND: 'whitelistchat',
  BLACKLISTEDCHAT_COMMAND: 'blacklistedchat',
  BLOCK_COMMAND: 'block',
  UNBLOCK_COMMAND: 'unblock',
  BLOCKED_COMMAND: 'blockedusers',
  GBAN_COMMAND: 'gban',
  UNGBAN_COMMAND: 'ungban',
  GBANNED_COMMAND: 'gbanned',
  ADDSUDO_COMMAND: 'addsudo',
  DELSUDO_COMMAND: 'delsudo',
  USAGE_COMMAND: 'usage',
  GETVAR_COMMAND: 'get_var',
  DELVAR_COMMAND: 'del_var',
  SETVAR_COMMAND: 'set_var',
  RESTART_COMMAND: 'restart',
  UPDATE_COMMAND: 'update',
  SPEEDTEST_COMMAND: 'speedtest',
  MAINTENANCE_COMMAND: 'maintenance',
  LOGGER_COMMAND: 'logger',
  GETLOG_COMMAND: 'get_log',
  AUTOEND_COMMAND: 'autoend',
});

function fillTemplate(template, groups) {
  let text = String(template);
  groups.forEach((group, index) => {
    text = text.replaceAll(`{${index}}`, commandAliasesFor(group));
  });
  return text;
}

/** Render the help body for a category, exactly like `format_music_helper`. */
export function helpBodyFor(category) {
  const special = HELP_SPECIAL_BODIES[category];
  if (special) {
    return fillTemplate(HELP_TEXTS[special.template] || '', special.groups);
  }
  const placeholderGroups = HELP_PLACEHOLDERS[category];
  const raw = HELP_HELPERS[category];
  if (raw && placeholderGroups) {
    return fillTemplate(raw, placeholderGroups);
  }
  // Management modules carry their full text in `help_mgmt_*`.
  const key = `help_mgmt_${category.toLowerCase().replace(/ & /g, '_').replace(/ /g, '_')}`;
  const mgmt = HELP_TEXTS[key];
  if (mgmt) return mgmt;
  if (raw) return fillTemplate(raw, []);
  return `<b>${toSmallCaps(category)}</b>\n\nNo help text is available for this category yet.`;
}

/** Append the `help_extra_*` trailing sections. */
export function helpBodyWithExtras(category) {
  const body = helpBodyFor(category);
  const extraKey = HELP_EXTRAS[category];
  const extra = extraKey ? HELP_TEXTS[extraKey] || '' : '';
  return `${body}${extra}`;
}

/** Build one page of the help keyboard (rows of cells, 4 columns). */
export function helpKeyboardRows(page = 0, { close = true, lang = 'en' } = {}) {
  const cells = [];
  for (const key of MUSIC_HELPER_KEYS) {
    const safeKey = key.replace(/,/g, '%44');
    cells.push({
      text: categoryLabel(key, lang),
      callback_data: `help_helper(${safeKey},${page},${close ? 1 : 0})`,
      style: 'success',
      icon_custom_emoji_id: emojiId(helpEmojiKey(key)) || undefined,
    });
  }
  for (const name of MANAGEMENT_MODULE_NAMES) {
    cells.push({
      text: categoryLabel(name, lang),
      callback_data: `help_module(${name.toLowerCase()},${page},${close ? 1 : 0})`,
      style: 'success',
      icon_custom_emoji_id: emojiId(helpEmojiKey(name)) || undefined,
    });
  }

  const allRows = [];
  for (let i = 0; i < cells.length; i += HELP_COLS) {
    allRows.push(cells.slice(i, i + HELP_COLS));
  }
  const maxPages = Math.max(1, Math.ceil(allRows.length / HELP_ROWS_PER_PAGE));
  const safePage = Math.min(page, maxPages - 1);
  const start = safePage * HELP_ROWS_PER_PAGE;
  const pageRows = allRows.slice(start, start + HELP_ROWS_PER_PAGE);

  // `ᴘʀᴇᴠ` / Close|Back / `ɴᴇxᴛ`, exactly `paginate_help_keyboard`.
  const nav = [];
  if (safePage > 0) {
    nav.push({
      text: tr('help_prev_btn', lang),
      callback_data: `help_prev(${safePage - 1},${close ? 1 : 0})`,
      style: 'primary',
      icon_custom_emoji_id: emojiId('LEFT_CHEVRON') || undefined,
    });
  }
  nav.push(close
    ? {
      text: tr('CLOSE_BUTTON', lang),
      callback_data: 'close',
      style: 'danger',
      icon_custom_emoji_id: emojiId('CLOSE') || undefined,
    }
    : {
      text: tr('BACK_BUTTON', lang),
      callback_data: 'settingsback_helper',
      style: 'primary',
      icon_custom_emoji_id: emojiId('BACK_ARROW') || undefined,
    });
  if (safePage + 1 < maxPages) {
    nav.push({
      text: tr('help_next_btn', lang),
      callback_data: `help_next(${safePage + 1},${close ? 1 : 0})`,
      style: 'primary',
      icon_custom_emoji_id: emojiId('RIGHT_CHEVRON') || undefined,
    });
  }
  pageRows.push(nav);

  return { rows: pageRows, page: safePage, maxPages };
}

/** Parse `help_helper(Auth,0,1)` / `help_module(afk,0,1)` / `help_prev(1,1)`. */
export function parseHelpCallback(data) {
  const match = /^(help_helper|help_module|help_prev|help_next)\((.*)\)$/.exec(String(data || ''));
  if (!match) return null;
  const [, kind, rawArgs] = match;
  const args = rawArgs.split(',');
  if (kind === 'help_helper') {
    return { kind, category: args[0].replace(/%44/g, ','), page: Number(args[1]) || 0, close: args[2] !== '0' };
  }
  if (kind === 'help_module') {
    const wanted = (args[0] || '').toLowerCase();
    const category = MANAGEMENT_MODULE_NAMES.find((name) => name.toLowerCase() === wanted) || args[0];
    return { kind, category, page: Number(args[1]) || 0, close: args[2] !== '0' };
  }
  return { kind, page: Number(args[0]) || 0, close: args[1] !== '0' };
}
