import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';

import handleMessage from '../tgcloud/handlers/message.js';
import { applySchema, createSqliteAdapter } from '../tgcloud/lib/db.js';
import {
  defaultFloodConfig, floodEnabled, parseFloodDuration, validFloodConfig,
} from '../tgcloud/lib/antiflood.js';
import { VALID_LOCK_TYPES, parseDuration, parseLockTypes } from '../tgcloud/lib/permissions.js';
import { messageKinds, lockMatches, bioHasLink } from '../tgcloud/lib/enforcement.js';

const OWNER = 1;
const ADMIN = 2;
const FLOODER = 55;
const CHAT_ID = -1007770001111;
const OTHER_CHAT = -1007770002222;

function makeApi(sink) {
  const record = (name) => async (params) => {
    sink.push({ method: name, params });
    return {};
  };
  return {
    sendMessage: async (params) => {
      sink.push({ method: 'sendMessage', params });
      return { message_id: 500 + sink.length };
    },
    getMe: async () => ({ id: 999, username: 'ChisaBot', first_name: 'Chisa' }),
    getChat: async ({ chat_id }) => (
      chat_id === CHAT_ID || chat_id === OTHER_CHAT
        ? { id: chat_id, title: 'Test Group' }
        : { id: chat_id, bio: 'myself https://promo.example/x' }
    ),
    getChatMember: async ({ user_id }) => ({
      status: [OWNER, ADMIN].includes(user_id) ? 'administrator' : 'member',
    }),
    getChatAdministrators: async () => [
      { status: 'creator', user: { id: OWNER, first_name: 'Owner', is_bot: false } },
    ],
    deleteMessage: record('deleteMessage'),
    restrictChatMember: record('restrictChatMember'),
    banChatMember: record('banChatMember'),
    unbanChatMember: record('unbanChatMember'),
    answerCallbackQuery: record('answerCallbackQuery'),
  };
}

async function makeDb(chatId = CHAT_ID) {
  const raw = new DatabaseSync(':memory:');
  const db = createSqliteAdapter(raw);
  await applySchema(db);
  await db.run('INSERT INTO sudo_users (user_id, added_by, created_at) VALUES (?, ?, ?)', [OWNER, OWNER, Date.now()]);
  await db.run(
    'INSERT INTO chats (chat_id, title, username, lang, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
    [chatId, 'Test Group', 'testgroup', 'en', Date.now(), Date.now()],
  );
  return db;
}

let seq = 0;

async function run(db, api, text, { from = OWNER, chatId = CHAT_ID, extra = {} } = {}) {
  seq += 1;
  return handleMessage({
    chat: { id: chatId, type: 'supergroup', title: 'Test Group' },
    from: { id: from, first_name: 'Tester', username: 'tester' },
    message_id: seq,
    date: Math.floor(Date.now() / 1000),
    text,
    ...extra,
  }, { api, db, botUsername: 'ChisaBot' });
}

test('antiflood config validates its documented bounds', () => {
  const base = defaultFloodConfig();
  assert.equal(floodEnabled(base), false, 'defaults stay disabled');
  assert.equal(validFloodConfig(base), true);
  assert.equal(validFloodConfig({ ...base, consecutive: 1 }), false, 'counts start at 2');
  assert.equal(validFloodConfig({ ...base, consecutive: 101 }), false, 'counts stop at 100');
  assert.equal(validFloodConfig({ ...base, timed_count: 100, window: 3600 }), true);
  assert.equal(validFloodConfig({ ...base, window: 0 }), false);
  assert.equal(validFloodConfig({ ...base, window: 3601 }), false);
  assert.equal(validFloodConfig({ ...base, action: 'warn' }), false);
  assert.equal(validFloodConfig({ ...base, duration: 59 }), false, 'temporary actions need 1m');
  assert.equal(validFloodConfig({ ...base, duration: 365 * 86400 }), true);
  assert.equal(validFloodConfig({ ...base, duration: 365 * 86400 + 1 }), false);
  assert.equal(floodEnabled({ ...base, timed_count: 2 }), true);

  // `antiflood::duration` — strict units, no clamping.
  assert.equal(parseFloodDuration('30s', 1, 3600), 30);
  assert.equal(parseFloodDuration('1h', 1, 3600), 3600);
  assert.equal(parseFloodDuration('61m', 1, 3600), null, 'out of range is rejected, not clamped');
  assert.equal(parseFloodDuration('3d', 60, 365 * 86400), 259200);
  assert.equal(parseFloodDuration('1w', 60, 365 * 86400), 604800);
  assert.equal(parseFloodDuration('0s', 1, 3600), null);
  assert.equal(parseFloodDuration('-1s', 1, 3600), null);
  assert.equal(parseFloodDuration('1é', 1, 3600), null);
  assert.equal(parseFloodDuration('5', 1, 3600), null);
});

