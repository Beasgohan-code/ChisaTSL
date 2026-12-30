import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';

import handleMessage from '../tgcloud/handlers/message.js';
import { applySchema, createSqliteAdapter } from '../tgcloud/lib/db.js';
import {
  MAX_MEDIA_BYTES, STICKERS_HELP, packLink, sourceAllowed, stickerInfoCaption,
} from '../tgcloud/lib/cmd_media.js';

const OWNER = 1;
const MEMBER = 7;
const CHAT_ID = -1005550007777;
const OTHER_CHAT = -1005550008888;

function makeApi(sink) {
  const record = (name) => async (params) => {
    sink.push({ method: name, params });
    return {};
  };
  return {
    sendMessage: async (params) => {
      sink.push({ method: 'sendMessage', params });
      return { message_id: 700 + sink.length };
    },
    getMe: async () => ({ id: 999, username: 'ChisaBot', first_name: 'Chisa' }),
    getChat: async ({ chat_id }) => ({ id: chat_id, title: 'Test Group' }),
    getChatMember: async ({ user_id }) => ({
      status: user_id === OWNER ? 'creator' : 'member',
    }),
    getChatAdministrators: async () => [
      { status: 'creator', user: { id: OWNER, first_name: 'Owner', is_bot: false } },
    ],
    deleteMessage: record('deleteMessage'),
    restrictChatMember: record('restrictChatMember'),
    answerCallbackQuery: record('answerCallbackQuery'),
  };
}

async function makeDb() {
  const raw = new DatabaseSync(':memory:');
  const db = createSqliteAdapter(raw);
  await applySchema(db);
  await db.run('INSERT INTO sudo_users (user_id, added_by, created_at) VALUES (?, ?, ?)', [OWNER, OWNER, Date.now()]);
  await db.run(
    'INSERT INTO chats (chat_id, title, username, lang, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
    [CHAT_ID, 'Test Group', 'testgroup', 'en', Date.now(), Date.now()],
  );
  return db;
}

let seq = 300;

function sticker(overrides = {}) {
  return {
    file_id: 'CAACAgUAAxkBAAISticker',
    file_unique_id: 'AQADstickerUnique',
    emoji: '🙂',
    set_name: 'Chisa_Pack',
    width: 512,
    height: 512,
    is_animated: false,
    is_video: false,
    file_size: 24_000,
    ...overrides,
  };
}

async function run(db, api, text, { from = MEMBER, reply = null, chat = null, extra = {} } = {}) {
  seq += 1;
  const message = {
    chat: chat ?? { id: CHAT_ID, type: 'supergroup', title: 'Test Group' },
    from: { id: from, first_name: 'Tester', username: 'tester' },
    message_id: seq,
    date: Math.floor(Date.now() / 1000),
    text,
    ...(reply ? { reply_to_message: { message_id: seq - 1, ...reply } } : {}),
    ...extra,
  };
  return handleMessage(message, { api, db, botUsername: 'ChisaBot' });
}

test('/stickers posts the upstream help card and /setsticker toggles the setting', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);

  const help = await run(db, api, '/stickers');
  assert.equal(help.action, 'stickers');
  assert.equal(help.text, STICKERS_HELP);
  assert.match(help.text, /static sticker to PNG \(512px maximum\)/);
  assert.match(help.text, /8 MiB, two jobs at a time/);
  assert.match(help.text, /not yet available/);

  const on = await run(db, api, '/setsticker on', { from: OWNER });
  assert.equal(on.enabled, true);
  const off = await run(db, api, '/setsticker off', { from: OWNER });
  assert.equal(off.enabled, false);
  assert.equal((await run(db, api, '/setsticker maybe', { from: OWNER })).error, 'usage');
});

