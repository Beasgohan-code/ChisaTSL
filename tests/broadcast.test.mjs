import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';

import handleMessage from '../tgcloud/handlers/message.js';
import { applySchema, createSqliteAdapter } from '../tgcloud/lib/db.js';
import { parseBroadcast } from '../tgcloud/lib/cmd_sudo.js';

const OWNER = 1;
const CHAT_ID = -1007770001;

async function makeDb() {
  const raw = new DatabaseSync(':memory:');
  const db = createSqliteAdapter(raw);
  await applySchema(db);
  await db.run('INSERT INTO sudo_users (user_id, added_by, created_at) VALUES (?, ?, ?)', [OWNER, OWNER, Date.now()]);
  await db.run(
    'INSERT INTO chats (chat_id, title, username, lang, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
    [CHAT_ID, 'Home', 'home', 'en', Date.now(), Date.now()],
  );
  return db;
}

function makeApi(sink) {
  return {
    sendMessage: async (params) => {
      sink.push({ method: 'sendMessage', params });
      return { message_id: 900 + sink.length };
    },
    pinChatMessage: async (params) => {
      sink.push({ method: 'pinChatMessage', params });
      return true;
    },
    getMe: async () => ({ id: 999, username: 'ChisaBot', first_name: 'Chisa' }),
    getChat: async ({ chat_id }) => ({ id: chat_id, title: 'Home' }),
    getChatMember: async () => ({ status: 'creator' }),
    getChatAdministrators: async () => [],
    answerCallbackQuery: async () => true,
  };
}

let seq = 1200;
async function run(db, api, text, extra = {}) {
  seq += 1;
  return handleMessage({
    chat: { id: CHAT_ID, type: 'supergroup', title: 'Home' },
    from: { id: OWNER, first_name: 'Owner', username: 'owner' },
    message_id: seq,
    date: Math.floor(Date.now() / 1000),
    text,
    ...extra,
  }, { api, db, botUsername: 'ChisaBot' });
}

const textOf = (sink) => sink.filter((c) => c.method === 'sendMessage').pop()?.params?.text ?? '';

test('parse_broadcast splits the upstream flags and keeps newlines without flags', () => {
  const plain = parseBroadcast('hello\nworld');
  assert.equal(plain.text, 'hello\nworld');
  assert.equal(plain.flags.wantsChats, true);
  assert.equal(plain.flags.wantsUsers, false);

  const pinned = parseBroadcast('-pin Hello there');
  assert.equal(pinned.flags.pin, true);
  assert.equal(pinned.flags.pin_loud, false);
  assert.equal(pinned.text, 'Hello there');

  const loud = parseBroadcast('-PINLOUD -user promo');
  assert.equal(loud.flags.pin, true);
  assert.equal(loud.flags.pin_loud, true);
  assert.equal(loud.flags.wantsUsers, true);
  assert.equal(loud.flags.wantsChats, false, '-user alone targets PMs');
  assert.equal(loud.text, 'promo');

  const nobot = parseBroadcast('-nobot only assistant');
  assert.equal(nobot.flags.wantsChats, false);
  assert.equal(nobot.flags.wantsUsers, false);
  assert.equal(nobot.flags.wantsAssistant, true);
});

test('/broadcast fans out to served chats with the upstream summary', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);
  await db.run(
    'INSERT INTO chats (chat_id, title, username, lang, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
    [-1007770002, 'Second', 'second', 'en', Date.now(), Date.now()],
  );

  const result = await run(db, api, '/broadcast -pin Hello everyone');
  assert.equal(result.action, 'broadcast');
  const sends = sink.filter(
    (c) => c.method === 'sendMessage' && c.params.text === 'Hello everyone',
  );
  assert.equal(sends.length, 2, 'one message per served chat');
  const pins = sink.filter((c) => c.method === 'pinChatMessage');
  assert.equal(pins.length, 2);
  assert.equal(pins[0].params.disable_notification, true, '-pin is silent');

  const text = textOf(sink);
  assert.match(text, /Broadcast done:/);
  assert.match(text, /Chats: <b>2<\/b> sent, <b>0<\/b> failed, <b>2<\/b> pinned, <b>0<\/b> pin failed/);
});

test('/broadcast -pinloud pins loudly and never falls back to a caption-less usage', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);

  await run(db, api, '/broadcast -pinloud Loud one');
  const pins = sink.filter((c) => c.method === 'pinChatMessage');
  assert.equal(pins.length, 1);
  assert.equal(pins[0].params.disable_notification, false);
});

test('/broadcast takes the text from a reply and answers usage when empty', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);

  const empty = await run(db, api, '/broadcast');
  assert.equal(empty.error, 'usage');
  assert.match(textOf(sink), /Usage: <code>\/broadcast \[-pin\|-pinloud\] \[-user\]/);

  await run(db, api, '/broadcast -pin -user', {
    reply_to_message: { message_id: 5, text: 'Replied text' },
  });
  const sent = sink.filter((c) => c.params?.text === 'Replied text');
  assert.equal(sent.length, 0, 'no served users in this chat-only fixture');
  assert.match(textOf(sink), /Users: <b>0<\/b> sent, <b>0<\/b> failed/);
  assert.match(textOf(sink), /pin only applies to chat broadcast/, '-pin without chats adds the note');
});

test('/broadcast -assistant reports the missing assistant instead of sending', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);
  const before = sink.length;

  const result = await run(db, api, '/broadcast -assistant Nobody home');
  assert.equal(result.state, 'assistant_unavailable');
  assert.match(textOf(sink), /Assistant broadcast is not possible right now/);
  assert.equal(
    sink.slice(before).filter((c) => c.method === 'sendMessage').length,
    1,
    'only the refusal is sent — no fan-out',
  );
});

test('/broadcast -user targets served users, not chats', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);
  await db.run(
    'INSERT INTO users (user_id, first_name, created_at, updated_at) VALUES (?, ?, ?, ?)',
    [555, 'Member', Date.now(), Date.now()],
  );

  await run(db, api, '/broadcast -user Only PMs');
  const sends = sink.filter((c) => c.method === 'sendMessage' && c.params.text === 'Only PMs');
  assert.equal(sends.length, 1);
  assert.equal(sends[0].params.chat_id, 555);
  assert.match(textOf(sink), /Users: <b>1<\/b> sent, <b>0<\/b> failed/);
  assert.doesNotMatch(textOf(sink), /Chats:/);
});
