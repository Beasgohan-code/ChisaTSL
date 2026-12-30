/**
 * Music & playback commands — mirrors `src/plugins/play/mod.rs` and
 * `src/plugins/admins/mod.rs` playback controls.
 *
 * Telegram Serverless cannot hold a voice-chat connection, so every command
 * here enqueues a signed job for the persistent Rust runtime and keeps the
 * authoritative queue/session state in SQLite.
 */

import { usage } from './cmd_helpers.js';
import { addDj, removeDj, listDjs, setDjMode, isDjModeEnabled } from './dj.js';
import {
  createPlaylist, listPlaylists, deletePlaylist, renamePlaylist,
  addTrackToPlaylist, getPlaylistTracks,
} from './playlists.js';

const PLAY_FAMILY = new Set(['play', 'playforce', 'cplay', 'cplayforce', 'stream', 'cstream', 'streamforce', 'cstreamforce']);

function mediaMode(canonical, raw) {
  if (/^v/.test(raw) || canonical.includes('video')) return 'video';
  return 'audio';
}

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
  const job = await ctx.enqueueJob('runtime.play', {
    command: raw,
    query: args,
    media_mode: mediaMode(canonical, raw),
    force: canonical.includes('force'),
    channel: canonical.startsWith('c'),
    streaming: canonical.includes('stream'),
  });
  return {
    ok: true,
    action: 'queued_play',
    canonical,
    job_id: job.job_id,
    query: args,
    force: canonical.includes('force'),
    media_mode: mediaMode(canonical, raw),
  };
}

export async function handlePlaybackControl(ctx) {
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
  };
  const type = map[ctx.canonical];
  if (!type) return { ok: false, action: ctx.canonical, error: 'unknown' };
  const job = await ctx.enqueueJob(type, {
    args: ctx.args,
    seek_seconds: ctx.canonical === 'seek' || ctx.canonical === 'seekback' ? Number(ctx.args) || 0 : undefined,
    loop_mode: ctx.canonical === 'loop' ? (ctx.args.trim() || null) : undefined,
  });
  return { ok: true, action: `queued_${ctx.canonical}`, canonical: ctx.canonical, job_id: job.job_id };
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
    position: session?.position ?? 0,
    playing: (session?.status ?? 'idle') === 'playing',
    total: rows.length,
    tracks: rows,
  };
}

export async function handlePlaylistFamily(ctx) {
  switch (ctx.canonical) {
    case 'playlist': {
      const page = await listPlaylists(ctx.db, ctx.userId, { page: 1, pageSize: 8 });
      return { ok: true, action: 'playlist', total: page.total, items: page.items };
    }
    case 'addplaylist': {
      const name = ctx.args.trim();
      if (!name) return usage('addplaylist', 'addplaylist <name>');
      return createPlaylist(ctx.db, ctx.userId, name);
    }
    case 'delplaylist': {
      const id = Number(ctx.args.trim().split(/\s+/)[0]);
      if (!Number.isFinite(id) || id <= 0) return usage('delplaylist', 'delplaylist <id>');
      return deletePlaylist(ctx.db, ctx.userId, id);
    }
    case 'playplaylist': {
      const id = Number(ctx.args.trim().split(/\s+/)[0]);
      if (!Number.isFinite(id) || id <= 0) return usage('playplaylist', 'playplaylist <id>');
      const tracks = await getPlaylistTracks(ctx.db, id);
      if (!tracks.length) return { ok: false, action: 'playplaylist', error: 'empty_playlist' };
      const job = await ctx.enqueueJob('runtime.play_playlist', {
        playlist_id: id,
        tracks: tracks.map((t) => t.title),
        media_mode: ctx.raw?.startsWith('v') ? 'video' : 'audio',
      });
      return { ok: true, action: 'playplaylist', playlist_id: id, job_id: job.job_id, queued: tracks.length };
    }
    case 'renameplaylist': {
      const [id, ...rest] = ctx.args.trim().split(/\s+/);
      const name = rest.join(' ');
      if (!Number.isFinite(Number(id)) || !name) return usage('renameplaylist', 'renameplaylist <id> <name>');
      return renamePlaylist(ctx.db, ctx.userId, Number(id), name);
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
  if (!ctx.args.trim()) return usage('channelplay', 'channelplay <linked channel id>');
  await ctx.db?.run?.(
    `INSERT INTO chat_settings (chat_id, key, value, updated_at) VALUES (?, 'linked_channel', ?, ?)
     ON CONFLICT(chat_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    [ctx.chatId, ctx.args.trim(), Date.now()],
  );
  return { ok: true, action: 'channelplay', linked_channel: ctx.args.trim() };
}

export async function handleSong(ctx) {
  if (!ctx.args.trim()) return usage('song', 'song <query>');
  const job = await ctx.enqueueJob('runtime.download', { query: ctx.args.trim(), kind: ctx.raw === 'video' ? 'video' : 'audio' });
  return { ok: true, action: 'song', query: ctx.args.trim(), job_id: job.job_id };
}

export async function handleLyrics(ctx) {
  if (!ctx.args.trim()) return usage('lyrics', 'lyrics <song name>');
  const job = await ctx.enqueueJob('runtime.lyrics', { query: ctx.args.trim() });
  return { ok: true, action: 'lyrics', query: ctx.args.trim(), job_id: job.job_id };
}

export async function handleLyricsSettings(ctx) {
  const key = {
    lyrics_on: 'lyrics_enabled',
    lyrics_off: 'lyrics_enabled',
    lyrics_lang: 'lyrics_lang',
    lyrics_text: 'lyrics_text',
  }[ctx.canonical];
  if (ctx.canonical === 'lyrics_on' || ctx.canonical === 'lyrics_off') {
    const enabled = ctx.canonical === 'lyrics_on';
    await ctx.db?.run?.(
      `INSERT INTO chat_settings (chat_id, key, value, updated_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(chat_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      [ctx.chatId, key, enabled ? '1' : '0', Date.now()],
    );
    return { ok: true, action: ctx.canonical, enabled };
  }
  if (ctx.canonical === 'lyrics_lang') {
    const lang = ctx.args.trim() || 'en';
    await ctx.db?.run?.(
      `INSERT INTO chat_settings (chat_id, key, value, updated_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(chat_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      [ctx.chatId, key, lang, Date.now()],
    );
    return { ok: true, action: 'lyrics_lang', lang };
  }
  const row = ctx.db?.get
    ? await ctx.db.get('SELECT value FROM chat_settings WHERE chat_id = ? AND key = ?', [ctx.chatId, 'lyrics_text'])
    : null;
  return { ok: true, action: 'lyrics_text', value: row?.value ?? null };
}

export async function handleMusicTools(ctx) {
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
  queue: handleQueue,
  playlist: handlePlaylistFamily,
  addplaylist: handlePlaylistFamily,
  delplaylist: handlePlaylistFamily,
  playplaylist: handlePlaylistFamily,
  renameplaylist: handlePlaylistFamily,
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
  lyrics_text: handleLyricsSettings,
  hot: handleMusicTools,
  identify: handleMusicTools,
  persona: handleMusicTools,
  ai: handleMusicTools,
  chatbot: handleMusicTools,
});
