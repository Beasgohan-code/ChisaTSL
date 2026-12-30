import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';

import handleMessage from '../tgcloud/handlers/message.js';
import { applySchema, createSqliteAdapter } from '../tgcloud/lib/db.js';
import { CONFIG_DEFAULTS, configValue, configWithDefault, isOff, mediaSource } from '../tgcloud/lib/config.js';
import { errorCode, sendCaptionMedia } from '../tgcloud/lib/media.js';

const OWNER = 1;
const CHAT_ID = -1006660001111;

/** Bot API stub with the media methods this layer uses. */
function makeApi(sink, {
  photoResult = () => ({ message_id: 900, photo: [{ file_id: 'CACHED_PHOTO' }] }),
  videoResult = () => ({ message_id: 901, video: { file_id: 'CACHED_VIDEO' } }),
  photoError = null,
  captionEditError = null,
} = {}) {
  const record = (name) => async (params) => {
    sink.push({ method: name, params });
  };
  return {
    sendMessage: async (params) => {
      sink.push({ method: 'sendMessage', params });
      return { message_id: 800 + sink.length };
    },
    sendPhoto: async (params) => {
      sink.push({ method: 'sendPhoto', params });
      if (photoError) throw photoError;
      return photoResult(params);
    },
    sendVideo: async (params) => {
      sink.push({ method: 'sendVideo', params });
      if (photoError) throw photoError;
      return videoResult(params);
    },
    editMessageText: record('editMessageText'),
    editMessageCaption: async (params) => {
      sink.push({ method: 'editMessageCaption', params });
      if (captionEditError) throw captionEditError;
      return true;
    },
    getMe: async () => ({ id: 999, username: 'ChisaBot', first_name: 'Chisa' }),
    getChat: async ({ chat_id }) => ({ id: chat_id, title: 'Test Group' }),
    getChatMember: async ({ user_id }) => ({ status: user_id === OWNER ? 'creator' : 'member' }),
    getChatAdministrators: async () => [
      { status: 'creator', user: { id: OWNER, first_name: 'Owner', is_bot: false } },
    ],
    answerCallbackQuery: record('answerCallbackQuery'),
  };
}

async function makeDb() {
  const raw = new DatabaseSync(':memory:');
  const db = createSqliteAdapter(raw);
  await applySchema(db);
  await db.run('INSERT INTO sudo_users (user_id, added_by, created_at) VALUES (?, ?, ?)', [OWNER, OWNER, Date.now()]);
  await db.run(
    'INSERT INTO chats (chat_id, title, username, lang, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
    [CHAT_ID, 'Test Group', 'testgroup', 'en', Date.now(), Date.now()],
  );
  return db;
}