test('/flood reports status and /setflood enforces the 2-100 range', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);

  const status = await run(db, api, '/flood');
  assert.equal(status.action, 'flood_status');
  assert.match(status.text, /Consecutive: 0/);
  assert.match(status.text, /Action: delete/);

  const tooLow = await run(db, api, '/setflood 1');
  assert.equal(tooLow.error, 'usage');
  assert.match(tooLow.text, /Usage: \/setflood/);
  const tooHigh = await run(db, api, '/setflood 101');
  assert.equal(tooHigh.error, 'usage');

  const saved = await run(db, api, '/setflood 3');
  assert.equal(saved.saved, true);
  assert.equal(
    saved.text,
    '🌊 Antiflood settings saved to MongoDB. Use /flood to inspect.',
  );
  const row = await db.get(
    "SELECT value FROM chat_settings WHERE chat_id = ? AND key = 'antiflood_v2'",
    [CHAT_ID],
  );
  const config = JSON.parse(row.value);
  assert.equal(config.consecutive, 3);
  assert.equal(config.action, 'delete');

  // `/setflood` without args is a status request, not a parse error.
  const bare = await run(db, api, '/setflood');
  assert.equal(bare.action, 'flood_status');
  assert.match(bare.text, /Consecutive: 3/);

  // Off disables both detectors.
  const off = await run(db, api, '/setflood off');
  assert.equal(off.ok, true);
  const cleared = JSON.parse((await db.get(
    "SELECT value FROM chat_settings WHERE chat_id = ? AND key = 'antiflood_v2'",
    [CHAT_ID],
  )).value);
  assert.equal(floodEnabled(cleared), false);
});

test('/floodmode and /setfloodtimer persist validated timers', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);

  await run(db, api, '/setflood 4');
  assert.equal((await run(db, api, '/floodmode tban 3d')).saved, true);
  let stored = JSON.parse((await db.get(
    "SELECT value FROM chat_settings WHERE chat_id = ? AND key = 'antiflood_v2'",
    [CHAT_ID],
  )).value);
  assert.equal(stored.action, 'tban');
  assert.equal(stored.duration, 259200);

  // Temporary actions require a duration inside 1m-365d.
  assert.equal((await run(db, api, '/setfloodmode tban 30s')).error, 'usage');
  assert.equal((await run(db, api, '/floodmode tban')).error, 'usage');
  assert.equal((await run(db, api, '/floodmode warn')).error, 'usage');
  assert.equal((await run(db, api, '/setfloodmode mute')).saved, true, '/setfloodmode is an alias');

  assert.equal((await run(db, api, '/setfloodtimer 5 30s')).saved, true);
  stored = JSON.parse((await db.get(
    "SELECT value FROM chat_settings WHERE chat_id = ? AND key = 'antiflood_v2'",
    [CHAT_ID],
  )).value);
  assert.equal(stored.timed_count, 5);
  assert.equal(stored.window, 30);
  assert.equal((await run(db, api, '/setfloodtimer 5 2h')).error, 'usage', 'window caps at 1h');
  assert.equal((await run(db, api, '/setfloodtimer 1 30s')).error, 'usage');

  assert.equal((await run(db, api, '/clearflood yes')).saved, true);
  stored = JSON.parse((await db.get(
    "SELECT value FROM chat_settings WHERE chat_id = ? AND key = 'antiflood_v2'",
    [CHAT_ID],
  )).value);
  assert.equal(stored.clear, true);
  assert.equal((await run(db, api, '/clearflood maybe')).error, 'usage');

  // Every save resets the counters (`STATE.remove`).
  const tracked = await db.all('SELECT * FROM flood_events WHERE chat_id = ?', [CHAT_ID]);
  assert.deepEqual(tracked, []);
});

