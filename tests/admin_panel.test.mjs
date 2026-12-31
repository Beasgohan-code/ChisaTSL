import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';

import handleCallbackQuery from '../tgcloud/handlers/callback_query.js';
import { applySchema, createSqliteAdapter } from '../tgcloud/lib/db.js';

const CHAT_ID = -1003210001;
const OTHER_CHAT = -1009876543;
const ADMIN = 11;
const MEMBER = 22;

async function makeDb() {
  const db = createSqliteAdapter(new DatabaseSync(':memory:'));
  await applySchema(db);
  const now = Date.now();
  await db.run(
    'INSERT INTO chats (chat_id, title, username, lang, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
    [CHAT_ID, 'Home', 'home', 'en', now, now],
  );
  await db.run(
    `INSERT INTO playback_sessions (chat_id, status, current_track_json, position_sec, duration_sec, volume, updated_at)
     VALUES (?, 'playing', ?, 100, 240, 100, ?)`,
    [CHAT_ID, JSON.stringify({ title: 'Kesariya' }), now],
  );
  for (const position of [0, 1, 2]) {
    await db.run(
      `INSERT INTO queues (chat_id, position, track_id, title, source, requested_by, created_at, media_mode)
       VALUES (?, ?, ?, ?, 'youtube', ?, ?, 'audio')`,
      [CHAT_ID, position, `v${position}`, `Track ${position}`, ADMIN, now],
    );
  }
  return db;
}

function makeApi(sink, status = 'administrator') {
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
    getChatMember: async ({ user_id }) => ({
      status: user_id === ADMIN ? 'administrator' : status,
    }),
  };
}

async function press(db, api, data, from = ADMIN) {
  return handleCallbackQuery({
    id: `q-${data}`,
    from: { id: from, first_name: 'Ann' },
    data,
    message: { message_id: 5, chat: { id: CHAT_ID, type: 'supergroup', title: 'Home' } },
  }, { api, db });
}

const toast = (sink) => sink.filter((item) => item.kind === 'answer').at(-1);

test('panel transport buttons answer the upstream alerts', async () => {
  const cases = [
    ['Pp', '⏸ Paused by Ann'],
    ['Pause', '⏸ Paused'],
    ['Resume', '▶️ Resumed'],
    ['Replay', '🔁 Replaying track'],
    ['Skip', '⏭ Skipped'],
    ['Stop', '⏹ Stopped & cleared queue'],
    ['Mute', '🔇 Muted'],
    ['Unmute', '🔊 Unmuted'],
    ['Shuffle', '🔀 Shuffled 3 tracks'],
  ];
  for (const [action, text] of cases) {
    const db = await makeDb();
    const sink = [];
    const api = makeApi(sink);
    const result = await press(db, api, `ADMIN ${action}|${CHAT_ID}`);
    assert.equal(result.admin_action, action);
    assert.equal(toast(sink).text, text, `${action} alert`);
  }
});

test('Pp toggles pause state and Replay needs a current track', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);

  await press(db, api, `ADMIN Pp|${CHAT_ID}`);
  let session = await db.get('SELECT status FROM playback_sessions WHERE chat_id = ?', [CHAT_ID]);
  assert.equal(session.status, 'paused');
  await press(db, api, `ADMIN Pp|${CHAT_ID}`);
  assert.equal(toast(sink).text, '▶️ Resumed by Ann');
  session = await db.get('SELECT status FROM playback_sessions WHERE chat_id = ?', [CHAT_ID]);
  assert.equal(session.status, 'playing');

  await db.run('UPDATE playback_sessions SET current_track_json = NULL WHERE chat_id = ?', [CHAT_ID]);
  const replay = await press(db, api, `ADMIN Replay|${CHAT_ID}`);
  assert.equal(replay.state, 'nothing_to_replay');
  assert.equal(toast(sink).text, 'Nothing to replay');
});

test('Stop clears the queue and the session track', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);

  await press(db, api, `ADMIN Stop|${CHAT_ID}`);
  const rows = await db.all('SELECT * FROM queues WHERE chat_id = ?', [CHAT_ID]);
  assert.deepEqual(rows, []);
  const session = await db.get('SELECT status, current_track_json, position_sec FROM playback_sessions WHERE chat_id = ?', [CHAT_ID]);
  assert.equal(session.status, 'idle');
  assert.equal(session.current_track_json, null);
  assert.equal(Number(session.position_sec), 0);
});

test('Loop cycles Off → Queue → Single(1) → Off', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);

  const seen = [];
  for (let i = 0; i < 4; i += 1) {
    await press(db, api, `ADMIN Loop|${CHAT_ID}`);
    seen.push(toast(sink).text);
  }
  assert.deepEqual(seen, ['🔁 Loop: Queue', '🔁 Loop: Single(1)', '🔁 Loop: Off', '🔁 Loop: Queue']);
});

test('seek buttons answer with the new position and posts a runtime job', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);

  // Every press now moves the stored position, so each answer builds on the
  // previous one: 100 → 90 → 100 → 130 seconds.
  await press(db, api, `ADMIN 1|${CHAT_ID}`);
  assert.equal(toast(sink).text, '⏪ -10s (01:30)');
  await press(db, api, `ADMIN 2|${CHAT_ID}`);
  assert.equal(toast(sink).text, '⏩ +10s (01:40)');
  await press(db, api, `ADMIN 4|${CHAT_ID}`);
  assert.equal(toast(sink).text, '⏩ +30s (02:10)');

  const session = await db.get('SELECT position_sec FROM playback_sessions WHERE chat_id = ?', [CHAT_ID]);
  assert.equal(Number(session.position_sec), 130, 'the seek is persisted, not just toasted');

  const jobs = await db.all('SELECT type, payload_json FROM jobs');
  assert.equal(jobs.length, 3);
  assert.ok(jobs.every((job) => job.type.startsWith('runtime.')));
});

test('the embedded chat id is never trusted', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);

  const result = await press(db, api, `ADMIN Skip|${OTHER_CHAT}`);
  assert.equal(result.chat_id, CHAT_ID);
  const job = await db.get('SELECT payload_json FROM jobs ORDER BY rowid DESC LIMIT 1');
  assert.match(String(job.payload_json), new RegExp(`"target_chat_id":${CHAT_ID}`));
});

test('transport buttons are playback-control only', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink, 'member');

  const denied = await press(db, api, `ADMIN Skip|${CHAT_ID}`, MEMBER);
  assert.equal(denied.error, 'admin_only');
  assert.equal(toast(sink).text, '🚫 Admins / auth users only');
  assert.equal(toast(sink).show_alert, true);
  assert.deepEqual(await db.all('SELECT * FROM jobs'), []);

  // An `auth_user` entry is enough.
  await db.run(
    'INSERT INTO chat_settings (chat_id, key, value, updated_at) VALUES (?, ?, ?, ?)',
    [CHAT_ID, `auth_user:${MEMBER}`, '1', Date.now()],
  );
  const allowed = await press(db, api, `ADMIN Skip|${CHAT_ID}`, MEMBER);
  assert.equal(allowed.admin_action, 'Skip');
});

test('an unknown transport action is refused', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);

  const result = await press(db, api, `ADMIN Warp|${CHAT_ID}`);
  assert.equal(result.error, 'unknown_action');
  assert.deepEqual(await db.all('SELECT * FROM jobs'), []);
});
