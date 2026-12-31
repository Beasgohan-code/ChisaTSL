import { parseCommand, OWNER_ONLY_COMMANDS } from '../lib/commands.js';
import { getBotUsername } from '../lib/env.js';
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
  escapeHtml,
} from '../lib/ui.js';
import { preloadLanguage, t, tm, tr, trf } from '../lib/i18n.js';
import { makeJob } from '../lib/jobs.js';
import { handlerFor, scopeFor, CORE_UI_COMMANDS, UNHANDLED_COMMANDS } from '../lib/dispatch.js';
import { isGroupChat, displayName } from '../lib/cmd_helpers.js';
import { enforceMessage } from '../lib/enforcement.js';
import { renderReply } from '../lib/replies.js';
import { renderEmoji } from '../lib/premium_emoji.js';
import { sendStartMedia, sendHelpMedia, sendCaptionMedia } from '../lib/media.js';
import { configWithDefault, ownerIds } from '../lib/config.js';
import { captureError } from '../lib/error_log.js';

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
  return Boolean(await db.get('SELECT user_id FROM blocked_users WHERE user_id = ?', [userId]));
}

async function isUserGbanned(db, userId) {
  if (!db?.get) return false;
  return Boolean(await db.get('SELECT user_id FROM global_bans WHERE user_id = ?', [userId]));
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
async function handleMessageImpl(message, ctx = {}) {
  if (!message) return { ok: true, ignored: true };

  // Media-only messages have no text/caption but still need the enforcement
  // loop: locks on photos/stickers/videos, blacklisted stickers and the
  // Guardian media timer all key off the message, not its text.
  if (!message.text && !message.caption) {
    const mediaVerdict = await enforceMessage(ctx.api, ctx.db, message);
    if (mediaVerdict.action === 'deleted') {
      return { ok: true, ...mediaVerdict, action: 'enforced_delete' };
    }
    if (mediaVerdict.action !== 'pass') return { ok: true, ...mediaVerdict };
    return { ok: true, ignored: true, ...mediaVerdict };
  }

  const chatId = message.chat?.id;
  const userId = message.from?.id;
  const text = message.text || message.caption || '';
  const botUsername = ctx.botUsername || (await getBotUsername(ctx.api)) || 'ChisaBot';

  const parsed = parseCommand(text, botUsername);
  if (!parsed) {
    // Non-command traffic still runs through the enforcement loop
    // (locks, blacklisted words/stickers, saved filters, AFK notices).
    const verdict = await enforceMessage(ctx.api, ctx.db, message);
    if (verdict.action === 'deleted' || verdict.action === 'global_deleted') {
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
    // One command may target several chats (`/reboot` also stops the linked
    // channel), so the target chat belongs in the dedupe key.
    const keyScope = payload.target_chat_id != null ? `t${payload.target_chat_id}` : chatId;
    const job = makeJob({
      type,
      chatId,
      idempotencyKey: `${type}:${keyScope}:${message.message_id}`,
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

  // `config.owner_ids` (OWNER_ID) is the owner tier; with no list configured the
  // sudo set is the owner set, which is how this deployment has always run.
  const owners = await ownerIds(db);
  const isOwner = owners.includes(Number(userId));
  const isSudo = isOwner || (await isSudoUser(db, userId));
  const isAdmin = isSudo || (await resolveIsAdmin(api, message, userId));

  // Enforcement mirrors src/plugins/global_actions.rs::enforce_message.
  const verdict = await enforceMessage(api, db, message, {
    isAdminOverride: isAdmin,
    isSudoOverride: isSudo,
  });
  if (verdict.action === 'deleted' || verdict.action === 'global_deleted') {
    return { ok: true, ...verdict, action: 'enforced_delete', canonical: parsed.canonical };
  }
  if (verdict.action === 'filter_reply' || verdict.action === 'afk_reply') {
    return { ok: true, ...verdict, canonical: parsed.canonical };
  }

  // ── Preflight gates (mirror `handle_message` in src/core/bot/mod.rs) ──
  if (isGroupChat(message) && (await isChatBlacklisted(db, chatId)) && !isSudo) {
    return { ok: true, action: 'ignored_blacklisted_chat', canonical: parsed.canonical };
  }
  if ((await isUserGbanned(db, userId)) && !isSudo) {
    // `cb_gbanned` — a globally banned user is told, not silently dropped.
    if (api?.sendMessage) {
      try {
        await api.sendMessage({ chat_id: chatId, text: tr('cb_gbanned', lang), parse_mode: 'HTML' });
      } catch {
        /* ignore delivery errors on refusals */
      }
    }
    return { ok: false, action: 'ignored_gbanned', canonical: parsed.canonical };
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
      owner_only: tr('owner_only', lang),
      admin_only: tr('admin_only', lang),
      disable_admin_only: tr('disable_admin_only', lang),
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
      // Group: `start_7` (uptime) + `start_pannel`.
      // Private: `welcome_headline` + `start_1` + `private_panel`,
      // and `?start=help` opens the help grid directly — exactly `tools/mod.rs`.
      const inGroup = isGroupChat(message);
      const premium = ctx.premiumEmojis !== false;
      const supportUrl = ctx.supportGroup || 'https://t.me/ChisaSupport';
      const updatesUrl = ctx.supportChannel || 'https://t.me/ChisaUpdates';
      const uptime = ctx.uptimeLabel || formatUptime(ctx.uptimeSec);
      // `send_start_media`: the configured MP4, else the start image, else text.
      if (inGroup) {
        const caption = tm('start_7', lang, [uptime], { premium });
        const markup = buildGroupStartPanel({ botUsername, supportUrl, updatesUrl, lang });
        const sent = await sendStartMedia(api, db, { chatId, caption, markup, replyTo: message.message_id });
        return { ok: true, action: 'start', panel: 'group', uptime, media: sent };
      }
      if (parsed.args.trim().toLowerCase() === 'help') {
        const caption = tm('help_1', lang, [supportUrl], { premium });
        const markup = buildHelpGridKeyboard(0, { lang });
        const sent = await sendHelpMedia(api, db, { chatId, caption, markup, replyTo: message.message_id });
        return {
          ok: true, action: 'help_menu', panel: 'private', via: 'start_deeplink', media: sent,
        };
      }
      {
        const headline = escapeHtml(tr('welcome_headline', lang));
        const body = tm('start_1', lang, [`@${botUsername}`], { premium })
          .replace('<blockquote>', '<blockquote expandable>');
        const caption = `<b>${headline}</b>\n\n${body}`;
        const markup = buildStartKeyboard({ botUsername, supportUrl, updatesUrl, lang });
        const sent = await sendStartMedia(api, db, { chatId, caption, markup, replyTo: message.message_id });
        return { ok: true, action: 'start', panel: 'private', media: sent };
      }
    }

    case 'help': {
      const inGroup = isGroupChat(message);
      const premium = ctx.premiumEmojis !== false;
      const supportUrl = ctx.supportGroup || 'https://t.me/ChisaSupport';
      if (inGroup) {
        // `help_menu_title` + `help_2`, then the private-panel deep link. The
        // caption form is only used while it fits Telegram's 1024-char cap.
        const caption = `${renderEmoji('HELP_SUPPORT')} <b>${escapeHtml(tr('help_menu_title', lang))}</b>\n\n${tm('help_2', lang, [], { premium })}`;
        const markup = buildPrivateHelpPanel({ botUsername, lang });
        const sent = caption.length <= 1024
          ? await sendHelpMedia(api, db, { chatId, caption, markup, replyTo: message.message_id })
          : { ok: Boolean(api?.sendMessage) };
        if (!sent.ok && api?.sendMessage) {
          await api.sendMessage({
            chat_id: chatId,
            text: caption,
            parse_mode: 'HTML',
            reply_markup: markup,
            reply_to_message_id: message.message_id,
          });
        }
        return { ok: true, action: 'help_menu', panel: 'group', media: sent };
      }
      {
        const caption = tm('help_1', lang, [supportUrl], { premium });
        const markup = buildHelpGridKeyboard(0, { lang });
        const sent = await sendHelpMedia(api, db, { chatId, caption, markup, replyTo: message.message_id });
        return { ok: true, action: 'help_menu', panel: 'private', media: sent };
      }
    }

    case 'ping': {
      // `tools/mod.rs` probe: send the `ping_check_title` caption (photo first),
      // measure delivery, then edit that same card into `ping_status_panel`.
      const probe = `${renderEmoji('WIFI_PING')} <b>${escapeHtml(tr('ping_check_title', lang))}</b>`;
      const started = Date.now();
      const sent = await sendCaptionMedia(api, db, {
        chatId,
        kind: 'ping_img',
        caption: probe,
        replyTo: message.message_id,
        video: false,
      });
      const latencyMs = Date.now() - started;
      const uptime = ctx.uptimeLabel || formatUptime(ctx.uptimeSec);
      const card = tm('ping_status_panel', lang, [
        renderEmoji('WIFI_PING'),
        renderEmoji('BOLT_FAST'),
        latencyMs,
        renderEmoji('CLOCK_DURATION'),
        escapeHtml(uptime),
        renderEmoji('DATABASE'),
        (Number(ctx.hostMemPct ?? 0) || 0).toFixed(1),
        renderEmoji('CPU_SERVER'),
        (Number(ctx.hostCpuPct ?? 0) || 0).toFixed(1),
        renderEmoji('FOLDER'),
        (Number(ctx.hostDiskPct ?? 0) || 0).toFixed(1),
        renderEmoji('TIMER'),
      ], { premium: ctx.premiumEmojis !== false });
      const markup = buildSupportGroupMarkup({ supportUrl: ctx.supportGroup || undefined, lang });
      const messageId = sent.message_id;
      let edited = false;
      if (messageId) {
        // Photo captions use `editMessageCaption`; a text fallback uses `editMessageText`.
        const method = sent.is_photo && api?.editMessageCaption ? 'editMessageCaption' : 'editMessageText';
        const editor = api?.[method];
        if (typeof editor === 'function') {
          try {
            await editor.call(api, {
              chat_id: chatId,
              message_id: messageId,
              ...(method === 'editMessageCaption' ? { caption: card } : { text: card }),
              parse_mode: 'HTML',
              reply_markup: markup,
            });
            edited = true;
          } catch {
            edited = false;
          }
        }
      }
      if (!edited && api?.sendMessage) {
        // `Ping status edit failed; attempting a separate text result`.
        await api.sendMessage({
          chat_id: chatId,
          text: card,
          parse_mode: 'HTML',
          reply_markup: markup,
          reply_to_message_id: message.message_id,
        });
      }
      return { ok: true, action: 'ping', text: card, latency_ms: latencyMs, probe: sent };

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
      const sent = await sendCaptionMedia(api, db, {
        chatId,
        kind: 'stats_img',
        caption: card,
        markup: buildStatsButtons(Boolean(isSudo)),
        replyTo: message.message_id,
        video: false,
      });
      return { ok: true, action: 'stats', text: card, media: sent };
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
  // `sudo::OWNER_ONLY` — a sudoer who is not a configured owner.
  if (scope === 'sudo' && owners.length > 0 && !isOwner && OWNER_ONLY_COMMANDS.has(parsed.canonical)) {
    return deny('owner_only');
  }
  if (scope === 'admin' && !isAdmin && isGroupChat(message)) {
    // `/disable` and `/enable` have their own upstream refusal string.
    return deny(['disable', 'enable'].includes(parsed.canonical) ? 'disable_admin_only' : 'admin_only');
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
            // Deliveries to *other* chats (broadcast fan-out) are not answers to
            // this command, so they must not suppress the rendered reply.
            const targetChat = args?.[0]?.chat_id;
            if (targetChat == null || Number(targetChat) === Number(chatId)) sendState.count += 1;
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
      const sent = await wrappedApi.sendMessage({
        chat_id: chatId,
        text: reply.text,
        parse_mode: 'HTML',
        ...(reply.markup ? { reply_markup: reply.markup } : {}),
      });
      // A destructive confirmation is bound to the card message that was just
      // sent (`saved_filters::request_clear` stores `message: id`), which the
      // handler cannot know before the send returns.
      if (result?.token && result?.pending && sent?.message_id && db?.run) {
        await db.run(
          'UPDATE filter_clear_requests SET message_id = ? WHERE token = ?',
          [sent.message_id, result.token],
        );
      }
    } catch {
      /* delivery failures must not turn an acknowledged action into a crash */
    }
  }
  return { canonical: parsed.canonical, scope, ...result, replied: Boolean(reply?.text) };
}

/**
 * The exported entry point wraps the dispatcher in one safety net: an
 * unexpected throw is saved to `error_logs` (and alerted to
 * `ERROR_LOG_CHANNEL`), then answered as a plain failure result instead of
 * killing the isolate. `/errors` lists exactly these rows.
 */
export default async function handleMessage(message, ctx = {}) {
  try {
    return await handleMessageImpl(message, ctx);
  } catch (error) {
    await captureError({
      api: ctx.api,
      db: ctx.db,
      error,
      source: 'message',
      actor: message?.from ?? null,
      chat: message?.chat ?? null,
      extra: message?.text ?? message?.caption ?? null,
    });
    return { ok: false, action: 'error', error: String(error?.message ?? error) };
  }
}
