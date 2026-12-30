import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';

import handleCallbackQuery from '../tgcloud/handlers/callback_query.js';
import handleMessage from '../tgcloud/handlers/message.js';
import handleChatMember from '../tgcloud/handlers/chat_member.js';
import handleChatJoinRequest from '../tgcloud/handlers/chat_join_request.js';
import handleInlineQuery from '../tgcloud/handlers/inline_query.js';
import { applySchema, createSqliteAdapter } from '../tgcloud/lib/db.js';
import * as ui from '../tgcloud/lib/ui.js';
import { t } from '../tgcloud/lib/i18n.js';

const SUDO_USER = 1;
const CHAT_ID = -1001234567890;

async function makeDb() {
  const db = createSqliteAdapter(new DatabaseSync(':memory:'));
  await applySchema(db);
  await db.run('INSERT INTO sudo_users (user_id, added_by, created_at) VALUES (?, ?, ?)', [SUDO_USER, SUDO_USER, Date.now()]);
  return db;
}

function makeApi(sink) {
  const rec = (name) => async (params) => {
    sink.push({ method: name, params });
    return {};
  };
  return {
    sendMessage: async (params) => {
      sink.push({ method: 'sendMessage', params });
      return { message_id: 600 + sink.length, chat: params.chat_id ? { id: params.chat_id } : undefined };
    },
    editMessageText: rec('editMessageText'),
    editMessageReplyMarkup: rec('editMessageReplyMarkup'),
    answerCallbackQuery: rec('answerCallbackQuery'),
    deleteMessage: rec('deleteMessage'),
    getChatMember: async () => ({ status: 'administrator' }),
    answerInlineQuery: rec('answerInlineQuery'),
  };
}

/** Collect every `callback_data` emitted by every keyboard builder in ui.js. */
function allCallbackData() {
  const keyboards = [
    ui.buildStartKeyboard({ botUsername: 'ChisaBot' }),
    ui.buildGroupStartPanel({ botUsername: 'ChisaBot' }),
    ui.buildSupportGroupMarkup({}),
    ui.buildPrivateHelpPanel({ botUsername: 'ChisaBot' }),
    ui.buildHelpGridKeyboard(0),
    ui.buildHelpGridKeyboard(1),
    ui.buildHelpGridKeyboard(0, { close: false }),
    ui.buildPlayerKeyboard({ chatId: CHAT_ID, vidid: 'v1' }),
    ui.buildControlsMenuKeyboard({ chatId: CHAT_ID, vidid: 'v1', page: 0 }),
    ui.buildControlsMenuKeyboard({ chatId: CHAT_ID, vidid: 'v1', page: 1 }),
    ui.buildControlsMenuKeyboard({ chatId: CHAT_ID, vidid: 'v1', page: 2 }),
    ui.buildSettingMarkup(),
    ui.buildAudioQualityMarkup('HIGH'),
    ui.buildVideoQualityMarkup('HD_720p'),
    ui.buildAuthUsersMarkup(false),
    ui.buildPlaymodeUsersMarkup({}),
    ui.buildCleanmodeSettingsMarkup({}),
    ui.buildInstantplayMarkup(true),
    ui.buildStatsButtons(true),
    ui.buildStatsButtons(false),
    ui.buildGetStatsMarkup(),
    ui.buildBackStatsButtons(),
    ui.buildQueueMarkup('vid1', 'g'),
    ui.buildQueueBackMarkup('g'),
    ui.buildAutoplayMarkup(CHAT_ID, true),
    ui.buildLanguagesKeyboard('en'),
  ];
  const out = new Set();
  for (const kb of keyboards) {
    for (const row of kb.inline_keyboard) {
      for (const button of row) {
        if (button.callback_data) out.add(button.callback_data);
      }
    }
  }
  return [...out];
}

