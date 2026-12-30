import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';

import handleMessage from '../tgcloud/handlers/message.js';
import { applySchema, createSqliteAdapter } from '../tgcloud/lib/db.js';

const OWNER = 1;
const MEMBER = 9;
const CHAT_ID = -1003330001111;

function makeApi(sink) {
  return {
    sendMessage: async (params) => {
      sink.push({ method: 'sendMessage', params });
      return { message_id: 300 + sink.length };
    },
    getMe: async () => ({ id: 999, username: 'ChisaBot', first_name: 'Chisa' }),
    getChat: async ({ chat_id }) => ({ id: chat_id, title: 'Test Group' }),
    getChatMember: async ({ user_id }) => ({ status: user_id === OWNER ? 'creator' : 'member' }),
    getChatAdministrators: async () => [
      { status: 'creator', user: { id: OWNER, first_name: 'Owner', is_bot: false } },
    ],
    answerCallbackQuery: async () => true,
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

let seq = 900;

async function run(db, api, text, from = OWNER) {
  seq += 1;
  return handleMessage({
    chat: { id: CHAT_ID, type: 'supergroup', title: 'Test Group' },
    from: { id: from, first_name: 'Tester', username: 'tester' },
    message_id: seq,
    date: Math.floor(Date.now() / 1000),
    text,
  }, { api, db, botUsername: 'ChisaBot' });
}

function lastText(sink) {
  return sink.filter((c) => c.method === 'sendMessage').pop()?.params?.text ?? '';
}

test('/autoend is a global toggle that also tells the runtime', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);

  const status = await run(db, api, '/autoend');
  assert.equal(status.state, 'status');
  assert.equal(status.enabled, false);
  assert.match(lastText(sink), /<b>AUTOEND<\/b>: <b>OFF<\/b>/);
  assert.match(lastText(sink), /Usage: <code>\/autoend on\|off<\/code>/);

  const on = await run(db, api, '/autoend on');
  assert.equal(on.enabled, true);
  assert.equal(on.state, 'set');
  assert.ok(on.job_id, 'the voice runtime is notified immediately');
  const job = await db.get('SELECT type, payload_json FROM jobs WHERE job_id = ?', [on.job_id]);
  assert.equal(job.type, 'runtime.autoend');
  assert.equal(JSON.parse(job.payload_json).enabled, true);
  assert.match(lastText(sink), /<b>AUTOEND<\/b>: <b>ON<\/b>/);
  assert.match(lastText(sink), /assistant is left in the VC/);

  const global = await db.get("SELECT value FROM chat_settings WHERE chat_id = 0 AND key = 'autoend'");
  assert.equal(global.value, '1');
  assert.ok(
    (await db.get("SELECT value FROM chat_settings WHERE chat_id = ? AND key = 'autoend'", [CHAT_ID])) == null,
    'the toggle is global, not per-chat',
  );

  const off = await run(db, api, '/autoend off');
  assert.equal(off.enabled, false);

  const bad = await run(db, api, '/autoend maybe');
  assert.equal(bad.error, 'usage');
  assert.match(lastText(sink), /Usage: <code>\/autoend on\|off<\/code>/);
});

test('/videomode is owner-only, global, and defaults to enabled', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);

  const status = await run(db, api, '/videomode');
  assert.equal(status.state, 'status');
  assert.equal(status.enabled, true, 'upstream defaults videomode to on');
  assert.match(lastText(sink), /Video mode is <b>ENABLED<\/b>/);

  const off = await run(db, api, '/videomode off');
  assert.equal(off.state, 'disabled');
  assert.match(lastText(sink), /Video mode <b>disabled<\/b>/);
  assert.equal(
    (await db.get("SELECT value FROM chat_settings WHERE chat_id = 0 AND key = 'videomode'")).value,
    'false',
  );

  const offStatus = await run(db, api, '/videomode');
  assert.equal(offStatus.enabled, false);
  assert.match(lastText(sink), /Video mode is <b>DISABLED<\/b>/);

  const on = await run(db, api, '/videomode enable');
  assert.equal(on.state, 'enabled');

  const usage = await run(db, api, '/videomode loud');
  assert.equal(usage.error, 'usage');
  assert.match(lastText(sink), /Usage: <code>\/videomode on\|off<\/code>/);

  const denied = await run(db, api, '/videomode off', MEMBER);
  assert.equal(denied.action, 'sudo_only');
  assert.match(lastText(sink), /sudo\/owner only/);
});

test('/set_video_limit stores global minutes with the upstream states', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);

  const status = await run(db, api, '/set_video_limit');
  assert.equal(status.state, 'status');
  assert.equal(status.minutes, 0);
  assert.match(lastText(sink), /Video duration limit: <b>off<\/b>/);

  const set = await run(db, api, '/set_video_limit 15');
  assert.equal(set.state, 'set');
  assert.equal(set.minutes, 15);
  assert.match(lastText(sink), /limit set to <b>15 minutes<\/b>/);
  assert.equal(
    (await db.get("SELECT value FROM chat_settings WHERE chat_id = 0 AND key = 'video_limit_min'")).value,
    '15',
  );

  const after = await run(db, api, '/set_video_limit');
  assert.equal(after.minutes, 15);
  assert.match(lastText(sink), /<b>15 min<\/b>/);

  const disabled = await run(db, api, '/set_video_limit disable');
  assert.equal(disabled.state, 'disabled');
  assert.match(lastText(sink), /limit <b>disabled<\/b>/);
  assert.equal(
    (await db.get("SELECT value FROM chat_settings WHERE chat_id = 0 AND key = 'video_limit_min'")).value,
    '0',
  );

  for (const bad of ['-5', 'abc', '2h']) {
    const usage = await run(db, api, `/set_video_limit ${bad}`);
    assert.equal(usage.error, 'usage', `${bad} is not a duration limit`);
    assert.match(lastText(sink), /Usage: <code>\/set_video_limit &lt;minutes\|disable&gt;<\/code>/);
  }

  const denied = await run(db, api, '/set_video_limit 5', MEMBER);
  assert.equal(denied.action, 'sudo_only');
});

test('antiflood and toggle usage errors keep their exact upstream literals', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);

  const flood = await run(db, api, '/setflood 1');
  assert.match(lastText(sink), /🌊 Usage: \/setflood &lt;2–100\/off\/no&gt;/);

  const mode = await run(db, api, '/floodmode tban 30s');
  assert.match(lastText(sink), /\/floodmode ban\|mute\|kick\|delete OR tban\|tmute &lt;1m–365d&gt;/);

  const dwarn = await run(db, api, '/dwarn');
  assert.match(
    lastText(sink),
    /ℹ️ Usage: <code>\/dwarn &lt;user\|@username\|reply&gt; \[reason\]<\/code>/,
  );

  const toggle = await run(db, api, '/welcome maybe');
  assert.match(lastText(sink), /ℹ️ Usage: <code>\/welcome &lt;on\|off&gt;<\/code>/);
});
