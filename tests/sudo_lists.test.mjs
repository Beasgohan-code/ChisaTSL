import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';

import handleMessage from '../tgcloud/handlers/message.js';
import { applySchema, createSqliteAdapter } from '../tgcloud/lib/db.js';

const OWNER = 1;
const MEMBER = 55;
const CHAT_ID = -1008880001;

function makeApi(sink, extra = {}) {
  return {
    sendMessage: async (params) => {
      sink.push(params);
      return { message_id: 1000 + sink.length };
    },
    getMe: async () => ({ id: 999, username: 'ChisaBot', first_name: 'Chisa' }),
    getChat: async ({ chat_id }) => (extra.getChat ? extra.getChat(chat_id) : { id: chat_id, type: 'channel', title: 'Logs' }),
    getChatMember: async ({ user_id }) => (extra.getChatMember ? extra.getChatMember(user_id) : { status: user_id === OWNER ? 'creator' : 'member' }),
    getChatAdministrators: async () => [],
    answerCallbackQuery: async () => true,
    leaveChat: async (params) => {
      sink.push({ method: 'leaveChat', params });
      return true;
    },
  };
}

async function makeDb() {
  const raw = new DatabaseSync(':memory:');
  const db = createSqliteAdapter(raw);
  await applySchema(db);
  await db.run('INSERT INTO sudo_users (user_id, added_by, created_at) VALUES (?, ?, ?)', [OWNER, OWNER, Date.now()]);
  await db.run(
    'INSERT INTO chats (chat_id, title, username, lang, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
    [CHAT_ID, 'Home', 'home', 'en', Date.now(), Date.now()],
  );
  return db;
}

let seq = 2100;
async function run(db, api, text, { from = OWNER } = {}) {
  seq += 1;
  return handleMessage({
    chat: { id: CHAT_ID, type: 'supergroup', title: 'Home' },
    from: { id: from, first_name: 'Owner', username: 'owner' },
    message_id: seq,
    date: Math.floor(Date.now() / 1000),
    text,
  }, { api, db, botUsername: 'ChisaBot' });
}

const lastText = (sink) => sink.filter((p) => p.text != null).at(-1)?.text ?? '';

test('blacklistchat requires a chat id, leaves the chat and lists the ids', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);

  const usage = await run(db, api, '/blacklistchat');
  assert.equal(usage.error, 'usage');
  assert.match(lastText(sink), /Usage: <code>\/blacklistchat &lt;chat_id&gt;<\/code>/);

  const done = await run(db, api, '/blacklistchat -1001234567890');
  assert.equal(done.left, true, 'blacklisting also leaves the chat');
  assert.match(lastText(sink), /Blacklisted chat <code>-1001234567890<\/code>\. The bot left the chat\./);
  const leave = sink.find((p) => p.method === 'leaveChat');
  assert.equal(leave.params.chat_id, -1001234567890);

  const list = await run(db, api, '/blacklistedchat');
  assert.deepEqual(list.chats, [-1001234567890]);
  assert.match(lastText(sink), /ʙʟᴀᴄᴋʟɪsᴛᴇᴅ ᴄʜᴀᴛs<\/b> \(1\)/);
  assert.match(lastText(sink), /• <code>-1001234567890<\/code>/);

  const white = await run(db, api, '/whitelistchat -1001234567890');
  assert.match(lastText(sink), /Whitelisted chat <code>-1001234567890<\/code>\./);
  await run(db, api, '/blacklistedchat');
  assert.match(lastText(sink), /No blacklisted chats\./);
});

test('authorize, authorized and blockedusers use the upstream id lists', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);

  await run(db, api, '/authorized');
  assert.match(lastText(sink), /ᴀᴜᴛʜᴏʀɪᴢᴇᴅ ᴄʜᴀᴛs<\/b>\n\nNo authorized chats/);

  const authorized = await run(db, api, '/authorize');
  assert.equal(authorized.chat_id, CHAT_ID, 'the current chat is the default target');
  assert.match(lastText(sink), new RegExp(`Chat <code>${CHAT_ID}</code> authorized\\.`));

  await run(db, api, `/unauthorize ${CHAT_ID}`);
  assert.match(lastText(sink), new RegExp(`Chat <code>${CHAT_ID}</code> unauthorized\\.`));

  await run(db, api, '/blockedusers');
  assert.match(lastText(sink), /ʙʟᴏᴄᴋᴇᴅ ᴜsᴇʀs<\/b>\n\nNo blocked users\./);

  const blocked = await run(db, api, `/block ${MEMBER}`);
  assert.equal(blocked.user_id, MEMBER);
  assert.match(lastText(sink), new RegExp(`Blocked <code>${MEMBER}</code>\\.`));
  await run(db, api, '/blockedusers');
  assert.match(lastText(sink), new RegExp(`\\(1\\)\\n• <code>${MEMBER}</code>`));
  await run(db, api, `/unblock ${MEMBER}`);
  assert.match(lastText(sink), new RegExp(`Unblocked <code>${MEMBER}</code>\\.`));
});

test('block without a target answers sudo_usage_user_id', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);
  const result = await run(db, api, '/block');
  assert.equal(result.error, 'usage');
  assert.match(lastText(sink), /Usage: <code>\/block &lt;user_id&gt;<\/code>/);
});

