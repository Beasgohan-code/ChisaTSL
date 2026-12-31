/**
 * Command parser preserving exact Multi-MusicBot names, aliases, and prefixes.
 *
 * Generated from `strings/cmds/en.yml` plus every `match cmd` arm in
 * `src/plugins/{admins,manage,play,sudo,tools,guardian,quotes,stickers,global_actions,assistant_controls}.rs`.
 * 251 canonical commands across 321 aliases.
 */

export const COMMAND_ALIASES = Object.freeze({
  'abuse': 'abuse',
  'abusestats': 'abusestats',
  'ac': 'ac',
  'activevc': 'activevc', 'activevoice': 'activevc',
  'activevd': 'activevideo', 'activevideo': 'activevideo',
  'addblacklist': 'addblacklist',
  'addblsticker': 'addblsticker',
  'addplaylist': 'addplaylist',
  'addsudo': 'addsudo',
  'admincache': 'admincache', 'reload': 'admincache',
  'admins': 'admins',
  'admintag': 'admintag',
  'afk': 'afk', 'brb': 'afk',
  'ai': 'ai',
  'antiedit': 'antiedit',
  'approval': 'approval',
  'approve': 'approve',
  'approved': 'approved',
  'assistant': 'assistant',
  'assistantcheck': 'assistantcheck',
  'assistanthelp': 'assistanthelp',
  'assistants': 'assistants',
  'auth': 'auth', 'resetauth': 'auth',
  'authorize': 'authorize',
  'authorized': 'authorized',
  'authusers': 'authusers',
  'autoend': 'autoend',
  'ban': 'ban',
  'biofree': 'biofree',
  'biofreelist': 'biofreelist',
  'biolink': 'biolink',
  'biounfree': 'biounfree',
  'blacklist': 'blacklist',
  'blacklistchat': 'blacklistchat',
  'blacklistedchat': 'blacklistedchat',
  'blacklistmode': 'blacklistmode',
  'block': 'block',
  'blockedusers': 'blockedusers',
  'blsticker': 'blsticker',
  'blstickermode': 'blstickermode',
  'botperms': 'botperms',
  'bots': 'bots',
  'broadcast': 'broadcast', 'gcast': 'broadcast',
  'canceltag': 'canceltag',
  'channelplay': 'channelplay',
  'aichat': 'chatbot', 'chatbot': 'chatbot',
  'cleanblue': 'cleanblue',
  'cleangoodbye': 'cleangoodbye',
  'cleanservice': 'cleanservice',
  'cleanwelcome': 'cleanwelcome',
  'clearflood': 'clearflood',
  'clearrules': 'clearrules',
  'connect': 'connect',
  'connection': 'connection',
  'cplay': 'cplay', 'cvplay': 'cplay',
  'cplayforce': 'cplayforce', 'cvplayforce': 'cplayforce',
  'cstream': 'cstream',
  'cstreamforce': 'cstreamforce',
  'del': 'del',
  'del_var': 'del_var', 'delvar': 'del_var',
  'delgpic': 'delgpic',
  'deleteplaylist': 'delplaylist', 'delplaylist': 'delplaylist',
  'delsudo': 'delsudo',
  'demote': 'demote',
  'disable': 'disable', 'disabled': 'disabled', 'sh': 'sh',
  'disconnect': 'disconnect',
  'aidj': 'dj', 'dj': 'dj',
  'djauto': 'djauto',
  'dwarn': 'dwarn',
  'editdelay': 'editdelay',
  'enable': 'enable',
  'export': 'export',
  'filter': 'filter',
  'filters': 'filters',
  'flood': 'flood',
  'floodmode': 'floodmode', 'setfloodmode': 'floodmode',
  'fullpromote': 'fullpromote',
  'gban': 'gban',
  'gbanned': 'gbanned', 'gbannedusers': 'gbanned',
  'get_log': 'get_log', 'get_logs': 'get_log', 'getlog': 'get_log', 'getlogs': 'get_log', 'log': 'get_log', 'logs': 'get_log',
  'get_var': 'get_var', 'getvar': 'get_var',
  'getsticker': 'getsticker',
  'getvideo': 'getvideo',
  'globalactions': 'globalactions',
  'globalstatus': 'globalstatus',
  'gmute': 'gmute',
  'gmuted': 'gmuted',
  'goodbye': 'goodbye',
  'gstats': 'gstats',
  'guard': 'guard',
  'help': 'help',
  'hot': 'hot', 'topplayed': 'hot',
  'id': 'id',
  'identify': 'identify', 'songname': 'identify',
  'ignoreblue': 'ignoreblue',
  'import': 'import',
  'info': 'info',
  'instantplay': 'instantplay', 'streammode': 'instantplay',
  'invitelink': 'invitelink',
  'joinrequest': 'joinrequest',
  'kick': 'kick',
  'kickme': 'kickme',
  'lang': 'lang', 'langs': 'lang', 'language': 'lang',
  'listblue': 'listblue',
  'lock': 'lock',
  'lockdown': 'lockdown',
  'locks': 'locks',
  'locktypes': 'locktypes',
  'logchannel': 'logchannel',
  'logger': 'logger',
  'cloop': 'loop', 'loop': 'loop',
  'lowpromote': 'lowpromote',
  'lyrics': 'lyrics', 'lyricsstatus': 'lyrics',
  'lyricslang': 'lyrics_lang', 'lyricslanguage': 'lyrics_lang',
  'lyricsdisable': 'lyrics_off', 'lyricsoff': 'lyrics_off',
  'lyricsenable': 'lyrics_on', 'lyricson': 'lyrics_on',
  'lyricsfind': 'lyrics_text', 'lyricsget': 'lyrics_text',
  'maintenance': 'maintenance',
  'mediadelay': 'mediadelay',
  'mediadelete': 'mediadelete',
  'mediastatus': 'mediastatus',
  'mentionall': 'mentionall',
  'msgdelete': 'msgdelete',
  'msgstatus': 'msgstatus',
  'mute': 'mute',
  'nightmode': 'nightmode',
  'clear': 'note_clear', 'removeallnotes': 'note_clear',
  'get': 'note_get',
  'notes': 'notes',
  'nsfw': 'nsfw',
  'nsfwfree': 'nsfwfree',
  'nsfwlist': 'nsfwlist',
  'nsfwunfree': 'nsfwunfree',
  'off': 'off',
  'on': 'on',
  'cpause': 'pause', 'pause': 'pause',
  'permit': 'permit',
  'permitlist': 'permitlist',
  'persona': 'persona',
  'pin': 'pin',
  'aalive': 'ping', 'alive': 'ping', 'ping': 'ping',
  'pinned': 'pinned',
  'play': 'play', 'vplay': 'play',
  'playforce': 'playforce', 'vplayforce': 'playforce',
  'playlist': 'playlist',
  'playmode': 'playmode',
  'playplaylist': 'playplaylist', 'vplayplaylist': 'playplaylist',
  'privacy': 'privacy',
  'promote': 'promote',
  'purge': 'purge',
  'cplayer': 'queue', 'cplaying': 'queue', 'cqueue': 'queue', 'player': 'queue', 'playing': 'queue', 'queue': 'queue',
  'q': 'quote',
  'qt': 'quote_custom',
  'quotly': 'quotly',
  'cradio': 'radio', 'radio': 'radio', 'radioplayforce': 'radio', 'streamstation': 'radio',
  'raid': 'raid',
  'rban': 'rban',
  'reboot': 'reboot',
  'report': 'report',
  'reports': 'reports',
  'resetgoodbye': 'resetgoodbye',
  'resetwarn': 'resetwarns', 'resetwarns': 'resetwarns',
  'resetwelcome': 'resetwelcome',
  'restart': 'restart',
  'cresume': 'resume', 'resume': 'resume',
  'rkick': 'rkick',
  'rmblsticker': 'rmblsticker',
  'rmnight': 'rmnight',
  'rmute': 'rmute',
  'rules': 'rules',
  'runban': 'runban',
  'runmute': 'runmute',
  'save': 'save',
  'saved': 'saved',
  'sban': 'sban',
  'cseek': 'seek', 'seek': 'seek',
  'cseekback': 'seekback', 'seekback': 'seekback',
  'set_var': 'set_var', 'setvar': 'set_var',
  'set_video_limit': 'set_video_limit',
  'autodemote': 'setautodemote', 'setautodemote': 'setautodemote',
  'setdelay': 'setdelay',
  'setdesc': 'setdescription', 'setdescription': 'setdescription',
  'setflood': 'setflood',
  'setfloodtimer': 'setfloodtimer',
  'setgoodbye': 'setgoodbye',
  'setgpic': 'setgpic',
  'setgtitle': 'setgtitle', 'settitle': 'setgtitle',
  'setlog': 'setlog',
  'setmediadelay': 'setmediadelay',
  'setmsgdelay': 'setmsgdelay',
  'setrules': 'setrules',
  'setsticker': 'setsticker',
  'settag': 'settag',
  'setting': 'settings', 'settings': 'settings',
  'setwelcome': 'setwelcome',
  'cshuffle': 'shuffle', 'shuffle': 'shuffle',
  'cskip': 'skip', 'skip': 'skip',
  'song': 'song', 'video': 'song',
  'speedtest': 'speedtest', 'spt': 'speedtest',
  'staff': 'staff',
  'start': 'start',
  'stats': 'stats',
  'stickerid': 'stickerid',
  'stickerinfo': 'stickerinfo', 'stinfo': 'stickerinfo',
  'stickers': 'stickers',
  'cend': 'stop', 'cstop': 'stop', 'end': 'stop', 'stop': 'stop',
  'stopfilter': 'stopfilter',
  'stream': 'stream',
  'streamforce': 'streamforce',
  'strongwarn': 'strongwarn',
  'sudolist': 'sudolist',
  'all': 'tagall', 'tagall': 'tagall',
  'tagoff': 'tagoff',
  'tagstatus': 'tagstatus',
  'tban': 'tban',
  'tempmute': 'tempmute',
  'title': 'title',
  'tmute': 'tmute',
  'unapprove': 'unapprove',
  'unapproveall': 'unapproveall',
  'unauth': 'unauth',
  'unauthorize': 'unauthorize',
  'unban': 'unban',
  'unblacklist': 'unblacklist',
  'unblock': 'unblock',
  'unblsticker': 'unblsticker',
  'delfilter': 'unfilter', 'unfilter': 'unfilter',
  'removeallfilters': 'unfilterall', 'unfilterall': 'unfilterall',
  'ungban': 'ungban',
  'ungbanall': 'ungbanall',
  'ungmute': 'ungmute',
  'ungmuteall': 'ungmuteall',
  'unignoreblue': 'unignoreblue',
  'unlock': 'unlock',
  'unmute': 'unmute',
  'unpermit': 'unpermit',
  'unpin': 'unpin',
  'unsetlog': 'unsetlog',
  'unwarn': 'unwarn',
  'gitpull': 'update', 'up': 'update', 'update': 'update',
  'errors': 'errors', 'errorlogs': 'errors', 'err': 'errors',
  'env': 'env', 'envs': 'env',
  'usage': 'usage',
  'cmute': 'vcmute', 'vcmute': 'vcmute',
  'cunmute': 'vcunmute', 'vcunmute': 'vcunmute',
  'videomode': 'videomode',
  'voteskip': 'voteskip',
  'warn': 'warn',
  'warnlimit': 'warnlimit',
  'warns': 'warns',
  'welcome': 'welcome',
  'welcomemute': 'welcomemute',
  'whitelistchat': 'whitelistchat',
});

