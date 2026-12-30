import { parseCommand } from '../lib/commands.js';
import {
  buildStartKeyboard,
  buildGroupStartPanel,
  buildPrivateHelpPanel,
  buildSupportGroupMarkup,
  buildHelpGridKeyboard,
  buildPlayerCaption,
  buildPlayerKeyboard,
  buildSettingMarkup,
  buildStatsButtons,
  buildLanguagesKeyboard,
  buildPingCard,
  buildStatsCard,
  buildQueueCard,
  escapeHtml,
} from '../lib/ui.js';
import { preloadLanguage, t, tr, trf } from '../lib/i18n.js';
import { makeJob } from '../lib/jobs.js';
import { handlerFor, scopeFor, CORE_UI_COMMANDS, UNHANDLED_COMMANDS } from '../lib/dispatch.js';
import { isGroupChat, displayName } from '../lib/cmd_helpers.js';
import { enforceMessage } from '../lib/enforcement.js';
import { renderReply } from '../lib/replies.js';
import { renderEmoji } from '../lib/premium_emoji.js';

const ADMIN_STATUSES = new Set(['creator', 'administrator']);

/** Render seconds as the compact `2d 4h 12m` uptime label Chisa shows. */
function formatUptime(totalSeconds) {
  const seconds = Math.max(0, Math.floor(Number(totalSeconds) || 0));
  const units = [['d', 86400], ['h', 3600], ['m', 60], ['s', 1]];
  const parts = [];
  let rest = seconds;
  for (const [suffix, size] of units) {
    const value = Math.floor(rest / size);
    if (value) {
      parts.push(`${value}${suffix}`);
      rest -= value * size;
    }
  }
  return parts.join(' ') || '0m';
}

async function resolveIsAdmin(api, message, userId) {
  if (!isGroupChat(message)) return false;
  const chatId = message.chat?.id;
  if (message.sender_chat && message.sender_chat.id === chatId) return true;
  if (!api?.getChatMember) return false;
  try {
    const member = await api.getChatMember({ chat_id: chatId, user_id: userId });
    return ADMIN_STATUSES.has(member?.status);
  } catch {
    return false;
  }
}

async function isSudoUser(db, userId) {
  if (!db?.get) return false;
  const row = await db.get('SELECT user_id FROM sudo_users WHERE user_id = ?', [userId]);
  return Boolean(row);
}

async function isChatBlacklisted(db, chatId) {
  if (!db?.get) return false;
  const row = await db.get('SELECT chat_id FROM blacklisted_chats WHERE chat_id = ?', [chatId]);
  return Boolean(row);
}

async function isUserBlocked(db, userId) {
  if (!db?.get) return false;
  const blocked = await db.get('SELECT user_id FROM blocked_users WHERE user_id = ?', [userId]);
  if (blocked) return true;
  const gbanned = await db.get('SELECT user_id FROM global_bans WHERE user_id = ?', [userId]);
  return Boolean(gbanned);
}

async function isCommandDisabled(db, chatId, canonical) {
  if (!db?.get) return false;
  const row = await db.get('SELECT command FROM disabled_commands WHERE chat_id = ? AND command = ?', [chatId, canonical]);
  return Boolean(row);
}

async function isMaintenance(db) {
  if (!db?.get) return false;
  const row = await db.get('SELECT value FROM chat_settings WHERE chat_id = 0 AND key = ?', ['maintenance']);
  return row?.value === '1';
}

/**
 * Telegram Serverless update handler: `handlers/message.js`
 * Routes every Multi-MusicBot command family through `lib/dispatch.js`,
 * preserving command names, aliases, permissions, and UI surfaces.
 */