test('sticker commands are reply-scoped and refuse protected content', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);

  const noReply = await run(db, api, '/stickerid');
  assert.equal(noReply.text, 'Reply to a sticker (or MP4 animation for /getvideo). See /stickers.');

  const crossChat = await run(db, api, '/stickerid', {
    reply: { chat: { id: OTHER_CHAT, type: 'supergroup' }, from: { id: MEMBER }, sticker: sticker() },
  });
  assert.equal(crossChat.text, 'Protected or cross-chat content cannot be extracted.');

  const protectedReply = await run(db, api, '/stickerid', {
    reply: { chat: { id: CHAT_ID }, has_protected_content: true, from: { id: MEMBER }, sticker: sticker() },
  });
  assert.equal(protectedReply.text, 'Protected or cross-chat content cannot be extracted.');

  const protectedChat = await run(db, api, '/stickerid', {
    chat: { id: CHAT_ID, type: 'supergroup', has_protected_content: true },
    reply: { chat: { id: CHAT_ID }, from: { id: MEMBER }, sticker: sticker() },
  });
  assert.equal(protectedChat.text, 'Protected or cross-chat content cannot be extracted.');

  const withArgs = await run(db, api, '/stickerid 123', {
    reply: { chat: { id: CHAT_ID }, from: { id: MEMBER }, sticker: sticker() },
  });
  assert.equal(withArgs.text, 'This command takes no arguments. Reply to the media; see /stickers.');

  // `source_allowed` is the unit behind those notices.
  assert.equal(sourceAllowed({ chat: { id: 1 } }, { chat: { id: 1 } }), true);
  assert.equal(sourceAllowed({ chat: { id: 1 } }, { chat: { id: 2 } }), false);
  assert.equal(sourceAllowed({ chat: { id: 1 }, has_protected_content: true }, { chat: { id: 1 } }), false);
});

test('/stickerid copies the file ID and /stickerinfo renders details plus a pack link', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);
  const replied = { chat: { id: CHAT_ID }, from: { id: MEMBER }, sticker: sticker() };

  const id = await run(db, api, '/stickerid', { reply: replied });
  assert.match(id.text, /<b>Sticker file ID<\/b>/);
  assert.match(id.text, /<code>CAACAgUAAxkBAAISticker<\/code>/);

  const info = await run(db, api, '/stickerinfo', { reply: replied });
  assert.match(info.text, /<b>Sticker details<\/b>/);
  assert.match(info.text, /<b>Type:<\/b> Static/);
  assert.match(info.text, /<b>Emoji:<\/b> 🙂/);
  assert.match(info.text, /<b>Dimensions:<\/b> 512 × 512/);
  assert.match(info.text, /<b>Bytes:<\/b> 24000/);
  assert.match(info.text, /<b>Pack:<\/b> Chisa_Pack/);
  assert.match(info.text, /<b>Unique ID:<\/b> AQADstickerUnique/);
  assert.deepEqual(
    info.markup.inline_keyboard[0][0].url,
    'https://t.me/addstickers/Chisa_Pack',
  );

  // Custom emoji packs link through addemoji.
  const custom = await run(db, api, '/stickerinfo', {
    reply: {
      chat: { id: CHAT_ID },
      from: { id: MEMBER },
      sticker: sticker({ type: 'custom_emoji', set_name: 'Emoji_pack' }),
    },
  });
  assert.equal(custom.markup.inline_keyboard[0][0].url, 'https://t.me/addemoji/Emoji_pack');

  // An unsafe pack name never becomes a button.
  const unsafe = await run(db, api, '/stickerinfo', {
    reply: { chat: { id: CHAT_ID }, from: { id: MEMBER }, sticker: sticker({ set_name: '../evil' }) },
  });
  assert.equal(unsafe.markup, undefined);
  assert.match(unsafe.text, /<b>Pack:<\/b> \.\.\/evil/);

  // Video/WebM stickers report their type.
  const videoSticker = stickerInfoCaption(sticker({ is_video: true }));
  assert.match(videoSticker, /<b>Type:<\/b> Video \/ WebM/);
  assert.match(stickerInfoCaption(sticker({ is_animated: true })), /Animated \/ TGS/);

  assert.equal(packLink('Pack_by_bot', false), 'https://t.me/addstickers/Pack_by_bot');
  assert.equal(packLink('Emoji_pack', true), 'https://t.me/addemoji/Emoji_pack');
  for (const bad of ['', '../evil', 'https://evil.invalid', 'bad?query', 'bad<name>', 'a'.repeat(65)]) {
    assert.equal(packLink(bad, false), null, `${bad} must not become a link`);
  }
});

