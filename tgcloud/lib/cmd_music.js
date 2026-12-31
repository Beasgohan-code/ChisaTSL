/**
 * Music & playback commands — mirrors `src/plugins/play/mod.rs` and
 * `src/plugins/admins/mod.rs` playback controls.
 *
 * Telegram Serverless cannot hold a voice-chat connection, so every command
 * here enqueues a signed job for the persistent Rust runtime and keeps the
 * authoritative queue/session state in SQLite.
 */

import { usage } from './cmd_helpers.js';
import { tr, trf } from './i18n.js';
import { pbtn } from './panels.js';
import { addDj, removeDj, listDjs, setDjMode, isDjModeEnabled } from './dj.js';
import {
  addToPlaylist, clearPlaylist, getPlaylist, parsePlaylistDeleteArg, removeFromPlaylist,
} from './playlists.js';

const PLAY_FAMILY = new Set(['play', 'playforce', 'cplay', 'cplayforce', 'stream', 'cstream', 'streamforce', 'cstreamforce']);

export function mediaModeFor(canonical, raw) {
  // `vplay`, `vplayforce`, `cvplay`, `cvplayforce`, `videoplay` are the video
  // variants — the leading `c` is the channel flag, so check both prefixes.
  if (/^c?v/.test(raw) || canonical.includes('video')) return 'video';
  return 'audio';
}

/**
 * `play::handle_play` permission gates (`play/mod.rs:256-296`):
 *
 * 1. a force play needs playback control (`force_play_admin_only`),
 * 2. otherwise `playtype_everyone = 0` limits play to playback control
 *    (`play_admins_only`),
 * 3. video play obeys the global/per-chat `videomode` switch
 *    (`videomode_disabled_play`).
 *
 * They run before the job is queued, so a refused request never reaches the
 * runtime.
 */
export async function handlePlayFamily(ctx) {
  const { canonical, raw, args } = ctx;
  if (!args && !ctx.message?.reply_to_message) {
    return {
      ok: false,
      action: 'play_usage',
      error: 'usage',
      expected: canonical.includes('stream') ? 'stream <query>' : 'play <query>',
    };
  }
  const force = canonical.includes('force');
  const mode = mediaModeFor(canonical, raw);
  const controls = await canControlPlayback(ctx);

  if (force && !controls) {
    return { ok: false, action: 'queued_play', state: 'force_admin_only', canonical, error: 'admin_only' };
  }
  if (!controls) {
    const playtype = ctx.db?.get
      ? await ctx.db.get("SELECT value FROM chat_settings WHERE chat_id = ? AND key = 'playtype_everyone'", [ctx.chatId])
      : null;
    if (String(playtype?.value ?? '1') !== '1') {
      return { ok: false, action: 'queued_play', state: 'admins_only', canonical, error: 'admin_only' };
    }
  }
  if (mode === 'video' && !(await videoModeAllowed(ctx))) {
    return { ok: false, action: 'queued_play', state: 'videomode_disabled', canonical };
  }

  const job = await ctx.enqueueJob('runtime.play', {
    command: raw,
    query: args,
    media_mode: mode,
    force,
    channel: canonical.startsWith('c'),
    streaming: canonical.includes('stream'),
  });
  return {
    ok: true,
    action: 'queued_play',
    canonical,
    job_id: job.job_id,
    query: args,
    force,
    media_mode: mode,
  };
}

/** `play::video_mode_allowed` — global (chat 0) and per-chat `videomode` must both be on. */
async function videoModeAllowed(ctx) {
  const read = async (chat, fallback) => {
    const row = ctx.db?.get
      ? await ctx.db.get('SELECT value FROM chat_settings WHERE chat_id = ? AND key = ?', [chat, 'videomode'])
      : null;
    return String(row?.value ?? fallback) !== 'false';
  };
  return (await read(0, 'true')) && (await read(ctx.chatId, 'true'));
}

/**
 * `/pause`, `/resume`, `/skip`, `/stop`, `/shuffle`, `/loop`, `/seek`,
 * `/seekback`, `/mute`, `/unmute`, `/voteskip` — `admins/mod.rs:101-360`.
 * The session/queue state is moved here (the isolate owns the database) and the
 * runtime job still performs the actual stream work.
 */
/**
 * `Queue::vote_skip` — one vote per user per track. Votes live in
 * `chat_settings[voteskip:<track_id>]` as a comma list, so the tally follows
 * the track and survives the isolate. `required` is `vote_skip_limit`
 * (`config/mod.rs:346`, default 3).
 *
 * Returns `{ state: 'nothing_playing' }`, `{ state: 'recorded', count, required }`,
 * or — once the quorum is reached — `{ state: 'passed', next }` (the successor's
 * now-playing payload) / `{ state: 'passed_ended' }`.
 */
