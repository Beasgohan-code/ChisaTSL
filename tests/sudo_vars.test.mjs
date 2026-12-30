import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';

import handleMessage from '../tgcloud/handlers/message.js';
import { applySchema, createSqliteAdapter } from '../tgcloud/lib/db.js';
import { isSecretVarName, validVarName } from '../tgcloud/lib/cmd_sudo.js';
import { configWithDefault, mediaSource } from '../tgcloud/lib/config.js';

const OWNER = 1;
const MEMBER = 5;
const CHAT_ID = -1009990001111;

function makeApi(sink) {
  return {
    sendMessage: async (params) => {
      sink.push({ method: 'sendMessage', params });
      return { message_id: 400 + sink.length };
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

let seq = 700;

/** The reply text the user actually receives (handlers may stay silent and
 *  leave rendering to `lib/replies.js`). */
function lastText(sink) {
  const sent = sink.filter((c) => c.method === 'sendMessage').pop();
  return sent?.params?.text ?? '';
}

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

test('var names are validated and secret-looking names are refused', async () => {
  assert.equal(validVarName('START_IMG_URL'), true);
  assert.equal(validVarName('a'.repeat(64)), true);
  assert.equal(validVarName('a'.repeat(65)), false);
  assert.equal(validVarName('bad name'), false);
  assert.equal(validVarName('bad/name'), false);
  assert.equal(validVarName(''), false);

  for (const name of ['BOT_TOKEN', 'api_key', 'MY_SECRET', 'STRING_SESSION', 'MONGO_URI', 'API_HASH', 'cookie']) {
    assert.equal(isSecretVarName(name), true, `${name} must be treated as secret`);
  }
  assert.equal(isSecretVarName('START_IMG_URL'), false);

  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);

  const secret = await run(db, api, '/set_var BOT_TOKEN 123:abc');
  assert.equal(secret.error, 'secret_var');
  assert.match(lastText(sink), /Secret-type vars/);
  assert.ok(!await db.get('SELECT value FROM sudo_vars WHERE key = ?', ['BOT_TOKEN']), 'nothing is stored');

  const secretRead = await run(db, api, '/get_var api_key');
  assert.equal(secretRead.error, 'secret_var');

  const badName = await run(db, api, '/set_var bad/name x');
  assert.equal(badName.error, 'usage');
  assert.match(lastText(sink), /Usage: <code>\/set_var &lt;VAR_NAME&gt; &lt;value&gt;<\/code>/);

  const noArgs = await run(db, api, '/get_var');
  assert.equal(noArgs.error, 'usage');
  assert.match(lastText(sink), /Usage: <code>\/get_var &lt;VAR_NAME&gt;<\/code>/);

  const emptyValue = await run(db, api, '/set_var START_IMG_URL');
  assert.equal(emptyValue.error, 'usage');
});

test('set/get/del round-trip upper-cases the name and feeds the config layer', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);

  const set = await run(db, api, '/set_var start_img_url https://cdn.example/one.jpg');
  assert.equal(set.ok, true);
  assert.equal(set.name, 'START_IMG_URL');
  assert.match(lastText(sink), /<code>START_IMG_URL<\/code> has been set/);

  const row = await db.get('SELECT value FROM sudo_vars WHERE key = ?', ['START_IMG_URL']);
  assert.equal(row.value, 'https://cdn.example/one.jpg');
  assert.ok(!await db.get('SELECT value FROM sudo_vars WHERE key = ?', ['start_img_url']), 'names are normalized');

  const got = await run(db, api, '/get_var START_IMG_URL');
  assert.equal(got.value, 'https://cdn.example/one.jpg');
  assert.match(lastText(sink), /<code>START_IMG_URL<\/code> = <code>https:\/\/cdn\.example\/one\.jpg<\/code>/);

  // The lower-case form resolves to the same row.
  const lower = await run(db, api, '/get_var start_img_url');
  assert.equal(lower.value, 'https://cdn.example/one.jpg');

  // `/set_var` is real config now: the media layer picks it up.
  assert.equal(await configWithDefault(db, 'START_IMG_URL'), 'https://cdn.example/one.jpg');
  assert.equal(await mediaSource(db, 'start_img'), 'https://cdn.example/one.jpg');

  const notSet = await run(db, api, '/get_var NEVER_SET_VAR');
  assert.equal(notSet.state, 'not_set');
  assert.match(lastText(sink), /is not set/);

  const del = await run(db, api, '/del_var START_IMG_URL');
  assert.equal(del.deleted, true);
  assert.match(lastText(sink), /has been deleted/);
  assert.ok(!await db.get('SELECT value FROM sudo_vars WHERE key = ?', ['START_IMG_URL']));

  const delAgain = await run(db, api, '/del_var START_IMG_URL');
  assert.equal(delAgain.deleted, false);
  assert.match(lastText(sink), /was not set/);
});

test('var commands stay owner-only', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);
  const res = await run(db, api, '/set_var START_IMG_URL https://evil.example/x.jpg', MEMBER);
  assert.equal(res.action, 'sudo_only');
  assert.ok(!await db.get('SELECT value FROM sudo_vars WHERE key = ?', ['START_IMG_URL']));
});