export default async function handleMessage(message, ctx = {}) {
  if (!message || (!message.text && !message.caption)) {
    return { ok: true, ignored: true };
  }

  const chatId = message.chat?.id;
  const userId = message.from?.id;
  const text = message.text || message.caption || '';
  const botUsername = ctx.botUsername || 'ChisaBot';

  const parsed = parseCommand(text, botUsername);
  if (!parsed) {
    // Non-command traffic still runs through the enforcement loop
    // (locks, blacklisted words/stickers, saved filters, AFK notices).
    const verdict = await enforceMessage(ctx.api, ctx.db, message);
    if (verdict.action === 'deleted') {
      return { ok: true, ...verdict, action: 'enforced_delete' };
    }
    if (verdict.action !== 'pass') {
      return { ok: true, ...verdict };
    }
    return { ok: true, ignored: true, ...verdict };
  }

  const api = ctx.api;
  const db = ctx.db;

  const enqueueJob = async (type, payload = {}) => {
    const job = makeJob({
      type,
      chatId,
      idempotencyKey: `${type}:${chatId}:${message.message_id}`,
      payload: { ...payload, requested_by: userId, requested_by_name: message.from?.first_name || 'User' },
    });
    if (db?.run) {
      await db.run(
        `INSERT OR IGNORE INTO jobs
         (job_id, idempotency_key, chat_id, type, payload_json, status, attempts, max_attempts, available_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          job.job_id, job.idempotency_key, job.chat_id, job.type,
          job.payload_json, job.status, job.attempts, job.max_attempts,
          job.available_at, job.created_at, job.updated_at,
        ],
      );
    }
    return job;
  };

  // Per-chat language (`db.get_lang` upstream) drives every outgoing string.
  const langRow = db?.get
    ? await db.get('SELECT value FROM chat_settings WHERE chat_id = ? AND key = ?', [chatId, 'lang'])
    : null;
  const lang = langRow?.value || ctx.lang || 'en';
  await preloadLanguage(lang);

  const isSudo = await isSudoUser(db, userId);
  const isAdmin = isSudo || (await resolveIsAdmin(api, message, userId));

  // Enforcement mirrors src/plugins/global_actions.rs::enforce_message.
  const verdict = await enforceMessage(api, db, message, {
    isAdminOverride: isAdmin,
    isSudoOverride: isSudo,
  });
  if (verdict.action === 'deleted') {
    return { ok: true, ...verdict, action: 'enforced_delete', canonical: parsed.canonical };
  }
  if (verdict.action === 'filter_reply' || verdict.action === 'afk_reply') {
    return { ok: true, ...verdict, canonical: parsed.canonical };
  }

  // ── Preflight gates (mirror `handle_message` in src/core/bot/mod.rs) ──
  if (isGroupChat(message) && (await isChatBlacklisted(db, chatId)) && !isSudo) {
    return { ok: true, action: 'ignored_blacklisted_chat', canonical: parsed.canonical };
  }
  if ((await isUserBlocked(db, userId)) && !isSudo) {
    return { ok: true, action: 'ignored_blocked_user', canonical: parsed.canonical };
  }
  if ((await isMaintenance(db)) && !isSudo) {
    const denied = await deny('ignored_maintenance');
    return { ...denied, ok: true };
  }
  /** Answer a denied/gated command exactly like upstream (`sudo_only`, `admin_only`, …). */
  const deny = async (action, extra = {}) => {
    const text = {
      command_disabled: tr('disabled_command', lang),
      ignored_maintenance: tr('maintenance_mode', lang),
      sudo_only: tr('sudo_only', lang),
      admin_only: tr('admin_only', lang),
    }[action];
    if (text && api?.sendMessage) {
      try {
        await api.sendMessage({ chat_id: chatId, text, parse_mode: 'HTML' });
      } catch {
        /* ignore delivery errors on refusals */
      }
    }
    return { ok: false, action, canonical: parsed.canonical, ...extra };
  };

  if (isGroupChat(message) && !isAdmin && (await isCommandDisabled(db, chatId, parsed.canonical))) {
    return deny('command_disabled');
  }

  const ctxBag = {
    ...ctx,
    api,
    db,
    message,
    chatId,
    userId,
    args: parsed.args,
    raw: parsed.raw,
    lang,
    canonical: parsed.canonical,
    isAdmin,
    isSudo,
    botUsername,
    enqueueJob,
    usernameLookup: ctx.usernameLookup || null,
  };

  // ── UI-only commands keep their dedicated card renderers ──
  switch (parsed.canonical) {
    case 'start': {
      const inGroup = isGroupChat(message);
      const premium = ctx.premiumEmojis !== false;
      if (api?.sendMessage) {
        // `start_1` upstream template, with {0} = bot mention.
        await api.sendMessage({
          chat_id: chatId,
          text: t('start_caption', lang, { 0: `@${botUsername}` }, { premium }),
          parse_mode: 'HTML',
          reply_markup: inGroup ? buildGroupStartPanel({ botUsername }) : buildStartKeyboard({ botUsername }),
        });
      }
      return { ok: true, action: 'start', panel: inGroup ? 'group' : 'private' };
    }

    case 'help': {
      const inGroup = isGroupChat(message);
      const premium = ctx.premiumEmojis !== false;
      if (api?.sendMessage) {
        // `help_1` in private (category grid), `help_2` in groups (deep link).
        await api.sendMessage({
          chat_id: chatId,
          text: t(
            inGroup ? 'help_group_caption' : 'help_private_caption',
            lang,
            { 0: ctx.supportGroup || 'https://t.me/ChisaSupport' },
            { premium },
          ),
          parse_mode: 'HTML',
          reply_markup: inGroup ? buildPrivateHelpPanel({ botUsername }) : buildHelpGridKeyboard(0, { lang }),
        });
      }
      return { ok: true, action: 'help_menu', panel: inGroup ? 'group' : 'private' };
    }

    case 'ping': {
      const card = buildPingCard({
        latencyMs: Number(ctx.pingMs ?? ctx.latencyMs ?? 0),
        uptimeLabel: ctx.uptimeLabel || formatUptime(ctx.uptimeSec),
        hostMemPct: ctx.hostMemPct ?? null,
      });
      if (api?.sendMessage) {
        await api.sendMessage({
          chat_id: chatId,
          text: card,
          parse_mode: 'HTML',
          reply_markup: buildSupportGroupMarkup(),
        });
      }
      return { ok: true, action: 'ping', text: card };
    }

    case 'stats':
    case 'gstats': {
      const users = db?.get ? await db.get('SELECT COUNT(*) AS c FROM users') : null;
      const chats = db?.get ? await db.get('SELECT COUNT(*) AS c FROM chats') : null;
      const sessions = db?.get ? await db.get("SELECT COUNT(*) AS c FROM playback_sessions WHERE status = 'playing'") : null;
      const tracks = db?.get ? await db.get('SELECT COUNT(*) AS c FROM queues') : null;
      const card = buildStatsCard({
        users: Number(users?.c ?? 0),
        chats: Number(chats?.c ?? 0),
        tracks: Number(tracks?.c ?? 0),
        activeSessions: Number(sessions?.c ?? 0),
      });
      if (api?.sendMessage) {
        await api.sendMessage({
          chat_id: chatId,
          text: card,
          parse_mode: 'HTML',
          reply_markup: buildStatsButtons(Boolean(isSudo)),
        });
      }
      return { ok: true, action: 'stats', text: card };
    }

    case 'settings': {
      const premium = ctx.premiumEmojis !== false;
      const title = escapeHtml(message.chat?.title || 'Private Chat');
      if (api?.sendMessage) {
        await api.sendMessage({
          chat_id: chatId,
          // `setting_1` upstream template: {0} = chat title, {1} = chat id.
          text: t('settings_caption', lang, [title, chatId], { premium }),
          parse_mode: 'HTML',
          reply_markup: buildSettingMarkup(lang),
        });
      }
      return { ok: true, action: 'settings' };
    }

    case 'lang': {
      const premium = ctx.premiumEmojis !== false;
      if (api?.sendMessage) {
        await api.sendMessage({
          chat_id: chatId,
          text: t('language_caption', lang, {}, { premium }),
          parse_mode: 'HTML',
          reply_markup: buildLanguagesKeyboard(lang, lang),
        });
      }
      return { ok: true, action: 'lang' };
    }

    default:
      break;
  }

  // ── Permission gate (sudo-only / admin-only / public) ──
  const scope = scopeFor(parsed.canonical);
  if (scope === 'sudo' && !isSudo) {
    return deny('sudo_only');
  }
  if (scope === 'admin' && !isAdmin && isGroupChat(message)) {
    return deny('admin_only');
  }

  const handler = handlerFor(parsed.canonical);
  if (!handler) {
    return {
      ok: CORE_UI_COMMANDS.includes(parsed.canonical),
      action: 'unhandled',
      canonical: parsed.canonical,
      known: !UNHANDLED_COMMANDS.includes(parsed.canonical),
    };
  }

  // Count the sends a handler performs itself; only answer when it stayed silent.
  const sendMethods = new Set(['sendMessage', 'sendPhoto', 'sendVideo', 'sendAudio', 'sendDocument', 'sendAnimation']);
  const sendState = { count: 0 };
  const wrappedApi = api && typeof api === 'object'
    ? new Proxy(api, {
      get(target, prop, receiver) {
        const value = Reflect.get(target, prop, receiver);
        if (typeof value === 'function' && sendMethods.has(String(prop))) {
          return async (...args) => {
            sendState.count += 1;
            return value.apply(target, args);
          };
        }
        return typeof value === 'function' ? value.bind(target) : value;
      },
    })
    : api;
  const result = await handler({ ...ctxBag, api: wrappedApi });
  const reply = sendState.count === 0
    ? renderReply({
      canonical: parsed.canonical,
      result,
      lang,
      premium: ctx.premiumEmojis !== false,
    })
    : null;
  if (reply?.text && wrappedApi?.sendMessage) {
    try {
      await wrappedApi.sendMessage({
        chat_id: chatId,
        text: reply.text,
        parse_mode: 'HTML',
        ...(reply.markup ? { reply_markup: reply.markup } : {}),
      });
    } catch {
      /* delivery failures must not turn an acknowledged action into a crash */
    }
  }
  return { canonical: parsed.canonical, scope, ...result, replied: Boolean(reply?.text) };
}
