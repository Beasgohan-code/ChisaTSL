import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';

import handleMessage from '../tgcloud/handlers/message.js';
import { applySchema, createSqliteAdapter } from '../tgcloud/lib/db.js';
import { ownerIds, parseIdList } from '../tgcloud/lib/config.js';
import { OWNER_ONLY_COMMANDS } from '../tgcloud/lib/commands.js';

const OWNER = 1;
const SUDOER = 2;
const MEMBER = 5;
const CHAT_ID = -1009990002222;

function makeApi(sink) {
  return {
    sendMessage: async (params) => {
      sink.push({ method: 'sendMessage', params });
      return { message_id: 500 + sink.length };
    },
    getMe: async () => ({ id: 999, username: 'ChisaBot', first_name: 'Chisa' }),
    getChat: async ({ chat_id }) => ({ id: chat_id, title: 'Test Group' }),
    getChatMember: async ({ user_id }) => ({ status: user_id === OWNER ? 'creator' : 'member' }),
    getChatAdministrators: async () => [],
    answerCallbackQuery: async () => true,
  };
}

/** `owners` seeds `OWNER_ID` through `sudo_vars`; `[]` means "not configured". */
async function makeDb(owners = []) {
  const raw = new DatabaseSync(':memory:');
  const db = createSqliteAdapter(raw);
  await applySchema(db);
  for (const id of [OWNER, SUDOER]) {
    await db.run('INSERT INTO sudo_users (user_id, added_by, created_at) VALUES (?, ?, ?)', [id, OWNER, Date.now()]);
  }
  if (owners.length) {
    await db.run(
      'INSERT INTO sudo_vars (key, value, updated_at) VALUES (?, ?, ?)',
      ['OWNER_ID', owners.join(','), Date.now()],
    );
  }
  await db.run(
    'INSERT INTO chats (chat_id, title, username, lang, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
    [CHAT_ID, 'Test Group', 'testgroup', 'en', Date.now(), Date.now()],
  );
  return db;
}

let seq = 900;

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

test('OWNER_ID is parsed like config::parse_u64_list', async () => {
  assert.deepEqual(parseIdList('1,2 3,,4'), [1, 2, 3, 4]);
  assert.deepEqual(parseIdList('1,1,2'), [1, 2], 'duplicates collapse');
  assert.deepEqual(parseIdList('0,-4,abc,7'), [7], 'non-positive and non-numeric tokens drop out');
  assert.deepEqual(parseIdList(''), []);
  assert.deepEqual(parseIdList(null), []);

  const db = await makeDb([3, 4]);
  assert.deepEqual(await ownerIds(db), [3, 4]);
  assert.deepEqual(await ownerIds(await makeDb()), [], 'unset is an empty list, never a wildcard');
});

test('the owner-only set matches sudo::OWNER_ONLY', async () => {
  assert.deepEqual(
    [...OWNER_ONLY_COMMANDS].sort(),
    ['addsudo', 'broadcast', 'delsudo', 'restart', 'sh', 'update'],
  );
});

test('sudoers who are not owners are refused owner_only', async () => {
  const db = await makeDb([OWNER]);
  const sink = [];
  const api = makeApi(sink);

  const sh = await run(db, api, '/sh echo hi', SUDOER);
  assert.equal(sh.ok, false);
  assert.equal(sh.action, 'owner_only');
  assert.equal(lastText(sink), '🚫 This command is for the owner only.');

  for (const text of ['/broadcast hello', '/gcast hello', '/addsudo 5', '/delsudo 5', '/restart', '/update', '/gitpull', '/up']) {
    const res = await run(db, api, text, SUDOER);
    assert.equal(res.action, 'owner_only', `${text} must stay owner-only`);
  }
});

test('configured owners may run the owner-only commands', async () => {
  const db = await makeDb([OWNER]);
  const sink = [];
  const api = makeApi(sink);

  const sh = await run(db, api, '/sh echo hi', OWNER);
  assert.notEqual(sh.action, 'owner_only', 'the owner is not refused by the tier');
  assert.equal(sh.state, 'unavailable', 'the isolate still refuses to spawn a shell');
  assert.doesNotMatch(lastText(sink), /owner only/);

  const updated = await run(db, api, '/update', OWNER);
  assert.notEqual(updated.action, 'owner_only');
});

test('every other sudo command stays reachable for a plain sudoer', async () => {
  const db = await makeDb([OWNER]);
  const sink = [];
  const api = makeApi(sink);

  const listed = await run(db, api, '/sudolist', SUDOER);
  assert.equal(listed.action, 'sudolist');
  assert.match(lastText(sink), /\b2\b/);

  const blocked = await run(db, api, '/block 77', SUDOER);
  assert.notEqual(blocked.action, 'owner_only');
  assert.equal(blocked.action, 'block');
});

test('with OWNER_ID unset the sudo list is the owner set', async () => {
  const db = await makeDb([]);
  const sink = [];
  const api = makeApi(sink);

  const sh = await run(db, api, '/sh echo hi', SUDOER);
  assert.notEqual(sh.action, 'owner_only', 'self-hosted deploys keep working without OWNER_ID');
  assert.match(lastText(sink), /subprocess|shell/i);
});

test('the tier never widens access for members', async () => {
  const db = await makeDb([OWNER]);
  const sink = [];
  const api = makeApi(sink);

  for (const text of ['/sh echo hi', '/broadcast hello', '/restart']) {
    const res = await run(db, api, text, MEMBER);
    assert.equal(res.action, 'sudo_only', `${text} stays sudo-only for members`);
  }
});

test('an empty OWNER_ID does not make anyone an owner', async () => {
  const db = await makeDb([]);
  const sink = [];
  const api = makeApi(sink);
  await db.run('DELETE FROM sudo_users WHERE user_id = ?', [SUDOER]);

  const res = await run(db, api, '/sh echo hi', SUDOER);
  assert.equal(res.action, 'sudo_only');
});