/** Every character `parse_command_full` accepts as a command prefix. */
export const COMMAND_PREFIXES = Object.freeze(new Set(['/', '.', '!', '%', ',', '@', '#']));

const DOT_PREFIX_ALLOWED = new Set([
  'afk', 'brb', 'flood', 'setflood', 'setfloodtimer', 'floodmode', 'clearflood',
  'setdelay', 'editdelay', 'mediadelay', 'guard', 'permit', 'unpermit', 'permitlist',
  'filter', 'filters', 'note', 'notes', 'get', 'clear', 'delfilter', 'unfilter',
]);

/**
 * `sudo::OWNER_ONLY` (`src/plugins/sudo/mod.rs:26`) — sudoers may run them, but
 * only configured owners may: adding/removing sudoers, shell, restart,
 * broadcast/gcast, and the git pull/release update.
 */
export const OWNER_ONLY_COMMANDS = Object.freeze(new Set([
  'addsudo', 'delsudo', 'sh', 'restart', 'broadcast', 'update',
]));

/** Commands that only the owner/sudo may run (mirrors SUDO_ONLY_CMDS + sudo plugin). */
export const SUDO_ONLY_COMMANDS = Object.freeze(new Set([
  'sh',
  'addsudo', 'delsudo', 'sudolist', 'broadcast', 'gcast', 'blacklistchat',
  'whitelistchat', 'blacklistedchat', 'maintenance', 'logger', 'set_var', 'del_var',
  'get_var', 'update', 'restart', 'rban', 'runban', 'rkick', 'rmute', 'runmute',
  'lockdown', 'gban', 'ungban', 'gbanned', 'gmute', 'ungmute', 'gmuted',
  'ungmuteall', 'ungbanall', 'globalactions', 'globalstatus', 'authorize',
  'unauthorize', 'authorized', 'block', 'unblock', 'blockedusers', 'logger',
  'speedtest', 'autoend', 'usage', 'activevc', 'activevideo', 'ac', 'errors',
  'env',
  // `play::handle_video_limit_command` is owner-or-sudo only upstream.
  'videomode', 'set_video_limit',
]));