test('every callback the keyboards emit is handled by callback_query', async () => {
  const db = await makeDb();
  const callbacks = allCallbackData();
  assert.ok(callbacks.length > 40, `expected a rich keyboard surface, got ${callbacks.length}`);

  const unhandled = [];
  for (const data of callbacks) {
    const sink = [];
    const api = makeApi(sink);
    const res = await handleCallbackQuery(
      { id: `cb-${data}`, data, message: { chat: { id: CHAT_ID, type: 'supergroup' }, message_id: 7 }, from: { id: SUDO_USER } },
      { api, db, isSudo: true },
    );
    if (res.action === 'unknown_callback' || res.ok === false && res.error === 'unknown_callback') {
      unhandled.push(data);
    }
  }
  assert.deepEqual(unhandled, [], `unhandled callbacks: ${unhandled.join(', ')}`);
});

test('bot stats and queued-list callbacks work end to end', async () => {
  const db = await makeDb();
  await db.run('INSERT INTO users (user_id, first_name, created_at, updated_at) VALUES (?, ?, ?, ?)', [5, 'A', Date.now(), Date.now()]);
  await db.run('INSERT INTO queues (chat_id, position, track_id, title, duration_sec, source, media_mode, requested_by, requested_by_name, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', [
    CHAT_ID, 1, 't1', 'First Song', 200, 'youtube', 'audio', 5, 'Alice', Date.now(),
  ]);
  await db.run('INSERT INTO queues (chat_id, position, track_id, title, duration_sec, source, media_mode, requested_by, requested_by_name, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', [
    CHAT_ID, 2, 't2', 'Second Song', 180, 'youtube', 'audio', 6, 'Bob', Date.now(),
  ]);

  const sink = [];
  const api = makeApi(sink);

  const stats = await handleCallbackQuery(
    { id: 'cb-stats', data: 'bot_stats_sudo', message: { chat: { id: CHAT_ID }, message_id: 3 }, from: { id: SUDO_USER } },
    { api, db, isSudo: true },
  );
  assert.equal(stats.action, 'bot_stats_sudo');
  const statsText = sink.find((c) => c.method === 'editMessageText')?.params.text || '';
  assert.match(statsText, /Users: <b>1<\/b>/);
  assert.match(statsText, /Pending jobs: <b>0<\/b>/);

  const notSudo = await handleCallbackQuery(
    { id: 'cb-stats2', data: 'bot_stats_sudo', message: { chat: { id: CHAT_ID }, message_id: 3 }, from: { id: 9 } },
    { api, db, isSudo: false },
  );
  assert.equal(notSudo.ok, false);
  assert.equal(notSudo.error, 'sudo_only');

  const queued = await handleCallbackQuery(
    { id: 'cb-q', data: 'GetQueued g|vid1', message: { chat: { id: CHAT_ID }, message_id: 4 } },
    { api, db },
  );
  assert.equal(queued.queued, 2);
  const queueEdit = sink.filter((c) => c.method === 'editMessageText').pop();
  assert.match(queueEdit.params.text, /First Song/);
  assert.equal(queueEdit.params.reply_markup.inline_keyboard[0][0].callback_data, 'qdel 1|g');

  const del = await handleCallbackQuery(
    { id: 'cb-qdel', data: 'qdel 1|g', message: { chat: { id: CHAT_ID }, message_id: 4 } },
    { api, db },
  );
  assert.equal(del.ok, true);
  const remaining = await db.all('SELECT title FROM queues WHERE chat_id = ?', [CHAT_ID]);
  assert.deepEqual(remaining.map((r) => r.title), ['First Song']);
});

