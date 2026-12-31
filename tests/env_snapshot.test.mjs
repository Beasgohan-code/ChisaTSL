import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';

import handleMessage from '../tgcloud/handlers/message.js';
import { applySchema, createSqliteAdapter } from '../tgcloud/lib/db.js';
import {
  CONFIG_DEFAULTS,
  ENV_SNAPSHOT_KEYS,
  ENV_VALUE_MAX,
  clipEnvValue,
  envEntry,
  envSnapshot,
} from '../tgcloud/lib/config.js';
import { handleEnv } from '../tgcloud/lib/cmd_sudo.js';
import { COMMAND_ALIASES, SUDO_ONLY_COMMANDS } from '../tgcloud/lib/commands.js';
import { handlerFor } from '../tgcloud/lib/dispatch.js';

const CHAT_ID = -1007009101;
const OWNER = 1;
const SUDOER = 2;
const MEMBER = 9;

function makeApi(sink) {
  return {
    sendMessage: async (params) => {
      sink.push({ ...params, kind: 'send' });
      return { message_id: 400 + sink.length };
    },
    getMe: async () => ({ id: 999, username: 'ChisaBot' }),
    getChatMember: async ({ user_id }) => ({ status: user_id === OWNER ? 'creator' : 'member' }),
    getChatAdministrators: async () => [],
  };
}

async function makeDb() {
  const db = createSqliteAdapter(new DatabaseSync(':memory:'));
  await applySchema(db);
  const now = Date.now();
  await db.run(
    'INSERT INTO chats (chat_id, title, username, lang, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
    [CHAT_ID, 'Home', 'home', 'en', now, now],
  );
  await db.run('INSERT INTO sudo_users (user_id, added_by, created_at) VALUES (?, ?, ?)', [OWNER, OWNER, now]);
  await db.run('INSERT INTO sudo_users (user_id, added_by, created_at) VALUES (?, ?, ?)', [SUDOER, OWNER, now]);
  return db;
}

let seq = 2600;

async function run(db, api, text, from = SUDOER) {
  seq += 1;
  return handleMessage({
    chat: { id: CHAT_ID, type: 'supergroup', title: 'Home' },
    from: { id: from, first_name: 'Tester', username: 'tester' },
    message_id: seq,
    date: Math.floor(Date.now() / 1000),
    text,
  }, { api, db, botUsername: 'ChisaBot' });
}

test('/env is a sudo command backed by a handler', async () => {
  assert.equal(COMMAND_ALIASES.env, 'env');
  assert.equal(COMMAND_ALIASES.envs, 'env');
  assert.ok(SUDO_ONLY_COMMANDS.has('env'), '/env must stay owner/sudo only');
  assert.equal(typeof handlerFor('env'), 'function');
});

test('values resolve chat → env → default → unset', async () => {
  const db = await makeDb();

  // default: nothing configured anywhere
  const base = await envEntry(db, 'START_IMG_URL');
  assert.equal(base.source, 'default');
  assert.equal(base.value, CONFIG_DEFAULTS.START_IMG_URL);

  // deploy-time environment wins over the default
  process.env.HELP_IMG_URL = 'https://cdn.example/help.jpg';
  try {
    const fromEnv = await envEntry(db, 'HELP_IMG_URL');
    assert.equal(fromEnv.source, 'env');
    assert.equal(fromEnv.value, 'https://cdn.example/help.jpg');
  } finally {
    delete process.env.HELP_IMG_URL;
  }

  // a `/set_var` row wins over both, and the lookup is case-forgiving
  await db.run(
    'INSERT INTO sudo_vars (key, value, updated_at) VALUES (?, ?, ?)',
    ['START_IMG_URL', 'https://cdn.example/start.jpg', Date.now()],
  );
  const fromChat = await envEntry(db, 'start_img_url');
  assert.equal(fromChat.key, 'START_IMG_URL');
  assert.equal(fromChat.source, 'chat');
  assert.equal(fromChat.value, 'https://cdn.example/start.jpg');
});

