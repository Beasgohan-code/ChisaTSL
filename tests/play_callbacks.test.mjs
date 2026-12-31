import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';

import handleCallbackQuery from '../tgcloud/handlers/callback_query.js';
import { applySchema, createSqliteAdapter } from '../tgcloud/lib/db.js';

const CHAT_ID = -1005550001;
const OTHER_CHAT = -1002223334;
const ADMIN = 11;
const MEMBER = 22;

async function makeDb({ withTrack = true } = {}) {
  const db = createSqliteAdapter(new DatabaseSync(':memory:'));
  await applySchema(db);
  const now = Date.now();
  await db.run(
    'INSERT INTO chats (chat_id, title, username, lang, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
    [CHAT_ID, 'Home', 'home', 'en', now, now],
  );
  if (withTrack) {
    await db.run(
      `INSERT INTO playback_sessions (chat_id, status, current_track_json, position_sec, duration_sec, updated_at)
       VALUES (?, 'playing', ?, 75, 200, ?)`,
      [CHAT_ID, JSON.stringify({ title: 'Kesariya', duration_label: '3:20' }), now],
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

const toast = (sink) => sink.filter((item) => item.kind === 'answer').at(-1);
const lastEdit = (sink) => sink.filter((item) => item.kind === 'edit').at(-1);

test('GetTimer answers "⏱ position / duration" from the session', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);

  const result = await press(db, api, 'GetTimer');
  assert.equal(result.position_sec, 75);
  assert.equal(toast(sink).text, '⏱ 01:15 / 3:20');

  const empty = await makeDb({ withTrack: false });
  await press(empty, api, 'GetTimer');
  assert.equal(toast(sink).text, 'Nothing playing.');
});

test('AutoplayToggle ignores the embedded chat id and toasts the upstream alerts', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);

  const result = await press(db, api, `AutoplayToggle|${OTHER_CHAT}`);
  assert.equal(result.chat_id, CHAT_ID);
  assert.equal(result.enabled, false);
  assert.equal(toast(sink).text, '🚫 Autoplay Disabled!');
  const row = await db.get("SELECT value FROM chat_settings WHERE chat_id = ? AND key = 'autoplay'", [CHAT_ID]);
  assert.equal(row.value, '0', 'stored against the panel chat, not the spoofed id');
  assert.equal(
    await db.get("SELECT value FROM chat_settings WHERE chat_id = ? AND key = 'autoplay'", [OTHER_CHAT]),
    undefined ?? null,
  );

  await press(db, api, `AutoplayToggle|${CHAT_ID}`);
  assert.equal(toast(sink).text, '✨ Autoplay Enabled!');
});

test('AutoplayToggle refreshes the card when no track is playing', async () => {
  const db = await makeDb({ withTrack: false });
  const sink = [];
  const api = makeApi(sink);

  await press(db, api, `AutoplayToggle|${CHAT_ID}`);
  const edit = lastEdit(sink);
  assert.match(edit.text, /<b>ᴀᴜᴛᴏᴘʟᴀʏ<\/b>/);
  assert.match(edit.text, /DISABLED/);
});

test('AutoplayToggle is playback-control only', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink, 'member');

  const denied = await press(db, api, `AutoplayToggle|${CHAT_ID}`, MEMBER);
  assert.equal(denied.error, 'admin_only');
  assert.equal(toast(sink).text, '🚫 This command is for admins only.');
  assert.equal(toast(sink).show_alert, true);
});

test('GetSuggestions respects playtype and toasts suggestions_fetching', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);

  await press(db, api, 'GetSuggestions|' + OTHER_CHAT);
  assert.equal(toast(sink).text, '✨ Fetching song suggestions...');

  await db.run(
    'INSERT INTO chat_settings (chat_id, key, value, updated_at) VALUES (?, ?, ?, ?)',
    [CHAT_ID, 'playtype_everyone', '0', Date.now()],
  );
  const memberApi = makeApi(sink, 'member');
  const denied = await press(db, memberApi, `GetSuggestions|${CHAT_ID}`, MEMBER);
  assert.equal(denied.error, 'admin_only');
  assert.equal(toast(sink).text, '🚫 Play is Admins only in this chat');
  assert.equal(toast(sink).show_alert, true);
});

test('play_<vidid> queues the suggestion through the runtime', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);

  const result = await press(db, api, 'play_dQw4w9WgXcQ');
  assert.equal(result.vidid, 'dQw4w9WgXcQ');
  assert.equal(toast(sink).text, '🎵 Queuing suggested track...');
  const job = await db.get("SELECT payload_json FROM jobs WHERE type = 'runtime.play'");
  assert.match(String(job.payload_json), /https:\/\/www\.youtube\.com\/watch\?v=dQw4w9WgXcQ/);

  const http = await press(db, api, 'play_https://youtu.be/abc123');
  assert.equal(http.vidid, 'https://youtu.be/abc123');
});
