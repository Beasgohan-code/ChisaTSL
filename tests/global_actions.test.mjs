import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';

import handleMessage from '../tgcloud/handlers/message.js';
import { applySchema, createSqliteAdapter } from '../tgcloud/lib/db.js';
import { GLOBAL_REASON_MAX, globalReason } from '../tgcloud/lib/cmd_sudo.js';

const OWNER = 1;
const SUDOER = 2;
const TARGET = 700;
const OTHER = 701;
const CHAT_ID = -1009990003333;

function makeApi(sink) {
  const deleted = [];
  return {
    deleted,
    sendMessage: async (params) => {
      sink.push({ method: 'sendMessage', params });
      return { message_id: 600 + sink.length };
    },
    deleteMessage: async (params) => {
      deleted.push(params);
      return true;
    },
    getMe: async () => ({ id: 999, username: 'ChisaBot', first_name: 'Chisa' }),
    getChat: async ({ chat_id }) => ({ id: chat_id, title: 'Test Group' }),
    getChatMember: async ({ user_id }) => ({ status: user_id === OWNER ? 'creator' : 'member' }),
    getChatAdministrators: async () => [],
    answerCallbackQuery: async () => true,
  };
}

async function makeDb() {
  const raw = new DatabaseSync(':memory:');
  const db = createSqliteAdapter(raw);
  await applySchema(db);
  await db.run('INSERT INTO sudo_users (user_id, added_by, created_at) VALUES (?, ?, ?)', [OWNER, OWNER, Date.now()]);
  await db.run('INSERT INTO sudo_users (user_id, added_by, created_at) VALUES (?, ?, ?)', [SUDOER, OWNER, Date.now()]);
  for (const chat of [CHAT_ID, -1009990003334]) {
    await db.run(
      'INSERT INTO chats (chat_id, title, username, lang, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
      [chat, 'Test Group', 'testgroup', 'en', Date.now(), Date.now()],
    );
  }
  return db;
}

let seq = 1100;

function lastText(sink) {
  const sent = sink.filter((c) => c.method === 'sendMessage').pop();
  return sent?.params?.text ?? '';
}

function messageFor(text, from, extra = {}) {
  seq += 1;
  return {
    chat: { id: CHAT_ID, type: 'supergroup', title: 'Test Group' },
    from: { id: from, first_name: 'Tester', username: 'tester' },
    message_id: seq,
    date: Math.floor(Date.now() / 1000),
    text,
    ...extra,
  };
}

async function run(db, api, text, from = SUDOER, extra = {}) {
  return handleMessage(messageFor(text, from, extra), { api, db, botUsername: 'ChisaBot' });
}

test('reasons are one line and capped at the upstream limit', async () => {
  assert.equal(globalReason('  repeated\n spam  '), 'repeated spam');
  assert.equal(globalReason(''), null);
  assert.equal(globalReason(undefined), null);
  assert.equal(globalReason('x'.repeat(400)).length, GLOBAL_REASON_MAX);
  assert.equal(GLOBAL_REASON_MAX, 240);
});

test('/gban records a policy, answers gban_6 and stores the reason', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);

  const res = await run(db, api, `/gban ${TARGET} raid account`);
  assert.equal(res.state, 'applied');
  assert.equal(res.user_id, TARGET);
  assert.equal(res.reason, 'raid account');
  assert.equal(res.chats, 2, 'both served groups are counted');
  assert.match(lastText(sink), /Gbanned successfully on BOT database/);
  assert.match(lastText(sink), new RegExp(`<code>${TARGET}</code>`));

  const row = await db.get('SELECT reason, added_by FROM global_bans WHERE user_id = ?', [TARGET]);
  assert.equal(row.reason, 'raid account');
  assert.equal(Number(row.added_by), SUDOER);

  const again = await run(db, api, `/gban ${TARGET}`);
  assert.equal(again.state, 'already');
  assert.match(lastText(sink), /is already \*\*gbanned\*\*/);
});

test('/gban refuses self, the bot and protected owners/sudoers', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);

  const self = await run(db, api, `/gban ${SUDOER}`);
  assert.equal(self.state, 'self');
  assert.equal(lastText(sink), "🚫 You can't gban yourself? Bloody noob!");

  const bot = await run(db, api, '/gban 999');
  assert.equal(bot.state, 'bot');
  assert.equal(lastText(sink), '🙄 You want me to gban myself?');

  const owner = await run(db, api, `/gban ${OWNER}`);
  assert.equal(owner.state, 'protected');
  assert.equal(lastText(sink), '🚫 The owner cannot be gbanned.');

  assert.equal(await db.get('SELECT user_id FROM global_bans WHERE user_id = ?', [OWNER]), null);
});

test('/ungban needs an existing policy and answers gban_7/gban_9', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);

  const missing = await run(db, api, `/ungban ${TARGET}`);
  assert.equal(missing.state, 'not_banned');
  assert.match(lastText(sink), /is not \*\*gbanned\*\*/);

  await run(db, api, `/gban ${TARGET}`);
  const removed = await run(db, api, `/ungban ${TARGET}`);
  assert.equal(removed.state, 'removed');
  assert.equal(removed.chats, 2);
  assert.match(lastText(sink), /Unbanned successfully on BOT database/);
  assert.equal(await db.get('SELECT user_id FROM global_bans WHERE user_id = ?', [TARGET]), null);
});

