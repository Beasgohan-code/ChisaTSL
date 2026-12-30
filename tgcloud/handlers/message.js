import { parseCommand } from '../lib/commands.js';
import {
  buildStartKeyboard,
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
import { t } from '../lib/i18n.js';
import { makeJob } from '../lib/jobs.js';
import { parseGuardianDuration, parseLockTypes } from '../lib/permissions.js';
import { setChatSetting, updateGuardianSettings, setLocks } from '../lib/moderation.js';
import {
  addWarn, removeLatestWarn, getWarns, resetWarns,
  saveFilter, removeFilter, listFilters,
  saveNote, getNote, listNotes, deleteNote,
} from '../lib/content.js';
import {
  createPlaylist, listPlaylists, deletePlaylist,
} from '../lib/playlists.js';

/**
 * Telegram Serverless update handler: `handlers/message.js`
 * Routes commands preserving exact Multi-MusicBot names, aliases, and UI.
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
    return { ok: true, ignored: true };
  }

  const api = ctx.api;
  const db = ctx.db;

  const enqueueRuntimeJob = async (type, payload = {}) => {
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

  switch (parsed.canonical) {
    case 'start': {
      if (api?.sendMessage) {
        await api.sendMessage({
          chat_id: chatId,
          text: t('start_caption'),
          parse_mode: 'HTML',
          reply_markup: buildStartKeyboard({ botUsername }),
        });
      }
      return { ok: true, action: 'start' };
    }

    case 'help': {
      if (api?.sendMessage) {
        await api.sendMessage({
          chat_id: chatId,
          text: t('help_caption'),
          parse_mode: 'HTML',
          reply_markup: buildHelpGridKeyboard(),
        });
      }
      return { ok: true, action: 'help' };
    }

    case 'ping': {
      if (api?.sendMessage) {
        await api.sendMessage({
          chat_id: chatId,
          text: buildPingCard({ latencyMs: 0, uptimeLabel: 'Serverless' }),
          parse_mode: 'HTML',
        });
      }
      return { ok: true, action: 'ping' };
    }

    case 'settings': {
      if (api?.sendMessage) {
        await api.sendMessage({
          chat_id: chatId,
          text: '<b>Settings</b>\nSelect an option below:',
          parse_mode: 'HTML',
          reply_markup: buildSettingMarkup(),
        });
      }
      return { ok: true, action: 'settings' };
    }

    case 'stats': {
      if (api?.sendMessage) {
        const users = db?.get ? Number((await db.get('SELECT COUNT(*) AS c FROM users'))?.c || 0) : 0;
        const chats = db?.get ? Number((await db.get('SELECT COUNT(*) AS c FROM chats'))?.c || 0) : 0;
        const tracks = db?.get ? Number((await db.get('SELECT COUNT(*) AS c FROM queues'))?.c || 0) : 0;
        const activeSessions = db?.get
          ? Number((await db.get("SELECT COUNT(*) AS c FROM playback_sessions WHERE status = 'playing'"))?.c || 0)
          : 0;
        await api.sendMessage({
          chat_id: chatId,
          text: buildStatsCard({ users, chats, tracks, activeSessions }),
          parse_mode: 'HTML',
          reply_markup: buildStatsButtons(Boolean(ctx.isSudo)),
        });
      }
      return { ok: true, action: 'stats' };
    }

    case 'lang': {
      if (api?.sendMessage) {
        await api.sendMessage({
          chat_id: chatId,
          text: '<b>Select Language</b>',
          parse_mode: 'HTML',
          reply_markup: buildLanguagesKeyboard('en'),
        });
      }
      return { ok: true, action: 'lang' };
    }

    case 'play':
    case 'cplay':
    case 'playforce':
    case 'stream': {
      if (!parsed.args && !message.reply_to_message) {
        if (api?.sendMessage) {
          await api.sendMessage({
            chat_id: chatId,
            text: t('play_usage', 'en', { cmd: parsed.raw }),
            parse_mode: 'HTML',
          });
        }
        return { ok: true, action: 'play_usage' };
      }
      const job = await enqueueRuntimeJob('runtime.play', {
        command: parsed.raw,
        query: parsed.args,
        media_mode: parsed.raw.includes('v') ? 'video' : 'audio',
        force: parsed.canonical === 'playforce',
      });
      if (api?.sendMessage) {
        await api.sendMessage({
          chat_id: chatId,
          text: buildQueueCard({
            chatTitle: message.chat?.title || 'Unavailable',
            chatId,
            chatUsername: message.chat?.username || null,
            requesterName: message.from?.first_name || 'User',
            requesterId: userId,
            requesterUsername: message.from?.username || null,
            trackTitle: parsed.args || 'Replied Media',
            source: parsed.canonical === 'stream' ? 'direct' : 'youtube',
            slot: 1,
            mediaMode: parsed.raw.includes('v') ? 'video' : 'audio',
          }),
          parse_mode: 'HTML',
        });
      }
      return { ok: true, action: 'queued_play', job_id: job.job_id };
    }

    case 'pause':
    case 'resume':
    case 'skip':
    case 'stop': {
      const job = await enqueueRuntimeJob(`runtime.${parsed.canonical}`);
      return { ok: true, action: `queued_${parsed.canonical}`, job_id: job.job_id };
    }

    case 'loop': {
      const count = Number(parsed.args.trim());
      if (!Number.isInteger(count) || count < 0 || count > 10) {
        return { ok: false, action: 'loop', error: 'usage' };
      }
      const job = await enqueueRuntimeJob('runtime.loop', { count });
      return { ok: true, action: 'queued_loop', count, job_id: job.job_id };
    }

    case 'shuffle': {
      const job = await enqueueRuntimeJob('runtime.shuffle');
      return { ok: true, action: 'queued_shuffle', job_id: job.job_id };
    }

    case 'seek':
    case 'seekback': {
      const seconds = Number(parsed.args.trim());
      if (!Number.isFinite(seconds) || seconds <= 0) {
        return { ok: false, action: parsed.canonical, error: 'usage' };
      }
      const delta = parsed.canonical === 'seekback' ? -seconds : seconds;
      const job = await enqueueRuntimeJob('runtime.seek', { delta_sec: delta });
      return { ok: true, action: `queued_${parsed.canonical}`, delta_sec: delta, job_id: job.job_id };
    }

    case 'autoplay': {
      const mode = parsed.args.trim().toLowerCase();
      if (mode !== 'on' && mode !== 'off') {
        return { ok: false, action: 'autoplay', error: 'usage' };
      }
      await setChatSetting(db, chatId, 'autoplay', mode === 'on' ? '1' : '0');
      return { ok: true, action: 'autoplay', enabled: mode === 'on' };
    }

    case 'queue': {
      const items = db?.all
        ? await db.all('SELECT title, duration_sec FROM queues WHERE chat_id = ? ORDER BY position ASC LIMIT 10', [chatId])
        : [];
      if (api?.sendMessage) {
        const body = items.length
          ? items.map((it, i) => `${i + 1}. ${escapeHtml(it.title)}`).join('\n')
          : 'Queue empty · /play';
        await api.sendMessage({ chat_id: chatId, text: `<b>Queue</b>\n${body}`, parse_mode: 'HTML' });
      }
      return { ok: true, action: 'queue', count: items.length };
    }

    case 'player': {
      const session = db?.get
        ? await db.get('SELECT * FROM playback_sessions WHERE chat_id = ?', [chatId])
        : null;
      const track = session?.current_track_json ? JSON.parse(session.current_track_json) : null;
      const caption = buildPlayerCaption({
        status: session?.status || 'idle',
        track: track || { title: 'Nothing playing', media_mode: 'audio', requested_by: userId, requested_by_name: message.from?.first_name },
        positionSec: session?.position_sec || 0,
        autoplay: Boolean(session?.autoplay ?? true),
      });
      const keyboard = buildPlayerKeyboard({
        paused: session?.status === 'paused',
        autoplay: Boolean(session?.autoplay ?? true),
        positionSec: session?.position_sec || 0,
        durationSec: track?.duration_sec || 0,
      });
      if (api?.sendMessage) {
        await api.sendMessage({ chat_id: chatId, text: caption, parse_mode: 'HTML', reply_markup: keyboard });
      }
      return { ok: true, action: 'player' };
    }

    case 'raid': {
      const mode = parsed.args.toLowerCase();
      if (mode !== 'on' && mode !== 'off') {
        return { ok: false, action: 'raid', error: 'usage' };
      }
      await setChatSetting(db, chatId, 'raid_enabled', mode === 'on' ? '1' : '0');
      return { ok: true, action: 'raid', enabled: mode === 'on' };
    }

    case 'guard': {
      const mode = parsed.args.toLowerCase();
      if (mode !== 'on' && mode !== 'off') {
        return { ok: false, action: 'guard', error: 'usage' };
      }
      const next = await updateGuardianSettings(db, chatId, { enabled: mode === 'on' });
      return { ok: true, action: 'guard', enabled: Boolean(next.enabled), revision: next.revision };
    }

    case 'setdelay':
    case 'editdelay':
    case 'mediadelay': {
      const res = parseGuardianDuration(parsed.args);
      if (!res.ok) {
        return { ok: false, action: parsed.canonical, error: res.error };
      }
      const patch =
        parsed.canonical === 'setdelay'
          ? { edit_delay_sec: res.seconds, media_delay_sec: res.seconds }
          : parsed.canonical === 'editdelay'
            ? { edit_delay_sec: res.seconds, media_delay_sec: null }
            : { edit_delay_sec: null, media_delay_sec: res.seconds };
      const next = await updateGuardianSettings(db, chatId, patch);
      return { ok: true, action: parsed.canonical, seconds: res.seconds, revision: next.revision };
    }

    case 'lock':
    case 'unlock': {
      const { valid, unknown } = parseLockTypes(parsed.args);
      if (!valid.length) {
        return { ok: false, action: parsed.canonical, error: 'no_valid_locks', unknown };
      }
      await setLocks(db, chatId, valid, parsed.canonical === 'lock');
      return { ok: true, action: parsed.canonical, saved: valid, unknown };
    }

    case 'afk': {
      const reason = parsed.args.slice(0, 300) || null;
      if (db?.run) {
        await db.run(
          `INSERT INTO afk_state (chat_id, user_id, reason, media_message_id, started_at)
           VALUES (?, ?, ?, ?, ?)
           ON CONFLICT(chat_id, user_id) DO UPDATE SET
             reason = excluded.reason,
             media_message_id = excluded.media_message_id,
             started_at = excluded.started_at`,
          [chatId, userId, reason, message.reply_to_message?.message_id || null, Date.now()],
        );
      }
      return { ok: true, action: 'afk', reason };
    }

    case 'warn': {
      const targetId = message.reply_to_message?.from?.id || Number(parsed.args.split(/\s+/)[0]);
      if (!Number.isFinite(targetId) || targetId <= 0) return { ok: false, action: 'warn', error: 'no_target' };
      const reason = message.reply_to_message?.from?.id ? parsed.args : parsed.args.split(/\s+/).slice(1).join(' ');
      const res = await addWarn(db, chatId, targetId, userId, reason || null);
      return { ok: true, action: 'warn', target_id: targetId, count: res.count };
    }

    case 'unwarn': {
      const targetId = message.reply_to_message?.from?.id || Number(parsed.args.split(/\s+/)[0]);
      if (!Number.isFinite(targetId) || targetId <= 0) return { ok: false, action: 'unwarn', error: 'no_target' };
      const res = await removeLatestWarn(db, chatId, targetId);
      return { ok: true, action: 'unwarn', target_id: targetId, removed: res.removed };
    }

    case 'warns': {
      const targetId = message.reply_to_message?.from?.id || Number(parsed.args.split(/\s+/)[0]) || userId;
      const rows = await getWarns(db, chatId, targetId);
      return { ok: true, action: 'warns', target_id: targetId, count: rows.length };
    }

    case 'resetwarns': {
      const targetId = message.reply_to_message?.from?.id || Number(parsed.args.split(/\s+/)[0]);
      if (!Number.isFinite(targetId) || targetId <= 0) return { ok: false, action: 'resetwarns', error: 'no_target' };
      const res = await resetWarns(db, chatId, targetId);
      return { ok: true, action: 'resetwarns', target_id: targetId, cleared: res.cleared };
    }

    case 'filter': {
      const [key, ...rest] = parsed.args.split(/\s+/);
      if (!key) return { ok: false, action: 'filter', error: 'usage' };
      const content = rest.join(' ') || message.reply_to_message?.text || null;
      return saveFilter(db, chatId, key, content, message.reply_to_message?.message_id || null);
    }

    case 'unfilter': {
      if (!parsed.args) return { ok: false, action: 'unfilter', error: 'usage' };
      return removeFilter(db, chatId, parsed.args.split(/\s+/)[0]);
    }

    case 'filters': {
      const rows = await listFilters(db, chatId);
      return { ok: true, action: 'filters', items: rows.map((r) => r.keyword) };
    }

    case 'note': {
      const [name, ...rest] = parsed.args.split(/\s+/);
      if (!name) return { ok: false, action: 'note', error: 'usage' };
      const content = rest.join(' ') || message.reply_to_message?.text || '';
      return saveNote(db, chatId, name, content);
    }

    case 'note_get': {
      if (!parsed.args) return { ok: false, action: 'note_get', error: 'usage' };
      const note = await getNote(db, chatId, parsed.args.split(/\s+/)[0]);
      return note ? { ok: true, action: 'note_get', note } : { ok: false, action: 'note_get', error: 'not_found' };
    }

    case 'notes': {
      const rows = await listNotes(db, chatId);
      return { ok: true, action: 'notes', items: rows.map((r) => r.name) };
    }

    case 'note_clear': {
      if (!parsed.args) return { ok: false, action: 'note_clear', error: 'usage' };
      return deleteNote(db, chatId, parsed.args.split(/\s+/)[0]);
    }

    case 'locks': {
      const rows = db?.all
        ? await db.all('SELECT lock_type FROM chat_locks WHERE chat_id = ? AND enabled = 1 ORDER BY lock_type ASC', [chatId])
        : [];
      return { ok: true, action: 'locks', locks: rows.map((r) => r.lock_type) };
    }

    case 'playlist': {
      const page = await listPlaylists(db, userId, { page: 1, pageSize: 8 });
      return { ok: true, action: 'playlist', total: page.total, items: page.items };
    }

    case 'addplaylist': {
      if (!parsed.args) return { ok: false, action: 'addplaylist', error: 'usage' };
      return createPlaylist(db, userId, parsed.args);
    }

    case 'delplaylist': {
      const id = Number(parsed.args.trim());
      if (!Number.isFinite(id) || id <= 0) return { ok: false, action: 'delplaylist', error: 'usage' };
      return deletePlaylist(db, userId, id);
    }

    default:
      return { ok: true, action: 'routed', canonical: parsed.canonical };
  }
}
