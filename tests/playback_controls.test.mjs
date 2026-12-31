import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';

import handleMessage from '../tgcloud/handlers/message.js';
import { applySchema, createSqliteAdapter } from '../tgcloud/lib/db.js';

const CHAT_ID = -1004440001;
const ADMIN = 11;
const MEMBER = 22;

async function makeDb({ tracks = 3, status = 'playing', volume = 100 } = {}) {
  const db = createSqliteAdapter(new DatabaseSync(':memory:'));
  await applySchema(db);
  const now = Date.now();
  await db.run(
    'INSERT INTO chats (chat_id, title, username, lang, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
    [CHAT_ID, 'Home', 'home', 'en', now, now],
  );
  await db.run('INSERT INTO sudo_users (user_id, added_by, created_at) VALUES (?, ?, ?)', [ADMIN, ADMIN, now]);
  await db.run(
    `INSERT INTO playback_sessions (chat_id, status, current_track_json, position_sec, duration_sec, volume, updated_at)
     VALUES (?, ?, ?, 60, 240, ?, ?)`,
    [CHAT_ID, status, tracks ? JSON.stringify({ title: 'Track 0', duration_label: '4:00' }) : null, volume, now],
  );
  for (let i = 0; i < tracks; i += 1) {
    await db.run(
      `INSERT INTO queues (chat_id, position, track_id, title, duration_sec, source, requested_by, requested_by_name, created_at, media_mode)
       VALUES (?, ?, ?, ?, 240, 'youtube', ?, 'Ann', ?, 'audio')`,
      [CHAT_ID, i, `v${i}`, `Track ${i}`, ADMIN, now],
    );
  }
  return db;
}

function makeApi(sink) {
  return {
    sendMessage: async (params) => {
      sink.push({ ...params, kind: 'send' });
      return { message_id: 1 };
    },
    getMe: async () => ({ id: 999, username: 'ChisaBot', first_name: 'Chisa' }),
    getChatMember: async ({ user_id }) => ({ status: user_id === ADMIN ? 'creator' : 'member' }),
    getChatAdministrators: async () => [],
    answerCallbackQuery: async () => true,
  };
}

async function run(db, api, text, from = ADMIN) {
  return handleMessage({
    chat: { id: CHAT_ID, type: 'supergroup', title: 'Home' },
    from: { id: from, first_name: 'Ann', username: 'ann' },
    message_id: Math.floor(Math.random() * 100000),
    date: Math.floor(Date.now() / 1000),
    text,
  }, { api, db, botUsername: 'ChisaBot' });
}

const lastText = (sink) => sink.filter((item) => item.kind === 'send').at(-1)?.text ?? '';

test('/pause and /resume answer admin_1/2 and admin_3/4', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);

  const paused = await run(db, api, '/pause');
  assert.equal(paused.state, 'paused');
  assert.equal(lastText(sink), '🎶➻ Music is paused by Ann!');
  let session = await db.get('SELECT status FROM playback_sessions WHERE chat_id = ?', [CHAT_ID]);
  assert.equal(session.status, 'paused');

  await run(db, api, '/pause');
  assert.equal(lastText(sink), '🎶➻ Music is already paused!');

  const resumed = await run(db, api, '/resume');
  assert.equal(resumed.state, 'resumed');
  assert.equal(lastText(sink), '🎶➻ Music is resumed by Ann');
  session = await db.get('SELECT status FROM playback_sessions WHERE chat_id = ?', [CHAT_ID]);
  assert.equal(session.status, 'playing');

  await run(db, api, '/resume');
  assert.equal(lastText(sink), '🎶➻ Music is already resumed.');
});

test('/mute and /unmute answer admin_5..admin_8 and set the volume', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);

  await run(db, api, '/vcmute');
  assert.equal(lastText(sink), '🔇➻ Music is muted by Ann!');
  let session = await db.get('SELECT volume FROM playback_sessions WHERE chat_id = ?', [CHAT_ID]);
  assert.equal(Number(session.volume), 0);

  await run(db, api, '/vcmute');
  assert.equal(lastText(sink), '🔇➻ Music is already muted');

  await run(db, api, '/vcunmute');
  assert.equal(lastText(sink), '🔊➻ Music is unmuted by Ann!');
  session = await db.get('SELECT volume FROM playback_sessions WHERE chat_id = ?', [CHAT_ID]);
  assert.equal(Number(session.volume), 100);

  await run(db, api, '/vcunmute');
  assert.equal(lastText(sink), '🔊➻ Music is already unmuted');
});

test('/stop clears the queue and answers admin_9', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);

  await run(db, api, '/stop');
  assert.equal(lastText(sink), '⏹️➻ Music is ended/stopped by Ann!');
  assert.deepEqual(await db.all('SELECT * FROM queues WHERE chat_id = ?', [CHAT_ID]), []);
  const session = await db.get('SELECT status, current_track_json FROM playback_sessions WHERE chat_id = ?', [CHAT_ID]);
  assert.equal(session.status, 'idle');
  assert.equal(session.current_track_json, null);
});

test('/skip advances one track and shows the now-playing card', async () => {
  const db = await makeDb({ tracks: 3 });
  const sink = [];
  const api = makeApi(sink);

  const result = await run(db, api, '/skip');
  assert.equal(result.state, 'skipped');
  const rows = await db.all('SELECT track_id FROM queues WHERE chat_id = ? ORDER BY position ASC', [CHAT_ID]);
  assert.deepEqual(rows.map((row) => row.track_id), ['v1', 'v2']);

  const text = lastText(sink);
  assert.match(text, /Track 1/, 'the now-playing caption names the new head');
  assert.match(text, /sᴛᴀʀᴛᴇᴅ sᴛʀᴇᴀᴍɪɴɢ/);
});

