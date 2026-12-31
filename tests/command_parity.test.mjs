import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';

import handleMessage from '../tgcloud/handlers/message.js';
import { applySchema, createSqliteAdapter } from '../tgcloud/lib/db.js';
import {
  COMMAND_ALIASES, parseCommand, isKnownCommand,
} from '../tgcloud/lib/commands.js';
import {
  ALL_CANONICAL_COMMANDS, UNHANDLED_COMMANDS, handlerFor, scopeFor,
} from '../tgcloud/lib/dispatch.js';

const SUDO_USER = 1;
const ADMIN_USER = 2;
const PLAIN_USER = 3;
const CHAT_ID = -1001234567890;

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
    getChat: async () => ({ id: CHAT_ID, title: 'Test Group', pinned_message: null }),
    getChatMember: async (params) => ({
      status: params.user_id === ADMIN_USER || params.user_id === SUDO_USER ? 'administrator' : 'member',
    }),
    getChatAdministrators: async () => [
      { status: 'creator', user: { id: SUDO_USER, first_name: 'Owner', is_bot: false } },
      { status: 'administrator', user: { id: ADMIN_USER, first_name: 'Admin', is_bot: false } },
      { status: 'administrator', user: { id: 999, first_name: 'Chisa', is_bot: true } },
    ],
    exportChatInviteLink: async () => 'https://t.me/+invitehash',
    restrictChatMember: record('restrictChatMember'),
    banChatMember: record('banChatMember'),
    unbanChatMember: record('unbanChatMember'),
    promoteChatMember: record('promoteChatMember'),
    deleteMessage: record('deleteMessage'),
    deleteMessages: record('deleteMessages'),
    pinChatMessage: record('pinChatMessage'),
    unpinChatMessage: record('unpinChatMessage'),
    setChatTitle: record('setChatTitle'),
    setChatDescription: record('setChatDescription'),
    answerCallbackQuery: record('answerCallbackQuery'),
  };
}

async function makeDb() {
  const raw = new DatabaseSync(':memory:');
  const db = createSqliteAdapter(raw);
  await applySchema(db);
  await db.run('INSERT INTO sudo_users (user_id, added_by, created_at) VALUES (?, ?, ?)', [SUDO_USER, SUDO_USER, Date.now()]);
  await db.run('INSERT INTO chats (chat_id, title, username, lang, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)', [
    CHAT_ID, 'Test Group', 'testgroup', 'en', Date.now(), Date.now(),
  ]);
  return db;
}

let chatSeq = 0;

function messageFor(canonical, userId, chatId = CHAT_ID) {
  return {
    chat: { id: chatId, type: 'supergroup', title: 'Test Group' },
    from: { id: userId, first_name: 'Tester', username: 'tester' },
    message_id: 42,
    text: `/${canonical} 123456 5m url photo test`,
    reply_to_message: {
      message_id: 41,
      from: { id: 444, first_name: 'Target', username: 'target' },
      text: 'replied content',
      sticker: { file_id: 'sticker-file', file_unique_id: 'sticker-unique', emoji: '🙂' },
    },
  };
}

test('every Multi-MusicBot alias resolves to a canonical command', () => {
  assert.equal(Object.keys(COMMAND_ALIASES).length, 323);
  assert.equal(ALL_CANONICAL_COMMANDS.length, 253);
  for (const alias of Object.keys(COMMAND_ALIASES)) {
    assert.ok(isKnownCommand(alias), `${alias} should be known`);
    const parsed = parseCommand(`/${alias} arg`);
    assert.ok(parsed, `${alias} should parse`);
    assert.equal(parsed.canonical, COMMAND_ALIASES[alias]);
  }
});

test('no canonical command is left without a handler', () => {
  assert.deepEqual(UNHANDLED_COMMANDS, []);
  for (const canonical of ALL_CANONICAL_COMMANDS) {
    if (['start', 'help', 'ping', 'stats', 'gstats', 'lang', 'settings'].includes(canonical)) continue;
    assert.ok(handlerFor(canonical), `${canonical} needs a handler`);
    // `guardian` is its own scope: Guardian commands authorize themselves.
    assert.ok(['public', 'admin', 'sudo', 'guardian'].includes(scopeFor(canonical)), `${canonical} needs a scope`);
  }
});

