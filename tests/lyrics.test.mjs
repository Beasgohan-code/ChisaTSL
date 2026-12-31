import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';

import handleMessage from '../tgcloud/handlers/message.js';
import handleCallbackQuery from '../tgcloud/handlers/callback_query.js';
import { applySchema, createSqliteAdapter } from '../tgcloud/lib/db.js';

const OWNER = 1;
const MEMBER = 77;
const CHAT_ID = -1007770001;

function makeApi(sink, memberStatus = 'member') {
  return {
    sendMessage: async (params) => {
      sink.push({ ...params, kind: 'send' });
      return { message_id: 1000 + sink.length };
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
    getMe: async () => ({ id: 999, username: 'ChisaBot', first_name: 'Chisa' }),
    getChatMember: async ({ user_id }) => ({ status: user_id === OWNER ? 'creator' : memberStatus }),
    getChatAdministrators: async () => [],
    deleteMessage: async () => true,
  };
}

async function makeDb() {
  const db = createSqliteAdapter(new DatabaseSync(':memory:'));
  await applySchema(db);
  await db.run('INSERT INTO sudo_users (user_id, added_by, created_at) VALUES (?, ?, ?)', [OWNER, OWNER, Date.now()]);
  await db.run(
    'INSERT INTO chats (chat_id, title, username, lang, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
    [CHAT_ID, 'Home', 'home', 'en', Date.now(), Date.now()],
  );
  return db;
}

let seq = 4100;
async function run(db, api, text, from = OWNER) {
  seq += 1;
  return handleMessage({
    chat: { id: CHAT_ID, type: 'supergroup', title: 'Home' },
    from: { id: from, first_name: 'Member', username: 'member' },
    message_id: seq,
    date: Math.floor(Date.now() / 1000),
    text,
  }, { api, db, botUsername: 'ChisaBot' });
}

async function press(db, api, data, from = OWNER) {
  return handleCallbackQuery({
    id: `q-${data}`,
    from: { id: from, first_name: 'Member' },
    data,
    message: { message_id: 55, chat: { id: CHAT_ID, type: 'supergroup', title: 'Home' } },
  }, { api, db });
}

const last = (sink, kind) => sink.filter((item) => item.kind === kind).at(-1);

test('bare /lyrics shows the synced-lyrics panel with the on/off keyboard', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);

  const result = await run(db, api, '/lyrics');
  assert.equal(result.state, 'status');
  assert.equal(result.enabled, false);
  assert.equal(result.lang, 'auto');

  const sent = last(sink, 'send');
  assert.match(sent.text, /<b>sʏɴᴄᴇᴅ ʟʏʀɪᴄs<\/b>/);
  assert.match(sent.text, /<b>sᴛᴀᴛᴜs :<\/b> <code>DISABLED<\/code>/);
  assert.match(sent.text, /<b>ʟᴀɴɢᴜᴀɢᴇ :<\/b> <code>auto<\/code>/);

  const rows = sent.reply_markup.inline_keyboard;
  assert.equal(rows.length, 2);
  assert.deepEqual(rows[0].map((b) => b.callback_data), ['lyrics|on', 'lyrics|off']);
  assert.deepEqual(rows[0].map((b) => b.text), ['ᴛᴜʀɴ ᴏɴ', 'ᴏғғ']);
  assert.deepEqual(rows[1].map((b) => b.callback_data), ['close']);

  // `/lyricsstatus` and `/lyricsget` route to the same panel, `/lyrics <song>`
  // hands the query to the persistent runtime.
  const status = await run(db, api, '/lyricsstatus');
  assert.equal(status.state, 'status');
  const get = await run(db, api, '/lyricsget');
  assert.equal(get.state, 'status');
  const search = await run(db, api, '/lyrics Kesariya');
  assert.equal(search.state, 'search');
  assert.match(last(sink, 'send').text, /searching lyrics/);
  const jobs = await db.all("SELECT type FROM jobs WHERE type = 'runtime.lyrics'");
  assert.equal(jobs.length, 1);
});