test('/skip 2 drops two tracks; the last skip ends the session', async () => {
  const db = await makeDb({ tracks: 3 });
  const sink = [];
  const api = makeApi(sink);

  await run(db, api, '/skip 2');
  let rows = await db.all('SELECT track_id FROM queues WHERE chat_id = ?', [CHAT_ID]);
  assert.deepEqual(rows.map((row) => row.track_id), ['v2']);

  const ended = await run(db, api, '/skip');
  assert.equal(ended.state, 'ended');
  assert.equal(lastText(sink), '⏭️➻ Music is skipped by Ann! No more music in queue');
  rows = await db.all('SELECT * FROM queues WHERE chat_id = ?', [CHAT_ID]);
  assert.deepEqual(rows, []);
});

test('/skip is blocked while loop play is engaged', async () => {
  const db = await makeDb();
  await db.run(
    'INSERT INTO chat_settings (chat_id, key, value, updated_at) VALUES (?, ?, ?, ?)',
    [CHAT_ID, 'loop_mode', 'Queue', Date.now()],
  );
  const sink = [];
  const api = makeApi(sink);

  const result = await run(db, api, '/skip');
  assert.equal(result.state, 'looped');
  assert.match(lastText(sink), /Unable to skip to a specific track because of enabled loop play/);
  const rows = await db.all('SELECT track_id FROM queues WHERE chat_id = ?', [CHAT_ID]);
  assert.equal(rows.length, 3, 'nothing skipped');
});

test('/shuffle reorders the tail and answers admin_23 with the count', async () => {
  const db = await makeDb({ tracks: 5 });
  const sink = [];
  const api = makeApi(sink);

  const result = await run(db, api, '/shuffle');
  assert.equal(result.state, 'shuffled');
  assert.equal(result.count, 5);
  assert.match(lastText(sink), /Queue Shuffled by Ann\*\*[\s\S]*\(5\)/);
  const rows = await db.all('SELECT track_id, position FROM queues WHERE chat_id = ? ORDER BY position ASC', [CHAT_ID]);
  assert.equal(rows[0].track_id, 'v0', 'the playing track keeps the head');
  assert.deepEqual(rows.map((row) => Number(row.position)), [0, 1, 2, 3, 4]);

  const empty = await makeDb({ tracks: 0 });
  await run(empty, api, '/shuffle');
  assert.equal(lastText(sink), '❌ Nothing inside queue to shuffle');
});

test('/loop accepts enable/disable/numbers and answers admin_loop_mode', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);

  await run(db, api, '/loop');
  assert.match(lastText(sink), /<b>ʟᴏᴏᴘ ᴍᴏᴅᴇ :<\/b> <code>Queue<\/code> — Ann/);

  await run(db, api, '/loop 5');
  assert.match(lastText(sink), /<code>Single\(5\)<\/code> — Ann/);
  let row = await db.get("SELECT value FROM chat_settings WHERE chat_id = ? AND key = 'loop_mode'", [CHAT_ID]);
  assert.equal(row.value, 'Single(5)');

  await run(db, api, '/loop disable');
  assert.match(lastText(sink), /Loop Play has been disabled/);
  row = await db.get("SELECT value FROM chat_settings WHERE chat_id = ? AND key = 'loop_mode'", [CHAT_ID]);
  assert.equal(row.value, 'Off');
});

test('/seek and /seekback move the position and answer admin_seeked', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);

  const forward = await run(db, api, '/seek 30');
  assert.equal(forward.position_sec, 90);
  assert.match(lastText(sink), /<b>sᴇᴇᴋᴇᴅ<\/b> ᴛᴏ <code>01:30<\/code> — Ann/);

  const back = await run(db, api, '/seekback 100');
  assert.equal(back.position_sec, 0);
  assert.match(lastText(sink), /<code>00:00<\/code>/);

  const usage = await run(db, api, '/seek');
  assert.equal(usage.error, 'usage');
  assert.match(lastText(sink), /Please use numeric duration seconds|Usage:/);

  const idle = await makeDb({ tracks: 0 });
  await run(idle, api, '/seek 10');
  assert.match(lastText(sink), /can't seek the currently playing stream/);
});

test('/voteskip records votes up to the limit and then advances', async () => {
  const db = await makeDb({ tracks: 2 });
  const sink = [];
  const api = makeApi(sink);

  for (const voter of [31, 32]) {
    const result = await run(db, api, '/voteskip', voter);
    assert.equal(result.state, 'recorded');
    assert.equal(result.required, 3);
    assert.match(lastText(sink), /Vote skip recorded: <code>[12]\/3<\/code>/);
  }
  assert.equal((await db.all('SELECT * FROM queues WHERE chat_id = ?', [CHAT_ID])).length, 2);

  const passed = await run(db, api, '/voteskip', 33);
  assert.equal(passed.state, 'passed');
  assert.equal(passed.count, 3);
  const rows = await db.all('SELECT track_id FROM queues WHERE chat_id = ?', [CHAT_ID]);
  assert.deepEqual(rows.map((row) => row.track_id), ['v1']);

  // Another round on the last track ends the session.
  for (const voter of [31, 32]) await run(db, api, '/voteskip', voter);
  const ended = await run(db, api, '/voteskip', 33);
  assert.equal(ended.state, 'passed_ended');
  assert.match(lastText(sink), /Vote skip passed \(3\/3\) — queue ended\./);
});