test('every command executes through the message handler for owner, admin and member', async () => {
  const db = await makeDb();
  const results = { owner: [], admin: [], member: [] };

  for (const [role, userId] of Object.entries({ owner: SUDO_USER, admin: ADMIN_USER, member: PLAIN_USER })) {
    for (const canonical of ALL_CANONICAL_COMMANDS) {
      const sink = [];
      const api = makeApi(sink);
      // Isolated chat per command so stateful commands (locks, blacklists,
      // filters) cannot mask the handler of the next command.
      chatSeq += 1;
      const isolatedChat = -1000000000000 - chatSeq;
      const res = await handleMessage(messageFor(canonical, userId, isolatedChat), { api, db, botUsername: 'ChisaBot' });
      assert.notEqual(res.action, 'unhandled', `${canonical} must not be unhandled (${role})`);
      results[role].push({ canonical, res });
    }
  }

  // Owner may run every command; nothing returns a permission error for the owner.
  for (const { canonical, res } of results.owner) {
    assert.notEqual(res.action, 'sudo_only', `${canonical} must be allowed for the owner`);
    assert.notEqual(res.action, 'admin_only', `${canonical} must be allowed for the owner`);
    assert.notEqual(res.error, 'runtime_error', `${canonical} crashed: ${res.error}`);
  }

  // Sudo-only and admin-only commands are refused for a plain member.
  for (const canonical of ['addsudo', 'broadcast', 'maintenance', 'gban', 'update', 'set_var']) {
    const res = results.member.find((r) => r.canonical === canonical).res;
    assert.equal(res.action, 'sudo_only', `${canonical} must be sudo-only`);
  }
  for (const canonical of ['ban', 'mute', 'warn', 'lock', 'setwelcome', 'disable']) {
    const res = results.member.find((r) => r.canonical === canonical).res;
    const expectedAction = ['disable', 'enable'].includes(canonical) ? 'disable_admin_only' : 'admin_only';
    assert.equal(res.action, expectedAction, `${canonical} must be admin-only`);
  }
});

test('playback commands enqueue signed runtime jobs', async () => {
  const db = await makeDb();
  const api = makeApi([]);

  const play = await handleMessage(messageFor('play', ADMIN_USER), { api, db });
  assert.equal(play.action, 'queued_play');
  assert.ok(play.job_id);

  const skip = await handleMessage(messageFor('skip', ADMIN_USER), { api, db });
  assert.equal(skip.action, 'skip');
  assert.equal(skip.state, 'ended', 'an empty queue means nothing left to skip');
  assert.ok(skip.job_id);

  const stop = await handleMessage(messageFor('stop', ADMIN_USER), { api, db });
  assert.equal(stop.action, 'stop');
  assert.equal(stop.state, 'stopped');

  const rows = await db.all('SELECT type FROM jobs ORDER BY created_at ASC');
  assert.deepEqual(rows.map((r) => r.type), ['runtime.play', 'runtime.skip', 'runtime.stop']);

  const usage = await handleMessage(
    { ...messageFor('play', ADMIN_USER), text: '/play', reply_to_message: undefined },
    { api, db },
  );
  assert.equal(usage.action, 'play_usage');
});

test('moderation commands persist to SQLite and call the Bot API', async () => {
  const db = await makeDb();

  const modSink = [];
  const api = makeApi(modSink);
  const target = 444;

  const ban = await handleMessage(messageFor('ban', ADMIN_USER), { api, db });
  assert.equal(ban.ok, true);
  assert.equal(ban.banned, true);
  assert.ok(modSink.some((c) => c.method === 'banChatMember' && c.params.user_id === target));

  const mute = await handleMessage(messageFor('tmute', ADMIN_USER), { api, db });
  assert.equal(mute.muted, true);
  assert.equal(mute.duration_sec, 300);

  const warn = await handleMessage(messageFor('warn', ADMIN_USER), { api, db });
  assert.equal(warn.count, 1);
  const warns = await handleMessage(messageFor('warns', ADMIN_USER), { api, db });
  assert.equal(warns.warns.length, 1);

  const lock = await handleMessage({ ...messageFor('lock', ADMIN_USER), text: '/lock url photo test' }, { api, db });
  assert.deepEqual(lock.saved, ['url', 'photo']);
  assert.deepEqual(lock.unknown, ['test']);

  const welcome = await handleMessage({ ...messageFor('setwelcome', ADMIN_USER), text: '/setwelcome Hello {first}' }, { api, db });
  assert.equal(welcome.value, 'Hello {first}');
  const stored = await db.get('SELECT value FROM chat_settings WHERE chat_id = ? AND key = ?', [CHAT_ID, 'welcome_text']);
  assert.equal(stored.value, 'Hello {first}');
});