test('consecutive flooding triggers the configured action and notice', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);

  await run(db, api, '/setflood 3');
  await run(db, api, '/floodmode ban');

  const actions = [];
  for (let i = 0; i < 3; i += 1) {
    actions.push(await run(db, api, `spam ${i}`, { from: FLOODER }));
  }
  assert.deepEqual(actions.map((a) => a.action), ['pass', 'pass', 'flood_action']);
  assert.equal(actions[2].flood_action, 'ban');
  assert.equal(actions[2].ids.length, 3);

  const ban = sink.filter((c) => c.method === 'banChatMember');
  assert.equal(ban.length, 1);
  assert.equal(ban[0].params.user_id, FLOODER);
  const notice = sink.filter((c) => c.method === 'sendMessage' && /Antiflood action confirmed/.test(c.params.text));
  assert.equal(notice.length, 1);
  assert.match(notice[0].params.text, /<b>ban<\/b>/);
  assert.equal(notice[0].params.parse_mode, 'HTML');

  // Exempt senders (admins) never count, and reset the consecutive run.
  const adminPosts = [];
  for (let i = 0; i < 4; i += 1) {
    adminPosts.push(await run(db, api, `admin ${i}`, { from: ADMIN }));
  }
  assert.deepEqual(adminPosts.map((a) => a.action), ['pass', 'pass', 'pass', 'pass']);
  assert.equal(sink.filter((c) => c.method === 'banChatMember').length, 1);

  // Duplicate/out-of-order deliveries are not counted twice (replay guard).
  const replayed = await handleMessage({
    chat: { id: CHAT_ID, type: 'supergroup' },
    from: { id: FLOODER, first_name: 'Flooder' },
    message_id: seq,
    date: Math.floor(Date.now() / 1000),
    text: 'replay',
  }, { api, db });
  assert.equal(replayed.action, 'pass');
});

test('legacy flood_limit keeps its 10 second window until an admin saves', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);
  // Legacy state: only `flood_limit`/`flood_mode`, no `antiflood_v2` document.
  await db.run('INSERT INTO chat_settings (chat_id, key, value, updated_at) VALUES (?, ?, ?, ?)', [CHAT_ID, 'flood_limit', '2', Date.now()]);
  await db.run('INSERT INTO chat_settings (chat_id, key, value, updated_at) VALUES (?, ?, ?, ?)', [CHAT_ID, 'flood_mode', 'mute', Date.now()]);

  // `flood_check` trips as soon as the kept window is `>= limit` (upstream).
  const first = await run(db, api, 'hi', { from: FLOODER });
  const second = await run(db, api, 'again', { from: FLOODER });
  const third = await run(db, api, 'third', { from: FLOODER });
  assert.equal(first.action, 'pass');
  assert.equal(second.reason, 'flood', 'a limit of 2 trips on the second message');
  assert.equal(third.action, 'pass', 'the window is cleared after the punishment');
  assert.ok(sink.some((c) => c.method === 'restrictChatMember' && c.params.user_id === FLOODER));

  // The status view migrates the legacy window (10s) for display only.
  const status = await run(db, api, '/flood');
  assert.match(status.text, /Timer: 2 messages \/ 10s/);
  assert.match(status.text, /Action: mute/);
  const stillLegacy = await db.get(
    "SELECT value FROM chat_settings WHERE chat_id = ? AND key = 'antiflood_v2'",
    [CHAT_ID],
  );
  assert.ok(stillLegacy == null, 'inspection must not persist a config');
});

test('lock types match chat_locks::LOCK_TYPES and reject oversized input', async () => {
  const expected = [
    'all', 'audio', 'bot', 'command', 'document', 'emoji', 'forward', 'game',
    'gif', 'inline', 'media', 'msg', 'photo', 'sticker', 'url', 'video', 'voice',
  ];
  assert.deepEqual([...VALID_LOCK_TYPES].sort(), expected);
  assert.equal(VALID_LOCK_TYPES.has('edit'), false, '`edit` is a JS-only invention');
  assert.equal(VALID_LOCK_TYPES.has('msg'), true);
  assert.equal(VALID_LOCK_TYPES.has('command'), true);
  assert.equal(VALID_LOCK_TYPES.has('emoji'), true);

  assert.deepEqual(parseLockTypes('URL url PHOTO bad BAD'), {
    valid: ['url', 'photo'], unknown: ['bad'],
  });
  assert.deepEqual(parseLockTypes('   '), { valid: [], unknown: [] });
  assert.equal(parseLockTypes('x'.repeat(1025)).error, 'too_many_types');
  assert.equal(
    parseLockTypes(Array.from({ length: 33 }, (_, i) => `t${i}`).join(' ')).error,
    'too_many_types',
  );

  // `w` weeks are accepted by the shared duration parser (upstream `parse_duration_secs`).
  assert.equal(parseDuration('2w', { minSec: 30, maxSec: 366 * 86400 }), 1209600);

  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);
  const locked = await run(db, api, '/lock msg emoji edit');
  assert.deepEqual(locked.saved, ['msg', 'emoji']);
  assert.deepEqual(locked.unknown, ['edit']);
  const usage = await run(db, api, '/lock');
  assert.equal(usage.error, 'usage');
});

