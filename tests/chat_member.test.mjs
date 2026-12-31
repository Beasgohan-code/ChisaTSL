import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';

import handleChatMember, {
  formatMemberTemplate,
  handleChatMemberUpdate,
  handleMyChatMemberUpdate,
} from '../tgcloud/handlers/chat_member.js';
import { applySchema, createSqliteAdapter } from '../tgcloud/lib/db.js';

const CHAT_ID = -1007007001;
const LOG_CHAT = -1007007999;
const BOT_ID = 999;
const ALICE = 51;
const BOB = 52;

function makeApi(sink, { count = 42, restrictFails = false } = {}) {
  return {
    sendMessage: async (params) => {
      sink.push({ ...params, kind: 'send' });
      return { message_id: 900 + sink.length };
    },
    deleteMessage: async (params) => {
      sink.push({ ...params, kind: 'delete' });
      return true;
    },
    restrictChatMember: async (params) => {
      if (restrictFails) throw new Error('no rights');
      sink.push({ ...params, kind: 'restrict' });
      return true;
    },
    getChatMemberCount: async () => count,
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

const member = (status, user = { id: ALICE, first_name: 'Alice', username: 'alice' }) => ({
  status,
  user,
});

function joinUpdate({ oldStatus = 'left', newStatus = 'member', user } = {}) {
  return {
    chat: { id: CHAT_ID, type: 'supergroup', title: 'Home' },
    old_chat_member: member(oldStatus, user),
    new_chat_member: member(newStatus, user),
  };
}

const lastSend = (sink) => sink.filter((item) => item.kind === 'send').at(-1);
const settings = async (db, key) => (await db.get(
  'SELECT value FROM chat_settings WHERE chat_id = ? AND key = ?',
  [CHAT_ID, key],
))?.value ?? null;

test('member templates fill every slot and escape user text', async () => {
  const user = { id: ALICE, first_name: '<b>Alice</b>', last_name: 'L', username: 'alice' };
  const text = formatMemberTemplate(
    '{first}|{last}|{fullname}|{username}|{mention}|{id}|{chatname}|{chatid}|{count}|{botuser}',
    user,
    'Home & Away',
    CHAT_ID,
    12,
    'ChisaBot',
  );
  assert.equal(
    text,
    `&lt;b&gt;Alice&lt;/b&gt;|L|&lt;b&gt;Alice&lt;/b&gt; L|@alice|<a href="tg://user?id=${ALICE}">&lt;b&gt;Alice&lt;/b&gt; L</a>|${ALICE}|Home &amp; Away|${CHAT_ID}|12|@ChisaBot`,
  );
  // `fill_named` is a single scan: placeholders inside a substituted value stay
  // literal, unknown names and an unterminated `{` are copied through.
  assert.equal(
    formatMemberTemplate('{first}', { id: 1, first_name: '{chatname}' }, 'X', 1, null, 'b'),
    '{chatname}',
  );
  assert.equal(formatMemberTemplate('{nope} {', user, 'X', 1, null, 'b'), '{nope} {');
  // An unknown count renders as `?`.
  assert.equal(formatMemberTemplate('{count}', user, 'X', 1, null, 'b'), '?');
});

test('a join posts the default welcome and remembers the message', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);

  const res = await handleChatMemberUpdate(joinUpdate(), { api, db });
  assert.equal(res.action, 'welcome');
  assert.equal(res.user_id, ALICE);
  const sent = lastSend(sink);
  assert.match(sent.text, /👋 Welcome <a href="tg:\/\/user\?id=51">Alice<\/a> to <b>Home<\/b>!/);
  assert.match(sent.text, /^<blockquote>/, 'greetings are quoted like upstream');
  assert.equal(sent.parse_mode, 'HTML');
  assert.equal(res.message_id, sent && 901);
  assert.equal(await settings(db, 'last_welcome_msg'), String(res.message_id));
});

