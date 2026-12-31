/**
 * Message enforcement loop — exact port of `enforce_message`
 * (`src/core/bot/mod.rs:568`) plus the filter / Guardian / AFK stages that run
 * after it on every group message.
 *
 * Order (upstream): interrupt the flood run → exempt checks →
 * lockdown/nightmode → message-type locks → blacklisted sticker pack →
 * blacklisted words → anti-abuse → NSFW → bio-link → antiflood v2 → legacy
 * antiflood → delayed auto-delete → saved filters → Guardian → AFK.
 */
import { enqueueGuardianJob, getGuardianSettings, guardianPermitted } from './moderation.js';
import { decodeFilterCopy } from './content.js';
import {
  loadFloodConfig,
  floodEnabled,
  observeFlood,
  applyFloodAction,
  floodNotice,
  interruptFlood,
  legacyFloodTripped,
} from './antiflood.js';
import { escapeHtml } from './premium_emoji.js';
import { tr, trf } from './i18n.js';

/** Anti-abuse keywords — verbatim upstream. */
export const ABUSE_WORDS = Object.freeze([
  'madarchod', 'bhenchod', 'bhosdike', 'bsdk', 'chutiya', 'gandu', 'randi', 'mc', 'bc',
  'harami', 'kutta', 'kamina', 'fuck', 'fucker', 'motherfucker', 'bitch', 'asshole',
  'bastard', 'slut', 'whore',
]);

/** Keyword-only NSFW guard — verbatim upstream. */
export const NSFW_WORDS = Object.freeze([
  'porn', 'xxx', 'hentai', 'nudes', 'sexvideo', 'xnxx', 'xvideos', 'pornhub',
]);

const PUNISH_MODES = new Set(['delete', 'mute', 'kick', 'ban']);
const EMOJI_RANGES = [[0x1F000, 0x1FAFF], [0x2600, 0x27BF], [0xFE0F, 0xFE0F]];

const BIO_CACHE = new Map();
const BIO_TTL_MS = 600_000;

/* ── settings / membership helpers ─────────────────────────────────────────── */

async function getSetting(db, chatId, key, fallback = null) {
  if (!db?.get) return fallback;
  const row = await db.get(
    'SELECT value FROM chat_settings WHERE chat_id = ? AND key = ?',
    [chatId, key],
  );
  return row ? row.value : fallback;
}

async function settingInt(db, chatId, key, fallback = 0) {
  const raw = await getSetting(db, chatId, key, null);
  const value = Number.parseInt(String(raw ?? ''), 10);
  return Number.isFinite(value) ? value : fallback;
}

async function enabledLocks(db, chatId) {
  if (!db?.all) return new Set();
  const rows = await db.all(
    'SELECT lock_type FROM chat_locks WHERE chat_id = ? AND enabled = 1',
    [chatId],
  );
  return new Set(rows.map((r) => r.lock_type));
}

/** `blacklist_words(chat_id)` — triggers from the blacklist table. */
async function enabledBlacklistWords(db, chatId) {
  if (!db?.all) return new Set();
  const rows = await db.all(
    'SELECT word FROM chat_blacklist_words WHERE chat_id = ? ORDER BY word ASC',
    [chatId],
  );
  return new Set(rows.map((row) => String(row.word ?? '').toLowerCase()).filter(Boolean));
}

async function isAdminUser(api, chatId, userId) {
  if (!api?.getChatMember) return false;
  try {
    const member = await api.getChatMember({ chat_id: chatId, user_id: userId });
    return member?.status === 'creator' || member?.status === 'administrator';
  } catch {
    return false;
  }
}

/**
 * `global_actions::enforce_message` (`global_actions.rs:225`) — a globally
 * banned or muted sender's group message is deleted before any other stage.
 * Returns the policy kind, or `null` when the sender is unaffected.
 */
async function globalPolicy(db, userId) {
  if (!db?.get) return null;
  const ban = await db.get('SELECT user_id FROM global_bans WHERE user_id = ?', [userId]);
  if (ban) return 'ban';
  const mute = await db.get('SELECT user_id FROM global_mutes WHERE user_id = ?', [userId]);
  return mute ? 'mute' : null;
}

