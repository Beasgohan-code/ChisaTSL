import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';

import handleCallbackQuery from '../tgcloud/handlers/callback_query.js';
import { applySchema, createSqliteAdapter } from '../tgcloud/lib/db.js';

const CHAT_ID = -1007004001;
const ADMIN = 11;
const ANNA = 31;
const BEN = 32;
const CARA = 33;

async function makeDb({ tracks = 3, limit = null } = {}) {
  const db = createSqliteAdapter(new DatabaseSync(':memory:'));
  await applySchema(db);
  const now = Date.now();
  await db.run(
    'INSERT INTO chats (chat_id, title, username, lang, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
    [CHAT_ID, 'Home', 'home', 'en', now, now],
  );
  for (let i = 0; i < tracks; i += 1) {
    await db.run(
      `INSERT INTO queues (chat_id, position, track_id, title, duration_sec, source, requested_by, requested_by_name, created_at, media_mode)
       VALUES (?, ?, ?, ?, ?, 'youtube', ?, ?, ?, 'audio')`,
      [CHAT_ID, i, `v${i}`, `Track ${i}`, 90 + i, ADMIN, 'Ann', now],
    );
  }
  if (limit !== null) {
    await db.run(
      'INSERT INTO chat_settings (chat_id, key, value, updated_at) VALUES (?, ?, ?, ?)',
      [CHAT_ID, 'vote_skip_limit', String(limit), now],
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
    getChatMember: async ({ user_id }) => ({ status: user_id === ADMIN ? 'administrator' : 'member' }),
  };
}

async function press(db, api, data, from = ANNA) {
  return handleCallbackQuery({
    id: `q-${data}-${from}`,
    from: { id: from, first_name: 'Ann' },
    data,
    message: { message_id: 5, chat: { id: CHAT_ID, type: 'supergroup', title: 'Home' } },
  }, { api, db });
}

const toast = (sink) => sink.filter((item) => item.kind === 'answer').at(-1);
const lastSend = (sink) => sink.filter((item) => item.kind === 'send').at(-1);
const queueIds = async (db) => (await db.all('SELECT track_id FROM queues WHERE chat_id = ? ORDER BY position ASC', [CHAT_ID]))
  .map((row) => row.track_id);

test('VSkip with nothing playing alerts admin_nothing_playing and enqueues nothing', async () => {
  const db = await makeDb({ tracks: 0 });
  const sink = [];
  const api = makeApi(sink);

  const res = await press(db, api, `VSkip|${CHAT_ID}`);
  assert.equal(res.ok, false);
  assert.equal(res.state, 'nothing_playing');
  assert.equal(toast(sink).text, 'Nothing playing.');
  assert.equal(toast(sink).show_alert, true);
  assert.equal(sink.filter((item) => item.kind === 'send').length, 0);
});

test('VSkip records one vote per presser and toasts the tally', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);

  const first = await press(db, api, `VSkip|${CHAT_ID}`, ANNA);
  assert.equal(first.state, 'recorded');
  assert.equal(first.votes, 1);
  assert.equal(first.required, 3);
  assert.equal(toast(sink).text, 'Vote-skip: 1/3');

  const repeat = await press(db, api, `VSkip|${CHAT_ID}`, ANNA);
  assert.equal(repeat.state, 'recorded');
  assert.equal(repeat.votes, 1, 'a second press by the same user changes nothing');
  assert.equal(toast(sink).text, 'Vote-skip: 1/3');

  const second = await press(db, api, `VSkip|${CHAT_ID}`, BEN);
  assert.equal(second.votes, 2);
  assert.equal(toast(sink).text, 'Vote-skip: 2/3');

  const stored = await db.get('SELECT value FROM chat_settings WHERE chat_id = ? AND key = ?', [CHAT_ID, 'voteskip:v0']);
  assert.equal(stored.value, `${ANNA},${BEN}`, 'votes follow the current track');
  assert.deepEqual(await queueIds(db), ['v0', 'v1', 'v2'], 'nothing advances below the quorum');
});

test('VSkip at quorum advances the queue and posts the successor card', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);

  await press(db, api, `VSkip|${CHAT_ID}`, ANNA);
  await press(db, api, `VSkip|${CHAT_ID}`, BEN);
  const passed = await press(db, api, `VSkip|${CHAT_ID}`, CARA);

  assert.equal(passed.state, 'passed');
  assert.equal(passed.ok, true);
  assert.equal(toast(sink).text, '✅ Vote-skip passed!');
  assert.deepEqual(await queueIds(db), ['v1', 'v2']);

  const card = lastSend(sink);
  assert.match(card.text, /Track 1/, 'the successor is announced');
  assert.ok(card.reply_markup.inline_keyboard.length > 0, 'with the transport keyboard');

  const job = await db.get('SELECT type FROM jobs WHERE job_id = ?', [passed.job_id]);
  assert.equal(job.type, 'runtime.skip');

  const cleared = await db.get('SELECT value FROM chat_settings WHERE chat_id = ? AND key = ?', [CHAT_ID, 'voteskip:v0']);
  assert.equal(cleared.value, '', 'the tally is burned once it passes');
});

test('a quorum on the last track ends playback', async () => {
  const db = await makeDb({ tracks: 1 });
  const sink = [];
  const api = makeApi(sink);

  await press(db, api, `VSkip|${CHAT_ID}`, ANNA);
  await press(db, api, `VSkip|${CHAT_ID}`, BEN);
  const ended = await press(db, api, `VSkip|${CHAT_ID}`, CARA);

  assert.equal(ended.state, 'passed_ended');
  assert.equal(toast(sink).text, '✅ Vote-skip passed!');
  assert.deepEqual(await queueIds(db), []);
  assert.equal(sink.filter((item) => item.kind === 'send').length, 0, 'no card for an empty queue');

  const job = await db.get('SELECT type FROM jobs WHERE job_id = ?', [ended.job_id]);
  assert.equal(job.type, 'runtime.stop');
  const session = await db.get('SELECT status, current_track_json FROM playback_sessions WHERE chat_id = ?', [CHAT_ID]);
  assert.equal(session.status, 'idle');
  assert.equal(session.current_track_json, null);
});

test('vote_skip_limit changes the quorum', async () => {
  const db = await makeDb({ limit: 1 });
  const sink = [];
  const api = makeApi(sink);

  const single = await press(db, api, `VSkip|${CHAT_ID}`, ANNA);
  assert.equal(single.state, 'passed');
  assert.equal(single.required, 1);
  assert.deepEqual(await queueIds(db), ['v1', 'v2']);
});

test('the embedded chat id cannot redirect the vote', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);

  const res = await press(db, api, 'VSkip|-1005550001', ANNA);
  assert.equal(res.state, 'recorded');
  const stored = await db.get('SELECT chat_id FROM chat_settings WHERE key = ?', ['voteskip:v0']);
  assert.equal(Number(stored.chat_id), CHAT_ID, 'the panel chat collects the vote');
});
