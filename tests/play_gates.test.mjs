import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';

import handleMessage from '../tgcloud/handlers/message.js';
import { applySchema, createSqliteAdapter } from '../tgcloud/lib/db.js';
import { mediaModeFor } from '../tgcloud/lib/cmd_music.js';

const CHAT_ID = -1007006001;
const ADMIN = 1;
const MEMBER = 5;

function makeApi(sink) {
  return {
    sendMessage: async (params) => {
      sink.push(params);
      return { message_id: 700 + sink.length };
    },
    editMessageText: async () => true,
    getMe: async () => ({ id: 999, username: 'ChisaBot', first_name: 'Chisa' }),
    getChatMember: async ({ user_id }) => ({ status: user_id === ADMIN ? 'administrator' : 'member' }),
    getChatAdministrators: async () => [],
    answerCallbackQuery: async () => true,
  };
}

async function makeDb(settings = {}) {
  const db = createSqliteAdapter(new DatabaseSync(':memory:'));
  await applySchema(db);
  const now = Date.now();
  await db.run(
    'INSERT INTO chats (chat_id, title, username, lang, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
    [CHAT_ID, 'Home', 'home', 'en', now, now],
  );
  for (const [key, value] of Object.entries(settings)) {
    await db.run(
      'INSERT INTO chat_settings (chat_id, key, value, updated_at) VALUES (?, ?, ?, ?)',
      [CHAT_ID, key, String(value), now],
    );
  }
  return db;
}

let seq = 1400;

async function run(db, api, text, from = MEMBER) {
  seq += 1;
  return handleMessage({
    chat: { id: CHAT_ID, type: 'supergroup', title: 'Home' },
    from: { id: from, first_name: 'Tester', username: 'tester' },
    message_id: seq,
    date: Math.floor(Date.now() / 1000),
    text,
  }, { api, db, botUsername: 'ChisaBot' });
}

const lastText = (sink) => sink.at(-1)?.text ?? '';

test('media mode still detects the channel video forms', async () => {
  assert.equal(mediaModeFor('play', 'play'), 'audio');
  assert.equal(mediaModeFor('play', 'vplay'), 'video');
  assert.equal(mediaModeFor('cplay', 'cvplay'), 'video', 'cvplay is the channel video variant');
  assert.equal(mediaModeFor('cplayforce', 'cvplayforce'), 'video');
  assert.equal(mediaModeFor('cplay', 'cplay'), 'audio');
  assert.equal(mediaModeFor('playforce', 'vplayforce'), 'video');
});

test('/play is open to members while playtype_everyone is on', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);

  const res = await run(db, api, '/play faded');
  assert.equal(res.ok, true);
  assert.equal(res.action, 'queued_play');
  assert.equal(res.media_mode, 'audio');
  assert.ok(res.job_id, 'the runtime job is queued');
  assert.equal(lastText(sink), '**sᴇᴀʀᴄʜɪɴɢ ʙᴀʙʏ ᴘʟᴇᴀsᴇ ᴡᴀɪᴛ 💕**');
});

test('playtype_everyone=0 refuses members and keeps admins working', async () => {
  const db = await makeDb({ playtype_everyone: '0' });
  const sink = [];
  const api = makeApi(sink);

  const refused = await run(db, api, '/play faded');
  assert.equal(refused.ok, false);
  assert.equal(refused.state, 'admins_only');
  assert.equal(
    lastText(sink),
    '🚫 Play is set to <b>Admins only</b> in this chat (see /playmode).',
  );
  assert.equal(await db.get('SELECT job_id FROM jobs LIMIT 1'), null, 'nothing reaches the runtime');

  const allowed = await run(db, api, '/play faded', ADMIN);
  assert.equal(allowed.ok, true);
  assert.ok(allowed.job_id);
});

test('an authorized user counts as playback control for playtype', async () => {
  const db = await makeDb({ playtype_everyone: '0', [`auth_user:${MEMBER}`]: '1' });
  const sink = [];
  const api = makeApi(sink);

  const res = await run(db, api, '/play faded');
  assert.equal(res.ok, true);
  assert.ok(res.job_id);
});

test('force play stays admin/auth only', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);

  const refused = await run(db, api, '/playforce faded');
  assert.equal(refused.ok, false);
  assert.equal(refused.state, 'force_admin_only');
  assert.equal(lastText(sink), '🚫 Only admins / auth users can force-play.');
  assert.equal(await db.get('SELECT job_id FROM jobs LIMIT 1'), null);

  const allowed = await run(db, api, '/playforce faded', ADMIN);
  assert.equal(allowed.ok, true);
  assert.equal(allowed.force, true);
});

test('video play honours the global and per-chat videomode switch', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);
  const now = Date.now();
  await db.run(
    'INSERT INTO chat_settings (chat_id, key, value, updated_at) VALUES (0, ?, ?, ?)',
    ['videomode', 'false', now],
  );

  const globalOff = await run(db, api, '/vplay faded', ADMIN);
  assert.equal(globalOff.ok, false);
  assert.equal(globalOff.state, 'videomode_disabled');
  assert.match(lastText(sink), /Video mode is disabled/);
  assert.equal(await db.get('SELECT job_id FROM jobs LIMIT 1'), null, 'refused before the job');

  const audio = await run(db, api, '/play faded', ADMIN);
  assert.equal(audio.ok, true, 'audio play is unaffected');
});

test('a per-chat videomode=off blocks video but not audio', async () => {
  const db = await makeDb({ videomode: 'false' });
  const sink = [];
  const api = makeApi(sink);

  const video = await run(db, api, '/vplay faded', ADMIN);
  assert.equal(video.state, 'videomode_disabled');

  const audio = await run(db, api, '/play faded', ADMIN);
  assert.equal(audio.ok, true);
  assert.equal(audio.media_mode, 'audio');
});

test('/cvplay keeps the video mode through the channel variant', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);

  const res = await run(db, api, '/cvplay faded', ADMIN);
  assert.equal(res.ok, true);
  assert.equal(res.media_mode, 'video');
  const job = JSON.parse((await db.get('SELECT payload_json FROM jobs WHERE job_id = ?', [res.job_id])).payload_json);
  assert.equal(job.media_mode, 'video');
});
