import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';

import handleMessage from '../tgcloud/handlers/message.js';
import { applySchema, createSqliteAdapter } from '../tgcloud/lib/db.js';
import {
  HELP,
  PAGE_SIZE,
  botRights,
  healthLabel,
  memberLabel,
  nextStep,
  pageBounds,
  parsePositive,
} from '../tgcloud/lib/assistant_controls.js';

const OWNER = 1;
const MEMBER = 77;
const GROUP_ID = -1003330777;

function makeApi(sink) {
  return {
    sendMessage: async (params) => {
      sink.push(params);
      return { message_id: 800 + sink.length };
    },
    getMe: async () => ({ id: 999, username: 'ChisaBot', first_name: 'Chisa' }),
    getChat: async ({ chat_id }) => ({ id: chat_id, title: 'Home' }),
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
  await db.run(
    'INSERT INTO chats (chat_id, title, username, lang, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
    [GROUP_ID, 'Home', 'home', 'en', Date.now(), Date.now()],
  );
  return db;
}

let seq = 1900;
async function run(db, api, text, { from = OWNER, chatType = 'private', chatId = OWNER } = {}) {
  seq += 1;
  return handleMessage({
    chat: { id: chatId, type: chatType, title: 'Home' },
    from: { id: from, first_name: 'Owner', username: 'owner' },
    message_id: seq,
    date: Math.floor(Date.now() / 1000),
    text,
  }, { api, db, botUsername: 'ChisaBot' });
}

const textOf = (sink) => sink.at(-1)?.text ?? '';

test('the assistant helpers match the upstream parsers', () => {
  assert.equal(parsePositive('3'), 3);
  for (const bad of ['', '0', '-1', 'x', '1.5', ' 1 2']) assert.equal(parsePositive(bad), null);

  assert.deepEqual(pageBounds('', 0), [1, 1, 0]);
  assert.deepEqual(pageBounds('2', 9), [2, 2, PAGE_SIZE]);
  assert.equal(pageBounds('3', 9), null);
  assert.equal(pageBounds('0', 9), null);

  assert.equal(healthLabel(true, true), '🟢 locally healthy / client present');
  assert.equal(healthLabel(false, true), '🟡 unhealthy / client present');
  assert.equal(healthLabel(true, false), '🔴 no connected client');
  assert.match(nextStep(false, false), /Never paste a session into chat/);
  assert.match(nextStep(false, true), /Do not force the health flag/);
  assert.match(nextStep(true, true), /Run \/assistantcheck/);

  assert.equal(memberLabel({ status: 'creator' }), 'group owner');
  assert.equal(memberLabel({ status: 'kicked' }), 'banned');
  assert.equal(botRights({ status: 'administrator', can_invite_users: true, can_manage_video_chats: false }),
    'Bot permissions: invite users yes · manage video chats no');
  assert.match(botRights({ status: 'member' }), /not an admin/);
});

test('/assistanthelp answers the upstream guide and needs an owner', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);

  const help = await run(db, api, '/assistanthelp');
  assert.equal(help.action, 'assistanthelp');
  assert.equal(textOf(sink), HELP);
  assert.match(textOf(sink), /Session strings are never displayed/);

  const denied = await run(db, api, '/assistanthelp', { from: MEMBER });
  assert.equal(denied.ok, false);
  assert.equal(textOf(sink), '🚫 Assistant controls are for configured bot owners only.');
});

