import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';

import handleMessage from '../tgcloud/handlers/message.js';
import handleCallbackQuery from '../tgcloud/handlers/callback_query.js';
import { applySchema, createSqliteAdapter } from '../tgcloud/lib/db.js';
import { addToPlaylist } from '../tgcloud/lib/playlists.js';

const USER = 4242;
const CHAT_ID = -1009990001;

function makeApi(sink) {
  return {
    sendMessage: async (params) => {
      sink.push({ method: 'sendMessage', params });
      return { message_id: 500 + sink.length };
    },
    getMe: async () => ({ id: 999, username: 'ChisaBot', first_name: 'Chisa' }),
    getChat: async ({ chat_id }) => ({ id: chat_id, title: 'Test Group' }),
    getChatMember: async () => ({ status: 'member' }),
    getChatAdministrators: async () => [],
    answerCallbackQuery: async (params) => sink.push({ method: 'answerCallbackQuery', params }),
    editMessageText: async (params) => sink.push({ method: 'editMessageText', params }),
    editMessageReplyMarkup: async (params) => sink.push({ method: 'editMessageReplyMarkup', params }),
    deleteMessage: async () => true,
  };
}

async function makeDb() {
  const raw = new DatabaseSync(':memory:');
  const db = createSqliteAdapter(raw);
  await applySchema(db);
  await db.run(
    'INSERT INTO chats (chat_id, title, username, lang, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
    [CHAT_ID, 'Test Group', 'testgroup', 'en', Date.now(), Date.now()],
  );
  return db;
}

let seq = 700;
async function run(db, api, text, from = USER) {
  seq += 1;
  return handleMessage({
    chat: { id: CHAT_ID, type: 'supergroup', title: 'Test Group' },
    from: { id: from, first_name: 'Tester', username: 'tester' },
    message_id: seq,
    date: Math.floor(Date.now() / 1000),
    text,
  }, { api, db, botUsername: 'ChisaBot' });
}

const lastSend = (sink) => sink.filter((c) => c.method === 'sendMessage').pop()?.params;
const lastText = (sink) => lastSend(sink)?.text ?? '';

test('/playlist renders the upstream list, hint and plplay keyboard', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);

  const empty = await run(db, api, '/playlist');
  assert.equal(empty.action, 'playlist');
  assert.equal(empty.total, 0);
  assert.match(lastText(sink), /Your playlist is empty/);

  await addToPlaylist(db, USER, 'dQw4w9WgXcQ', 'Never Gonna Give You Up');
  await addToPlaylist(db, USER, 'abc123XYZ', 'Second <Track>');

  const result = await run(db, api, '/playlist');
  assert.equal(result.total, 2);
  const text = lastText(sink);
  assert.match(text, /ʏᴏᴜʀ ᴘʟᴀʏʟɪsᴛ \(2\)/);
  assert.match(text, /<b>1\.<\/b> Never Gonna Give You Up <code>\[dQw4w9WgXcQ\]<\/code>/);
  // Titles are escaped, so a literal `<Track>` can never become a tag.
  assert.match(text, /<b>2\.<\/b> Second &lt;Track&gt; <code>\[abc123XYZ\]<\/code>/);
  assert.match(text, /\/deleteplaylist &lt;number&gt;/);
  assert.doesNotMatch(text, /…and/, 'two songs fit under the 30 row cap');

  const keyboard = lastSend(sink).reply_markup.inline_keyboard;
  assert.equal(keyboard[0][0].callback_data, 'plplay a');
  assert.equal(keyboard[0][1].callback_data, 'plplay v');
  assert.equal(keyboard[1][0].callback_data, 'close');
});

test('/playlist caps the list at 30 rows and reports the remainder', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);

  for (let i = 1; i <= 32; i += 1) {
    await addToPlaylist(db, USER, `vid${String(i).padStart(6, '0')}`, `Song ${i}`);
  }

  const result = await run(db, api, '/playlist');
  assert.equal(result.total, 32);
  const text = lastText(sink);
  assert.match(text, /<b>30\.<\/b> Song 30/);
  assert.doesNotMatch(text, /<b>31\.<\/b>/);
  assert.match(text, /…and 2 more/);
});