test('sudo layer persists owner state', async () => {
  const db = await makeDb();
  const api = makeApi([]);

  const sudo = await handleMessage(messageFor('addsudo', SUDO_USER), { api, db });
  assert.equal(sudo.added, true);
  assert.equal(sudo.user_id, 444);

  const list = await handleMessage(messageFor('sudolist', SUDO_USER), { api, db });
  assert.deepEqual(list.users, [SUDO_USER, 444]);

  // 444 is a sudoer now, so a global ban must refuse it as protected.
  const protectedTarget = await handleMessage(messageFor('gban', SUDO_USER), { api, db });
  assert.equal(protectedTarget.state, 'protected');

  const gbanMsg = messageFor('gban', SUDO_USER);
  gbanMsg.reply_to_message.from.id = 555;
  const gban = await handleMessage(gbanMsg, { api, db });
  assert.equal(gban.state, 'applied');
  assert.equal(gban.user_id, 555);
  const blocked = await handleMessage(messageFor('gbanned', SUDO_USER), { api, db });
  assert.deepEqual(blocked.users, [555]);

  const setVar = await handleMessage({ ...messageFor('set_var', SUDO_USER), text: '/set_var FOO bar' }, { api, db });
  assert.equal(setVar.saved, true);
  const getVar = await handleMessage({ ...messageFor('get_var', SUDO_USER), text: '/get_var FOO' }, { api, db });
  assert.equal(getVar.value, 'bar');

  const maintenance = await handleMessage({ ...messageFor('maintenance', SUDO_USER), text: '/maintenance on' }, { api, db });
  assert.equal(maintenance.enabled, true);
});

test('disabled commands and blacklisted chats are enforced', async () => {
  const db = await makeDb();
  const api = makeApi([]);

  await handleMessage({ ...messageFor('disable', ADMIN_USER), text: '/disable play' }, { api, db });

  const blocked = await handleMessage(messageFor('play', PLAIN_USER), { api, db });
  assert.equal(blocked.action, 'command_disabled');

  const adminBypass = await handleMessage(messageFor('play', ADMIN_USER), { api, db });
  assert.equal(adminBypass.action, 'queued_play');

  await db.run('INSERT INTO blacklisted_chats (chat_id, reason, added_by, created_at) VALUES (?, ?, ?, ?)', [
    CHAT_ID, 'spam', SUDO_USER, Date.now(),
  ]);
  const ignored = await handleMessage(messageFor('ping', PLAIN_USER), { api, db });
  assert.equal(ignored.action, 'ignored_blacklisted_chat');

  const sudoStillWorks = await handleMessage(messageFor('ping', SUDO_USER), { api, db });
  assert.equal(sudoStillWorks.action, 'ping');
});

test('enforcement loop deletes locked content and answers filters/AFK', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);
  const chatId = -1005550001111;
  await db.run('INSERT INTO chat_settings (chat_id, key, value, updated_at) VALUES (?, ?, ?, ?)', [chatId, 'x', 'y', Date.now()]);

  // Lock URLs, then a plain member posts a link.
  await db.run('INSERT INTO chat_locks (chat_id, lock_type, enabled, updated_at) VALUES (?, ?, 1, ?)', [chatId, 'url', Date.now()]);
  const linkMsg = {
    chat: { id: chatId, type: 'supergroup' },
    from: { id: 777, first_name: 'Spammer' },
    message_id: 10,
    text: 'free stuff https://spam.example/promo',
  };
  const deleted = await handleMessage(linkMsg, { api, db });
  assert.equal(deleted.action, 'enforced_delete');
  assert.equal(deleted.reason, 'lock');
  assert.equal(deleted.lock_type, 'url');
  assert.ok(sink.some((c) => c.method === 'deleteMessage' && c.params.message_id === 10));

  // Blacklisted word for the same chat.
  await db.run(
    'INSERT INTO chat_blacklist_words (chat_id, word, action, added_by, created_at) VALUES (?, ?, ?, ?, ?)',
    [chatId, 'badword', 'delete', SUDO_USER, Date.now()],
  );
  const wordMsg = {
    chat: { id: chatId, type: 'supergroup' },
    from: { id: 778, first_name: 'Member' },
    message_id: 11,
    text: 'you badword person',
  };
  const wordDeleted = await handleMessage(wordMsg, { api, db });
  assert.equal(wordDeleted.reason, 'blacklist_word');

  // Saved filter responds with its content.
  await db.run(
    'INSERT INTO filters (chat_id, keyword, content, source_message_id, updated_at) VALUES (?, ?, ?, ?, ?)',
    [chatId, 'docs', '<b>Docs</b> at example.com', null, Date.now()],
  );
  const filterMsg = {
    chat: { id: chatId, type: 'supergroup' },
    from: { id: 779, first_name: 'Member' },
    message_id: 12,
    text: 'where are the docs',
  };
  const replied = await handleMessage(filterMsg, { api, db });
  assert.equal(replied.action, 'filter_reply');
  assert.equal(replied.keyword, 'docs');

  // AFK notice when replying to an AFK user.
  await db.run(
    'INSERT INTO afk_state (chat_id, user_id, reason, started_at) VALUES (?, ?, ?, ?)',
    [chatId, 780, 'lunch', Date.now()],
  );
  const afkMsg = {
    chat: { id: chatId, type: 'supergroup' },
    from: { id: 779, first_name: 'Member' },
    message_id: 13,
    text: 'are you there',
    reply_to_message: { message_id: 9, from: { id: 780, first_name: 'AFKUser' } },
  };
  const afkReply = await handleMessage(afkMsg, { api, db });
  assert.equal(afkReply.action, 'afk_reply');
  assert.equal(afkReply.user_id, 780);

  // Admins bypass every lock.
  const adminLink = { ...linkMsg, from: { id: ADMIN_USER, first_name: 'Admin' }, message_id: 14 };
  const allowed = await handleMessage(adminLink, { api, db });
  assert.notEqual(allowed.action, 'enforced_delete');
});

