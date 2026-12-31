import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';

import handleCallbackQuery from '../tgcloud/handlers/callback_query.js';
import { applySchema, createSqliteAdapter } from '../tgcloud/lib/db.js';

const CHAT_ID = -1009990001;

async function makeDb() {
  const db = createSqliteAdapter(new DatabaseSync(':memory:'));
  await applySchema(db);
  const now = Date.now();
  await db.run(
    'INSERT INTO chats (chat_id, title, username, lang, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
    [CHAT_ID, 'Home', 'home', 'en', now, now],
  );
  await db.run('INSERT INTO users (user_id, first_name, created_at, updated_at) VALUES (11, ?, ?, ?)', ['Ann', now, now]);
  await db.run('INSERT INTO users (user_id, first_name, created_at, updated_at) VALUES (12, ?, ?, ?)', ['Ben', now, now]);
  await db.run('INSERT INTO sudo_users (user_id, added_by, created_at) VALUES (11, 11, ?)', [now]);
  await db.run('INSERT INTO global_bans (user_id, reason, added_by, created_at) VALUES (12, ?, 11, ?)', [null, now]);
  await db.run('INSERT INTO blacklisted_chats (chat_id, reason, added_by, created_at) VALUES (?, ?, 11, ?)', [-100555, null, now]);
  await db.run(
    'INSERT INTO playback_sessions (chat_id, status, current_track_json, autoplay, updated_at) VALUES (?, ?, ?, 1, ?)',
    [CHAT_ID, 'playing', JSON.stringify({ title: 'Kesariya', duration_label: '3:20' }), now],
  );
  await db.run(
    `INSERT INTO queues (chat_id, position, track_id, title, source, requested_by, created_at, media_mode)
     VALUES (?, 0, 'v1', 'Kesariya', 'youtube', 11, ?, 'audio')`,
    [CHAT_ID, now],
  );
  return db;
}

function makeApi(sink) {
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
    getChatMember: async () => ({ status: 'creator' }),
  };
}

async function press(db, api, data) {
  return handleCallbackQuery({
    id: `q-${data}`,
    from: { id: 11, first_name: 'Owner' },
    data,
    message: { message_id: 5, chat: { id: CHAT_ID, type: 'supergroup', title: 'Home' } },
  }, { api, db, botUsername: 'ChisaBot', isSudo: true, uptimeSec: 90061 });
}

const lastEdit = (sink) => sink.filter((item) => item.kind === 'edit').at(-1);

test('GlobalStats renders gstats_11 with the stats keyboard', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);

  await press(db, api, 'GlobalStats');
  const edit = lastEdit(sink);
  assert.match(edit.text, /<b>ʙᴏᴛ sᴛᴀᴛɪsᴛɪᴄs<\/b>/);
  assert.match(edit.text, /<b>General stats of @ChisaBot<\/b>/);
  assert.match(edit.text, /Use \/gstats to check top tracks, chats, users/);
  assert.ok(edit.reply_markup.inline_keyboard.length >= 1);
  assert.equal(edit.parse_mode, 'HTML');
});

test('TopOverall, TOPMARKUPGET and GETSTATS render overall_stats_panel', async () => {
  for (const trigger of ['TopOverall', 'TOPMARKUPGET', 'GETSTATS']) {
    const db = await makeDb();
    const sink = [];
    const api = makeApi(sink);
    const result = await press(db, api, trigger);

    assert.equal(result.stats.chats, 1);
    assert.equal(result.stats.users, 2);
    assert.equal(result.stats.activeVoice, 1);
    assert.equal(result.stats.queuedChats, 1);
    assert.equal(result.stats.blacklistedChats, 1);
    assert.equal(result.stats.sudoers, 1);
    assert.equal(result.stats.gbanned, 1);

    const edit = lastEdit(sink);
    assert.match(edit.text, /<b>ᴏᴠᴇʀᴀʟʟ sᴛᴀᴛs<\/b>/);
    assert.match(edit.text, /<b>sᴇʀᴠᴇᴅ ᴄʜᴀᴛs :<\/b> <code>1<\/code>/);
    assert.match(edit.text, /<b>sᴇʀᴠᴇᴅ ᴜsᴇʀs :<\/b> <code>2<\/code>/);
    assert.match(edit.text, /<b>ǫᴜᴇᴜᴇᴅ ᴄʜᴀᴛs :<\/b> <code>1<\/code>/);
    assert.match(edit.text, /<b>ᴜᴘᴛɪᴍᴇ :<\/b> <code>1d 1h 1m<\/code>/);
  }
});

test('GetStatsNow renders each stats view with the back keyboard', async () => {
  const cases = {
    Tracks: /<b>1\.<\/b> Kesariya — <code>1 plays<\/code>/,
    Chats: /<b>ʙʟᴀᴄᴋʟɪsᴛᴇᴅ ᴄʜᴀᴛs :<\/b> <code>1<\/code>/,
    Users: /<b>ɢʙᴀɴɴᴇᴅ :<\/b> <code>1<\/code>/,
    Here: /<b>ᴘʟᴀʏɪɴɢ :<\/b> Kesariya <code>\[3:20\]<\/code>/,
  };
  for (const [view, pattern] of Object.entries(cases)) {
    const db = await makeDb();
    const sink = [];
    const api = makeApi(sink);
    const result = await press(db, api, `GetStatsNow ${view}`);

    assert.equal(result.view, view);
    const edit = lastEdit(sink);
    assert.match(edit.text, new RegExp(`<b>sᴛᴀᴛs — ${view}</b>`));
    assert.match(edit.text, pattern);
    assert.match(edit.text, /<blockquote>/);
    assert.ok(edit.reply_markup, 'back keyboard is attached');
  }
});

test('GetStatsNow Here reports the chat state and unknown views are escaped', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);

  await press(db, api, 'GetStatsNow Here');
  const here = lastEdit(sink).text;
  assert.match(here, new RegExp(`<b>ᴄʜᴀᴛ ɪᴅ :</b> <code>${CHAT_ID}</code>`));
  assert.match(here, /<b>ǫᴜᴇᴜᴇ :<\/b> <code>1 tracks<\/code>/);
  assert.match(here, /<b>ᴠᴄ ᴀᴄᴛɪᴠᴇ :<\/b> <code>yes<\/code>/);
  assert.match(here, /<b>ᴀᴜᴛᴏᴘʟᴀʏ :<\/b> <code>on<\/code>/);

  await press(db, api, 'GetStatsNow <b>nope</b>');
  const unknown = lastEdit(sink).text;
  assert.match(unknown, /Unknown stats view: &lt;b&gt;nope&lt;\/b&gt;/);
});

test('GetStatsNow Tracks with no history answers stats_tracks_no_data', async () => {
  const db = createSqliteAdapter(new DatabaseSync(':memory:'));
  await applySchema(db);
  const sink = [];
  const api = makeApi(sink);

  await press(db, api, 'GetStatsNow Tracks');
  assert.match(lastEdit(sink).text, /No play-stats data yet/);
});