test('keys without a default report unset instead of inventing one', async () => {
  const db = await makeDb();
  const entry = await envEntry(db, 'ERROR_LOG_CHANNEL');
  assert.equal(entry.source, 'unset');
  assert.equal(entry.value, null);

  const snapshot = await envSnapshot(db);
  assert.equal(snapshot.length, ENV_SNAPSHOT_KEYS.length);
  assert.ok(snapshot.every((item) => item.key === item.key.toUpperCase()));
  // Every reported key actually resolves to something meaningful.
  assert.ok(snapshot.every((item) => ['chat', 'env', 'default', 'unset'].includes(item.source)));
});

test('long values clip at the documented width', async () => {
  assert.equal(clipEnvValue(null), null);
  assert.equal(clipEnvValue('short'), 'short');
  const long = 'x'.repeat(ENV_VALUE_MAX + 20);
  const clipped = clipEnvValue(long);
  assert.equal(clipped.length, ENV_VALUE_MAX);
  assert.ok(clipped.endsWith('…'));
});

test('/env prints the winning source and escapes the value', async () => {
  const db = await makeDb();
  await db.run(
    'INSERT INTO sudo_vars (key, value, updated_at) VALUES (?, ?, ?)',
    ['SUPPORT_GROUP', 'https://t.me/<b>evil</b>', Date.now()],
  );
  const res = await handleEnv({
    db, canonical: 'env', args: '', chatId: CHAT_ID, userId: SUDOER, api: makeApi([]),
  });

  assert.equal(res.ok, true);
  assert.equal(res.action, 'env');
  assert.equal(res.total, ENV_SNAPSHOT_KEYS.length);
  assert.ok(res.set >= 1);
  assert.match(res.text, /Effective configuration/);
  assert.match(res.text, /<code>SUPPORT_GROUP<\/code> · <i>chat<\/i>/);
  assert.ok(res.text.includes('&lt;b&gt;evil&lt;/b&gt;'), 'HTML in a value must be escaped');
  assert.ok(!res.text.includes('<b>evil</b>'));
  assert.match(res.text, new RegExp(`${ENV_VALUE_MAX} characters`), 'the clip width is disclosed');
});

test('/env never echoes secrets that are not on the allowlist', async () => {
  const db = await makeDb();
  process.env.SUPABASE_SERVICE_KEY = 'sbp_deadbeef';
  process.env.RUNTIME_SHARED_SECRET = 'shhh';
  try {
    const texts = [];
    const sink = makeApi(texts);
    await run(db, sink, '/env');
    const text = texts.at(-1)?.text ?? '';

    assert.ok(text.includes('START_IMG_URL'));
    assert.ok(!text.includes('sbp_deadbeef'), 'a platform secret must never be printed');
    assert.ok(!text.includes('shhh'));
    assert.ok(!text.includes('SUPABASE_SERVICE_KEY'));
    assert.ok(!text.includes('RUNTIME_SHARED_SECRET'));
    assert.ok(!ENV_SNAPSHOT_KEYS.includes('SUPABASE_SERVICE_KEY'));
    assert.ok(ENV_SNAPSHOT_KEYS.every((key) => !/TOKEN|KEY|SECRET|SESSION/.test(key)),
      'the allowlist itself must not contain a secret-looking name');
  } finally {
    delete process.env.SUPABASE_SERVICE_KEY;
    delete process.env.RUNTIME_SHARED_SECRET;
  }
});

test('a plain member cannot run /env', async () => {
  const db = await makeDb();
  const sink = [];
  const res = await run(db, makeApi(sink), '/env', MEMBER);
  assert.notEqual(res.action, 'env');
  assert.equal(sink.length, 1);
  assert.match(sink[0].text, /sudo|owner/i);
  assert.ok(!sink[0].text.includes('START_IMG_URL'));
});