test('every canonical command answers Telegram for both sudo and plain users', async () => {
  // Regression guard for the reply renderer: no command may finish silently.
  const { renderReply } = await import('../tgcloud/lib/replies.js');
  const { COMMAND_ALIASES } = await import('../tgcloud/lib/commands.js');
  const aliasFor = new Map();
  for (const [alias, canonical] of Object.entries(COMMAND_ALIASES)) {
    if (!aliasFor.has(canonical)) aliasFor.set(canonical, alias);
  }
  const silent = [];
  let index = 0;
  for (const canonical of ALL_CANONICAL_COMMANDS) {
    for (const userId of [SUDO_USER, PLAIN_USER]) {
      index += 1;
      const db = await makeDb();
      const sink = [];
      const api = makeApi(sink);
      const chatId = CHAT_ID - index;
      await db.run(
        'INSERT INTO chats (chat_id, title, username, lang, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
        [chatId, 'Test Group', 'testgroup', 'en', Date.now(), Date.now()],
      );
      const result = await handleMessage({
        chat: { id: chatId, type: 'supergroup', title: 'Test Group' },
        from: { id: userId, first_name: 'Tester', username: 'tester' },
        message_id: 42,
        text: `/${aliasFor.get(canonical) || canonical} 123456 5m photo test`,
        reply_to_message: {
          message_id: 41,
          from: { id: 444, first_name: 'Target', username: 'target' },
          text: 'replied content',
        },
      }, { api, db, botUsername: 'ChisaBot' });
      const sent = sink.some((call) => call.method === 'sendMessage');
      if (!sent && !result.replied && !(typeof result.text === 'string' && result.text.trim())) {
        // Handlers that legitimately stay quiet must not be silently dropped.
        const fallback = renderReply({ canonical, result, lang: 'en' });
        if (!fallback?.text) silent.push(`${canonical}:${userId}`);
      }
    }
  }
  assert.deepEqual(silent, [], `silent commands: ${silent.join(', ')}`);
});

test('no rendered reply leaves an unfilled {n} placeholder', async () => {
  const { renderReply } = await import('../tgcloud/lib/replies.js');
  const samples = [
    ['ban', { ok: true, action: 'ban', user_id: 444, banned: true }],
    ['warn', { ok: true, action: 'warn', user_id: 444, count: 1, limit: 3, reason: 'x' }],
    ['lock', { ok: true, action: 'lock', lock_types: ['url'], unknown: ['bogus'] }],
    ['promote', { ok: true, action: 'promote', user_id: 444, promoted: true, full: true }],
    ['kickme', { ok: true, action: 'kickme', user_id: 3 }],
    ['setwelcome', { ok: true, action: 'setwelcome', value: 'hi' }],
    ['locktypes', { ok: true, action: 'locktypes', types: ['url', 'media'] }],
    ['connect', { ok: true, action: 'connect', chat_id: -100 }],
    ['export', { ok: true, action: 'export', chat_id: -100 }],
    ['import', { ok: true, action: 'import' }],
    ['blacklist', { ok: true, action: 'blacklist', word: 'spam', saved: true }],
    ['tagall', { ok: true, action: 'tagall', max_users: 12, admins_only: true }],
    ['radio', { ok: true, action: 'radio', station: 'lofi' }],
  ];
  for (const [canonical, result] of samples) {
    const reply = renderReply({ canonical, result, lang: 'en' });
    assert.ok(reply?.text, `${canonical} should render a reply`);
    assert.equal(/\{\d+\}/.test(reply.text), false, `${canonical} left a placeholder: ${reply.text}`);
  }
});