test('/assistants is private-only and pages through the observed slots', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);

  const inGroup = await run(db, api, '/assistants', { chatType: 'supergroup', chatId: GROUP_ID });
  assert.match(textOf(sink), /Open a private chat with me for \/assistants/);

  const none = await run(db, api, '/assistants');
  assert.match(textOf(sink), /Configured: 0 · local healthy flags: 0/);
  assert.match(textOf(sink), /No assistant slots configured\./);

  for (let index = 1; index <= 9; index += 1) {
    await db.run(
      'INSERT INTO assistant_assignments (chat_id, assistant_index, assigned_by, updated_at) VALUES (?, ?, ?, ?)',
      [-9000 - index, index, OWNER, Date.now()],
    );
  }
  const first = await run(db, api, '/assistants');
  assert.match(textOf(sink), /Assistants · 1\/2/);
  assert.match(textOf(sink), /<b>#1<\/b> 🔴 no connected client/);
  assert.doesNotMatch(textOf(sink), /<b>#9<\/b>/);
  assert.match(textOf(sink), /Next: <code>\/assistants 2<\/code>/);

  const second = await run(db, api, '/assistants 2');
  assert.match(textOf(sink), /Assistants · 2\/2/);
  assert.match(textOf(sink), /<b>#9<\/b>/);
  assert.match(textOf(sink), /Previous: <code>\/assistants 1<\/code>/);

  const invalid = await run(db, api, '/assistants 9');
  assert.equal(textOf(sink), 'Invalid page. Use /assistants or /assistants 2.');

  const unassigned = await run(db, api, '/assistant 5');
  assert.match(textOf(sink), /<b>🎛 Assistant #5<\/b>/);
  assert.match(textOf(sink), /MTProto compiled: false/);
  assert.match(textOf(sink), /Next step<\/b>\nCheck deployment MTProto support/);
});

test('/assistant rejects bad and unknown indices', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);

  await run(db, api, '/assistant zero');
  assert.match(textOf(sink), /Use \/assistant INDEX, for example \/assistant 1/);

  await run(db, api, '/assistant 4');
  assert.equal(textOf(sink), 'That assistant slot is not configured. Use /assistants.');
});

test('/assistantcheck inspects the group assignment and refuses elsewhere', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);

  const privateChat = await run(db, api, '/assistantcheck');
  assert.match(textOf(sink), /Run \/assistantcheck in the group you want to inspect/);

  const nothing = await run(db, api, '/assistantcheck', { chatType: 'supergroup', chatId: GROUP_ID });
  assert.match(textOf(sink), /No active-call or sticky assistant assignment for this group/);

  await db.run(
    'INSERT INTO assistant_assignments (chat_id, assistant_index, assigned_by, updated_at) VALUES (?, ?, ?, ?)',
    [GROUP_ID, 2, OWNER, Date.now()],
  );
  const check = await run(db, api, '/assistantcheck', { chatType: 'supergroup', chatId: GROUP_ID });
  assert.equal(check.action, 'assistantcheck');
  const text = textOf(sink);
  assert.match(text, /Group assistant check · #2/);
  assert.match(text, /Selection: sticky assignment/);
  assert.match(text, /🔴 no connected client/);
  assert.match(text, /Fresh membership checks skipped/);

  const explicit = await run(db, api, '/assistantcheck 5', { chatType: 'supergroup', chatId: GROUP_ID });
  assert.match(textOf(sink), /That assistant slot is not configured\. No assignment was changed\./);
  assert.doesNotMatch(textOf(sink), /explicit diagnostic target/);

  const active = await db.run(
    'INSERT INTO playback_sessions (chat_id, status, updated_at) VALUES (?, ?, ?)',
    [GROUP_ID, 'playing', Date.now()],
  );
  assert.ok(active);
  const withCall = await run(db, api, '/assistantcheck', { chatType: 'supergroup', chatId: GROUP_ID });
  assert.match(textOf(sink), /Selection: active call record/);
  assert.match(textOf(sink), /Active call record uses assistant #2/);
});

test('/assistantcheck never mutates assignments or sessions', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);
  await db.run(
    'INSERT INTO assistant_assignments (chat_id, assistant_index, assigned_by, updated_at) VALUES (?, ?, ?, ?)',
    [GROUP_ID, 3, OWNER, Date.now()],
  );
  const before = await db.all('SELECT * FROM assistant_assignments');

  await run(db, api, '/assistantcheck 1', { chatType: 'supergroup', chatId: GROUP_ID });
  await run(db, api, '/assistantcheck', { chatType: 'supergroup', chatId: GROUP_ID });

  assert.deepEqual(await db.all('SELECT * FROM assistant_assignments'), before);
  assert.deepEqual(await db.all('SELECT * FROM playback_sessions'), []);
  assert.deepEqual(await db.all('SELECT * FROM jobs'), []);
});
