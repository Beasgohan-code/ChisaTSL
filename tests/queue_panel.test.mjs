import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';

import handleCallbackQuery from '../tgcloud/handlers/callback_query.js';
import { applySchema, createSqliteAdapter } from '../tgcloud/lib/db.js';

const CHAT_ID = -1007003001;
const CHANNEL_ID = -1007003002;
const ADMIN = 11;
const MEMBER = 22;

async function makeDb(tracks = 4) {
  const db = createSqliteAdapter(new DatabaseSync(':memory:'));
  await applySchema(db);
  const now = Date.now();
  await db.run(
    'INSERT INTO chats (chat_id, title, username, lang, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
    [CHAT_ID, 'Home', 'home', 'en', now, now],
  );
  for (let i = 0; i < tracks; i += 1) {
    await db.run(
      `INSERT INTO queues (chat_id, position, track_id, title, duration_sec, source, requested_by, requested_by_name, created_at, media_mode)
       VALUES (?, ?, ?, ?, ?, 'youtube', ?, ?, ?, 'audio')`,
      [CHAT_ID, i, `v${i}`, `Track ${i}`, 60 + i, ADMIN, 'Ann', now],
    );
  }
  return db;
}

function makeApi(sink, status = 'administrator') {
  return {
    sendMessage: async (params) => {
      sink.push({ ...params, kind: 'send' });
      return { message_id: 1 };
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
    getChatMember: async ({ user_id }) => ({ status: user_id === ADMIN ? 'administrator' : status }),
  };
}

async function press(db, api, data, from = ADMIN) {
  return handleCallbackQuery({
    id: `q-${data}`,
    from: { id: from, first_name: 'Ann' },
    data,
    message: { message_id: 5, chat: { id: CHAT_ID, type: 'supergroup', title: 'Home' } },
  }, { api, db });
}

const lastEdit = (sink) => sink.filter((item) => item.kind === 'edit').at(-1);
const toast = (sink) => sink.filter((item) => item.kind === 'answer').at(-1);

test('GetQueued renders the queue card with remove buttons and the back row', async () => {
  const db = await makeDb(7);
  const sink = [];
  const api = makeApi(sink);

  const result = await press(db, api, `GetQueued g|vidid`);
  assert.equal(result.queued, 7);

  const edit = lastEdit(sink);
  assert.match(edit.text, /<b>ǫᴜᴇᴜᴇᴅ ᴛʀᴀᴄᴋs \(7\)<\/b>/);
  assert.match(edit.text, /▶️ <b>1\.<\/b> Track 0 <code>\[01:00\]<\/code> — Ann/);
  assert.match(edit.text, /• <b>2\.<\/b> Track 1/);

  const buttons = edit.reply_markup.inline_keyboard.flat();
  const removes = buttons.filter((b) => b.callback_data.startsWith('qdel '));
  assert.deepEqual(removes.map((b) => b.callback_data), [
    'qdel 1|g', 'qdel 2|g', 'qdel 3|g', 'qdel 4|g', 'qdel 5|g',
  ]);
  assert.equal(removes[0].text, 'ʀᴇᴍᴏᴠᴇ #2');
  assert.deepEqual(buttons.slice(-2).map((b) => b.callback_data), ['queue_back_timer g', 'close']);
});

test('GetQueued with nothing queued answers queue_2 as an alert', async () => {
  const db = await makeDb(0);
  const sink = [];
  const api = makeApi(sink);

  await press(db, api, 'GetQueued g|vidid');
  assert.match(toast(sink).text, /Queued List is empty/);
  assert.equal(toast(sink).show_alert, true);
});

test('GetQueued c uses the linked channel', async () => {
  const db = await makeDb(0);
  const now = Date.now();
  await db.run(
    'INSERT INTO chat_settings (chat_id, key, value, updated_at) VALUES (?, ?, ?, ?)',
    [CHAT_ID, 'linked_channel', String(CHANNEL_ID), now],
  );
  await db.run(
    `INSERT INTO queues (chat_id, position, track_id, title, duration_sec, source, requested_by, requested_by_name, created_at, media_mode)
     VALUES (?, 0, 'chan1', 'Channel Track', 90, 'youtube', ?, 'Ann', ?, 'audio')`,
    [CHANNEL_ID, ADMIN, now],
  );
  const sink = [];
  const api = makeApi(sink);

  const result = await press(db, api, 'GetQueued c|vidid');
  assert.equal(result.queued, 1);
  assert.match(lastEdit(sink).text, /Channel Track/);
});

test('qdel removes the track, toasts removed_track and re-renders the queue', async () => {
  const db = await makeDb(3);
  const sink = [];
  const api = makeApi(sink);

  const result = await press(db, api, 'qdel 1|g');
  assert.equal(result.removed, 'v1');
  assert.equal(toast(sink).text, 'Removed: Track 1');

  const remaining = await db.all('SELECT track_id FROM queues WHERE chat_id = ? ORDER BY position ASC', [CHAT_ID]);
  assert.deepEqual(remaining.map((row) => row.track_id), ['v0', 'v2']);

  const edit = lastEdit(sink);
  assert.match(edit.text, /<b>ǫᴜᴇᴜᴇᴅ ᴛʀᴀᴄᴋs \(2\)<\/b>/);
  assert.deepEqual(
    edit.reply_markup.inline_keyboard[0].map((b) => b.callback_data),
    ['queue_back_timer g', 'close'],
  );
});

test('qdel never removes the currently playing track', async () => {
  const db = await makeDb(3);
  const sink = [];
  const api = makeApi(sink);

  const result = await press(db, api, 'qdel 0|g');
  assert.equal(result.removed, null);
  assert.equal(toast(sink).text, 'Track not found.');
  const rows = await db.all('SELECT track_id FROM queues WHERE chat_id = ?', [CHAT_ID]);
  assert.equal(rows.length, 3);
});

test('qdel is playback-control only', async () => {
  const db = await makeDb(3);
  const sink = [];
  const api = makeApi(sink, 'member');

  const denied = await press(db, api, 'qdel 1|g', MEMBER);
  assert.equal(denied.error, 'admin_only');
  assert.equal(toast(sink).text, '🚫 This command is for admins only.');
  const rows = await db.all('SELECT track_id FROM queues WHERE chat_id = ?', [CHAT_ID]);
  assert.equal(rows.length, 3, 'nothing removed');
});