test('a custom welcome text renders placeholders and the member count', async () => {
  const db = await makeDb({ welcome_text: 'Hi {first} — you are #{count} in {chatname} via {botuser}' });
  const sink = [];
  const api = makeApi(sink, { count: 77 });

  await handleChatMemberUpdate(joinUpdate(), { api, db, botUsername: 'ChisaBot' });
  assert.equal(lastSend(sink).text, '<blockquote>Hi Alice — you are #77 in Home via @ChisaBot</blockquote>');
});

test('cleanwelcome deletes the previous greeting first', async () => {
  const db = await makeDb({ cleanwelcome: '1', last_welcome_msg: '555' });
  const sink = [];
  const api = makeApi(sink);

  await handleChatMemberUpdate(joinUpdate(), { api, db });
  const del = sink.find((item) => item.kind === 'delete');
  assert.deepEqual({ chat_id: del.chat_id, message_id: del.message_id }, { chat_id: CHAT_ID, message_id: 555 });
  assert.ok(sink.indexOf(del) < sink.indexOf(lastSend(sink)), 'the old card goes before the new one');
});

test('welcomemute restricts, adds the verify button and appends the hint', async () => {
  const db = await makeDb({ welcomemute: '1' });
  const sink = [];
  const api = makeApi(sink);

  const res = await handleChatMemberUpdate(joinUpdate(), { api, db });
  assert.equal(res.welcome_mute, true);
  const restrict = sink.find((item) => item.kind === 'restrict');
  assert.deepEqual(restrict.permissions, { can_send_messages: false });
  assert.equal(restrict.user_id, ALICE);

  const sent = lastSend(sink);
  assert.match(sent.text, /Tap <b>Verify<\/b> below to start chatting\./);
  assert.deepEqual(sent.reply_markup.inline_keyboard[0][0].callback_data, `verify:${ALICE}`);
});

test('a failed restrict still posts the greeting without a dead button', async () => {
  const db = await makeDb({ welcomemute: '1' });
  const sink = [];
  const api = makeApi(sink, { restrictFails: true });

  const res = await handleChatMemberUpdate(joinUpdate(), { api, db });
  assert.equal(res.action, 'welcome');
  const sent = lastSend(sink);
  assert.equal(sent.reply_markup, undefined, 'no verify button when the mute was refused');
  assert.doesNotMatch(sent.text, /Tap <b>Verify<\/b>/);
});

test('welcome_off stays silent but welcomemute alone still greets', async () => {
  const offDb = await makeDb({ welcome_on: '0' });
  const sink = [];
  const api = makeApi(sink);
  const off = await handleChatMemberUpdate(joinUpdate(), { api, db: offDb });
  assert.equal(off.action, 'noop');
  assert.equal(off.reason, 'welcome_off');
  assert.equal(sink.length, 0);

  const muteDb = await makeDb({ welcome_on: '0', welcomemute: '1' });
  const muteSink = [];
  const mute = await handleChatMemberUpdate(joinUpdate(), { api: makeApi(muteSink), db: muteDb });
  assert.equal(mute.action, 'welcome');
  assert.equal(muteSink.filter((item) => item.kind === 'send').length, 1);
});

test('a leaving member gets the goodbye card and cleangoodbye deletes the old one', async () => {
  const db = await makeDb({ cleangoodbye: '1', last_goodbye_msg: '321' });
  const sink = [];
  const api = makeApi(sink);
  const user = { id: BOB, first_name: 'Bob', username: 'bob' };

  const res = await handleChatMemberUpdate({
    chat: { id: CHAT_ID, type: 'supergroup', title: 'Home' },
    old_chat_member: member('member', user),
    new_chat_member: member('left', user),
  }, { api, db });

  assert.equal(res.action, 'goodbye');
  assert.equal(res.user_id, BOB);
  assert.equal(lastSend(sink).text, '<blockquote>👋 Bob left <b>Home</b>.</blockquote>');
  const del = sink.find((item) => item.kind === 'delete');
  assert.equal(del.message_id, 321);
  assert.equal(await settings(db, 'last_goodbye_msg'), String(res.message_id));
});

