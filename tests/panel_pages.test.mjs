import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';

import handleCallbackQuery from '../tgcloud/handlers/callback_query.js';
import { applySchema, createSqliteAdapter } from '../tgcloud/lib/db.js';

const CHAT_ID = -1006540001;
const OTHER_CHAT = -1001112223;

async function makeDb() {
  const db = createSqliteAdapter(new DatabaseSync(':memory:'));
  await applySchema(db);
  const now = Date.now();
  await db.run(
    'INSERT INTO chats (chat_id, title, username, lang, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
    [CHAT_ID, 'Home', 'home', 'en', now, now],
  );
  await db.run(
    'INSERT INTO playback_sessions (chat_id, status, current_track_json, updated_at) VALUES (?, ?, ?, ?)',
    [CHAT_ID, 'paused', JSON.stringify({ title: 'Kesariya' }), now],
  );
  return db;
}

function makeApi(sink) {
  return {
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
    getChatMember: async () => ({ status: 'administrator' }),
  };
}

async function press(db, api, data) {
  return handleCallbackQuery({
    id: `q-${data}`,
    from: { id: 11, first_name: 'Ann' },
    data,
    message: { message_id: 5, chat: { id: CHAT_ID, type: 'supergroup', title: 'Home' } },
  }, { api, db });
}

const lastMarkup = (sink) => sink.filter((item) => item.kind === 'markup').at(-1);

test('Pages forward/back cycles through the three control pages', async () => {
  const db = await makeDb();
  const api = makeApi([]);

  const seen = [];
  for (const [data, from] of [
    ['Pages Forw|0|vidid|' + CHAT_ID, 1],
    ['Pages Forw|1|vidid|' + CHAT_ID, 2],
    ['Pages Forw|2|vidid|' + CHAT_ID, 0],
    ['Pages Back|0|vidid|' + CHAT_ID, 2],
    ['Pages Back|2|vidid|' + CHAT_ID, 1],
  ]) {
    const sink = [];
    api.editMessageReplyMarkup = async (params) => {
      sink.push({ ...params, kind: 'markup' });
      return true;
    };
    const result = await press(db, api, data);
    assert.equal(result.page, from, `${data} lands on page ${from}`);
    seen.push(result.page);
    const rows = lastMarkup(sink).reply_markup.inline_keyboard;
    const nav = rows.at(-1);
    // `ᴘʀᴇᴠ` / `ʙᴀᴄᴋ` (MainMarkup) / `ɴᴇxᴛ`
    assert.match(nav[0].callback_data, new RegExp(`^Pages Back\\|${from}\\|vidid\\|${CHAT_ID}$`));
    assert.equal(nav[1].callback_data, `MainMarkup vidid|${CHAT_ID}`);
    assert.match(nav[2].callback_data, new RegExp(`^Pages Forw\\|${from}\\|vidid\\|${CHAT_ID}$`));
  }
  assert.deepEqual(seen, [1, 2, 0, 2, 1]);
});

test('page 0 shows the transport row, page 1 the mute/shuffle row', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi([]);
  api.editMessageReplyMarkup = async (params) => {
    sink.push({ ...params, kind: 'markup' });
    return true;
  };

  await press(db, api, `Pages Forw|2|vidid|${CHAT_ID}`); // wraps to page 0
  let rows = lastMarkup(sink).reply_markup.inline_keyboard;
  assert.deepEqual(rows[0].map((b) => b.callback_data), [
    `ADMIN Pp|${CHAT_ID}`, `ADMIN Skip|${CHAT_ID}`, `ADMIN Stop|${CHAT_ID}`,
  ]);
  assert.equal(rows[0][0].text, 'ʀᴇsᴜᴍᴇ', 'the paused session flips the button');

  await press(db, api, `Pages Forw|0|vidid|${CHAT_ID}`); // page 1
  rows = lastMarkup(sink).reply_markup.inline_keyboard;
  assert.deepEqual(rows[0].map((b) => b.callback_data), [
    `ADMIN Mute|${CHAT_ID}`, `ADMIN Unmute|${CHAT_ID}`,
  ]);
  assert.deepEqual(rows[1].map((b) => b.callback_data), [
    `ADMIN Shuffle|${CHAT_ID}`, `VSkip|${CHAT_ID}`,
  ]);
});

test('PanelMarkup, MainMarkup and Pages ignore the embedded chat id', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);

  const panel = await press(db, api, `PanelMarkup vidid|${OTHER_CHAT}`);
  assert.equal(panel.action, 'PanelMarkup');
  // The rendered keyboard must point at this chat, not the supplied one.
  const markup = sink.filter((item) => item.kind === 'markup').at(-1);
  assert.match(JSON.stringify(markup.reply_markup), new RegExp(`\\|${CHAT_ID}"`));
  assert.doesNotMatch(JSON.stringify(markup.reply_markup), new RegExp(`\\|${OTHER_CHAT}"`));

  await press(db, api, `Pages Forw|0|vidid|${OTHER_CHAT}`);
  const pages = sink.filter((item) => item.kind === 'markup').at(-1);
  assert.doesNotMatch(JSON.stringify(pages.reply_markup), new RegExp(`\\|${OTHER_CHAT}"`));

  const main = await press(db, api, `MainMarkup vidid|${OTHER_CHAT}`);
  assert.equal(main.action, 'MainMarkup');
  assert.equal(main.vidid, 'vidid');
});