test('/lyricson and /lyricsoff are playback-control only and store vc_lyrics', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);

  const denied = await run(db, api, '/lyricson', MEMBER);
  assert.equal(denied.ok, false);
  assert.match(last(sink, 'send').text, /Only admins \/ auth users can change VC lyrics\./);

  await run(db, api, '/lyricson');
  assert.match(last(sink, 'send').text, /Synced VC lyrics <b>enabled<\/b> for this chat\./);
  const on = await db.get("SELECT value FROM chat_settings WHERE chat_id = ? AND key = 'vc_lyrics'", [CHAT_ID]);
  assert.equal(on.value, 'true');

  await run(db, api, '/lyricsdisable');
  assert.match(last(sink, 'send').text, /Synced VC lyrics <b>disabled<\/b> for this chat\./);
  const off = await db.get("SELECT value FROM chat_settings WHERE chat_id = ? AND key = 'vc_lyrics'", [CHAT_ID]);
  assert.equal(off.value, 'false');

  // An authorized user (not an admin) may toggle it too.
  await db.run(
    'INSERT INTO chat_settings (chat_id, key, value, updated_at) VALUES (?, ?, ?, ?)',
    [CHAT_ID, `auth_user:${MEMBER}`, '1', Date.now()],
  );
  const allowed = await run(db, api, '/lyricsenable', MEMBER);
  assert.equal(allowed.ok, true);
});

test('/lyricslang shows the three-language keyboard, saves and validates', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);

  await run(db, api, '/lyricslang');
  const panel = last(sink, 'send');
  assert.match(panel.text, /<b>ʟʏʀɪᴄs ʟᴀɴɢᴜᴀɢᴇ<\/b>/);
  assert.match(panel.text, /Current: <code>auto<\/code>/);
  const buttons = panel.reply_markup.inline_keyboard[0];
  assert.deepEqual(buttons.map((b) => b.callback_data), ['lyricslang|auto', 'lyricslang|hindi', 'lyricslang|english']);
  assert.deepEqual(buttons.map((b) => b.text), ['auto', 'hindi', 'english'].map((_, i) => buttons[i].text));

  await run(db, api, '/lyricslang hi');
  assert.match(last(sink, 'send').text, /Lyrics language set to <code>hindi<\/code>\./);
  const saved = await db.get("SELECT value FROM chat_settings WHERE chat_id = ? AND key = 'vc_lyrics_lang'", [CHAT_ID]);
  assert.equal(saved.value, 'hindi');

  await run(db, api, '/lyricslanguage en');
  assert.match(last(sink, 'send').text, /Lyrics language set to <code>english<\/code>\./);

  const bad = await run(db, api, '/lyricslang klingon');
  assert.equal(bad.ok, false);
  assert.match(last(sink, 'send').text, /Usage: <code>\/lyricslang auto\|hindi\|english<\/code>/);

  const denied = await run(db, api, '/lyricslang auto', MEMBER);
  assert.equal(denied.ok, false);
  assert.match(last(sink, 'send').text, /Only admins \/ auth users can change lyrics language\./);
});

test('lyrics callbacks edit the panel and answer saved_ok', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);

  const on = await press(db, api, 'lyrics|on');
  assert.equal(on.enabled, true);
  const edit = last(sink, 'edit');
  assert.match(edit.text, /<b>sᴛᴀᴛᴜs :<\/b> <code>ENABLED<\/code>/);
  assert.deepEqual(edit.reply_markup.inline_keyboard[0].map((b) => b.text), ['ᴏɴ', 'ᴛᴜʀɴ ᴏғғ']);
  assert.equal(last(sink, 'answer').text, '✅ Saved');

  const lang = await press(db, api, 'lyricslang|english');
  assert.equal(lang.lang, 'english');
  assert.match(last(sink, 'edit').text, /<b>ʟᴀɴɢᴜᴀɢᴇ :<\/b> <code>english<\/code>/);

  const off = await press(db, api, 'lyrics|off');
  assert.equal(off.enabled, false);
  assert.equal(last(sink, 'answer').text, '✅ Saved');
});

test('lyrics callbacks refuse non-admins with the admin_only alert', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink, 'member');

  const denied = await press(db, api, 'lyrics|on', MEMBER);
  assert.equal(denied.error, 'admin_only');
  assert.equal(last(sink, 'answer').text, '🚫 This command is for admins only.');
  assert.equal(last(sink, 'answer').show_alert, true);
  const row = await db.get("SELECT value FROM chat_settings WHERE chat_id = ? AND key = 'vc_lyrics'", [CHAT_ID]);
  assert.equal(row ?? null, null, 'nothing was written');

  await db.run(
    'INSERT INTO chat_settings (chat_id, key, value, updated_at) VALUES (?, ?, ?, ?)',
    [CHAT_ID, `auth_user:${MEMBER}`, '1', Date.now()],
  );
  const allowed = await press(db, api, 'lyrics|on', MEMBER);
  assert.equal(allowed.enabled, true);
});
