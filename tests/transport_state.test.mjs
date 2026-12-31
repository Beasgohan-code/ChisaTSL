import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';

import handleCallbackQuery from '../tgcloud/handlers/callback_query.js';
import { applySchema, createSqliteAdapter } from '../tgcloud/lib/db.js';

const CHAT_ID = -1007005001;
const ADMIN = 41;

async function makeDb({ tracks = 4, position = 100, duration = 240 } = {}) {
  const db = createSqliteAdapter(new DatabaseSync(':memory:'));
  await applySchema(db);
  const now = Date.now();
  await db.run(
    'INSERT INTO chats (chat_id, title, username, lang, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
    [CHAT_ID, 'Home', 'home', 'en', now, now],
  );
  await db.run(
    `INSERT INTO playback_sessions (chat_id, status, current_track_json, position_sec, duration_sec, volume, updated_at)
     VALUES (?, 'playing', ?, ?, ?, 100, ?)`,
    [CHAT_ID, JSON.stringify({ title: 'Song' }), position, duration, now],
  );
  for (let i = 0; i < tracks; i += 1) {
    await db.run(
      `INSERT INTO queues (chat_id, position, track_id, title, duration_sec, source, requested_by, requested_by_name, created_at, media_mode)
       VALUES (?, ?, ?, ?, ?, 'youtube', ?, ?, ?, 'audio')`,
      [CHAT_ID, i, `v${i}`, `Track ${i}`, 120, ADMIN, 'Ann', now],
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
    editMessageText: async (params) => {
      sink.push({ ...params, kind: 'edit' });
      return true;
    },
    editMessageReplyMarkup: async (params) => {
      sink.push({ ...params, kind: 'markup' });
      return true;
    },
    answerCallbackQuery: async (params) => {
      sink.push({ ...params, kind: 'answer' });
      return true;
    },
    getChatMember: async () => ({ status: 'administrator' }),
  };
}

async function press(db, api, data) {
  return handleCallbackQuery({
    id: `q-${data}`,
    from: { id: ADMIN, first_name: 'Ann' },
    data,
    message: { message_id: 5, chat: { id: CHAT_ID, type: 'supergroup', title: 'Home' } },
  }, { api, db });
}

const toast = (sink) => sink.filter((item) => item.kind === 'answer').at(-1);
const queue = async (db) => (await db.all('SELECT track_id FROM queues WHERE chat_id = ? ORDER BY position ASC', [CHAT_ID]))
  .map((row) => row.track_id);
const session = async (db) => db.get(
  'SELECT status, position_sec, current_track_json, volume FROM playback_sessions WHERE chat_id = ?',
  [CHAT_ID],
);

test('ADMIN Skip drops the head row and the next track becomes current', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);

  const res = await press(db, api, `ADMIN Skip|${CHAT_ID}`);
  assert.equal(toast(sink).text, '⏭ Skipped');
  assert.deepEqual(await queue(db), ['v1', 'v2', 'v3']);

  const state = await session(db);
  assert.equal(state.status, 'playing');
  assert.equal(Number(state.position_sec), 0);

  const job = await db.get('SELECT type FROM jobs WHERE job_id = ?', [res.job_id]);
  assert.equal(job.type, 'runtime.skip');
});

test('ADMIN Skip on the last track ends playback with a stop job', async () => {
  const db = await makeDb({ tracks: 1 });
  const sink = [];
  const api = makeApi(sink);

  const res = await press(db, api, `ADMIN Skip|${CHAT_ID}`);
  assert.deepEqual(await queue(db), []);
  const state = await session(db);
  assert.equal(state.status, 'idle');
  assert.equal(state.current_track_json, null);
  assert.equal(Number(state.position_sec), 0);

  const job = await db.get('SELECT type FROM jobs WHERE job_id = ?', [res.job_id]);
  assert.equal(job.type, 'runtime.stop');
});

test('ADMIN Shuffle reorders the tail and answers with the new count', async () => {
  const db = await makeDb({ tracks: 6 });
  const sink = [];
  const api = makeApi(sink);

  await press(db, api, `ADMIN Shuffle|${CHAT_ID}`);
  const ids = await queue(db);
  assert.equal(ids[0], 'v0', 'the playing head stays put');
  assert.deepEqual(ids.slice(1).sort(), ['v1', 'v2', 'v3', 'v4', 'v5']);
  assert.match(toast(sink).text, /6\b/);
});

test('the seek buttons clamp and persist the position', async () => {
  const db = await makeDb({ position: 5, duration: 240 });
  const sink = [];
  const api = makeApi(sink);

  await press(db, api, `ADMIN 1|${CHAT_ID}`);
  assert.equal(Number((await session(db)).position_sec), 0, 'never below zero');

  await press(db, api, `ADMIN 2|${CHAT_ID}`);
  assert.equal(Number((await session(db)).position_sec), 10);

  await press(db, api, `ADMIN 4|${CHAT_ID}`);
  assert.equal(Number((await session(db)).position_sec), 40);

  // A duration shorter than the jump clamps to the end of the track.
  await db.run('UPDATE playback_sessions SET position_sec = 235 WHERE chat_id = ?', [CHAT_ID]);
  await press(db, api, `ADMIN 2|${CHAT_ID}`);
  assert.equal(Number((await session(db)).position_sec), 240);
});

test('ADMIN Replay rewinds the current track to 00:00', async () => {
  const db = await makeDb({ position: 120 });
  const sink = [];
  const api = makeApi(sink);

  await press(db, api, `ADMIN Replay|${CHAT_ID}`);
  assert.equal(toast(sink).text, '🔁 Replaying track');
  const state = await session(db);
  assert.equal(Number(state.position_sec), 0);
  assert.equal(state.status, 'playing');
});

test('ADMIN Replay with nothing loaded only answers', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);
  await db.run('UPDATE playback_sessions SET current_track_json = NULL WHERE chat_id = ?', [CHAT_ID]);

  const res = await press(db, api, `ADMIN Replay|${CHAT_ID}`);
  assert.equal(res.ok, false);
  assert.equal(res.state, 'nothing_to_replay');
  assert.equal(sink.filter((item) => item.kind === 'answer').at(-1).show_alert, false);
});

test('ADMIN Stop clears the queue and idles the session', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);

  await press(db, api, `ADMIN Stop|${CHAT_ID}`);
  assert.deepEqual(await queue(db), []);
  const state = await session(db);
  assert.equal(state.status, 'idle');
  assert.equal(state.current_track_json, null);
  assert.equal(Number(state.position_sec), 0);
});

test('ADMIN Mute/Unmute move the stored volume', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);

  await press(db, api, `ADMIN Mute|${CHAT_ID}`);
  assert.equal(Number((await session(db)).volume), 0);
  await press(db, api, `ADMIN Unmute|${CHAT_ID}`);
  assert.equal(Number((await session(db)).volume), 100);
});

test('ADMIN Pp toggles the stored pause state', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);

  await press(db, api, `ADMIN Pp|${CHAT_ID}`);
  assert.equal((await session(db)).status, 'paused');
  await press(db, api, `ADMIN Pp|${CHAT_ID}`);
  assert.equal((await session(db)).status, 'playing');
});
