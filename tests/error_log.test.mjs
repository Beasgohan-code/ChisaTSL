import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';

import handleMessage from '../tgcloud/handlers/message.js';
import handleCallbackQuery from '../tgcloud/handlers/callback_query.js';
import { applySchema, createSqliteAdapter } from '../tgcloud/lib/db.js';
import {
  captureError,
  clearErrors,
  clipText,
  deleteError,
  errorAlertText,
  errorDetailCard,
  errorListCard,
  errorLogChannel,
  errorStamp,
  listErrors,
  logError,
  redactSecrets,
} from '../tgcloud/lib/error_log.js';

const CHAT_ID = -1007009001;
const OWNER = 1;
const SUDOER = 2;
const MEMBER = 5;

function makeApi(sink, { failSend = false } = {}) {
  return {
    sendMessage: async (params) => {
      if (failSend) throw new Error('chat not found');
      sink.push({ ...params, kind: 'send' });
      return { message_id: 950 + sink.length };
    },
    editMessageText: async (params) => {
      sink.push({ ...params, kind: 'edit' });
      return true;
    },
    editMessageReplyMarkup: async (params) => {
      sink.push({ ...params, kind: 'markup' });
      return true;
    },
    answerCallbackQuery: async (params) => {
      sink.push({ ...params, kind: 'answer' });
      return true;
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

let seq = 1800;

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

async function press(db, api, data, from = SUDOER) {
  return handleCallbackQuery({
    id: `q-${data}-${seq}`,
    from: { id: from, first_name: 'Tester' },
    data,
    message: { message_id: 7, chat: { id: CHAT_ID, type: 'supergroup', title: 'Home' } },
  }, { api, db, isSudo: from === SUDOER || from === OWNER });
}

const lastEdit = (sink) => sink.filter((item) => item.kind === 'edit').at(-1);
const lastAnswer = (sink) => sink.filter((item) => item.kind === 'answer').at(-1);
const lastText = (sink) => sink.at(-1)?.text ?? '';

test('secrets are redacted before they reach the log or the alert', async () => {
  assert.equal(redactSecrets('GET /x?token=abc123&page=2'), 'GET /x?token=***&page=2');
  assert.equal(redactSecrets('api_key=deadbeef'), 'api_key=***');
  assert.equal(redactSecrets('Authorization: Bearer eyJhbGciOi.payload.sig'), 'Authorization: Bearer ***');
  assert.equal(redactSecrets('bot 123456789:AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsaw'), 'bot ***');
  assert.equal(
    redactSecrets('mongodb+srv://user:hunter2@cluster.example/db'),
    'mongodb+srv://***:***@cluster.example/db',
  );
  assert.equal(redactSecrets('plain text stays'), 'plain text stays');

  // Clipping counts astral characters as one unit, exactly like the source bot.
  assert.equal(clipText('😀😀😀', 2), '😀😀…');
  assert.equal(clipText('abc', 5), 'abc');
  assert.equal(errorStamp(0), 'unknown time');
  assert.match(errorStamp(Date.UTC(2026, 0, 2, 3, 4, 5)), /^2026-01-02 03:04:05 UTC$/);
});

test('logError stores a redacted, clipped row and returns its id', async () => {
  const db = await makeDb();
  const id = await logError(db, new Error('kaboom token=zzz'), {
    source: 'message',
    actor: { id: SUDOER, first_name: 'Tes', last_name: 'Ter' },
    chat: { id: CHAT_ID },
    target: 'play',
    extra: { api_key: 'qwerty' },
  });
  assert.ok(Number(id) > 0);
  const row = await db.get('SELECT * FROM error_logs WHERE id = ?', [id]);
  assert.equal(row.source, 'message');
  assert.equal(row.message, 'kaboom token=***');
  assert.equal(row.actor_id, SUDOER);
  assert.equal(row.actor_name, 'Tes Ter');
  assert.equal(row.chat_id, CHAT_ID);
  assert.equal(row.target, 'play');
  assert.match(row.extra, /\*\*\*/);
  assert.ok(row.created_at > 0);
});

test('captureError saves first, then alerts ERROR_LOG_CHANNEL with a Solved button', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);
  await db.run(
    'INSERT INTO sudo_vars (key, value, updated_at) VALUES (?, ?, ?)',
    ['ERROR_LOG_CHANNEL', '-1005550001', Date.now()],
  );

  const res = await captureError({
    api, db, error: new Error('boom token=abc'), source: 'message', actor: { id: MEMBER, first_name: 'M' }, chat: { id: CHAT_ID },
  });
  assert.ok(Number(res.id) > 0);
  assert.equal(res.channel, '-1005550001');
  assert.equal(res.alerted, true);

  const alert = sink.filter((item) => item.kind === 'send').at(-1);
  assert.equal(alert.chat_id, '-1005550001');
  assert.match(alert.text, /🚨 <b>Runtime Error Alert<\/b>/);
  assert.match(alert.text, /boom token=\*\*\*/);
  assert.match(alert.text, /Open \/errors/);
  assert.equal(alert.reply_markup.inline_keyboard[0][0].callback_data, `err_solve:${res.id}`);
});

test('alerts stay silent when the channel is unset, equals the chat, or fails', async () => {
  const emptyDb = await makeDb();
  const emptySink = [];
  const unset = await captureError({ api: makeApi(emptySink), db: emptyDb, error: new Error('x'), source: 's' });
  assert.equal(unset.channel, null);
  assert.equal(unset.alerted, false);
  assert.equal(emptySink.filter((item) => item.kind === 'send').length, 0);

  const sameDb = await makeDb();
  await sameDb.run(
    'INSERT INTO chat_settings (chat_id, key, value, updated_at) VALUES (0, ?, ?, ?)',
    ['error_log_channel', String(CHAT_ID), Date.now()],
  );
  const sameSink = [];
  const same = await captureError({
    api: makeApi(sameSink), db: sameDb, error: new Error('x'), source: 's', chat: { id: CHAT_ID },
  });
  assert.equal(same.channel, String(CHAT_ID));
  assert.equal(same.alerted, false, 'the chat that already saw the failure is skipped');

  const failDb = await makeDb();
  await failDb.run(
    'INSERT INTO chat_settings (chat_id, key, value, updated_at) VALUES (0, ?, ?, ?)',
    ['error_log_channel', '-1005550002', Date.now()],
  );
  const failed = await captureError({
    api: makeApi([], { failSend: true }), db: failDb, error: new Error('x'), source: 's',
  });
  assert.equal(failed.alerted, false);
  assert.ok(Number(failed.id) > 0, 'the row is saved even when the alert fails');
  assert.equal((await listErrors(failDb)).total, 1);
});

test('the alert text renders actor, chat, target, details and stack', async () => {
  const text = errorAlertText({
    source: 'callback_query',
    error: Object.assign(new Error('nope'), { stack: 'Error: nope\n  at x' }),
    actor: { id: MEMBER, first_name: 'Mem', last_name: 'Ber' },
    chat: { id: CHAT_ID },
    target: 'ADMIN Skip',
    extra: { step: 2 },
    at: Date.UTC(2026, 4, 6, 7, 8, 9),
  });
  assert.match(text, /<b>Time:<\/b> <code>2026-05-06 07:08:09 UTC<\/code>/);
  assert.match(text, new RegExp(`<a href="tg://user\\?id=${MEMBER}">Mem Ber</a>`));
  assert.match(text, new RegExp(`<b>Chat:</b> <code>${CHAT_ID}</code>`));
  assert.match(text, /<b>Target:<\/b> <code>ADMIN Skip<\/code>/);
  assert.match(text, /<b>Details:<\/b> <code>\{"step":2\}<\/code>/);
  assert.match(text, /<b>Stack trace<\/b>|at x/);
});

test('the list card pages five at a time with Newer/Older and Clear All', async () => {
  const db = await makeDb();
  for (let i = 1; i <= 7; i += 1) {
    await logError(db, new Error(`e${i}`), { source: 'test' });
  }
  const first = await errorListCard(db, 0);
  assert.equal(first.total, 7);
  assert.equal(first.pages, 2);
  assert.equal(first.rows.length, 5);
  assert.match(first.text, /<b>#7<\/b>/, 'newest first');
  assert.match(first.text, /<b>Total:<\/b> <code>7<\/code>  •  <b>Page:<\/b> <code>1\/2<\/code>/);
  const rows = first.markup.inline_keyboard;
  assert.deepEqual(rows[0].map((b) => b.callback_data), ['err_view:7:0', 'err_view:6:0', 'err_view:5:0', 'err_view:4:0', 'err_view:3:0']);
  assert.deepEqual(rows[1].map((b) => b.callback_data), ['err_list:1'], 'page 1 only offers Older');
  assert.deepEqual(rows[2].map((b) => b.callback_data), ['err_list:0', 'err_ask']);
  assert.equal(rows[3][0].callback_data, 'close');

  const second = await errorListCard(db, 1);
  assert.equal(second.rows.length, 2);
  assert.deepEqual(second.markup.inline_keyboard[1].map((b) => b.callback_data), ['err_list:0'], 'page 2 only offers Newer');

  const clamped = await errorListCard(db, 99);
  assert.equal(clamped.page, 1, 'a stale button clamps to the last page');

  await clearErrors(db);
  const empty = await errorListCard(db, 0);
  assert.match(empty.text, /No errors\. Everything looks healthy\./);
  assert.ok(!empty.text.includes('Total:'));
  assert.deepEqual(empty.markup.inline_keyboard[0].map((b) => b.callback_data), ['err_list:0']);
});

test('the detail card shows the row and falls back to the list when it is gone', async () => {
  const db = await makeDb();
  const id = await logError(db, new Error('detail me'), {
    source: 'message', actor: { id: MEMBER, first_name: 'Mem' }, chat: { id: CHAT_ID }, target: 'play',
  });
  const card = await errorDetailCard(db, id, 0);
  assert.match(card.text, new RegExp(`🐞 <b>Error #${id}</b>`));
  assert.match(card.text, /<b>Source:<\/b> <code>message<\/code>/);
  assert.match(card.text, new RegExp(`<a href="tg://user\\?id=${MEMBER}">Mem</a>`));
  assert.match(card.text, /<b>Message<\/b>\n<pre>detail me<\/pre>/);
  assert.deepEqual(card.markup.inline_keyboard[0].map((b) => b.callback_data), [`err_list:0`, `err_del:${id}:0`]);

  await deleteError(db, id);
  const gone = await errorDetailCard(db, id, 0);
  assert.match(gone.text, /That error was already deleted/);
});

test('/errors is sudo-only and renders the card', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);
  await logError(db, new Error('visible'), { source: 'message' });

  const denied = await run(db, api, '/errors', MEMBER);
  assert.equal(denied.action, 'sudo_only');
  assert.equal(lastText(sink), '🚫 This command is for sudo/owner only.');

  const allowed = await run(db, api, '/errors');
  assert.equal(allowed.action, 'errors');
  assert.match(lastText(sink), /🚨 <b>Error Logs<\/b>/);
  assert.match(lastText(sink), /visible/);

  const alias = await run(db, api, '/err');
  assert.equal(alias.action, 'errors');
});