async function isSudo(db, userId) {
  if (!db?.get) return false;
  return Boolean(await db.get('SELECT user_id FROM sudo_users WHERE user_id = ?', [userId]));
}

async function isApproved(db, chatId, userId) {
  if (!db?.get) return false;
  return Boolean(await db.get(
    'SELECT user_id FROM approved_users WHERE chat_id = ? AND user_id = ?',
    [chatId, userId],
  ));
}

/** Comma-separated id list setting (`biofree`, `nsfwfree`, …). */
export function idList(raw) {
  return new Set(
    String(raw ?? '')
      .split(',')
      .map((part) => Number.parseInt(part.trim(), 10))
      .filter((value) => Number.isFinite(value)),
  );
}

/** Comma-separated lowercase word list setting (`blstickers`, …). */
export function wordList(raw) {
  return new Set(
    String(raw ?? '')
      .split(',')
      .map((part) => part.trim().toLowerCase())
      .filter(Boolean),
  );
}

/* ── message classification ────────────────────────────────────────────────── */

/** `text_has_url` — the loose upstream check (http(s), t.me, www.). */
export function textHasUrl(text) {
  const lower = String(text ?? '').toLowerCase();
  return lower.includes('http://') || lower.includes('https://')
    || lower.includes('t.me/') || lower.includes('www.');
}

function containsEmoji(text) {
  for (const char of String(text ?? '')) {
    const code = char.codePointAt(0);
    if (EMOJI_RANGES.some(([low, high]) => code >= low && code <= high)) return true;
  }
  return false;
}

/** `message_kinds` — every flag `lock_matches` can test. */
export function messageKinds(message = {}) {
  const text = message.text || message.caption || '';
  const entities = [...(message.entities ?? []), ...(message.caption_entities ?? [])];
  const entityUrl = entities.some((entity) => ['url', 'text_link'].includes(entity?.type));
  const customEmoji = entities.some((entity) => entity?.type === 'custom_emoji');
  const sticker = Boolean(message.sticker);
  const photo = Boolean(message.photo);
  const video = Boolean(message.video || message.video_note);
  const audio = Boolean(message.audio);
  const voice = Boolean(message.voice);
  const document = Boolean(message.document);
  const gif = Boolean(message.animation);
  const media = sticker || photo || video || audio || voice || document || gif;
  return {
    text: Boolean(message.text),
    command: text.trim().startsWith('/'),
    url: entityUrl || textHasUrl(text),
    sticker,
    photo,
    video,
    audio,
    voice,
    document,
    gif,
    forward: Boolean(message.forward_origin || message.forward_from || message.forward_from_chat),
    media,
    emoji: customEmoji || containsEmoji(text),
    bot_sender: Boolean(message.from?.is_bot),
    inline: Boolean(message.via_bot),
    game: Boolean(message.game),
    poll: Boolean(message.poll),
    contact: Boolean(message.contact),
    location: Boolean(message.location || message.venue),
  };
}

/**
 * `lock_matches` — `all`/`msg` lock everything; the rest test their own flag.
 * `poll`/`contact`/`location`/`text` are legacy Python aliases that `/lock`
 * cannot set but stored locks may still carry.
 */
export function lockMatches(locks, kinds) {
  if (!locks?.size) return null;
  if (locks.has('all')) return 'all';
  if (locks.has('msg')) return 'msg';
  const order = [
    'sticker', 'photo', 'video', 'audio', 'voice', 'document', 'gif', 'forward',
    'media', 'url', 'command', 'emoji', 'bot', 'inline', 'game', 'poll', 'contact',
    'location', 'text',
  ];
  for (const name of order) {
    if (locks.has(name) && kinds?.[name]) return name;
  }
  return null;
}

/* ── matching helpers ──────────────────────────────────────────────────────── */