test('disable/enable answer the upstream wording and are moderator-only', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);

  const denied = await run(db, api, '/disable ping', { from: MEMBER });
  assert.match(lastText(sink), /Only group admins can disable\/enable commands\./);

  await run(db, api, '/disable');
  assert.match(lastText(sink), /Usage: <code>\/disable &lt;command&gt;<\/code>/);

  await run(db, api, '/disable start');
  assert.match(lastText(sink), /That command cannot be disabled/);

  await run(db, api, '/disable ping');
  assert.match(lastText(sink), /<code>\/ping<\/code> disabled in this chat\. Re-enable: <code>\/enable ping<\/code>/);

  await run(db, api, '/disable ping');
  assert.match(lastText(sink), /<code>\/ping<\/code> is already disabled\./);

  await run(db, api, '/disabled');
  assert.match(lastText(sink), /ᴅɪsᴀʙʟᴇᴅ ᴄᴏᴍᴍᴀɴᴅs \(1\)/);
  assert.match(lastText(sink), /<code>\/ping<\/code>/);

  await run(db, api, '/enable ping');
  assert.match(lastText(sink), /<code>\/ping<\/code> enabled in this chat\./);
  await run(db, api, '/disabled');
  assert.match(lastText(sink), /No commands are disabled in this chat\./);
});

test('blacklistmode and blstickermode follow manage::handle_mode', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);

  await run(db, api, '/blacklistmode');
  assert.match(lastText(sink), /<b>blacklistmode<\/b> mode: <code>delete<\/code> \(options: delete \| mute \| kick \| ban\)/);

  await run(db, api, '/blacklistmode mute');
  assert.match(lastText(sink), /<b>blacklistmode<\/b> mode set to <code>mute<\/code>\./);
  await run(db, api, '/blacklistmode');
  assert.match(lastText(sink), /<b>blacklistmode<\/b> mode: <code>mute<\/code>/);

  await run(db, api, '/blstickermode ban');
  assert.match(lastText(sink), /<b>blstickermode<\/b> mode set to <code>ban<\/code>\./);

  const bad = await run(db, api, '/blstickermode shout');
  assert.equal(bad.error, 'usage');
  assert.match(lastText(sink), /ℹ️ Usage: <code>\/blstickermode &lt;delete\|mute\|kick\|ban&gt;<\/code>/);
});

test('botperms prints the membership snapshot and channelplay follows the play contract', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink, {
    getChatMember: (userId) => ({
      status: userId === OWNER ? 'creator' : 'administrator',
      can_invite_users: true,
      can_manage_video_chats: false,
    }),
  });

  const perms = await run(db, api, '/botperms');
  assert.equal(perms.status, 'administrator');
  assert.match(lastText(sink), /Current bot membership and permissions/);
  assert.match(lastText(sink), /<pre>\{\n {2}&quot;status&quot;: &quot;administrator&quot;/);
  assert.match(lastText(sink), /&quot;can_manage_video_chats&quot;: false/);

  await run(db, api, '/channelplay');
  assert.match(lastText(sink), /You can play music in channels from this chat/);
  assert.match(lastText(sink), /\/channelplay linked/);

  await run(db, api, '/channelplay -1001234567890');
  assert.match(lastText(sink), /ᴄʜᴀɴɴᴇʟ ᴘʟᴀʏ<\/b>\n\nLinked channel: <code>-1001234567890<\/code>/);
  const stored = await db.get("SELECT value FROM chat_settings WHERE chat_id = ? AND key = 'linked_channel'", [CHAT_ID]);
  assert.equal(stored.value, '-1001234567890');

  await run(db, api, '/channelplay disable');
  assert.match(lastText(sink), /Channel play disabled/);

  const notChannelApi = makeApi(sink, { getChat: () => ({ id: 123, type: 'private' }) });
  await run(db, notChannelApi, '/channelplay 123');
  assert.match(lastText(sink), /That ID is not a channel\/group\./);
});

test('channelplay reports an unreachable channel', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink, {
    getChat: () => {
      throw new Error('chat not found');
    },
  });
  await run(db, api, '/channelplay -1009');
  assert.match(lastText(sink), /Cannot access channel <code>-1009<\/code> \(chat not found\)/);
});

test('identify, dj and djauto answer from the control-plane state', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);

  await run(db, api, '/identify');
  assert.match(lastText(sink), /Queued List is empty/);

  await db.run(
    `INSERT INTO queues (chat_id, position, track_id, title, source, requested_by, created_at, media_mode)
     VALUES (?, 0, 'vid-1', 'Now Playing', 'youtube', ?, ?, 'audio')`,
    [CHAT_ID, OWNER, Date.now()],
  );
  await run(db, api, '/songname');
  assert.match(lastText(sink), /<b>Now Playing<\/b> <code>\[vid-1\]<\/code>/);

  await run(db, api, '/dj');
  assert.match(lastText(sink), /<b>DJ mode<\/b> is currently <b>DISABLED<\/b>\./);

  await db.run(
    'INSERT INTO dj_roles (chat_id, user_id, added_by, created_at) VALUES (?, ?, ?, ?)',
    [CHAT_ID, MEMBER, OWNER, Date.now()],
  );
  await run(db, api, '/dj');
  assert.match(lastText(sink), new RegExp(`• <code>${MEMBER}</code>`));

  await run(db, api, '/djauto on');
  assert.match(lastText(sink), /<b>DJ auto<\/b> is now <b>ON<\/b>\./);
});

test('/sh answers the upstream usage and refuses shell execution', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);

  const usage = await run(db, api, '/sh');
  assert.equal(usage.error, 'usage');
  assert.match(lastText(sink), /Usage: <code>\/sh &lt;command&gt;<\/code>/);

  const refused = await run(db, api, '/sh ls -la');
  assert.equal(refused.state, 'unavailable');
  assert.match(lastText(sink), /<code>Error: no subprocess support in the serverless isolate<\/code>/);

  const denied = await run(db, api, '/sh ls', { from: MEMBER });
  assert.equal(denied.action, 'sudo_only', 'shell stays owner/sudo only');
});