test('localized captions are the upstream templates, never raw keys', () => {
  // setting_1 upstream: {0} = chat title, {1} = chat id.
  const rendered = t('settings_caption', ['My Group', -100123]);
  assert.match(rendered, /Group:<\/b> My Group/);
  assert.match(rendered, /Group ID:<\/b> <code>-100123<\/code>/);
  assert.doesNotMatch(rendered, /settings_caption|\{0\}|\{1\}/);

  // lang_1 upstream.
  assert.match(t('language_caption'), /Choose your language/);

  // start_1 upstream with {0} = bot mention.
  const start = t('start_caption', { 0: '@ChisaBot' });
  assert.match(start, /@ChisaBot/);
  assert.doesNotMatch(start, /\{0\}/);

  // help_1 / help_2 are different in private vs group.
  assert.notEqual(t('help_private_caption'), t('help_group_caption'));
  assert.doesNotMatch(t('help_private_caption'), /help_private_caption/);

  // Premium emoji can be stripped for non-premium bots.
  const plain = t('start_caption', { 0: '@ChisaBot' }, { premium: false });
  assert.doesNotMatch(plain, /<tg-emoji/);
  assert.match(plain, /✨/);
});

test('chat_member, join request and inline query handlers respond', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);

  const joined = await handleChatMember(
    {
      chat: { id: CHAT_ID, type: 'supergroup', title: 'Group' },
      new_chat_member: { status: 'member', user: { id: 500, first_name: 'Newbie' } },
      old_chat_member: { status: 'left', user: { id: 500, first_name: 'Newbie' } },
    },
    { api, db },
  );
  assert.equal(joined.ok, true);

  const joinReq = await handleChatJoinRequest(
    {
      chat: { id: CHAT_ID, type: 'supergroup', title: 'Group' },
      from: { id: 501, first_name: 'Requester', username: 'req' },
    },
    { api, db },
  );
  assert.equal(joinReq.ok, true);

  const inline = await handleInlineQuery(
    { id: 'iq1', query: 'lofi beats', from: { id: 77 } },
    { api, db },
  );
  assert.equal(inline.ok, true);
  assert.ok(Array.isArray(inline.results));
});

test('raid shield declines join requests only when enabled', async () => {
  const db = await makeDb();
  const sink = [];
  const api = { ...makeApi(sink), declineChatJoinRequest: async (p) => sink.push({ method: 'declineChatJoinRequest', params: p }) };

  // Default: requests are allowed.
  const allowed = await handleChatJoinRequest(
    { chat: { id: CHAT_ID, type: 'supergroup' }, from: { id: 900, first_name: 'A' } },
    { api, db },
  );
  assert.equal(allowed.action, 'allowed');

  // `/raid on` must flip the same key the join-request handler reads.
  await handleMessage(
    { chat: { id: CHAT_ID, type: 'supergroup' }, from: { id: 2, first_name: 'Admin' }, text: '/raid on' },
    { api, db },
  );
  const declined = await handleChatJoinRequest(
    { chat: { id: CHAT_ID, type: 'supergroup' }, from: { id: 901, first_name: 'B' } },
    { api, db },
  );
  assert.equal(declined.action, 'declined');
  assert.ok(sink.some((c) => c.method === 'declineChatJoinRequest' && c.params.user_id === 901));

  // `/raid off` restores normal joins.
  await handleMessage(
    { chat: { id: CHAT_ID, type: 'supergroup' }, from: { id: 2, first_name: 'Admin' }, text: '/raid off' },
    { api, db },
  );
  const allowedAgain = await handleChatJoinRequest(
    { chat: { id: CHAT_ID, type: 'supergroup' }, from: { id: 902, first_name: 'C' } },
    { api, db },
  );
  assert.equal(allowedAgain.action, 'allowed');
});