/** Whole-word (or phrase) match on lowercase text. */
export function blacklistHit(textLower, words) {
  if (!textLower) return null;
  for (const word of words ?? []) {
    const needle = String(word || '').toLowerCase();
    if (!needle) continue;
    const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (new RegExp(`(^|\\W)${escaped}($|\\W)`).test(textLower)) return word;
  }
  return null;
}

export function wordSetHit(textLower, words) {
  return blacklistHit(textLower, words);
}

/** `bio_has_link` — a URL or a bare `@username` of four or more characters. */
export function bioHasLink(bio) {
  const text = String(bio ?? '');
  if (textHasUrl(text)) return true;
  return /@[\p{L}\p{N}_]{4,}/u.test(text);
}

/** Case-insensitive keyword match for a chat's saved filters. */
export async function matchFilter(db, chatId, text) {
  if (!db?.all || !text) return null;
  const rows = await db.all('SELECT keyword, content FROM filters WHERE chat_id = ?', [chatId]);
  if (!rows.length) return null;
  const hit = blacklistHit(String(text).toLowerCase(), rows.map((row) => row.keyword));
  return hit ? rows.find((row) => String(row.keyword).toLowerCase() === String(hit).toLowerCase()) : null;
}

/** Look up an active AFK record for a user in a chat. */
export async function afkFor(db, chatId, userId) {
  if (!db?.get) return null;
  return db.get('SELECT reason, started_at FROM afk_state WHERE chat_id = ? AND user_id = ?', [chatId, userId]);
}

/* ── actions ───────────────────────────────────────────────────────────────── */

/** `punish` — delete, then mute/kick/ban; failures are never reported. */
export async function punish(api, message, userId, mode) {
  const chatId = message.chat?.id;
  try {
    if (message.message_id) await api?.deleteMessage?.({ chat_id: chatId, message_id: message.message_id });
  } catch {
    /* deletion is best effort, exactly like upstream */
  }
  const wanted = PUNISH_MODES.has(String(mode)) ? String(mode) : 'delete';
  try {
    if (wanted === 'mute') {
      await api?.restrictChatMember?.({
        chat_id: chatId, user_id: userId, permissions: { can_send_messages: false },
      });
    } else if (wanted === 'kick') {
      await api?.banChatMember?.({ chat_id: chatId, user_id: userId });
      await api?.unbanChatMember?.({ chat_id: chatId, user_id: userId });
    } else if (wanted === 'ban') {
      await api?.banChatMember?.({ chat_id: chatId, user_id: userId });
    }
  } catch {
    /* the punishment may be unconfirmed; nothing is retried */
  }
  return wanted;
}

async function bioHasLinkFor(api, userId) {
  const cached = BIO_CACHE.get(userId);
  if (cached && Date.now() - cached.at < BIO_TTL_MS) return cached.value;
  let value = false;
  try {
    const info = await api?.getChat?.({ chat_id: userId });
    value = bioHasLink(info?.bio ?? '');
  } catch {
    value = false;
  }
  if (BIO_CACHE.size > 20_000) BIO_CACHE.clear();
  BIO_CACHE.set(userId, { value, at: Date.now() });
  return value;
}

/** `msgdelay`/`mediadelay` — the message is deleted after a delay via the job table. */
async function scheduleAutoDelete(db, chatId, messageId, kind, delaySec) {
  if (!db?.run || !messageId) return null;
  const seconds = Math.min(3600, Math.max(5, Number(delaySec) || 60));
  return enqueueGuardianJob(db, {
    chatId, messageId, kind, delaySec: seconds, revision: 0,
  });
}

function mentionHtml(user) {
  const name = user?.first_name || 'User';
  return `<a href="tg://user?id=${user?.id ?? 0}">${escapeHtml(name)}</a>`;
}

/**
 * The punishment chain (`enforce_message` stages 1–9). Returns
 * `{ action: 'pass' }` when nothing tripped.
 */