test('/errors <page> clamps and /errors channel points the alerts elsewhere', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);
  for (let i = 1; i <= 6; i += 1) await logError(db, new Error(`e${i}`), { source: 'test' });

  const page2 = await run(db, api, '/errors 2');
  assert.equal(page2.page, 1);
  assert.match(lastText(sink), /<b>Page:<\/b> <code>2\/2<\/code>/);

  const tooFar = await run(db, api, '/errors 9');
  assert.equal(tooFar.page, 1, 'page numbers are clamped');

  const withId = await run(db, api, '/errors channel -1006660001');
  assert.equal(withId.state, 'channel');
  assert.equal(withId.channel_id, -1006660001);
  assert.equal(await errorLogChannel(db), '-1006660001');
  assert.match(lastText(sink), /Error alerts now go to <code>-1006660001<\/code>/);

  const here = await run(db, api, '/errors channel');
  assert.equal(here.channel_id, CHAT_ID, 'no id means this chat');
});

test('the err_* callbacks list, view, delete and clear the log', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);
  const firstId = await logError(db, new Error('one'), { source: 'a' });
  const secondId = await logError(db, new Error('two'), { source: 'b' });

  const listed = await press(db, api, 'err_list:0');
  assert.equal(listed.action, 'err_list');
  assert.equal(listed.total, 2);
  assert.match(lastEdit(sink).text, /<b>#2<\/b>/);

  const view = await press(db, api, `err_view:${firstId}:0`);
  assert.equal(view.action, 'err_view');
  assert.equal(view.id, firstId);
  assert.match(lastEdit(sink).text, /🐞 <b>Error #1<\/b>/);

  const deleted = await press(db, api, `err_del:${firstId}:0`);
  assert.equal(deleted.action, 'err_del');
  assert.equal(deleted.total, 1);
  assert.match(lastEdit(sink).text, /✅ <b>Deleted #1<\/b>/);
  assert.equal(await db.get('SELECT id FROM error_logs WHERE id = ?', [firstId]), null);

  const asked = await press(db, api, 'err_ask');
  assert.equal(asked.action, 'err_ask');
  assert.equal(asked.total, 1);
  assert.match(lastEdit(sink).text, /Delete every saved error\?/);
  assert.deepEqual(lastEdit(sink).reply_markup.inline_keyboard[0].map((b) => b.callback_data), ['err_clear', 'err_list:0']);
  assert.equal((await listErrors(db)).total, 1, 'asking alone never deletes');

  const cleared = await press(db, api, 'err_clear');
  assert.equal(cleared.action, 'err_clear');
  assert.equal(cleared.cleared, 1);
  assert.match(lastEdit(sink).text, /All errors cleared/);
  assert.equal((await listErrors(db)).total, 0);
  assert.ok(secondId > firstId);
});

test('err_solve deletes the row, toasts and stamps the alert message', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);
  const id = await logError(db, new Error('solve me'), { source: 'test' });

  const solved = await press(db, api, `err_solve:${id}`);
  assert.equal(solved.action, 'err_solve');
  assert.equal(solved.id, id);
  assert.equal(lastAnswer(sink).text, 'Marked as solved and deleted');
  assert.equal(await db.get('SELECT id FROM error_logs WHERE id = ?', [id]), null);
  const markup = sink.filter((item) => item.kind === 'markup').at(-1);
  assert.equal(markup.reply_markup.inline_keyboard[0][0].callback_data, 'err_done');
  assert.match(markup.reply_markup.inline_keyboard[0][0].text, /Solved by Tester/);

  const done = await press(db, api, 'err_done');
  assert.equal(done.action, 'err_done');
});