test('welcome and goodbye greetings render placeholders and honour clean mode', async () => {
  const db = await makeDb();
  const sink = [];
  const api = {
    ...makeApi(sink),
    sendMessage: async (params) => {
      sink.push({ method: 'sendMessage', params });
      return { message_id: 100 + sink.length };
    },
  };

  await handleMessage(
    { chat: { id: CHAT_ID, type: 'supergroup', title: 'Chisa HQ' }, from: { id: 2, first_name: 'Admin' }, text: '/setwelcome Hi {mention}, welcome to <b>{chat}</b> ({count} here)' },
    { api, db },
  );

  const joined = await handleChatMember(
    {
      chat: { id: CHAT_ID, type: 'supergroup', title: 'Chisa HQ' },
      old_chat_member: { status: 'left', user: { id: 555, first_name: 'Nina' } },
      new_chat_member: { status: 'member', user: { id: 555, first_name: 'Nina' } },
    },
    { api, db },
  );
  assert.equal(joined.action, 'welcome');
  const welcomeText = sink.filter((c) => c.method === 'sendMessage').pop().params.text;
  assert.match(welcomeText, /Hi <a href="tg:\/\/user\?id=555">Nina<\/a>, welcome to <b>Chisa HQ<\/b>/);

  // Clean-welcome deletes the previous greeting before sending the next one.
  await handleMessage(
    { chat: { id: CHAT_ID, type: 'supergroup', title: 'Chisa HQ' }, from: { id: 2, first_name: 'Admin' }, text: '/cleanwelcome on' },
    { api, db },
  );
  await handleChatMember(
    {
      chat: { id: CHAT_ID, type: 'supergroup', title: 'Chisa HQ' },
      old_chat_member: { status: 'left', user: { id: 556, first_name: 'Omar' } },
      new_chat_member: { status: 'member', user: { id: 556, first_name: 'Omar' } },
    },
    { api, db },
  );
  assert.ok(sink.some((c) => c.method === 'deleteMessage'));

  const goodbye = await handleChatMember(
    {
      chat: { id: CHAT_ID, type: 'supergroup', title: 'Chisa HQ' },
      old_chat_member: { status: 'member', user: { id: 557, first_name: 'Pia' } },
      new_chat_member: { status: 'left', user: { id: 557, first_name: 'Pia' } },
    },
    { api, db },
  );
  assert.equal(goodbye.action, 'goodbye');
  const goodbyeText = sink.filter((c) => c.method === 'sendMessage').pop().params.text;
  assert.match(goodbyeText, /Pia left <b>Chisa HQ<\/b>/);
});

test('guard schedules delayed deletion jobs that guardian_sweep executes', async () => {
  const { default: guardianSweep } = await import('../tgcloud/tasks/guardian_sweep.js');
  const db = await makeDb();
  const sink = [];
  const api = { ...makeApi(sink), getChatMember: async () => ({ status: 'member' }) };

  const guard = await handleMessage(
    { chat: { id: CHAT_ID, type: 'supergroup' }, from: { id: SUDO_USER, first_name: 'Owner' }, text: '/guard 5m' },
    { api, db },
  );
  assert.equal(guard.ok, true);
  assert.equal(guard.settings.enabled, 1);

  const memberMsg = {
    chat: { id: CHAT_ID, type: 'supergroup' },
    from: { id: 808, first_name: 'Member' },
    message_id: 77,
    text: 'hello there',
  };
  const scheduled = await handleMessage(memberMsg, { api, db });
  assert.equal(scheduled.action, 'guardian_scheduled');
  assert.equal(scheduled.delay_sec, 300);

  const rows = await db.all('SELECT * FROM guardian_jobs WHERE chat_id = ?', [CHAT_ID]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].status, 'pending');

  // Nothing due yet.
  const early = await guardianSweep({ api, db });
  assert.equal(early.processed, 0);

  // Force the job due and sweep again.
  await db.run('UPDATE guardian_jobs SET due_at = ? WHERE chat_id = ?', [Date.now() - 1000, CHAT_ID]);
  const swept = await guardianSweep({ api, db });
  assert.equal(swept.processed, 1);
  assert.ok(sink.some((c) => c.method === 'deleteMessage' && c.params.message_id === 77));
  const done = await db.get('SELECT status FROM guardian_jobs WHERE chat_id = ?', [CHAT_ID]);
  assert.equal(done.status, 'done');
});