async function enforcementChain(api, db, message, ctx) {
  const { chatId, userId, settings } = ctx;
  const text = message.text || message.caption || '';
  const textLower = text.toLowerCase();
  const kinds = messageKinds(message);

  // 1. Lockdown / nightmode: nobody non-exempt talks.
  if (settings.lockdown || settings.nightmode) {
    const reason = settings.lockdown ? 'lockdown' : 'nightmode';
    try {
      await api?.deleteMessage?.({ chat_id: chatId, message_id: message.message_id });
    } catch {
      return { action: 'delete_unconfirmed', reason, lock_type: 'all' };
    }
    return { action: 'deleted', reason, lock_type: 'all' };
  }

  // 2. Message-type locks.
  const lock = lockMatches(ctx.locks, kinds);
  if (lock) {
    try {
      await api?.deleteMessage?.({ chat_id: chatId, message_id: message.message_id });
    } catch {
      return { action: 'delete_unconfirmed', reason: 'lock', lock_type: lock };
    }
    return { action: 'deleted', reason: 'lock', lock_type: lock };
  }

  // 3. Blacklisted sticker pack (`blstickers` word list, `blsticker_mode`).
  const pack = String(message.sticker?.set_name ?? '').toLowerCase();
  if (pack && ctx.stickerPacks.has(pack)) {
    const mode = await getSetting(db, chatId, 'blsticker_mode', 'delete');
    await punish(api, message, userId, mode);
    return { action: 'deleted', reason: 'blacklist_sticker', set_name: pack, mode };
  }

  // 4. Blacklisted words (`blacklist_mode`).
  const hitWord = blacklistHit(textLower, ctx.blacklistWords);
  if (hitWord) {
    const mode = await getSetting(db, chatId, 'blacklist_mode', 'delete');
    await punish(api, message, userId, mode);
    return { action: 'deleted', reason: 'blacklist_word', word: hitWord, mode };
  }

  // 5. Anti-abuse keywords — delete and count.
  if (settings.abuse && wordSetHit(textLower, ABUSE_WORDS)) {
    await punish(api, message, userId, 'delete');
    const count = (await settingInt(db, chatId, 'abuse_count', 0)) + 1;
    await db?.run?.(
      `INSERT INTO chat_settings (chat_id, key, value, updated_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(chat_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      [chatId, 'abuse_count', String(count), Date.now()],
    );
    return { action: 'deleted', reason: 'abuse', abuse_count: count };
  }

  // 6. NSFW keywords (keyword-only guard with `nsfwfree` exemptions).
  if (settings.nsfw
    && !idList(await getSetting(db, chatId, 'nsfwfree', '')).has(Number(userId))
    && wordSetHit(textLower, NSFW_WORDS)) {
    await punish(api, message, userId, 'delete');
    return { action: 'deleted', reason: 'nsfw' };
  }

  // 7. Bio-link guard (per-user cache, `biofree` exemptions).
  if (settings.biolink && !idList(await getSetting(db, chatId, 'biofree', '')).has(Number(userId))) {
    if (await bioHasLinkFor(api, userId)) {
      await punish(api, message, userId, 'delete');
      return { action: 'deleted', reason: 'biolink' };
    }
  }

  // 8. Antiflood v2, then the legacy 10-second window.
  if (ctx.floodConfig) {
    const ids = await observeFlood(db, {
      chatId, userId, messageId: message.message_id, config: ctx.floodConfig,
    });
    if (ids) {
      const applied = await applyFloodAction(api, {
        chatId, userId, currentId: message.message_id, ids, config: ctx.floodConfig,
      });
      if (!applied.ok) return { action: 'flood_unconfirmed', flood_action: ctx.floodConfig.action };
      try {
        await api?.sendMessage?.({
          chat_id: chatId,
          text: floodNotice(ctx.floodConfig.action, mentionHtml(message.from)),
          parse_mode: 'HTML',
        });
      } catch {
        /* the action is confirmed already; the notice is best effort */
      }
      return {
        action: 'flood_action',
        flood_action: ctx.floodConfig.action,
        ids,
        cleaned: applied.cleaned ?? [],
      };
    }
  }
  if (ctx.floodLimit >= 2) {
    const now = Math.floor(Date.now() / 1000);
    const row = await db?.get?.(
      'SELECT timestamps_json FROM flood_windows WHERE chat_id = ? AND user_id = ?',
      [chatId, userId],
    );
    let previous = [];
    try {
      previous = JSON.parse(row?.timestamps_json ?? '[]');
    } catch {
      previous = [];
    }
    const { tripped, kept } = legacyFloodTripped(previous, now, ctx.floodLimit, 10);
    await db?.run?.(
      `INSERT INTO flood_windows (chat_id, user_id, timestamps_json) VALUES (?, ?, ?)
       ON CONFLICT(chat_id, user_id) DO UPDATE SET timestamps_json = excluded.timestamps_json`,
      [chatId, userId, JSON.stringify(tripped ? [] : kept)],
    );
    if (tripped) {
      const mode = await getSetting(db, chatId, 'flood_mode', 'mute');
      await punish(api, message, userId, mode);
      const lang = (await getSetting(db, chatId, 'lang', 'en')) || 'en';
      const actionLabel = mode === 'ban' ? tr('flood_action_banned', lang)
        : mode === 'kick' ? tr('flood_action_kicked', lang)
          : tr('flood_action_muted', lang);
      try {
        await api?.sendMessage?.({
          chat_id: chatId,
          text: trf('antiflood_notice', lang, [mentionHtml(message.from), actionLabel]),
          parse_mode: 'HTML',
        });
      } catch {
        /* notice is best effort */
      }
      return { action: 'deleted', reason: 'flood', mode };
    }
  }

  // 9. Delayed auto-delete (non-consuming): media first, else any message.
  if (settings.mediadelete && kinds.media) {
    const job = await scheduleAutoDelete(
      db, chatId, message.message_id, 'autodelete_media',
      await settingInt(db, chatId, 'mediadelay', 60),
    );
    if (job) return { action: 'autodelete_scheduled', job_id: job };
  } else if (settings.msgdelete) {
    const job = await scheduleAutoDelete(
      db, chatId, message.message_id, 'autodelete_msg',
      await settingInt(db, chatId, 'msgdelay', 60),
    );
    if (job) return { action: 'autodelete_scheduled', job_id: job };
  }

  return { action: 'pass' };
}

/**
 * Run pre-command enforcement. Returns a structured verdict so the caller can
 * delete the offending message, reply with a filter/AFK notice, or continue.
 */
export async function enforceMessage(api, db, message, { isAdminOverride = null, isSudoOverride = null } = {}) {
  const chatId = message?.chat?.id;
  const userId = message?.from?.id;
  const isGroup = message?.chat?.type === 'group' || message?.chat?.type === 'supergroup';
  if (!isGroup || !userId) return { action: 'pass' };

  // Any exempt or different sender breaks the consecutive flood run.
  await interruptFlood(db, chatId, userId);

  const privileged = isSudoOverride ?? (await isSudo(db, userId));
  if (!privileged && !message.from?.is_bot) {
    const policy = await globalPolicy(db, userId);
    if (policy) {
      try {
        await api?.deleteMessage?.({ chat_id: chatId, message_id: message.message_id });
      } catch {
        /* the policy still stands even when the delete is refused */
      }
      return { action: 'global_deleted', kind: policy };
    }
  }
  const approved = await isApproved(db, chatId, userId);
  const anonymousAdmin = Boolean(message.sender_chat && message.sender_chat.id === chatId);

  const settings = {
    lockdown: (await getSetting(db, chatId, 'lockdown', '0')) === '1',
    nightmode: (await getSetting(db, chatId, 'nightmode', '0')) === '1',
    biolink: (await getSetting(db, chatId, 'biolink', '0')) === '1',
    abuse: (await getSetting(db, chatId, 'abuse', '0')) === '1',
    nsfw: (await getSetting(db, chatId, 'nsfw', '0')) === '1',
    mediadelete: (await getSetting(db, chatId, 'mediadelete', '0')) === '1',
    msgdelete: (await getSetting(db, chatId, 'msgdelete', '0')) === '1',
  };
  const locks = await enabledLocks(db, chatId);
  const floodConfig = await loadFloodConfig(db, chatId);
  const floodLimit = floodConfig ? 0 : await settingInt(db, chatId, 'flood_limit', 0);
  const blacklistWords = await enabledBlacklistWords(db, chatId);
  const stickerPacks = wordList(await getSetting(db, chatId, 'blstickers', null));

  const anyActive = settings.lockdown || settings.nightmode || locks.size > 0
    || blacklistWords.size > 0 || stickerPacks.size > 0
    || floodLimit >= 2 || floodEnabled(floodConfig)
    || settings.biolink || settings.abuse || settings.nsfw
    || settings.mediadelete || settings.msgdelete;

  let exempt = privileged || anonymousAdmin || approved;
  if (!exempt && anyActive) {
    exempt = isAdminOverride ?? (await isAdminUser(api, chatId, userId));
  }
  if (exempt) {
    await interruptFlood(db, chatId, null);
  }

  let chain = { action: 'pass' };
  if (anyActive && !exempt) {
    chain = await enforcementChain(api, db, message, {
      chatId, userId, settings, locks, blacklistWords, stickerPacks, floodConfig, floodLimit,
    });
    // A confirmed punishment ends the loop; scheduled deletions keep going so a
    // saved filter or AFK notice can still answer (`enforce_message` → `false`).
    if (chain.action !== 'pass' && chain.action !== 'autodelete_scheduled') return chain;
  }

  const text = message.text || message.caption || '';
  const kinds = messageKinds(message);

  // 10. Saved filters respond (`saved_filters::send`).
  const filter = await matchFilter(db, chatId, text);
  if (filter) {
    const copy = decodeFilterCopy(filter.content);
    if (copy) {
      if (copy.chat !== chatId) {
        return { action: 'filter_failed', keyword: filter.keyword, error: 'source_scope_mismatch' };
      }
      try {
        await api?.copyMessage?.({
          chat_id: chatId,
          from_chat_id: copy.chat,
          message_id: copy.message,
          reply_to_message_id: message.message_id,
          ...(copy.keyboard ? { reply_markup: copy.keyboard } : {}),
        });
      } catch {
        return { action: 'filter_failed', keyword: filter.keyword, error: 'copy_unconfirmed' };
      }
      return { action: 'filter_reply', keyword: filter.keyword, kind: 'copy' };
    }
    // Legacy text filters keep plain-text semantics — stored HTML is never
    // reinterpreted (`send_message(..., html=false)` upstream).
    await api?.sendMessage?.({
      chat_id: chatId,
      text: filter.content || filter.keyword,
      reply_to_message_id: message.message_id,
    });
    return { action: 'filter_reply', keyword: filter.keyword, kind: 'text' };
  }

  // 11. Guardian delayed deletion for ordinary member messages.
  const guardian = await getGuardianSettings(db, chatId);
  const hasMedia = Boolean(
    message.photo || message.video || message.audio || message.document
    || message.voice || message.sticker || message.animation,
  );
  if (guardian?.enabled && hasMedia && !(await guardianPermitted(db, chatId, userId))) {
    const delay = guardian.media_delay_sec;
    if (delay) {
      await enqueueGuardianJob(db, {
        chatId,
        messageId: message.message_id,
        kind: 'media',
        delaySec: delay,
        revision: guardian.revision,
      });
      return { action: 'guardian_scheduled', delay_sec: delay, kind: 'media' };
    }
  }

  // 12. AFK notice on reply.
  const repliedTo = message.reply_to_message?.from?.id;
  if (repliedTo) {
    const afk = await afkFor(db, chatId, repliedTo);
    if (afk) {
      await api?.sendMessage?.({
        chat_id: chatId,
        text: `💤 That user is AFK: ${afk.reason || 'AFK'}`,
        reply_to_message_id: message.message_id,
      });
      return { action: 'afk_reply', user_id: repliedTo };
    }
  }

  if (chain.action === 'autodelete_scheduled') return chain;
  return { action: 'pass' };
}