test('goodbye_off and bot members are ignored', async () => {
  const db = await makeDb({ goodbye_on: '0' });
  const sink = [];
  const api = makeApi(sink);

  const off = await handleChatMemberUpdate({
    chat: { id: CHAT_ID, type: 'supergroup', title: 'Home' },
    old_chat_member: member('member'),
    new_chat_member: member('left'),
  }, { api, db });
  assert.equal(off.reason, 'goodbye_off');

  const botJoin = await handleChatMemberUpdate(joinUpdate({
    user: { id: BOT_ID, first_name: 'Chisa', is_bot: true },
  }), { api, db });
  assert.equal(botJoin.reason, 'bot_member');
  assert.equal(sink.length, 0);
});

test('only real joins and leaves trigger the handler', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);

  const promoted = await handleChatMemberUpdate(joinUpdate({ oldStatus: 'member', newStatus: 'administrator' }), { api, db });
  assert.equal(promoted.ignored, true);

  const restricted = await handleChatMemberUpdate(joinUpdate({ oldStatus: 'member', newStatus: 'restricted' }), { api, db });
  assert.equal(restricted.ignored, true);

  const privateChat = await handleChatMemberUpdate({
    chat: { id: ALICE, type: 'private' },
    old_chat_member: member('left'),
    new_chat_member: member('member'),
  }, { api, db });
  assert.equal(privateChat.reason, 'not_group');
  assert.equal(sink.length, 0);
});

test('my_chat_member logs the bot add and registers the chat', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);
  const bot = { id: BOT_ID, first_name: 'Chisa', is_bot: true };
  const update = {
    chat: { id: CHAT_ID, type: 'supergroup', title: 'Home' },
    old_chat_member: member('left', bot),
    new_chat_member: member('administrator', bot),
  };

  const excluded = await db.run('DELETE FROM chats WHERE chat_id = ?', [CHAT_ID]);
  assert.ok(excluded);

  const added = await handleMyChatMemberUpdate(update, { api, db, logChatId: LOG_CHAT });
  assert.equal(added.action, 'bot_added');
  assert.equal(sink.at(-1).chat_id, LOG_CHAT);
  assert.match(sink.at(-1).text, /GroupMembership|added/i);
  const row = await db.get('SELECT title FROM chats WHERE chat_id = ?', [CHAT_ID]);
  assert.equal(row.title, 'Home', 'the served chat is registered');

  const removed = await handleMyChatMemberUpdate({
    ...update,
    old_chat_member: member('administrator', bot),
    new_chat_member: member('left', bot),
  }, { api, db, logChatId: LOG_CHAT });
  assert.equal(removed.action, 'bot_removed');
  assert.equal((await db.get('SELECT title FROM chats WHERE chat_id = ?', [CHAT_ID])).title, 'Home');

  const unchanged = await handleMyChatMemberUpdate({
    ...update,
    old_chat_member: member('member', bot),
    new_chat_member: member('administrator', bot),
  }, { api, db });
  assert.equal(unchanged.ignored, true);
});

test('the default export routes chat_member and my_chat_member payloads', async () => {
  const db = await makeDb();
  const api = makeApi([]);

  const wrappedChat = await handleChatMember({ chat_member: joinUpdate() }, { api, db });
  assert.equal(wrappedChat.action, 'welcome');

  const wrappedBot = await handleChatMember({
    my_chat_member: {
      chat: { id: CHAT_ID, type: 'supergroup', title: 'Home' },
      old_chat_member: member('left', { id: BOT_ID, is_bot: true }),
      new_chat_member: member('administrator', { id: BOT_ID, is_bot: true }),
    },
  }, { api, db });
  assert.equal(wrappedBot.action, 'bot_added');

  const bySubject = await handleChatMember({
    chat: { id: CHAT_ID, type: 'supergroup', title: 'Home' },
    old_chat_member: member('left', { id: BOT_ID, is_bot: true }),
    new_chat_member: member('administrator', { id: BOT_ID, is_bot: true }),
  }, { api, db, botId: BOT_ID });
  assert.equal(bySubject.action, 'bot_added');

  const human = await handleChatMember(joinUpdate(), { api, db, botId: BOT_ID });
  assert.equal(human.action, 'welcome');
});
