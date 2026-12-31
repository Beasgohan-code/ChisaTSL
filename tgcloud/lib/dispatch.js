/**
 * Canonical command dispatcher — every Multi-MusicBot command is routed here.
 *
 * A single table maps each canonical command to a handler, its required scope
 * and its category, so `/help`, permission gates and regression tests all read
 * from the same source of truth.
 */

import { COMMAND_ALIASES, SUDO_ONLY_COMMANDS, PUBLIC_COMMANDS } from './commands.js';
import { ADMIN_COMMANDS } from './cmd_admin.js';
import { SETTINGS_COMMANDS } from './cmd_settings.js';
import { SUDO_COMMANDS } from './cmd_sudo.js';
import { CORE_COMMANDS } from './cmd_core.js';
import { MUSIC_COMMANDS } from './cmd_music.js';
import { MEDIA_COMMANDS } from './cmd_media.js';
import { handleGuardianFamily, handlePermitFamily, handleAfk } from './cmd_guardian_extra.js';
import { handleAssistantControls } from './assistant_controls.js';

/** Commands implemented directly inside `handlers/message.js` (UI cards). */
export const CORE_UI_COMMANDS = Object.freeze([
  'start', 'help', 'ping', 'stats', 'gstats', 'lang', 'settings',
]);

/**
 * Guardian commands carry their own authorization check (`owner OR both Ban
 * users + Add admins rights`) and their own English refusal card, so the
 * generic admin gate must not answer for them first.
 */
export const GUARDIAN_COMMANDS = Object.freeze(
  new Set(['guard', 'setdelay', 'editdelay', 'mediadelay', 'permit', 'unpermit', 'permitlist']),
);

const SCOPE = (canonical) => {
  if (SUDO_ONLY_COMMANDS.has(canonical)) return 'sudo';
  if (PUBLIC_COMMANDS.has(canonical)) return 'public';
  if (CORE_UI_COMMANDS.includes(canonical)) return 'public';
  if (GUARDIAN_COMMANDS.has(canonical)) return 'guardian';
  return 'admin';
};

const HANDLERS = {
  ...ADMIN_COMMANDS,
  ...SETTINGS_COMMANDS,
  ...SUDO_COMMANDS,
  ...CORE_COMMANDS,
  ...MUSIC_COMMANDS,
  ...MEDIA_COMMANDS,
  guard: handleGuardianFamily,
  setdelay: handleGuardianFamily,
  editdelay: handleGuardianFamily,
  mediadelay: handleGuardianFamily,
  permit: handlePermitFamily,
  unpermit: handlePermitFamily,
  permitlist: handlePermitFamily,
  assistant: handleAssistantControls,
  assistants: handleAssistantControls,
  assistantcheck: handleAssistantControls,
  assistanthelp: handleAssistantControls,
  afk: handleAfk,
  on: handleAfk,
  off: handleAfk,
};