test('help drill-down renders the upstream category bodies', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);

  const auth = await handleCallbackQuery(
    { id: 'h1', data: 'help_helper(Auth,0,1)', message: { chat: { id: CHAT_ID }, message_id: 9 }, from: { id: 1 } },
    { api, db, isSudo: true },
  );
  assert.equal(auth.action, 'help_category');
  assert.equal(auth.category, 'Auth');
  const authText = sink.find((c) => c.method === 'editMessageText').params.text;
  assert.match(authText, /AUTH LIST of the Group/);
  assert.match(authText, /\/auth/);

  const locks = await handleCallbackQuery(
    { id: 'h2', data: 'help_module(locks,0,1)', message: { chat: { id: CHAT_ID }, message_id: 9 }, from: { id: 1 } },
    { api, db, isSudo: true },
  );
  assert.equal(locks.category, 'Locks');
  const locksText = sink.filter((c) => c.method === 'editMessageText').pop().params.text;
  assert.match(locksText, /\/unlock/);

  const prev = await handleCallbackQuery(
    { id: 'h3', data: 'help_prev(0,1)', message: { chat: { id: CHAT_ID }, message_id: 9 }, from: { id: 1 } },
    { api, db, isSudo: true },
  );
  assert.equal(prev.action, 'help_prev');
  assert.equal(prev.page, 0);

  const next = await handleCallbackQuery(
    { id: 'h4', data: 'help_next(1,1)', message: { chat: { id: CHAT_ID }, message_id: 9 }, from: { id: 1 } },
    { api, db, isSudo: true },
  );
  assert.equal(next.maxPages, 2);

  const backHelper = await handleCallbackQuery(
    { id: 'h5', data: 'settings_back_helper', message: { chat: { id: CHAT_ID }, message_id: 9 }, from: { id: 1 } },
    { api, db, isSudo: true },
  );
  assert.equal(backHelper.ok, true);

  const settingsHelper = await handleCallbackQuery(
    { id: 'h6', data: 'settings_helper', message: { chat: { id: CHAT_ID }, message_id: 9 }, from: { id: 1 } },
    { api, db, isSudo: true },
  );
  assert.equal(settingsHelper.action, 'settings_helper');
});

test('group and private /start and /help use the matching panel', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);

  await handleMessage({ chat: { id: CHAT_ID, type: 'supergroup', title: 'G' }, from: { id: 1 }, text: '/start' }, { api, db });
  const groupStart = sink.filter((c) => c.method === 'sendMessage').pop().params.reply_markup;
  assert.equal(groupStart.inline_keyboard[0].length, 2);
  assert.equal(groupStart.inline_keyboard[0][1].callback_data, 'settings_helper');

  await handleMessage({ chat: { id: 5, type: 'private' }, from: { id: 1 }, text: '/start' }, { api, db });
  const privateStart = sink.filter((c) => c.method === 'sendMessage').pop().params.reply_markup;
  assert.equal(privateStart.inline_keyboard.length, 4);
  assert.equal(privateStart.inline_keyboard[2][0].callback_data, 'LG');
  assert.equal(privateStart.inline_keyboard[3][0].callback_data, 'settings_back_helper');

  await handleMessage({ chat: { id: CHAT_ID, type: 'supergroup', title: 'G' }, from: { id: 1 }, text: '/help' }, { api, db });
  const groupHelp = sink.filter((c) => c.method === 'sendMessage').pop().params.reply_markup;
  assert.match(groupHelp.inline_keyboard[0][0].url, /\?start=help$/);

  await handleMessage({ chat: { id: 5, type: 'private' }, from: { id: 1 }, text: '/help' }, { api, db });
  const privateHelp = sink.filter((c) => c.method === 'sendMessage').pop().params.reply_markup;
  assert.equal(privateHelp.inline_keyboard.length, 7);

  await handleMessage({ chat: { id: 5, type: 'private' }, from: { id: 1 }, text: '/ping' }, { api, db });
  // `/ping` sends the `ping_check_title` probe, then edits it to the status panel.
  const edits = sink.filter((c) => c.method === 'editMessageText');
  const pingMarkup = (edits.length ? edits : sink.filter((c) => c.method === 'sendMessage')).pop().params.reply_markup;
  assert.equal(pingMarkup.inline_keyboard[0][0].text, 'sᴜᴘᴘᴏʀᴛ');
});