test('a non-staff press only gets the sudo_only alert', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);
  await logError(db, new Error('hidden'), { source: 'test' });

  const res = await press(db, api, 'err_list:0', MEMBER);
  assert.equal(res.ok, false);
  assert.equal(res.error, 'sudo_only');
  assert.equal(lastAnswer(sink).text, '🚫 This command is for sudo/owner only.');
  assert.equal(lastAnswer(sink).show_alert, true);
  assert.equal(sink.filter((item) => item.kind === 'edit').length, 0, 'nothing is rendered');
});

test('a throwing message handler is logged and answered, not crashed', async () => {
  const db = await makeDb();
  const sink = [];
  let tripped = false;
  // One poisoned read: the dispatcher's language lookup dies mid-command.
  const failingDb = {
    ...db,
    get: async (sql, params) => {
      if (!tripped && /FROM chat_settings/.test(sql)) {
        tripped = true;
        throw new Error('db down token=leak');
      }
      return db.get(sql, params);
    },
  };

  const res = await run(failingDb, makeApi(sink), '/start');
  assert.equal(res.ok, false);
  assert.equal(res.action, 'error');
  assert.match(String(res.error), /db down/);

  const { rows } = await listErrors(db);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].source, 'message');
  assert.match(rows[0].message, /db down token=\*\*\*/);
  assert.equal(rows[0].actor_id, SUDOER);
  assert.equal(rows[0].chat_id, CHAT_ID);
});

test('a throwing callback handler is logged and answered with an alert', async () => {
  const db = await makeDb();
  const sink = [];
  const api = {
    ...makeApi(sink),
    editMessageReplyMarkup: async () => {
      throw new Error('edit failed');
    },
  };

  const res = await press(db, api, `PanelMarkup v1|${CHAT_ID}`);
  assert.equal(res.ok, false);
  assert.equal(res.action, 'error');
  const { rows } = await listErrors(db);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].source, 'callback_query');
  assert.match(rows[0].extra, /PanelMarkup/);
  assert.match(lastAnswer(sink).text, /Something went wrong/);
});