test('/getsticker queues only static stickers inside the size limit', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);
  const base = { chat: { id: CHAT_ID }, from: { id: MEMBER } };

  const animated = await run(db, api, '/getsticker', { reply: { ...base, sticker: sticker({ is_animated: true }) } });
  assert.equal(animated.text, '/getsticker supports static stickers only. WebM/TGS conversion is not yet available.');

  const tooBig = await run(db, api, '/getsticker', {
    reply: { ...base, sticker: sticker({ file_size: MAX_MEDIA_BYTES + 1 }) },
  });
  assert.equal(tooBig.text, 'Sticker exceeds the 8 MiB limit.');

  const queued = await run(db, api, '/getsticker', { reply: { ...base, sticker: sticker() } });
  assert.ok(queued.job_id);
  assert.match(queued.text, /PNG conversion queued for the media worker/);
  const job = await db.get('SELECT type, payload_json FROM jobs WHERE job_id = ?', [queued.job_id]);
  assert.equal(job.type, 'runtime.media_upload');
  const payload = JSON.parse(job.payload_json);
  assert.equal(payload.kind, 'sticker_png');
  assert.equal(payload.file_id, 'CAACAgUAAxkBAAISticker');
  assert.equal(payload.max_pixels, 512);
  assert.equal(payload.chat_id, CHAT_ID);
});

test('/getvideo only accepts MP4 animations', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);
  const base = { chat: { id: CHAT_ID }, from: { id: MEMBER } };

  const notAnimation = await run(db, api, '/getvideo', { reply: { ...base, sticker: sticker() } });
  assert.equal(
    notAnimation.text,
    'Reply to a Telegram MP4 animation. Actual GIF transcoding is not yet available.',
  );

  const tooBig = await run(db, api, '/getvideo', {
    reply: { ...base, animation: { file_id: 'anim', file_unique_id: 'animU', file_size: MAX_MEDIA_BYTES + 5 } },
  });
  assert.equal(tooBig.text, 'Media exceeds the 8 MiB limit.');

  const queued = await run(db, api, '/getvideo', {
    reply: { ...base, animation: { file_id: 'anim', file_unique_id: 'animU', file_size: 1024 } },
  });
  assert.ok(queued.job_id);
  assert.match(queued.text, /Extraction queued for the media worker/);
  const payload = JSON.parse((await db.get('SELECT payload_json FROM jobs WHERE job_id = ?', [queued.job_id])).payload_json);
  assert.equal(payload.kind, 'animation_extract');
  assert.equal(payload.file_id, 'anim');
});

test('/setgpic and /delgpic queue the upload for the media worker', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);

  const noPhoto = await run(db, api, '/setgpic', { from: OWNER });
  assert.equal(noPhoto.error, 'usage');

  const photos = [
    { file_id: 'small', file_unique_id: 's', width: 90, height: 90 },
    { file_id: 'large', file_unique_id: 'l', width: 1280, height: 1280 },
  ];
  const queued = await run(db, api, '/setgpic', {
    from: OWNER,
    reply: { chat: { id: CHAT_ID }, from: { id: OWNER }, photo: photos },
  });
  assert.ok(queued.job_id);
  assert.match(queued.text, /Group photo update queued for the media worker/);
  const payload = JSON.parse((await db.get('SELECT payload_json FROM jobs WHERE job_id = ?', [queued.job_id])).payload_json);
  assert.equal(payload.kind, 'set_chat_photo');
  assert.equal(payload.file_id, 'large', 'the largest photo size is uploaded');
  assert.equal(payload.file_name, 'group.jpg');

  const removed = await run(db, api, '/delgpic', { from: OWNER });
  assert.match(removed.text, /Group photo removal queued for the media worker/);
  const delPayload = JSON.parse((await db.get('SELECT payload_json FROM jobs WHERE job_id = ?', [removed.job_id])).payload_json);
  assert.equal(delPayload.kind, 'delete_chat_photo');
});