async function setVar(db, key, value) {
  await db.run(
    `INSERT INTO sudo_vars (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    [key, value, Date.now()],
  );
}

let seq = 500;

async function run(db, api, text, { from = OWNER, type = 'private', chatId = CHAT_ID } = {}) {
  seq += 1;
  return handleMessage({
    chat: { id: chatId, type, title: 'Test Group' },
    from: { id: from, first_name: 'Tester', username: 'tester' },
    message_id: seq,
    date: Math.floor(Date.now() / 1000),
    text,
  }, { api, db, botUsername: 'ChisaBot', uptimeLabel: '2h', uptimeSec: 7200 });
}

test('operator config resolves sudo_vars, then the upstream default', async () => {
  const db = await makeDb();
  assert.equal(await configValue(db, 'START_IMG_URL'), null);
  assert.equal(await configWithDefault(db, 'START_IMG_URL'), CONFIG_DEFAULTS.START_IMG_URL);
  assert.equal(
    await configWithDefault(db, 'START_VIDEO_URL'),
    'https://files.catbox.moe/m4i9nv.mp4',
  );
  assert.equal(await configWithDefault(db, 'PREMIUM_EMOJIS'), 'true');

  await setVar(db, 'START_IMG_URL', 'https://cdn.example/start.jpg');
  assert.equal(await configWithDefault(db, 'START_IMG_URL'), 'https://cdn.example/start.jpg');
  assert.equal((await mediaSource(db, 'start_img')), 'https://cdn.example/start.jpg');

  // Keys are matched case-insensitively, like the rest of the settings layer.
  await db.run('DELETE FROM sudo_vars WHERE key = ?', ['START_IMG_URL']);
  await setVar(db, 'start_img_url', 'https://cdn.example/lower.jpg');
  assert.equal(await configWithDefault(db, 'START_IMG_URL'), 'https://cdn.example/lower.jpg');
  await db.run('DELETE FROM sudo_vars WHERE key = ?', ['start_img_url']);

  // An empty value falls back instead of blanking the card.
  await setVar(db, 'START_IMG_URL', '');
  assert.equal(await configWithDefault(db, 'START_IMG_URL'), CONFIG_DEFAULTS.START_IMG_URL);

  assert.equal(isOff('Off'), true);
  assert.equal(isOff('disable'), true);
  assert.equal(isOff('https://x.example/a.mp4'), false);
});

test('/start sends the start image first and reuses the cached file id', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);
  // Image path: the default START_VIDEO_URL would send the MP4 instead.
  await setVar(db, 'START_VIDEO_URL', 'off');

  const first = await run(db, api, '/start');
  assert.equal(first.action, 'start');
  assert.equal(first.panel, 'private');
  assert.equal(first.media.ok, true);
  assert.equal(first.media.is_photo, true);

  const photo = sink.find((c) => c.method === 'sendPhoto');
  assert.ok(photo, 'the private welcome card is sent as a photo');
  assert.equal(photo.params.photo, CONFIG_DEFAULTS.START_IMG_URL);
  assert.equal(photo.params.parse_mode, 'HTML');
  assert.match(photo.params.caption, /ChisaBot/);
  assert.ok(photo.params.reply_markup, 'the start keyboard rides along');
  assert.ok(!sink.some((c) => c.method === 'sendMessage'), 'no text duplicate');

  // Later sends hand Telegram the file id, not the URL (`photo_file_ids`).
  const cached = await db.get('SELECT file_id FROM media_cache WHERE cache_key = ?', [
    `photo:${CONFIG_DEFAULTS.START_IMG_URL}`,
  ]);
  assert.equal(cached.file_id, 'CACHED_PHOTO');

  sink.length = 0;
  await run(db, api, '/start');
  const second = sink.find((c) => c.method === 'sendPhoto');
  assert.equal(second.params.photo, 'CACHED_PHOTO');
});

test('/start prefers the configured MP4 and honours START_VIDEO_URL=off', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);

  const withVideo = await run(db, api, '/start');
  const video = sink.find((c) => c.method === 'sendVideo');
  assert.ok(video, 'the default START_VIDEO_URL is an MP4, so a video is sent');
  assert.equal(video.params.video, CONFIG_DEFAULTS.START_VIDEO_URL);
  assert.equal(video.params.supports_streaming, true);
  assert.equal(withVideo.media.is_photo, true, 'a captioned video is caption-editable');
  assert.equal(
    (await db.get('SELECT file_id FROM media_cache WHERE cache_key = ?', [
      `video:${CONFIG_DEFAULTS.START_VIDEO_URL}`,
    ])).file_id,
    'CACHED_VIDEO',
  );

  // `START_VIDEO_URL=off` falls back to the independent help/start image.
  await setVar(db, 'START_VIDEO_URL', 'off');
  sink.length = 0;
  const noVideo = await run(db, api, '/start');
  assert.ok(!sink.some((c) => c.method === 'sendVideo'), 'off disables the video entirely');
  const photo = sink.find((c) => c.method === 'sendPhoto');
  assert.equal(photo.params.photo, CONFIG_DEFAULTS.START_IMG_URL);
  assert.equal(noVideo.media.ok, true);
});

test('a rejected media source falls back to text and drops the stale cache', async () => {
  const db = await makeDb();
  const sink = [];
  await db.run(
    'INSERT INTO media_cache (cache_key, file_id, updated_at) VALUES (?, ?, ?)',
    [`photo:${CONFIG_DEFAULTS.HELP_IMG_URL}`, 'STALE_FILE_ID', Date.now()],
  );
  const api = makeApi(sink, { photoError: Object.assign(new Error('bad file id'), { error_code: 400 }) });
  // Force the image path so the seeded `photo:` cache key is the one in play.
  await setVar(db, 'START_VIDEO_URL', 'off');

  const help = await run(db, api, '/help');
  assert.equal(help.action, 'help_menu');
  assert.equal(help.media.fallback, true);
  assert.equal(help.media.text_only, true);
  const text = sink.find((c) => c.method === 'sendMessage');
  assert.ok(text, 'the caption is still delivered as text');
  assert.ok(text.params.reply_markup, 'the keyboard survives the fallback');
  const stale = await db.get('SELECT file_id FROM media_cache WHERE cache_key = ?', [
    `photo:${CONFIG_DEFAULTS.HELP_IMG_URL}`,
  ]);
  assert.ok(stale == null, 'a 400/404 rejection clears the cached file id');

  assert.equal(errorCode(Object.assign(new Error('x'), { error_code: 400 })), 400);
  assert.equal(errorCode(new Error('transport')), null);
});

test('/ping probes with the check caption, then edits the measured panel', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);

  const ping = await run(db, api, '/ping');
  assert.equal(ping.action, 'ping');
  assert.ok(Number.isFinite(ping.latency_ms) && ping.latency_ms >= 0);
  assert.match(ping.text, /sʏsᴛᴇᴍ sᴛᴀᴛᴜs/);
  assert.match(ping.text, /Message delivery \(includes image\)/);

  const probe = sink.find((c) => c.method === 'sendPhoto');
  assert.equal(probe.params.photo, CONFIG_DEFAULTS.PING_IMG_URL);
  assert.match(probe.params.caption, /ᴘɪɴɢ ᴄʜᴇᴄᴋ/);

  const edit = sink.find((c) => c.method === 'editMessageCaption');
  assert.ok(edit, 'a photo probe is edited through editMessageCaption');
  assert.equal(edit.params.message_id, 900);
  assert.match(edit.params.caption, /sʏsᴛᴇᴍ sᴛᴀᴛᴜs/);
  assert.equal(edit.params.reply_markup.inline_keyboard[0][0].text, 'sᴜᴘᴘᴏʀᴛ');
  assert.ok(!sink.some((c) => c.method === 'sendMessage'), 'one card, not two');

  // A failed caption edit still delivers the panel as a separate message.
  sink.length = 0;
  const failing = makeApi(sink, { captionEditError: new Error('message cannot be edited') });
  const again = await run(db, failing, '/ping');
  assert.equal(again.action, 'ping');
  const fallbackText = sink.filter((c) => c.method === 'sendMessage').pop();
  assert.match(fallbackText.params.text, /sʏsᴛᴇᴍ sᴛᴀᴛᴜs/);
});

test('/stats sends its card as a captioned photo with the stats buttons', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);

  const stats = await run(db, api, '/stats');
  assert.equal(stats.action, 'stats');
  const photo = sink.find((c) => c.method === 'sendPhoto');
  assert.equal(photo.params.photo, CONFIG_DEFAULTS.STATS_IMG_URL);
  assert.match(photo.params.caption, /Active Sessions/);
  assert.ok(photo.params.reply_markup.inline_keyboard.length > 0);
});

test('sendCaptionMedia never throws and reports the delivery shape', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink, { photoError: new Error('network down') });
  const result = await sendCaptionMedia(api, db, {
    chatId: CHAT_ID,
    kind: 'ping_img',
    caption: 'hello',
    video: false,
  });
  assert.equal(result.ok, true, 'the text fallback counts as delivered');
  assert.equal(result.text_only, true);
  assert.equal(result.is_photo, false);

  // No API at all: the call is a no-op rather than a crash.
  const nothing = await sendCaptionMedia({}, db, { chatId: CHAT_ID, caption: 'hello' });
  assert.equal(nothing.ok, false);
});
