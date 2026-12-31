import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';

import handleMessage from '../tgcloud/handlers/message.js';
import { applySchema, createSqliteAdapter } from '../tgcloud/lib/db.js';
import { COMMAND_PREFIXES, parseCommand } from '../tgcloud/lib/commands.js';

const CHAT_ID = -1007008001;
const ADMIN = 1;

function makeApi(sink) {
  return {
    sendMessage: async (params) => {
      sink.push(params);
      return { message_id: 800 + sink.length };
    },
    editMessageText: async () => true,
    getMe: async () => ({ id: 999, username: 'ChisaBot' }),
    getChatMember: async ({ user_id }) => ({ status: user_id === ADMIN ? 'administrator' : 'member' }),
    getChatAdministrators: async () => [],
    answerCallbackQuery: async () => true,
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
  return db;
}

let seq = 1600;

async function run(db, api, text, from = ADMIN) {
  seq += 1;
  return handleMessage({
    chat: { id: CHAT_ID, type: 'supergroup', title: 'Home' },
    from: { id: from, first_name: 'Tester', username: 'tester' },
    message_id: seq,
    date: Math.floor(Date.now() / 1000),
    text,
  }, { api, db, botUsername: 'ChisaBot' });
}

test('every upstream prefix starts a command', async () => {
  assert.deepEqual([...COMMAND_PREFIXES].sort(), ['!', '#', '%', ',', '.', '/', '@'].sort());

  for (const prefix of ['!', '%', ',', '#', '@']) {
    assert.equal(parseCommand(`${prefix}skip 2`)?.canonical, 'skip', `${prefix}skip`);
    assert.equal(parseCommand(`${prefix}play faded`)?.args, 'faded', `${prefix}play args`);
  }
  assert.equal(parseCommand('/skip 2')?.canonical, 'skip');
});

test('the dot prefix keeps its documented allowlist', async () => {
  assert.equal(parseCommand('.play song'), null);
  assert.equal(parseCommand('.skip'), null);
  assert.equal(parseCommand('.afk lunch')?.canonical, 'afk');
  assert.equal(parseCommand('.brb')?.canonical, 'afk');
});

test('the @all / @admin triggers still win over the @ prefix', async () => {
  assert.equal(parseCommand('@all attention')?.canonical, 'tagall');
  assert.equal(parseCommand('@admins help')?.canonical, 'report');
});

test('unknown commands and mid-message prefixes stay silent', async () => {
  assert.equal(parseCommand('!not_a_command'), null);
  assert.equal(parseCommand('hello !skip'), null);
  assert.equal(parseCommand('#Song_Queued'), null, 'the bot log hashtags are not commands');
  assert.equal(parseCommand('   '), null);
});

test('a prefixed command answers through the message handler', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);

  const res = await run(db, api, '!ping');
  assert.equal(res.action, 'ping', 'the prefixed command is dispatched');
  assert.ok(sink.length > 0, 'a prefixed command is served, not ignored');
});

test('!vplay keeps the video media mode', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);

  const res = await run(db, api, '!vplay faded');
  assert.equal(res.canonical, 'play');
  assert.equal(res.ok, true);
  assert.equal(res.media_mode, 'video');
  const job = JSON.parse((await db.get('SELECT payload_json FROM jobs WHERE job_id = ?', [res.job_id])).payload_json);
  assert.equal(job.media_mode, 'video');
});

test('a full-width trigger word is not a prefix', async () => {
  for (const text of ['hello world', '1play', ' skip']) {
    assert.equal(parseCommand(text), null, text);
  }
});