test('message kinds drive the new lock types', () => {
  const commandKinds = messageKinds({ text: '/ban @someone', from: { id: 1 } });
  assert.equal(commandKinds.command, true);
  assert.equal(commandKinds.url, false);

  const emojiKinds = messageKinds({ text: 'nice 😀' });
  assert.equal(emojiKinds.emoji, true);
  const plainKinds = messageKinds({ text: 'nice' });
  assert.equal(plainKinds.emoji, false);
  const customEmoji = messageKinds({
    text: 'nice',
    entities: [{ type: 'custom_emoji', offset: 0, length: 4, custom_emoji_id: '1' }],
  });
  assert.equal(customEmoji.emoji, true);

  const urlEntity = messageKinds({ text: 'click here', entities: [{ type: 'url', offset: 0, length: 5 }] });
  assert.equal(urlEntity.url, true);

  // `all`/`msg` lock everything; specific locks only their own kind.
  assert.equal(lockMatches(new Set(['all']), plainKinds), 'all');
  assert.equal(lockMatches(new Set(['msg']), plainKinds), 'msg');
  assert.equal(lockMatches(new Set(['url']), plainKinds), null);
  assert.equal(lockMatches(new Set(['url', 'emoji']), emojiKinds), 'emoji');
  assert.equal(lockMatches(new Set(), plainKinds), null);

  // `bio_has_link` needs a URL or an @username of 4+ word characters.
  assert.equal(bioHasLink('visit https://x.example'), true);
  assert.equal(bioHasLink('find me @abcd'), true);
  assert.equal(bioHasLink('find me @abc'), false);
  assert.equal(bioHasLink('just a bio'), false);
});

test('bio-link guard and nsfw exemptions are honoured', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);

  await run(db, api, '/biolink on');
  const deleted = await run(db, api, 'hello everyone', { from: FLOODER });
  assert.equal(deleted.action, 'enforced_delete');
  assert.equal(deleted.reason, 'biolink');
  assert.ok(sink.some((c) => c.method === 'deleteMessage'));

  // `biofree` exempts the user from the bio check.
  await run(db, api, '/biofree', { extra: { reply_to_message: { message_id: 1, from: { id: FLOODER, first_name: 'F' } } } });
  sink.length = 0;
  const allowed = await run(db, api, 'hello again', { from: FLOODER });
  assert.equal(allowed.action, 'pass');

  // NSFW keyword guard with `nsfwfree` exemptions.
  await run(db, api, '/nsfw on');
  sink.length = 0;
  const nsfw = await run(db, api, 'free porn here', { from: FLOODER });
  assert.equal(nsfw.reason, 'nsfw');
  assert.ok(sink.some((c) => c.method === 'deleteMessage'));
});

test('the timer window trips independently and /clearflood deletes tracked ids', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);

  // Consecutive limit far away; only the timed window can trip.
  await run(db, api, '/setflood 100');
  await run(db, api, '/setfloodtimer 3 30s');
  await run(db, api, '/floodmode delete');
  await run(db, api, '/clearflood yes');

  const posts = [];
  for (let i = 0; i < 3; i += 1) posts.push(await run(db, api, `tick ${i}`, { from: FLOODER }));
  assert.deepEqual(posts.map((p) => p.action), ['pass', 'pass', 'flood_action']);
  assert.equal(posts[2].flood_action, 'delete');
  assert.equal(posts[2].ids.length, 3, 'the timed window reports every tracked id');
  assert.equal(posts[2].cleaned.length, 2, '`clear` deletes the earlier tracked messages');

  const deletes = sink.filter((c) => c.method === 'deleteMessage').map((c) => c.params.message_id);
  assert.equal(deletes.length, 3, 'the current message is deleted once, earlier ids by cleanup');
  assert.equal(new Set(deletes).size, 3);
  for (const id of posts[2].cleaned) assert.ok(deletes.includes(id));
  for (const id of posts[2].ids) assert.ok(deletes.includes(id));
  const after = await db.all('SELECT * FROM flood_events WHERE chat_id = ?', [CHAT_ID]);
  assert.deepEqual(after, [], 'the tripped window is consumed');

  // A different sender never trips the timed window of another user.
  const others = [];
  for (let i = 0; i < 3; i += 1) others.push(await run(db, api, `other ${i}`, { from: 900 + i }));
  assert.deepEqual(others.map((r) => r.action), ['pass', 'pass', 'pass']);
});

test('flood counts reject non-numeric input instead of truncating it', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);
  assert.equal((await run(db, api, '/setflood 4x')).error, 'usage');
  assert.equal((await run(db, api, '/setflood 4.5')).error, 'usage');
  assert.equal((await run(db, api, '/setflood -3')).error, 'usage');
  assert.equal((await run(db, api, '/setfloodtimer 3x 30s')).error, 'usage');
  assert.equal((await run(db, api, '/setfloodtimer 3 30')).error, 'usage');
  const none = await db.get(
    "SELECT value FROM chat_settings WHERE chat_id = ? AND key = 'antiflood_v2'",
    [CHAT_ID],
  );
  assert.ok(none == null, 'nothing is persisted for rejected input');
});