test('player panel callbacks map to runtime jobs and page navigation', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);
  await db.run(
    'INSERT INTO playback_sessions (chat_id, status, current_track_json, position_sec, duration_sec, autoplay, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [CHAT_ID, 'playing', JSON.stringify({ title: 'Song', duration_sec: 200 }), 30, 200, 1, Date.now()],
  );

  const skip = await handleCallbackQuery(
    { id: 'p1', data: `ADMIN Skip|${CHAT_ID}`, message: { chat: { id: CHAT_ID }, message_id: 3 }, from: { id: 1 } },
    { api, db, isSudo: true },
  );
  assert.equal(skip.admin_action, 'Skip');
  const job = await db.get('SELECT type FROM jobs WHERE job_id = ?', [skip.job_id]);
  assert.equal(job.type, 'runtime.skip');

  const seek = await handleCallbackQuery(
    { id: 'p2', data: `ADMIN 1|${CHAT_ID}`, message: { chat: { id: CHAT_ID }, message_id: 3 }, from: { id: 1 } },
    { api, db, isSudo: true },
  );
  assert.equal(seek.ok, true);
  const seekJob = JSON.parse((await db.get('SELECT payload_json FROM jobs WHERE job_id = ?', [seek.job_id])).payload_json);
  assert.equal(seekJob.seek_seconds, 10);

  const vote = await handleCallbackQuery(
    { id: 'p3', data: `VSkip|${CHAT_ID}`, message: { chat: { id: CHAT_ID }, message_id: 3 }, from: { id: 2 } },
    { api, db },
  );
  assert.equal(vote.action, 'VSkip');

  const timer = await handleCallbackQuery(
    { id: 'p4', data: 'GetTimer', message: { chat: { id: CHAT_ID }, message_id: 3 }, from: { id: 2 } },
    { api, db },
  );
  assert.equal(timer.position_sec, 30);

  const panel = await handleCallbackQuery(
    { id: 'p5', data: `PanelMarkup v1|${CHAT_ID}`, message: { chat: { id: CHAT_ID }, message_id: 3 }, from: { id: 2 } },
    { api, db },
  );
  assert.equal(panel.action, 'PanelMarkup');
  const panelMarkup = sink.filter((c) => c.method === 'editMessageReplyMarkup').pop().params.reply_markup;
  assert.equal(panelMarkup.inline_keyboard[0][0].callback_data, `ADMIN Pp|${CHAT_ID}`);

  const next = await handleCallbackQuery(
    { id: 'p6', data: `Pages Forw|0|v1|${CHAT_ID}`, message: { chat: { id: CHAT_ID }, message_id: 3 }, from: { id: 2 } },
    { api, db },
  );
  assert.equal(next.page, 1);
  const nextMarkup = sink.filter((c) => c.method === 'editMessageReplyMarkup').pop().params.reply_markup;
  assert.equal(nextMarkup.inline_keyboard[0][0].callback_data, `ADMIN Mute|${CHAT_ID}`);

  const main = await handleCallbackQuery(
    { id: 'p7', data: `MainMarkup v1|${CHAT_ID}`, message: { chat: { id: CHAT_ID }, message_id: 3 }, from: { id: 2 } },
    { api, db },
  );
  assert.equal(main.action, 'MainMarkup');
  const mainMarkup = sink.filter((c) => c.method === 'editMessageReplyMarkup').pop().params.reply_markup;
  assert.equal(mainMarkup.inline_keyboard.length, 6);
  assert.equal(mainMarkup.inline_keyboard[0][0].callback_data, 'GetTimer');

  const suggestions = await handleCallbackQuery(
    { id: 'p8', data: `GetSuggestions|${CHAT_ID}`, message: { chat: { id: CHAT_ID }, message_id: 3 }, from: { id: 2 } },
    { api, db },
  );
  assert.equal(suggestions.ok, true);
});