test('/gbanned lists the policies with the upstream title', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);

  const empty = await run(db, api, '/gbanned');
  assert.deepEqual(empty.users, []);
  assert.equal(lastText(sink), '🚫 No one is gbanned.');

  await run(db, api, `/gban ${TARGET}`);
  await run(db, api, `/gban ${OTHER}`);
  const listed = await run(db, api, '/gbanned');
  assert.deepEqual(listed.users, [TARGET, OTHER]);
  assert.match(lastText(sink), /GBANNED USERS/);
  assert.match(lastText(sink), new RegExp(`<code>${OTHER}</code>`));
});

test('/gmute and /ungmute mirror the guards and the toggle card', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);

  const muted = await run(db, api, `/gmute ${TARGET} mild spam`);
  assert.equal(muted.state, 'applied');
  assert.equal(muted.reason, 'mild spam');
  assert.deepEqual((await run(db, api, '/gmuted')).users, [TARGET]);

  const self = await run(db, api, `/gmute ${SUDOER}`);
  assert.equal(self.state, 'self');

  const removed = await run(db, api, `/ungmute ${TARGET}`);
  assert.equal(removed.state, 'removed');
  assert.deepEqual((await run(db, api, '/gmuted')).users, []);
});

test('/globalstatus shows the policy for one user and counters without an argument', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);

  await run(db, api, `/gban ${TARGET} raid`);
  const one = await run(db, api, `/globalstatus ${TARGET}`);
  assert.equal(one.state, 'active');
  assert.equal(one.kind, 'ban');
  assert.equal(one.reason, 'raid');
  assert.match(lastText(sink), /Reason: raid/);

  const absent = await run(db, api, `/globalstatus ${OTHER}`);
  assert.equal(absent.state, 'absent');
  assert.match(lastText(sink), /No active policy/);

  const counters = await run(db, api, '/globalstatus');
  assert.equal(counters.gbanned, 1);
  assert.equal(counters.gmuted, 0);
});

test('/ungbanall and /ungmuteall need a one-use confirmation token', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);

  await run(db, api, `/gban ${TARGET}`);
  const first = await run(db, api, '/ungbanall');
  assert.equal(first.state, 'confirm');
  assert.match(first.token, /^[0-9a-f]{8}$/);
  assert.match(lastText(sink), new RegExp(`/ungbanall ${first.token}`));
  assert.equal((await run(db, api, '/gbanned')).users.length, 1, 'nothing is cleared before confirmation');

  const wrong = await run(db, api, '/ungbanall deadbeef');
  assert.equal(wrong.state, 'confirm', 'a wrong token just hands out a fresh one');
  assert.equal((await run(db, api, '/gbanned')).users.length, 1);

  const wrongChat = await run(db, api, `/ungbanall ${first.token}`, SUDOER, {
    chat: { id: -1009990003334, type: 'supergroup', title: 'Other Group' },
  });
  assert.equal(wrongChat.state, 'confirm', 'the token is bound to the chat that issued it');
  assert.equal((await run(db, api, '/gbanned')).users.length, 1);

  // `wrong` replaced the token in CHAT_ID; use that one there.
  const done = await run(db, api, `/ungbanall ${wrong.token}`);
  assert.equal(done.state, 'cleared');
  assert.equal(done.cleared, 1);
  assert.deepEqual((await run(db, api, '/gbanned')).users, []);

  const reuse = await run(db, api, `/ungbanall ${wrong.token}`);
  assert.equal(reuse.state, 'confirm', 'a used token cannot be replayed');
});

test('a globally banned or muted sender loses their group messages', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);

  await run(db, api, `/gban ${TARGET}`);
  const banned = await run(db, api, 'hello there', TARGET);
  assert.equal(banned.action, 'enforced_delete');
  assert.equal(banned.kind, 'ban');
  assert.equal(api.deleted.length, 1, 'the message is deleted');
  assert.equal(api.deleted[0].chat_id, CHAT_ID);

  await run(db, api, `/gmute ${OTHER}`);
  const muted = await run(db, api, 'more spam', OTHER);
  assert.equal(muted.action, 'enforced_delete');
  assert.ok(api.deleted.length >= 2);

  // Owners/sudoers are never touched by the policy.
  await run(db, api, `/gban ${TARGET}`);
  const privileged = await run(db, api, '/ping', SUDOER);
  assert.notEqual(privileged.action, 'enforced_delete');
});

test('a gbanned user who presses a command in private is told cb_gbanned', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);

  await run(db, api, `/gban ${TARGET}`);
  const res = await run(db, api, '/start', TARGET, { chat: { id: TARGET, type: 'private' } });
  assert.equal(res.action, 'ignored_gbanned');
  assert.equal(lastText(sink), '🚫 You are globally banned.');
});
