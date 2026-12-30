/**
 * Bounded, redacted activity logger — exact port of `src/utils/activity_logger.rs`
 * (non-native layout). Never emits raw queries, media URLs, or secret-like metadata.
 */
import { pe, escapeHtml, premiumEnabled } from './premium_emoji.js';
import { expandableStatusCard, statusCard } from './ui_cards.js';

const URL_RE = /https?:\/\/\S+/gi;
const SECRET_RE = /(token|secret|password|api[_-]?hash|session|mongodb(\+srv)?)\s*[:=]\s*\S+/gi;

const REDACT_MARKERS = ['://', 'www.', 'token=', 'api_key', 'password', 'authorization', 'session=', '?'];

/** `safe_label`: drop link/secret-like text, control chars, and cap at 120 chars. */
export function safeLabel(value) {
  const text = String(value ?? '');
  if (REDACT_MARKERS.some((needle) => text.toLowerCase().includes(needle))) {
    return '[link or secret-like text omitted]';
  }
  return [...text].filter((ch) => !/[\u0000-\u001F\u007F]/.test(ch)).slice(0, 120).join('');
}

/** `redactText` — additionally strips bare URLs/credentials for external surfaces. */
export function redactText(value, maxLen = 120) {
  if (typeof value !== 'string') return '';
  return value
    .replace(URL_RE, '[redacted-url]')
    .replace(SECRET_RE, '[redacted]')
    .replace(/[\r\n\t]+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

export function usernameLabel(username) {
  const name = String(username ?? '');
  if (!name || name.length > 32 || !/^[A-Za-z0-9_]+$/.test(name)) return '—';
  return `@${name}`;
}

function identityUsername(username) {
  const name = String(username ?? '');
  if (!name || name.length > 32 || !/^[A-Za-z0-9_]+$/.test(name)) return 'Not set';
  return `@${name}`;
}

/** `song_queue_card` — `/play` acknowledgement collected for the log channel. */
export function songQueueCard(chatId, position, details = {}, premium = premiumEnabled()) {
  const name = escapeHtml(safeLabel(details.requester_name ?? 'Unknown'));
  const userId = Number(details.requester_id ?? 0);
  const mention = userId > 0 ? `<a href="tg://user?id=${userId}">${name}</a>` : name;
  const ui = premium ? 'Premium UI enabled' : 'Standard UI';
  const chatTitle = escapeHtml(safeLabel(details.chat_title ?? 'Unavailable'));
  const platform = escapeHtml(String(details.platform ?? 'Unknown'));
  const title = escapeHtml(safeLabel(details.title ?? 'Unknown'));
  const mode = escapeHtml(String(details.mode ?? 'Unknown'));
  return `${pe('PLAY', premium)} <b>#Song_Queued</b>\n\n<blockquote expandable>`
    + `${pe('USERS_GROUP', premium)} <b>Chat info</b>\n`
    + `• Chat: ${chatTitle}\n`
    + `• Chat ID: <code>${chatId}</code>\n`
    + `• Username: ${escapeHtml(usernameLabel(details.chat_username))}\n\n`
    + `${pe('USER', premium)} <b>Requested by</b>\n`
    + `• Name: ${mention}\n`
    + `• User ID: <code>${userId}</code>\n`
    + `• Username: ${escapeHtml(usernameLabel(details.requester_username))}\n\n`
    + `${pe('DOUBLE_MUSIC_NOTES', premium)} <b>Track details</b>\n`
    + `• Track: ${title}\n`
    + `• Source: ${platform}\n`
    + `• Queue: #${Number(position) + 1} · Pending playback</blockquote>\n\n`
    + `${pe('LIGHTNING', premium)} <b>Mode:</b> ${mode} · ${ui}`;
}

/** `identity_card` — `/start` for a user or a group. */
export function identityCard(tag, user = {}, chatId, premium = premiumEnabled()) {
  const userId = Number(user.id ?? 0);
  const name = escapeHtml(safeLabel(user.name ?? 'Unknown'));
  return `👋 <b>${escapeHtml(tag)}</b>\n\n<blockquote expandable>`
    + `${pe('USER', premium)} <b>ᴜꜱᴇʀ:</b> <a href="tg://user?id=${userId}">${name}</a>\n\n`
    + `${pe('LINK', premium)} <b>ᴜꜱᴇʀɴᴀᴍᴇ:</b> ${escapeHtml(identityUsername(user.username))}\n`
    + `${pe('GRID', premium)} <b>ɪᴅ:</b> <code>${userId}</code>\n`
    + `${pe('CHAT_BUBBLE', premium)} <b>ᴄʜᴀᴛ:</b> <code>${chatId}</code></blockquote>`;
}

/** `activity_card` — icon + expandable key/value block with rotating icons. */
export function activityCard(title, rows, premium = premiumEnabled()) {
  const label = title.includes(' ') ? title.slice(title.indexOf(' ') + 1) : title;
  let icon = 'CHAT_BUBBLE';
  if (label.includes('Playing') || label.includes('Song')) icon = 'PLAY';
  else if (label.includes('Group') || label.includes('Bot_Added')) icon = 'USERS_GROUP';
  else if (label.includes('Failed') || label.includes('Not_Accepted')) icon = 'SHIELD_CHECK';
  let card = `${pe(icon, premium)} <b>${escapeHtml(label)}</b>\n\n<blockquote expandable>`;
  const rowIcons = ['GRID', 'USER', 'CHAT_BUBBLE'];
  rows.forEach(([rowLabel, value], index) => {
    if (index > 0) card += '\n';
    card += `${pe(rowIcons[index % 3], premium)} <b>${escapeHtml(rowLabel)}</b>  ${escapeHtml(value)}`;
  });
  return `${card}</blockquote>`;
}

/** `startup_card` — `#BotStarted` banner. */
export function startupCard(details = {}, premium = premiumEnabled()) {
  const title = `🎵 ${details.name ?? 'Chisa'} · #BotStarted`;
  const rows = [
    ['🔑 Bot ID', String(details.id ?? 'Unknown')],
    ['🧑 Name', String(details.name ?? 'Chisa')],
    ['🔗 Username', `@${details.username ?? 'Unknown'}`],
    ['📡 Owners', String(details.owners ?? 'Unavailable')],
    ['🌐 Platform', details.platform ?? 'node / v8'],
    ['🦀 Runtime', details.runtime ?? 'Node · Chisa'],
    ['⚙️ Transport', details.transport ?? 'Voice transport'],
    ['🤝 Assistants', details.assistants ?? 'Unavailable'],
    ['🔊 Voice state', details.voice_state ?? 'Unavailable'],
    ['🎨 UI mode', premium ? 'Custom emoji requested' : 'Unicode emoji · HTML cards'],
    ['🎧 Playback', 'Not checked · start a group voice chat and use /play'],
  ];
  return expandableStatusCard(title, rows);
}

/** `stopped_card` — `#BotStopped` banner. */
export function stoppedCard(details = {}) {
  const title = `#BotStopped\n❌ ${details.name ?? 'Chisa'} is going offline`;
  const rows = [
    ['🤖 Bot', `@${details.username ?? 'Unknown'}`],
    ['⏱ Started at', details.started ?? 'Unavailable'],
    ['⌛ Uptime', details.uptime ?? 'Unavailable'],
    ['🤖 Clone bots', 'Not managed by this process'],
    ['🕒 Shutdown at', details.stopped ?? 'Unavailable'],
    ['📡 Status', 'Polling ended · process is shutting down'],
  ];
  return expandableStatusCard(title, rows);
}

/** `timestamp_ist` — `28 Dec 2026 · 09:15:00 PM IST`. */
export function timestampIst(unixSeconds) {
  const value = Number(unixSeconds);
  if (!Number.isFinite(value)) return 'Unavailable';
  const date = new Date(value * 1000 + 5.5 * 3600 * 1000);
  if (Number.isNaN(date.getTime())) return 'Unavailable';
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const day = String(date.getUTCDate()).padStart(2, '0');
  let hours = date.getUTCHours();
  const meridiem = hours >= 12 ? 'PM' : 'AM';
  hours = hours % 12 || 12;
  const clock = [String(hours).padStart(2, '0'), String(date.getUTCMinutes()).padStart(2, '0'), String(date.getUTCSeconds()).padStart(2, '0')].join(':');
  return `${day} ${months[date.getUTCMonth()]} ${date.getUTCFullYear()} · ${clock} ${meridiem} IST`;
}

/** `should_emit`: enabled, configured destination, and never the source chat itself. */
export function shouldEmit(destination, enabled, sourceChat) {
  return Number(destination) !== 0 && Boolean(enabled) && Number(sourceChat) !== Number(destination);
}

/**
 * `event_card` — one card per `ActivityEvent` variant.
 * `event` mirrors the Rust enum: `{ type, ...fields }`.
 */
export function activityEventCard(event = {}, options = {}) {
  const premium = options.premium ?? premiumEnabled();
  switch (event.type) {
    case 'Authenticated':
      return statusCard('🤖 Chisa · #BotStarted', [
        ['Telegram', 'Connected'],
        ['Runtime', 'Rust'],
        ['Playback', 'Not checked'],
      ]);
    case 'Stopping':
      return statusCard('#BotStopped', [['Status', 'Going offline']]);
    case 'Enabled':
      return statusCard('✅ Activity Center', [
        ['Logging', 'Enabled'],
        ['Delivery', 'Test delivery'],
        ['Privacy', 'No queries or media URLs'],
      ]);
    case 'NewStart':
      return identityCard('#New_Start', event.user ?? {}, event.chat_id, premium);
    case 'NewUser':
      return identityCard('#New_User', event.user ?? {}, event.chat_id, premium);
    case 'NewGroup':
      return activityCard('👥 #New_Group', [
        ['Group', safeLabel(event.title)],
        ['Chat ID', String(event.chat_id)],
        ['Evidence', 'First acknowledged served-group registration'],
      ], premium);
    case 'GroupMembership':
      return activityCard(event.added ? '➕ #Bot_Added' : '➖ #Bot_Removed', [
        ['Group', safeLabel(event.title)],
        ['Chat ID', String(event.chat_id)],
        ['Evidence', 'Telegram my_chat_member update'],
      ], premium);
    case 'PlaybackAccepted': {
      const raw = String(event.track_id ?? '');
      const id = raw && raw.length <= 96 && /^[A-Za-z0-9_-]+$/.test(raw) ? raw : 'Omitted';
      return activityCard('🎧 #Playing · Transport accepted', [
        ['Song', safeLabel(event.title)],
        ['Track ID', id],
        ['Duration', event.duration_label ?? 'Unavailable'],
        ['Requested by', String(event.requester ?? 'Unknown')],
        ['Chat ID', String(event.chat_id)],
        ['Evidence', 'Voice transport accepted play; audible output not verified'],
      ], premium);
    }
    case 'PlaybackFailed':
      return activityCard('⚠️ #Playback_Not_Accepted', [
        ['Chat ID', String(event.chat_id)],
        ['Status', 'Start request failed; no playback success claimed'],
      ], premium);
    case 'VoiceReleased':
      return activityCard('⏹️ #Voice_Released', [
        ['Chat ID', String(event.chat_id)],
        ['Status', 'Local call tracking released; remote leave not certified'],
      ], premium);
    case 'VoiceAccepted':
      return activityCard('🔊 #Voice_Action', [
        ['Action', String(event.action ?? 'Unknown')],
        ['Chat ID', String(event.chat_id)],
        ['Evidence', 'Transport request accepted; audible state not verified'],
      ], premium);
    case 'QueueAccepted':
      return songQueueCard(event.chat_id, event.position ?? 0, event.details ?? {}, premium);
    default:
      return formatActivityCard(event.type ?? 'Event', event, { premium });
  }
}

/** Legacy generic card used when an event has no dedicated upstream variant. */
export function formatActivityCard(eventType, details = {}, options = {}) {
  const premium = options.premium ?? premiumEnabled();
  const rows = [];
  if (details.chat_id !== undefined) rows.push(['Chat ID', String(details.chat_id)]);
  if (details.user_id !== undefined) rows.push(['User ID', String(details.user_id)]);
  if (details.title) rows.push(['Title', safeLabel(details.title)]);
  if (details.duration) rows.push(['Duration', String(details.duration)]);
  if (!rows.length) rows.push(['Status', 'Acknowledged']);
  return activityCard(`📣 #${redactText(String(eventType), 32)}`, rows, premium);
}

export { statusCard, expandableStatusCard };