test('/deleteplaylist handles numbers, video ids and "all"', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);

  const empty = await run(db, api, '/deleteplaylist 1');
  assert.equal(empty.state, 'empty');
  assert.match(lastText(sink), /already empty/);

  await addToPlaylist(db, USER, 'aaa111AAA', 'First');
  await addToPlaylist(db, USER, 'bbb222BBB', 'Second');

  const usage = await run(db, api, '/delplaylist 0');
  assert.equal(usage.error, 'usage');

  const outOfRange = await run(db, api, '/deleteplaylist 9');
  assert.equal(outOfRange.state, 'no_song_number');
  assert.match(lastText(sink), /No song #9 — your playlist has 2 songs/);

  const byNumber = await run(db, api, '/deleteplaylist 1');
  assert.equal(byNumber.state, 'removed');
  assert.equal(byNumber.vidid, 'aaa111AAA');
  assert.match(lastText(sink), /Removed <b>First<\/b> from your playlist/);

  const byVid = await run(db, api, '/deleteplaylist bbb222BBB');
  assert.equal(byVid.state, 'removed_song');
  assert.match(lastText(sink), /Removed that song from your playlist/);

  // Empty list short-circuits before the argument is parsed (`playlist_already_empty`).
  assert.equal((await run(db, api, '/deleteplaylist ccc333CCC')).state, 'empty');

  await addToPlaylist(db, USER, 'ddd444DDD', 'Third');
  const missing = await run(db, api, '/deleteplaylist ccc333CCC');
  assert.equal(missing.state, 'vid_not_found');
  assert.match(lastText(sink), /That video-id is not in your playlist/);

  const all = await run(db, api, '/deleteplaylist whole');
  assert.equal(all.state, 'deleted_all');
  assert.equal(all.deleted, 1);
  assert.match(lastText(sink), /Deleted your whole playlist \(<b>1<\/b> songs\)/);
  assert.deepEqual(await db.all('SELECT * FROM playlists WHERE user_id = ?', [USER]), []);
});

test('/playplaylist respects play mode, video mode and an empty list', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);

  const empty = await run(db, api, '/playplaylist');
  assert.equal(empty.state, 'empty');
  assert.match(lastText(sink), /Your playlist is empty/);

  await addToPlaylist(db, USER, 'eee555EEE', 'Fourth');

  await db.run(
    `INSERT INTO chat_settings (chat_id, key, value, updated_at) VALUES (?, 'play_mode', 'admins', ?)`,
    [CHAT_ID, Date.now()],
  );
  const adminsOnly = await run(db, api, '/playplaylist');
  assert.equal(adminsOnly.state, 'admins_only');
  assert.match(lastText(sink), /Admins only/);
  await db.run('DELETE FROM chat_settings WHERE chat_id = ? AND key = ?', [CHAT_ID, 'play_mode']);

  await db.run(
    `INSERT INTO chat_settings (chat_id, key, value, updated_at) VALUES (0, 'videomode', 'false', ?)
     ON CONFLICT(chat_id, key) DO UPDATE SET value = excluded.value`,
    [Date.now()],
  );
  const videoBlocked = await run(db, api, '/vplayplaylist');
  assert.equal(videoBlocked.state, 'videomode_disabled');
  assert.match(lastText(sink), /Video mode is disabled/);
  await db.run("DELETE FROM chat_settings WHERE chat_id = 0 AND key = 'videomode'");
  const queued = await run(db, api, '/playplaylist');
  assert.equal(queued.queued, 1);
  assert.equal(queued.media_mode, 'audio');
  const job = await db.get('SELECT type FROM jobs WHERE job_id = ?', [queued.job_id]);
  assert.equal(job.type, 'runtime.play_playlist');
});

test('the add_playlist and plplay callbacks use the same store', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);
  const base = (data) => ({
    id: 'cb1',
    data,
    from: { id: USER, first_name: 'Tester' },
    message: { chat: { id: CHAT_ID, type: 'supergroup' }, message_id: 11 },
  });

  await db.run(
    `INSERT INTO playback_sessions (chat_id, status, current_track_json, updated_at)
     VALUES (?, 'playing', ?, ?)`,
    [CHAT_ID, JSON.stringify({ title: 'Now Playing Song', vidid: 'fff666FFF' }), Date.now()],
  );

  const added = await handleCallbackQuery(base('add_playlist fff666FFF'), { db, api, lang: 'en' });
  assert.equal(added.added, true);
  const alert = sink.filter((c) => c.method === 'answerCallbackQuery').pop();
  assert.match(String(alert.params.text), /Added .*Now Playing Song.* to your playlist/);

  await handleCallbackQuery(base('add_playlist fff666FFF'), { db, api, lang: 'en' });
  const again = sink.filter((c) => c.method === 'answerCallbackQuery').pop();
  assert.match(String(again.params.text), /Already in your playlist/);

  const plays = await handleCallbackQuery(base('plplay a'), { db, api, lang: 'en' });
  assert.equal(plays.queued, 1);
  const job = await db.get('SELECT type, payload_json FROM jobs WHERE job_id = ?', [plays.job_id]);
  assert.equal(job.type, 'runtime.play_playlist');
  assert.equal(JSON.parse(job.payload_json).media_mode, 'audio');
});