/** Commands that anyone in the chat may run without admin rights. */
export const PUBLIC_COMMANDS = Object.freeze(new Set([
  // `/reboot` answers `admin_playback_only` itself (`admins/mod.rs:80`).
  'reboot',
  'admins', 'staff', 'bots', 'pinned', 'kickme', 'warns', 'blacklist',
  'blsticker', 'locktypes', 'locks', 'biofreelist', 'abusestats', 'nsfwlist',
  'listblue', 'mediastatus', 'msgstatus', 'rules', 'get', 'notes', 'saved',
  'filters', 'approved', 'approval', 'report', 'logchannel', 'disconnect',
  'connection', 'id', 'info', 'afk', 'connect', 'start', 'help', 'ping',
  'settings', 'stats', 'lang', 'queue', 'playlist', 'song', 'lyrics',
  'privacy', 'assistants', 'assistant', 'assistanthelp', 'assistantcheck',
  'stickers', 'id', 'dj', 'hot', 'persona', 'identify',
  // Playback entry points — gated by playmode / DJ roles inside the handler.
  'play', 'playforce', 'cplay', 'cplayforce', 'stream', 'cstream',
  'streamforce', 'cstreamforce', 'channelplay', 'radio', 'playplaylist',
  'addplaylist', 'delplaylist', 'pause', 'resume', 'skip', 'stop', 'seek',
  'seekback', 'loop', 'shuffle', 'voteskip', 'autoplay', 'playmode',
  'instantplay', 'lyrics_on', 'lyrics_off', 'lyrics_lang', 'lyrics_text',
  'stickerid', 'stickerinfo', 'getsticker', 'getvideo', 'quote',
  'quote_custom', 'quotly', 'afk', 'saved', 'notes', 'filters', 'locktypes',
]));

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

  // `bot::PREFIXES` (`src/core/bot/mod.rs:28`) — `/`, `.`, `!`, `%`, `,`, `@`, `#`.
  // The repo keeps its documented restriction that only a small, side-effect-free
  // family may use the `.` prefix (`tests/serverless.test.mjs`).
  const prefix = trimmed[0];
  if (!COMMAND_PREFIXES.has(prefix)) return null;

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

/** True when `name` is a real Multi-MusicBot command or alias. */
export function isKnownCommand(name) {
  return Object.prototype.hasOwnProperty.call(COMMAND_ALIASES, name);
}