const CATEGORY = Object.freeze({
  start: 'core', help: 'core', ping: 'core', stats: 'core', gstats: 'core',
  lang: 'core', settings: 'core', privacy: 'core', botperms: 'core',
  playlist: 'playlists', addplaylist: 'playlists', delplaylist: 'playlists',
  playplaylist: 'playlists',
  play: 'play', playforce: 'play', cplay: 'play', cplayforce: 'play',
  stream: 'play', cstream: 'play', streamforce: 'play', cstreamforce: 'play',
  song: 'play', lyrics: 'play', radio: 'play', channelplay: 'play',
  queue: 'play', pause: 'play', resume: 'play', skip: 'play', stop: 'play',
  seek: 'play', seekback: 'play', loop: 'play', shuffle: 'play',
  voteskip: 'play', autoplay: 'play', playmode: 'play', instantplay: 'play',
  videomode: 'play', set_video_limit: 'play', hot: 'play', identify: 'play',
  dj: 'play', djauto: 'play', persona: 'play', ai: 'play', chatbot: 'play',
  ban: 'admin', unban: 'admin', kick: 'admin', mute: 'admin', unmute: 'admin',
  sban: 'admin', tban: 'admin', tempmute: 'admin', tmute: 'admin',
  promote: 'admin', fullpromote: 'admin', lowpromote: 'admin', demote: 'admin',
  pin: 'admin', unpin: 'admin', purge: 'admin', del: 'admin',
  warn: 'admin', unwarn: 'admin', warns: 'admin', resetwarns: 'admin',
  warnlimit: 'admin', strongwarn: 'admin', dwarn: 'admin',
  lock: 'admin', unlock: 'admin', locks: 'admin', locktypes: 'admin',
  lockdown: 'admin', flood: 'admin', setflood: 'admin', setfloodtimer: 'admin',
  clearflood: 'admin', floodmode: 'admin',
  welcome: 'greetings', setwelcome: 'greetings', resetwelcome: 'greetings',
  cleanwelcome: 'greetings', goodbye: 'greetings', setgoodbye: 'greetings',
  resetgoodbye: 'greetings', cleangoodbye: 'greetings', cleanservice: 'greetings',
  welcomemute: 'greetings', rules: 'greetings', setrules: 'greetings',
  clearrules: 'greetings',
  filter: 'filters', filters: 'filters', unfilter: 'filters', delfilter: 'filters',
  unfilterall: 'filters', stopfilter: 'filters',
  notes: 'notes', note_get: 'notes', note_clear: 'notes', save: 'notes',
  saved: 'notes', export: 'notes', import: 'notes',
  blacklist: 'admin', addblacklist: 'admin', unblacklist: 'admin',
  blacklistmode: 'admin', blsticker: 'admin', addblsticker: 'admin',
  rmblsticker: 'admin', blstickermode: 'admin',
  approve: 'admin', unapprove: 'admin', unapproveall: 'admin',
  approval: 'admin', approved: 'admin',
  auth: 'admin', unauth: 'admin', authusers: 'admin',
  setlog: 'admin', unsetlog: 'admin', logchannel: 'admin',
  tagall: 'admin', mentionall: 'admin', admintag: 'admin', canceltag: 'admin',
  tagoff: 'admin', tagstatus: 'admin', settag: 'admin',
  disable: 'admin', enable: 'admin', disabled: 'admin',
  stickers: 'media', stickerid: 'media', stickerinfo: 'media',
  getsticker: 'media', getvideo: 'media', setsticker: 'media',
  quote: 'media', quote_custom: 'media', quotly: 'media',
  guard: 'guardian', setdelay: 'guardian', editdelay: 'guardian',
  mediadelay: 'guardian', permit: 'guardian', unpermit: 'guardian',
  permitlist: 'guardian', raid: 'admin', joinrequest: 'admin',
  addsudo: 'sudo', delsudo: 'sudo', sudolist: 'sudo', broadcast: 'sudo',
  blacklistchat: 'sudo', whitelistchat: 'sudo', blacklistedchat: 'sudo',
  maintenance: 'sudo', logger: 'sudo', get_var: 'sudo', set_var: 'sudo',
  del_var: 'sudo', update: 'sudo', restart: 'sudo', get_log: 'sudo',
  usage: 'sudo', speedtest: 'sudo', autoend: 'sudo', errors: 'sudo',
  authorize: 'sudo', unauthorize: 'sudo', authorized: 'sudo',
  block: 'sudo', unblock: 'sudo', blockedusers: 'sudo',
  gban: 'sudo', ungban: 'sudo', gbanned: 'sudo', gmute: 'sudo',
  ungmute: 'sudo', gmuted: 'sudo', ungmuteall: 'sudo', ungbanall: 'sudo',
  globalactions: 'sudo', globalstatus: 'sudo',
  rban: 'sudo', runban: 'sudo', rkick: 'sudo', rmute: 'sudo', runmute: 'sudo',
  activevc: 'sudo', activevideo: 'sudo', ac: 'sudo',
  // Owner-only plugin with its own refusal wording (`assistant_controls.rs`).
  assistant: 'public', assistants: 'public', assistantcheck: 'public',
  assistanthelp: 'public',
  id: 'tools', info: 'tools', admins: 'tools', staff: 'tools', bots: 'tools',
  pinned: 'tools', invitelink: 'tools', kickme: 'tools', report: 'tools',
  reports: 'tools', connect: 'tools', disconnect: 'tools', connection: 'tools',
  admincache: 'tools', title: 'tools', setgtitle: 'tools',
  setdescription: 'tools', setgpic: 'tools', delgpic: 'tools',
  abuse: 'tools', abusestats: 'tools',
  nightmode: 'admin', rmnight: 'admin', antiedit: 'admin',
  autodemote: 'admin', setautodemote: 'admin', msgdelete: 'admin',
  msgstatus: 'admin', mediadelete: 'admin', mediastatus: 'admin',
  setmsgdelay: 'admin', setmediadelay: 'admin',
  cleanblue: 'admin', ignoreblue: 'admin', unignoreblue: 'admin', listblue: 'admin',
  nsfw: 'admin', nsfwfree: 'admin', nsfwunfree: 'admin', nsfwlist: 'admin',
  biofree: 'admin', biounfree: 'admin', biofreelist: 'admin', biolink: 'admin',
  vcmute: 'admin', vcunmute: 'admin',
  lyrics_on: 'play', lyrics_off: 'play', lyrics_lang: 'play', lyrics_text: 'play',
});

/** Every canonical command known to the bot. */
export const ALL_CANONICAL_COMMANDS = Object.freeze(
  [...new Set(Object.values(COMMAND_ALIASES))].sort(),
);

/** Canonical commands with no handler or no explicit UI route. */
export const UNHANDLED_COMMANDS = Object.freeze(
  ALL_CANONICAL_COMMANDS.filter(
    (canonical) => !HANDLERS[canonical] && !CORE_UI_COMMANDS.includes(canonical)
      && canonical !== 'on' && canonical !== 'off',
  ),
);

/** Canonical → handler function (undefined for UI commands handled in message.js). */
export function handlerFor(canonical) {
  return HANDLERS[canonical] ?? null;
}

/** Required permission scope for a canonical command. */
export function scopeFor(canonical) {
  return SCOPE(canonical);
}

/** Help category for a canonical command. */
export function categoryFor(canonical) {
  return CATEGORY[canonical] ?? 'tools';
}

/** Full command table used by `/help`, tests and the docs generator. */
export function commandTable() {
  return ALL_CANONICAL_COMMANDS.map((canonical) => ({
    canonical,
    scope: scopeFor(canonical),
    category: categoryFor(canonical),
    handled: Boolean(HANDLERS[canonical]) || CORE_UI_COMMANDS.includes(canonical)
      || canonical === 'on' || canonical === 'off',
  }));
}