export async function voteSkip(db, chatId, userId, { required = 3 } = {}) {
  const need = Math.max(1, Number(required) || 3);
  const setting = async (key, fallback = null) => {
    const row = db?.get
      ? await db.get('SELECT value FROM chat_settings WHERE chat_id = ? AND key = ?', [chatId, key])
      : null;
    return row?.value ?? fallback;
  };
  const setSetting = async (key, value) => {
    if (!db?.run) return;
    await db.run(
      `INSERT INTO chat_settings (chat_id, key, value, updated_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(chat_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      [chatId, key, String(value), Date.now()],
    );
  };
  const rows = db?.all
    ? await db.all('SELECT * FROM queues WHERE chat_id = ? ORDER BY position ASC', [chatId])
    : [];
  const head = rows[0];
  if (!head) return { state: 'nothing_playing', count: 0, required: need };

  const key = `voteskip:${head.track_id}`;
  const votes = new Set(String((await setting(key, '')) ?? '').split(',').filter(Boolean));
  votes.add(String(userId));
  await setSetting(key, [...votes].join(','));
  const count = votes.size;
  if (count < need) return { state: 'recorded', count, required: need };

  await setSetting(key, '');
  if (rows.length <= 1) {
    if (db?.run) await db.run('DELETE FROM queues WHERE chat_id = ?', [chatId]);
    if (db?.run) {
      await db.run(
        `INSERT INTO playback_sessions (chat_id, updated_at, status, current_track_json, position_sec)
         VALUES (?, ?, 'idle', NULL, 0)
         ON CONFLICT(chat_id) DO UPDATE SET status = 'idle', current_track_json = NULL, position_sec = 0,
           updated_at = excluded.updated_at`,
        [chatId, Date.now()],
      );
    }
    return { state: 'passed_ended', count, required: need };
  }

  if (db?.run) await db.run('DELETE FROM queues WHERE id = ?', [head.id]);
  if (db?.run) {
    await db.run(
      `INSERT INTO playback_sessions (chat_id, updated_at, status, position_sec)
       VALUES (?, ?, 'playing', 0)
       ON CONFLICT(chat_id) DO UPDATE SET status = 'playing', position_sec = 0, updated_at = excluded.updated_at`,
      [chatId, Date.now()],
    );
  }
  const remaining = rows.slice(1);
  const next = {
    track: {
      id: remaining[0].track_id,
      title: remaining[0].title,
      duration_secs: Number(remaining[0].duration_sec ?? 0),
      requested_by: remaining[0].requested_by_name,
      requested_by_id: Number(remaining[0].requested_by ?? 0),
      kind: remaining[0].is_live ? 'LiveRadio' : 'Audio',
    },
    tracks: remaining.slice(0, 16).map((row) => ({
      id: row.track_id,
      title: row.title,
      duration_secs: Number(row.duration_sec ?? 0),
      requested_by: row.requested_by_name,
      requested_by_id: Number(row.requested_by ?? 0),
      kind: row.is_live ? 'LiveRadio' : 'Audio',
    })),
    paused: false,
    autoplay: (await setting('autoplay', '1')) === '1',
  };
  return { state: 'passed', count, required: need, next };
}

export async function handlePlaybackControl(ctx) {
  const canonical = ctx.canonical;
  const map = {
    pause: 'runtime.pause',
    resume: 'runtime.resume',
    skip: 'runtime.skip',
    stop: 'runtime.stop',
    shuffle: 'runtime.shuffle',
    loop: 'runtime.loop',
    seek: 'runtime.seek',
    seekback: 'runtime.seekback',
    voteskip: 'runtime.voteskip',
    autoplay: 'runtime.autoplay',
    vcmute: 'runtime.mute',
    vcunmute: 'runtime.unmute',
  };
  const type = map[canonical];
  if (!type) return { ok: false, action: canonical, error: 'unknown' };

  const user = ctx.message?.from?.first_name || ctx.message?.from?.username || 'admin';
  const session = ctx.db?.get
    ? await ctx.db.get(
      'SELECT status, position_sec, duration_sec, volume, current_track_json FROM playback_sessions WHERE chat_id = ?',
      [ctx.chatId],
    )
    : null;
  const patch = async (fields) => {
    if (!ctx.db?.run) return;
    const keys = Object.keys(fields);
    await ctx.db.run(
      `INSERT INTO playback_sessions (chat_id, updated_at, ${keys.join(', ')})
       VALUES (?, ?, ${keys.map(() => '?').join(', ')})
       ON CONFLICT(chat_id) DO UPDATE SET ${keys.map((k) => `${k} = excluded.${k}`).join(', ')}, updated_at = excluded.updated_at`,
      [ctx.chatId, Date.now(), ...keys.map((k) => fields[k])],
    );
  };
  const queueRows = async () => (ctx.db?.all
    ? ctx.db.all('SELECT * FROM queues WHERE chat_id = ? ORDER BY position ASC', [ctx.chatId])
    : []);
  const clearQueue = async () => {
    if (ctx.db?.run) await ctx.db.run('DELETE FROM queues WHERE chat_id = ?', [ctx.chatId]);
  };
  const setting = async (key, fallback = null) => {
    const row = ctx.db?.get
      ? await ctx.db.get('SELECT value FROM chat_settings WHERE chat_id = ? AND key = ?', [ctx.chatId, key])
      : null;
    return row?.value ?? fallback;
  };
  const setSetting = async (key, value) => {
    if (!ctx.db?.run) return;
    await ctx.db.run(
      `INSERT INTO chat_settings (chat_id, key, value, updated_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(chat_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      [ctx.chatId, key, String(value), Date.now()],
    );
  };
  const nowPlaying = async () => {
    const rows = await queueRows();
    const head = rows[0];
    if (!head) return null;
    return {
      track: {
        id: head.track_id,
        title: head.title,
        duration_secs: Number(head.duration_sec ?? 0),
        source_url: null,
        requested_by: head.requested_by_name,
        requested_by_id: Number(head.requested_by ?? 0),
        kind: head.is_live ? 'LiveRadio' : 'Audio',
      },
      tracks: rows.slice(0, 16).map((row) => ({
        id: row.track_id,
        title: row.title,
        duration_secs: Number(row.duration_sec ?? 0),
        requested_by: row.requested_by_name,
        requested_by_id: Number(row.requested_by ?? 0),
        kind: row.is_live ? 'LiveRadio' : 'Audio',
      })),
      paused: false,
      autoplay: (await setting('autoplay', '1')) === '1',
    };
  };

  const enqueue = () => ctx.enqueueJob(type, {
    args: ctx.args,
    seek_seconds: canonical === 'seek' || canonical === 'seekback' ? Number(ctx.args) || 0 : undefined,
    loop_mode: canonical === 'loop' ? (ctx.args.trim() || null) : undefined,
  });

  if (canonical === 'pause') {
    const already = session?.status === 'paused';
    await patch({ status: 'paused' });
    const job = await enqueue();
    return { ok: true, action: canonical, state: already ? 'already' : 'paused', user, paused: true, job_id: job.job_id };
  }
  if (canonical === 'resume') {
    const already = session?.status !== 'paused';
    await patch({ status: 'playing' });
    const job = await enqueue();
    return { ok: true, action: canonical, state: already ? 'already' : 'resumed', user, paused: false, job_id: job.job_id };
  }
  if (canonical === 'vcmute') {
    const already = Number(session?.volume ?? 100) === 0;
    await patch({ volume: 0 });
    const job = await enqueue();
    return { ok: true, action: canonical, state: already ? 'already' : 'muted', user, muted: true, job_id: job.job_id };
  }
  if (canonical === 'vcunmute') {
    const already = Number(session?.volume ?? 100) > 0;
    await patch({ volume: 100 });
    const job = await enqueue();
    return { ok: true, action: canonical, state: already ? 'already' : 'unmuted', user, muted: false, job_id: job.job_id };
  }
  if (canonical === 'stop') {
    await clearQueue();
    await patch({ status: 'idle', current_track_json: null, position_sec: 0 });
    const job = await enqueue();
    return { ok: true, action: canonical, state: 'stopped', user, job_id: job.job_id };
  }
  if (canonical === 'skip') {
    // `admin_12` blocks numeric skips while loop play is engaged.
    const loopMode = String(await setting('loop_mode', 'Off') ?? 'Off');
    if (loopMode !== 'Off') {
      return { ok: false, action: canonical, state: 'looped', mode: loopMode, user };
    }
    const count = Math.max(1, Number.parseInt(ctx.args, 10) || 1);
    const rows = await queueRows();
    if (rows.length === 0) {
      await patch({ status: 'idle', current_track_json: null, position_sec: 0 });
      const job = await enqueue();
      return { ok: true, action: canonical, state: 'ended', user, job_id: job.job_id };
    }
    if (rows.length <= count) {
      await clearQueue();
      await patch({ status: 'idle', current_track_json: null, position_sec: 0 });
      const job = await enqueue();
      return { ok: true, action: canonical, state: 'ended', user, job_id: job.job_id };
    }
    for (const row of rows.slice(0, count)) {
      await ctx.db?.run?.('DELETE FROM queues WHERE id = ?', [row.id]);
    }
    await patch({ status: 'playing', position_sec: 0 });
    const job = await enqueue();
    return { ok: true, action: canonical, state: 'skipped', user, next: await nowPlaying(), job_id: job.job_id };
  }
  if (canonical === 'shuffle') {
    const rows = await queueRows();
    const job = await enqueue();
    if (rows.length <= 1) {
      return { ok: false, action: canonical, state: 'empty', count: rows.length, job_id: job.job_id };
    }
    const head = rows[0];
    const rest = rows.slice(1);
    for (let i = rest.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      [rest[i], rest[j]] = [rest[j], rest[i]];
    }
    const ordered = [head, ...rest];
    for (const [position, row] of ordered.entries()) {
      await ctx.db?.run?.('UPDATE queues SET position = ? WHERE id = ?', [position, row.id]);
    }
    return { ok: true, action: canonical, state: 'shuffled', count: ordered.length, user, job_id: job.job_id };
  }
  if (canonical === 'loop') {
    const arg = ctx.args.trim().toLowerCase();
    let mode = 'Queue';
    if (['disable', 'off', '0'].includes(arg)) mode = 'Off';
    else if (['enable', 'queue', 'all'].includes(arg)) mode = 'Queue';
    else if (/^([1-9]|10)$/.test(arg)) mode = `Single(${arg})`;
    await setSetting('loop_mode', mode);
    const job = await enqueue();
    return { ok: true, action: canonical, state: 'loop', mode, user, job_id: job.job_id };
  }
  if (canonical === 'seek' || canonical === 'seekback') {
    const raw = ctx.args.trim();
    if (!raw) {
      return { ok: false, action: canonical, error: 'usage' };
    }
    const seconds = Math.abs(Number.parseInt(raw, 10) || 0);
    if (!seconds) {
      return { ok: false, action: canonical, error: 'usage' };
    }
    if (!session?.current_track_json) {
      return { ok: false, action: canonical, state: 'nothing_playing', user };
    }
    const delta = canonical === 'seekback' ? -seconds : seconds;
    const duration = Number(session.duration_sec ?? 0);
    const position = Math.max(0, Math.min(duration || Infinity, Number(session.position_sec ?? 0) + delta));
    await patch({ position_sec: Math.floor(position) });
    const job = await ctx.enqueueJob(type, { seek_seconds: seconds, direction: delta < 0 ? 'back' : 'forward' });
    return { ok: true, action: canonical, state: 'seeked', position_sec: Math.floor(position), user, job_id: job.job_id };
  }
  if (canonical === 'voteskip') {
    const required = Math.max(1, Number(await setting('vote_skip_limit', 3)) || 3);
    const result = await voteSkip(ctx.db, ctx.chatId, ctx.userId, { required });
    if (result.state === 'nothing_playing') {
      return { ok: false, action: canonical, state: 'nothing_playing' };
    }
    const job = await enqueue();
    return { ok: true, action: canonical, ...result, job_id: job.job_id };
  }
  const job = await enqueue();
  return { ok: true, action: `queued_${canonical}`, canonical, job_id: job.job_id };
}

export async function handleQueue(ctx) {
  const rows = ctx.db?.all
    ? await ctx.db.all('SELECT * FROM queues WHERE chat_id = ? ORDER BY position ASC', [ctx.chatId])
    : [];
  const session = ctx.db?.get
    ? await ctx.db.get('SELECT * FROM playback_sessions WHERE chat_id = ?', [ctx.chatId])
    : null;
  return {
    ok: true,
    action: 'queue',
    position: Number(rows[0]?.position ?? 0),
    playing: (session?.status ?? 'idle') === 'playing',
    total: rows.length,
    tracks: rows,
  };
}

/** Queue head — upstream `state.queue.current(chat_id)`. */
async function currentTrack(ctx) {
  if (!ctx.db?.get) return null;
  const row = await ctx.db.get(
    'SELECT track_id, title FROM queues WHERE chat_id = ? ORDER BY position ASC LIMIT 1',
    [ctx.chatId],
  );
  return row ? { vidid: String(row.track_id), title: String(row.title ?? '') } : null;
}

const YT_ID = /^[A-Za-z0-9_-]{6,20}$/;

/** Pull a video id out of a bare id or any YouTube-shaped URL. */
export function playlistVidId(arg) {
  const raw = String(arg ?? '').trim();
  if (!raw) return '';
  if (raw.includes('watch?v=')) return raw.slice(raw.lastIndexOf('watch?v=') + 8).split(/[&?#]/)[0].trim();
  const short = raw.match(/youtu\.be\/([A-Za-z0-9_-]{6,20})/);
  if (short) return short[1];
  return YT_ID.test(raw) ? raw : '';
}

/**
 * `/playlist`, `/addplaylist`, `/deleteplaylist|/delplaylist`, `/playplaylist|
 * /vplayplaylist` — `play::handle_playlist_command` and `play_own_playlist`
 * (`src/plugins/play/mod.rs:1024`). The store is the flat upstream per-user
 * `(vidid, title)` list.
 */
export async function handlePlaylistFamily(ctx) {
  switch (ctx.canonical) {
    case 'playlist': {
      const items = await getPlaylist(ctx.db, ctx.userId);
      return { ok: true, action: 'playlist', total: items.length, items };
    }
    case 'addplaylist': {
      const vidid = playlistVidId(ctx.args) || (await currentTrack(ctx))?.vidid || '';
      if (!vidid) {
        return {
          ok: false,
          action: 'addplaylist',
          error: 'usage',
          expected: 'addplaylist <youtube link|video id>',
        };
      }
      const track = await currentTrack(ctx);
      const title = track?.vidid === vidid ? track.title : vidid;
      const res = await addToPlaylist(ctx.db, ctx.userId, vidid, title);
      return { ok: true, action: 'addplaylist', added: res.added, vidid, title };
    }
    case 'delplaylist':
    case 'deleteplaylist': {
      const list = await getPlaylist(ctx.db, ctx.userId);
      if (!list.length) return { ok: true, action: 'delplaylist', state: 'empty' };
      const parsed = parsePlaylistDeleteArg(ctx.args);
      if (parsed.kind === 'usage') return { ok: false, action: 'delplaylist', error: 'usage' };
      if (parsed.kind === 'all') {
        const res = await clearPlaylist(ctx.db, ctx.userId);
        return { ok: true, action: 'delplaylist', state: 'deleted_all', deleted: res.deleted };
      }
      if (parsed.kind === 'index') {
        const entry = list[parsed.index - 1];
        if (!entry) {
          return {
            ok: false,
            action: 'delplaylist',
            state: 'no_song_number',
            index: parsed.index,
            total: list.length,
          };
        }
        const res = await removeFromPlaylist(ctx.db, ctx.userId, entry.vidid);
        return res.removed
          ? { ok: true, action: 'delplaylist', state: 'removed', title: entry.title, vidid: entry.vidid }
          : { ok: false, action: 'delplaylist', state: 'song_not_found' };
      }
      const res = await removeFromPlaylist(ctx.db, ctx.userId, parsed.vidid);
      return res.removed
        ? { ok: true, action: 'delplaylist', state: 'removed_song', vidid: parsed.vidid }
        : { ok: false, action: 'delplaylist', state: 'vid_not_found' };
    }
    case 'playplaylist': {
      const video = /^v/i.test(String(ctx.raw ?? ''));
      const isGroup = String(ctx.message?.chat?.type ?? '').includes('group') ||
        String(ctx.message?.chat?.type ?? '') === 'supergroup';
      if (!isGroup) return { ok: false, action: 'playplaylist', state: 'group_only' };
      const modeRow = await ctx.db?.get?.(
        'SELECT value FROM chat_settings WHERE chat_id = ? AND key = ?',
        [ctx.chatId, 'play_mode'],
      );
      const playMode = modeRow?.value ?? 'everyone';
      const isDj = ctx.db?.get
        ? await ctx.db.get('SELECT user_id FROM dj_roles WHERE chat_id = ? AND user_id = ?', [ctx.chatId, ctx.userId])
        : null;
      if (playMode === 'admins' && !ctx.isAdmin) {
        return { ok: false, action: 'playplaylist', state: 'admins_only' };
      }
      if (playMode === 'dj' && !ctx.isAdmin && !isDj) {
        return { ok: false, action: 'playplaylist', state: 'admins_only' };
      }
      if (video) {
        const vmode = await ctx.db?.get?.(
          "SELECT value FROM chat_settings WHERE chat_id = 0 AND key = 'videomode'",
        );
        if (vmode && vmode.value === 'false') {
          return { ok: false, action: 'playplaylist', state: 'videomode_disabled' };
        }
      }
      const list = await getPlaylist(ctx.db, ctx.userId);
      if (!list.length) return { ok: false, action: 'playplaylist', state: 'empty' };
      const job = await ctx.enqueueJob('runtime.play_playlist', {
        tracks: list.map((t) => ({ vidid: t.vidid, title: t.title })),
        media_mode: video ? 'video' : 'audio',
        requested_by: ctx.userId,
      });
      return {
        ok: true,
        action: 'playplaylist',
        job_id: job.job_id,
        queued: list.length,
        media_mode: video ? 'video' : 'audio',
      };
    }
    default:
      return { ok: false, action: ctx.canonical, error: 'unknown' };
  }
}

export async function handleDj(ctx) {
  if (ctx.canonical === 'dj') {
    const modeRow = await isDjModeEnabled(ctx.db, ctx.chatId);
    const list = await listDjs(ctx.db, ctx.chatId);
    const target = ctx.message?.reply_to_message?.from;
    if (!target) return { ok: true, action: 'dj', mode: Boolean(modeRow), djs: list };
    if (ctx.args.trim().toLowerCase() === 'remove') {
      const removed = await removeDj(ctx.db, ctx.chatId, target.id);
      return { ok: removed, action: 'dj', removed, user_id: target.id };
    }
    await addDj(ctx.db, ctx.chatId, target.id, ctx.userId);
    return { ok: true, action: 'dj', added: true, user_id: target.id };
  }
  // djauto
  const enabled = ctx.args.trim().toLowerCase() === 'on';
  await setDjMode(ctx.db, ctx.chatId, enabled);
  return { ok: true, action: 'djauto', enabled };
}

export async function handlePlaymode(ctx) {
  const mode = ctx.args.trim().toLowerCase();
  if (!['everyone', 'admins', 'dj'].includes(mode)) {
    const current = ctx.db?.get
      ? await ctx.db.get('SELECT value FROM chat_settings WHERE chat_id = ? AND key = ?', [ctx.chatId, 'play_mode'])
      : null;
    return { ok: true, action: 'playmode', mode: current?.value ?? 'everyone' };
  }
  await ctx.db?.run?.(
    `INSERT INTO chat_settings (chat_id, key, value, updated_at) VALUES (?, 'play_mode', ?, ?)
     ON CONFLICT(chat_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    [ctx.chatId, mode, Date.now()],
  );
  return { ok: true, action: 'playmode', mode };
}

export async function handleInstantPlay(ctx) {
  const enabled = ctx.args.trim().toLowerCase() === 'on';
  await ctx.db?.run?.(
    `INSERT INTO chat_settings (chat_id, key, value, updated_at) VALUES (?, 'instant_play', ?, ?)
     ON CONFLICT(chat_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    [ctx.chatId, enabled ? '1' : '0', Date.now()],
  );
  return { ok: true, action: 'instantplay', enabled };
}

async function globalSetting(ctx, key, fallback = null) {
  if (!ctx.db?.get) return fallback;
  const row = await ctx.db.get('SELECT value FROM chat_settings WHERE chat_id = 0 AND key = ?', [key]);
  return row ? row.value : fallback;
}

async function setGlobalSetting(ctx, key, value) {
  await ctx.db?.run?.(
    `INSERT INTO chat_settings (chat_id, key, value, updated_at) VALUES (0, ?, ?, ?)
     ON CONFLICT(chat_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    [key, value, Date.now()],
  );
}

/**
 * `/videomode` and `/set_video_limit` — `play::handle_video_limit_command`
 * (`src/plugins/play/mod.rs:1317`). Owner/sudo only, and both settings are
 * **global** (`chat_id 0`): `videomode` defaults to on, `video_limit_min` to 0.
 */
export async function handleVideoLimit(ctx) {
  if (!ctx.isSudo) return { ok: false, action: ctx.canonical, error: 'sudo_only' };

  if (ctx.canonical === 'videomode') {
    const arg = String(ctx.args ?? '').trim().toLowerCase();
    if (arg === '') {
      const on = (await globalSetting(ctx, 'videomode', 'true')) !== 'false';
      return {
        ok: true, action: 'videomode', state: 'status', enabled: on, key: 'videomode',
      };
    }
    if (['on', 'enable', 'true', '1'].includes(arg)) {
      await setGlobalSetting(ctx, 'videomode', 'true');
      return { ok: true, action: 'videomode', state: 'enabled', enabled: true };
    }
    if (['off', 'disable', 'false', '0'].includes(arg)) {
      await setGlobalSetting(ctx, 'videomode', 'false');
      return { ok: true, action: 'videomode', state: 'disabled', enabled: false };
    }
    return { ok: false, action: 'videomode', error: 'usage' };
  }

  const arg = String(ctx.args ?? '').trim().toLowerCase();
  if (arg === '') {
    const minutes = Number.parseInt(String(await globalSetting(ctx, 'video_limit_min', '0')), 10) || 0;
    return {
      ok: true, action: 'set_video_limit', state: 'status', minutes, key: 'video_limit_min',
    };
  }
  if (['disable', 'off', '0'].includes(arg)) {
    await setGlobalSetting(ctx, 'video_limit_min', '0');
    return { ok: true, action: 'set_video_limit', state: 'disabled', minutes: 0 };
  }
  if (/^\d+$/.test(arg) && Number(arg) > 0) {
    const minutes = Number(arg);
    await setGlobalSetting(ctx, 'video_limit_min', String(minutes));
    return { ok: true, action: 'set_video_limit', state: 'set', minutes };
  }
  return { ok: false, action: 'set_video_limit', error: 'usage' };
}

export async function handleRadio(ctx) {
  if (!ctx.args.trim()) return usage('radio', 'radio <station>');
  const job = await ctx.enqueueJob('runtime.radio', { station: ctx.args.trim(), force: ctx.canonical === 'radioplayforce' });
  return { ok: true, action: 'radio', station: ctx.args.trim(), job_id: job.job_id };
}

export async function handleChannelplay(ctx) {
  // `play::handle_channelplay` (`play/mod.rs:575`).
  if (!ctx.isAdmin && !ctx.isSudo) {
    return { ok: false, action: 'channelplay', text: tr('channelplay_admin_only', ctx.lang || 'en') };
  }
  const arg = ctx.args.trim();
  if (arg.toLowerCase() === 'disable') {
    await ctx.db?.run?.("DELETE FROM chat_settings WHERE chat_id = ? AND key = 'linked_channel'", [ctx.chatId]);
    return { ok: true, action: 'channelplay', state: 'disabled' };
  }
  const target = /^-?\d+$/.test(arg) ? Number(arg) : null;
  if (target === null) {
    // Usage text is `cplay_1` with this chat's id, exactly like upstream.
    return { ok: false, action: 'channelplay', state: 'usage', chat_id: ctx.chatId };
  }
  let chat = null;
  try {
    chat = ctx.api?.getChat ? await ctx.api.getChat({ chat_id: target }) : null;
  } catch (error) {
    return {
      ok: false,
      action: 'channelplay',
      state: 'no_access',
      chat_id: target,
      detail: String(error?.message ?? 'unknown error'),
    };
  }
  if (!chat) {
    return { ok: false, action: 'channelplay', state: 'no_access', chat_id: target, detail: 'no access' };
  }
  if (!['channel', 'supergroup', 'group'].includes(String(chat.type ?? ''))) {
    return { ok: false, action: 'channelplay', state: 'not_channel' };
  }
  try {
    await ctx.db?.run?.(
      `INSERT INTO chat_settings (chat_id, key, value, updated_at) VALUES (?, 'linked_channel', ?, ?)
       ON CONFLICT(chat_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      [ctx.chatId, String(target), Date.now()],
    );
  } catch (error) {
    return { ok: false, action: 'channelplay', state: 'save_failed', detail: String(error?.message ?? '') };
  }
  return { ok: true, action: 'channelplay', state: 'linked', chat_id: target };
}

export async function handleSong(ctx) {
  if (!ctx.args.trim()) return usage('song', 'song <query>');
  const job = await ctx.enqueueJob('runtime.download', { query: ctx.args.trim(), kind: ctx.raw === 'video' ? 'video' : 'audio' });
  return { ok: true, action: 'song', query: ctx.args.trim(), job_id: job.job_id };
}

/** `tools/mod.rs:1010` — synced-lyrics status text (`lyrics_status_panel`). */
async function lyricsStatus(ctx) {
  const row = ctx.db?.get
    ? await ctx.db.get("SELECT value FROM chat_settings WHERE chat_id = ? AND key = 'vc_lyrics'", [ctx.chatId])
    : null;
  const langRow = ctx.db?.get
    ? await ctx.db.get("SELECT value FROM chat_settings WHERE chat_id = ? AND key = 'vc_lyrics_lang'", [ctx.chatId])
    : null;
  const enabled = row ? ['1', 'true', 'on', 'yes'].includes(String(row.value)) : false;
  return { enabled, lang: String(langRow?.value ?? 'auto') };
}

/** `lyrics_status_keyboard` — on/off pair plus close. */
function lyricsKeyboard(lang, enabled) {
  return [
    [
      pbtn(
        tr(enabled ? 'lyrics_on_btn' : 'lyrics_turn_on_btn', lang),
        'lyrics|on',
        'success',
        'CHECK_CIRCLE',
      ),
      pbtn(
        tr(enabled ? 'lyrics_turn_off_btn' : 'lyrics_off_btn', lang),
        'lyrics|off',
        'danger',
        'BAN_BLOCK',
      ),
    ],
    [pbtn(tr('CLOSE_BUTTON', lang), 'close', 'danger', 'CLOSE')],
  ];
}

/** `lyricslang` panel — three language choices plus close. */
function lyricsLangKeyboard(lang) {
  return [
    [
      pbtn(tr('lyrics_lang_auto_btn', lang), 'lyricslang|auto', 'success', null),
      pbtn(tr('lyrics_lang_hindi_btn', lang), 'lyricslang|hindi', 'success', null),
      pbtn(tr('lyrics_lang_english_btn', lang), 'lyricslang|english', 'success', null),
    ],
    [pbtn(tr('CLOSE_BUTTON', lang), 'close', 'danger', 'CLOSE')],
  ];
}

/** `state.can_control_playback` — owner/sudo, per-chat auth user, or admin. */
async function canControlPlayback(ctx) {
  if (ctx.isAdmin || ctx.isSudo) return true;
  const row = ctx.db?.get
    ? await ctx.db.get('SELECT value FROM chat_settings WHERE chat_id = ? AND key = ?', [
      ctx.chatId, `auth_user:${ctx.userId}`,
    ])
    : null;
  return Boolean(row);
}

/**
 * `/lyrics`, `/lyricsstatus`, `/lyricsfind`, `/lyricsget` — bare opens the
 * synced-lyrics status panel; a query is resolved by the persistent runtime.
 */
export async function handleLyrics(ctx) {
  const query = ctx.args.trim();
  if (!query) {
    const status = await lyricsStatus(ctx);
    return { ok: true, action: 'lyrics', state: 'status', ...status };
  }
  const job = await ctx.enqueueJob('runtime.lyrics', { query });
  return { ok: true, action: 'lyrics', state: 'search', query, job_id: job.job_id };
}

/**
 * `/lyricson`, `/lyricsoff`, `/lyricslang` — `tools/mod.rs:630-690`.
 * Playback control is admin/auth-only; the stored keys are `vc_lyrics` and
 * `vc_lyrics_lang`.
 */
export async function handleLyricsSettings(ctx) {
  const lang = ctx.lang || 'en';
  if (ctx.canonical === 'lyrics_on' || ctx.canonical === 'lyrics_off') {
    if (!(await canControlPlayback(ctx))) {
      return { ok: false, action: ctx.canonical, text: tr('lyrics_admin_only', lang) };
    }
    const enabled = ctx.canonical === 'lyrics_on';
    await ctx.db?.run?.(
      `INSERT INTO chat_settings (chat_id, key, value, updated_at) VALUES (?, 'vc_lyrics', ?, ?)
       ON CONFLICT(chat_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      [ctx.chatId, enabled ? 'true' : 'false', Date.now()],
    );
    return { ok: true, action: ctx.canonical, state: 'toggled', enabled };
  }

  const arg = ctx.args.trim().toLowerCase();
  if (!arg) {
    const status = await lyricsStatus(ctx);
    return { ok: true, action: 'lyrics_lang', state: 'panel', lang: status.lang };
  }
  if (!['auto', 'hindi', 'english', 'hi', 'en'].includes(arg)) {
    return { ok: false, action: 'lyrics_lang', text: tr('lyrics_lang_usage', lang) };
  }
  if (!(await canControlPlayback(ctx))) {
    return { ok: false, action: 'lyrics_lang', text: tr('lyrics_lang_admin_only', lang) };
  }
  const value = arg === 'hi' ? 'hindi' : arg === 'en' ? 'english' : arg;
  await ctx.db?.run?.(
    `INSERT INTO chat_settings (chat_id, key, value, updated_at) VALUES (?, 'vc_lyrics_lang', ?, ?)
     ON CONFLICT(chat_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    [ctx.chatId, value, Date.now()],
  );
  return { ok: true, action: 'lyrics_lang', state: 'set', lang: value };
}

export async function handleMusicTools(ctx) {
  if (ctx.canonical === 'identify' || ctx.canonical === 'songname') {
    // Upstream declares IDENTIFY_COMMAND but has no handler; answer with the
    // queue head the runtime would identify.
    const head = await currentTrack(ctx);
    return head
      ? { ok: true, action: 'identify', title: head.title, vidid: head.vidid }
      : { ok: false, action: 'identify', state: 'nothing_playing' };
  }
  const map = {
    hot: 'runtime.top_played',
    identify: 'runtime.identify',
    persona: 'runtime.persona',
    ai: 'runtime.ai',
    chatbot: 'runtime.chatbot',
  };
  if (ctx.canonical === 'hot') {
    const rows = ctx.db?.all
      ? await ctx.db.all(
        `SELECT current_track_json FROM playback_sessions
         WHERE current_track_json IS NOT NULL LIMIT 50`,
      )
      : [];
    const counts = new Map();
    for (const row of rows) {
      try {
        const track = JSON.parse(row.current_track_json);
        const title = track?.title || track?.query;
        if (title) counts.set(title, (counts.get(title) || 0) + 1);
      } catch {
        /* ignore malformed rows */
      }
    }
    const top = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10)
      .map(([title, plays]) => ({ title, plays }));
    return { ok: true, action: 'hot', top };
  }
  const job = await ctx.enqueueJob(map[ctx.canonical], { query: ctx.args.trim() });
  return { ok: true, action: ctx.canonical, job_id: job.job_id };
}

export const MUSIC_COMMANDS = Object.freeze({
  play: handlePlayFamily,
  playforce: handlePlayFamily,
  cplay: handlePlayFamily,
  cplayforce: handlePlayFamily,
  stream: handlePlayFamily,
  cstream: handlePlayFamily,
  streamforce: handlePlayFamily,
  cstreamforce: handlePlayFamily,
  pause: handlePlaybackControl,
  resume: handlePlaybackControl,
  skip: handlePlaybackControl,
  stop: handlePlaybackControl,
  shuffle: handlePlaybackControl,
  loop: handlePlaybackControl,
  seek: handlePlaybackControl,
  seekback: handlePlaybackControl,
  voteskip: handlePlaybackControl,
  autoplay: handlePlaybackControl,
  vcmute: handlePlaybackControl,
  vcunmute: handlePlaybackControl,
  queue: handleQueue,
  playlist: handlePlaylistFamily,
  addplaylist: handlePlaylistFamily,
  delplaylist: handlePlaylistFamily,
  playplaylist: handlePlaylistFamily,
  dj: handleDj,
  djauto: handleDj,
  playmode: handlePlaymode,
  instantplay: handleInstantPlay,
  videomode: handleVideoLimit,
  set_video_limit: handleVideoLimit,
  radio: handleRadio,
  channelplay: handleChannelplay,
  song: handleSong,
  lyrics: handleLyrics,
  lyrics_on: handleLyricsSettings,
  lyrics_off: handleLyricsSettings,
  lyrics_lang: handleLyricsSettings,
  lyrics_text: handleLyrics,
  hot: handleMusicTools,
  identify: handleMusicTools,
  persona: handleMusicTools,
  ai: handleMusicTools,
  chatbot: handleMusicTools,
});
