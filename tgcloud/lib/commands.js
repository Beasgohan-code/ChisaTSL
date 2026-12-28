/**
 * Command parser preserving exact Multi-MusicBot names, aliases, and prefixes.
 */

export const COMMAND_ALIASES = Object.freeze({
  // Music & playback
  play: 'play',
  vplay: 'play',
  cplay: 'cplay',
  cvplay: 'cplay',
  playforce: 'playforce',
  vplayforce: 'playforce',
  cplayforce: 'cplayforce',
  cvplayforce: 'cplayforce',
  stream: 'stream',
  vstream: 'stream',
  cstream: 'cstream',
  player: 'player',
  queue: 'queue',
  skip: 'skip',
  next: 'skip',
  pause: 'pause',
  resume: 'resume',
  stop: 'stop',
  end: 'stop',
  seek: 'seek',
  seekback: 'seekback',
  loop: 'loop',
  shuffle: 'shuffle',
  autoplay: 'autoplay',
  playlist: 'playlist',
  addplaylist: 'addplaylist',
  delplaylist: 'delplaylist',
  channelplay: 'channelplay',

  // Core
  start: 'start',
  help: 'help',
  ping: 'ping',
  stats: 'stats',
  lang: 'lang',
  settings: 'settings',
  botperms: 'botperms',

  // Moderation & Guardian
  ban: 'ban',
  unban: 'unban',
  kick: 'kick',
  mute: 'mute',
  unmute: 'unmute',
  warn: 'warn',
  unwarn: 'unwarn',
  warns: 'warns',
  resetwarns: 'resetwarns',
  purge: 'purge',
  del: 'del',
  lock: 'lock',
  unlock: 'unlock',
  locks: 'locks',
  flood: 'flood',
  setflood: 'setflood',
  setfloodtimer: 'setfloodtimer',
  floodmode: 'floodmode',
  setfloodmode: 'floodmode',
  clearflood: 'clearflood',
  raid: 'raid',
  setdelay: 'setdelay',
  editdelay: 'editdelay',
  mediadelay: 'mediadelay',
  guard: 'guard',
  permit: 'permit',
  unpermit: 'unpermit',
  permitlist: 'permitlist',

  // Filters, Notes, Greetings, AFK, Tagging
  filter: 'filter',
  unfilter: 'unfilter',
  unfilterall: 'unfilterall',
  removeallfilters: 'unfilterall',
  filters: 'filters',
  note: 'note',
  get: 'note_get',
  notes: 'notes',
  clear: 'note_clear',
  welcome: 'welcome',
  setwelcome: 'setwelcome',
  goodbye: 'goodbye',
  setgoodbye: 'setgoodbye',
  cleangoodbye: 'cleangoodbye',
  afk: 'afk',
  brb: 'afk',
  all: 'tagall',
  tagall: 'tagall',
  tagstatus: 'tagstatus',
  canceltag: 'canceltag',

  // Stickers, Quotly, Owner/Sudo
  stickers: 'stickers',
  stickerid: 'stickerid',
  stickerinfo: 'stickerinfo',
  stinfo: 'stickerinfo',
  getsticker: 'getsticker',
  getvideo: 'getvideo',
  q: 'quote',
  qt: 'quote_custom',
  quotly: 'quotly',
  logger: 'logger',
  gmute: 'gmute',
  ungmute: 'ungmute',
  gban: 'gban',
  ungban: 'ungban',
  gmuted: 'gmuted',
  gbanned: 'gbanned',
  gbannedusers: 'gbanned',
  globalactions: 'globalactions',
  globalstatus: 'globalstatus',
  ungmuteall: 'ungmuteall',
  ungbanall: 'ungbanall',
  assistants: 'assistants',
  assistant: 'assistant',
  assistantcheck: 'assistantcheck',
  assistanthelp: 'assistanthelp',
  update: 'update',
  up: 'update',
  gitpull: 'update',
});

const DOT_PREFIX_ALLOWED = new Set([
  'afk', 'flood', 'setflood', 'setfloodtimer', 'floodmode', 'clearflood',
  'setdelay', 'editdelay', 'mediadelay', 'guard', 'permit', 'unpermit', 'permitlist',
]);

/**
 * Parse a Telegram message text into `{ raw, canonical, args, prefix }` or `null`.
 */
export function parseCommand(text, botUsername = '') {
  if (typeof text !== 'string') return null;
  const trimmed = text.trim();
  if (!trimmed) return null;

  // Special non-slash triggers from Multi-MusicBot
  const lower = trimmed.toLowerCase();
  if (lower === '@all' || lower.startsWith('@all ')) {
    return { raw: 'all', canonical: 'tagall', args: trimmed.slice(4).trim(), prefix: '@' };
  }
  if (lower === '@admin' || lower === '@admins' || lower.startsWith('@admin ') || lower.startsWith('@admins ')) {
    const rest = trimmed.replace(/^@admins?\s*/i, '');
    return { raw: 'report', canonical: 'report', args: rest, prefix: '@' };
  }
  if (lower === 'brb' || lower.startsWith('brb ')) {
    return { raw: 'brb', canonical: 'afk', args: trimmed.slice(3).trim(), prefix: '' };
  }
  if (lower === 'off' || lower.startsWith('off ')) {
    return { raw: 'off', canonical: 'afk', args: trimmed.slice(3).trim(), prefix: '' };
  }

  const prefix = trimmed[0];
  if (prefix !== '/' && prefix !== '.') return null;

  const firstSpace = trimmed.indexOf(' ');
  const token = firstSpace === -1 ? trimmed.slice(1) : trimmed.slice(1, firstSpace);
  const args = firstSpace === -1 ? '' : trimmed.slice(firstSpace + 1).trim();

  const atIndex = token.indexOf('@');
  const cmdPart = (atIndex === -1 ? token : token.slice(0, atIndex)).toLowerCase();
  const targetBot = atIndex === -1 ? '' : token.slice(atIndex + 1).toLowerCase();

  if (targetBot && botUsername && targetBot !== botUsername.toLowerCase()) {
    return null;
  }
  if (prefix === '.' && !DOT_PREFIX_ALLOWED.has(cmdPart)) {
    return null;
  }

  const canonical = COMMAND_ALIASES[cmdPart];
  if (!canonical) return null;

  return { raw: cmdPart, canonical, args, prefix };
}
