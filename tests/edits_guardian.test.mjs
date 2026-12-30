/**
 * Edited-message enforcement, Guardian command authorization/permit semantics,
 * and the `/raid` rights pre-flight — ports of `handle_edited_message`
 * (`src/core/bot/mod.rs:1375`), `src/plugins/guardian.rs` and `/raid`
 * (`src/plugins/manage/mod.rs:1571`).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';

import handleMessage from '../tgcloud/handlers/message.js';
import handleCallbackQuery from '../tgcloud/handlers/callback_query.js';
import handleEditedMessage from '../tgcloud/handlers/edited_message.js';
import { applySchema, createSqliteAdapter } from '../tgcloud/lib/db.js';
import { getGuardianSettings } from '../tgcloud/lib/moderation.js';

const CHAT_ID = -1001234567890;
const OWNER = 1;
const MEMBER = 4242;
const GROUP = { id: CHAT_ID, type: 'supergroup', title: 'Chisa HQ' };

async function makeDb() {
  const raw = new DatabaseSync(':memory:');
  await applySchema(createSqliteAdapter(raw));
  const db = createSqliteAdapter(raw);
  await db.run('INSERT INTO sudo_users (user_id, added_by, created_at) VALUES (?, ?, ?)', [OWNER, OWNER, Date.now()]);
  return db;
}

function makeApi(sink, memberStatus = 'member') {
  const rec = (name) => async (params) => {
    sink.push({ method: name, params });
    return {};
  };
  return {
    sendMessage: async (params) => {
      sink.push({ method: 'sendMessage', params });
      return { message_id: 700 + sink.length };
    },
    deleteMessage: rec('deleteMessage'),
    editMessageText: rec('editMessageText'),
    answerCallbackQuery: rec('answerCallbackQuery'),
    getChatMember: async (params) => {
      sink.push({ method: 'getChatMember', params });
      if (params.user_id === MEMBER) return { status: memberStatus };
      return { status: 'administrator', can_restrict_members: true, can_promote_members: true };
    },
    getChat: async () => ({ id: CHAT_ID, permissions: { can_send_messages: true } }),
  };
}

const edit = (userId, extra = {}) => ({
  chat: GROUP,
  from: { id: userId, first_name: 'Editor' },
  message_id: 91,
  text: 'edited text',
  ...extra,
});

test('edited_message ignores non-group chats and bot senders', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);

  const privateChat = await handleEditedMessage({ chat: { id: 5, type: 'private' }, from: { id: MEMBER }, message_id: 1 }, { api, db });
  assert.equal(privateChat.reason, 'not_group');

  const fromBot = await handleEditedMessage(edit(999, { from: { id: 999, first_name: 'Bot', is_bot: true } }), { api, db });
  assert.equal(fromBot.reason, 'bot_sender');
  assert.equal(sink.filter((c) => c.method === 'deleteMessage').length, 0);
});

test('a globally banned or muted sender loses the edited message', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);
  await db.run('INSERT INTO global_bans (user_id, reason, added_by, created_at) VALUES (?, ?, ?, ?)', [MEMBER, 'spam', OWNER, Date.now()]);

  const banned = await handleEditedMessage(edit(MEMBER), { api, db });
  assert.equal(banned.action, 'global_blocked');
  assert.equal(banned.reason, 'gban');
  assert.ok(sink.some((c) => c.method === 'deleteMessage' && c.params.message_id === 91));

  await db.run('INSERT INTO global_mutes (user_id, reason, added_by, created_at) VALUES (?, ?, ?, ?)', [7777, 'flood', OWNER, Date.now()]);
  const muted = await handleEditedMessage(edit(7777), { api, db });
  assert.equal(muted.reason, 'gmute');

  // The bot owner/sudo is never globalled, even with a stale row.
  const owner = await handleEditedMessage(edit(OWNER), { api, db });
  assert.equal(owner.action, 'guardian_scheduled');
});

test('the Guardian edit timer schedules one job per message and honors permits', async () => {
  const db = await makeDb();
  const sink = [];
  let api = makeApi(sink);
  await handleMessage({ chat: GROUP, from: { id: OWNER }, text: '/editdelay 2m' }, { api, db });
  const settings = await getGuardianSettings(db, CHAT_ID);
  assert.equal(settings.enabled, 1);
  assert.equal(settings.edit_delay_sec, 120);
  assert.equal(settings.media_delay_sec, 0);

  const first = await handleEditedMessage(edit(MEMBER), { api, db });
  assert.equal(first.action, 'guardian_scheduled');
  assert.ok(first.guardian_job);
  const jobs = await db.all('SELECT * FROM guardian_jobs WHERE chat_id = ?', [CHAT_ID]);
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].kind, 'edit');
  assert.equal(jobs[0].status, 'pending');

  // Editing again never extends the first observed deadline.
  const before = jobs[0].due_at;
  await handleEditedMessage(edit(MEMBER), { api, db });
  const after = await db.get('SELECT due_at FROM guardian_jobs WHERE chat_id = ?', [CHAT_ID]);
  assert.equal(after.due_at, before);

  // `/permit` (reply) excludes the user; `/unpermit` restores scheduling.
  api = makeApi(sink);
  await handleMessage(
    { chat: GROUP, from: { id: OWNER }, message_id: 12, text: '/permit', reply_to_message: { from: { id: MEMBER, first_name: 'Member' } } },
    { api, db },
  );
  const permitted = await handleEditedMessage(edit(MEMBER, { message_id: 92 }), { api, db });
  assert.equal(permitted.guardian_job, null);
  assert.equal((await db.all('SELECT * FROM guardian_jobs WHERE chat_id = ?', [CHAT_ID])).length, 1);

  await handleMessage(
    { chat: GROUP, from: { id: OWNER }, message_id: 13, text: '/unpermit', reply_to_message: { from: { id: MEMBER, first_name: 'Member' } } },
    { api, db },
  );
  const rescheduled = await handleEditedMessage(edit(MEMBER, { message_id: 92 }), { api, db });
  assert.ok(rescheduled.guardian_job);
});

test('antiedit deletes member edits but exempts admins, approved users and sudo', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);

  // Off by default: nothing is deleted.
  const offVerdict = await handleEditedMessage(edit(MEMBER), { api, db });
  assert.equal(offVerdict.action, 'guardian_scheduled');
  assert.equal(sink.filter((c) => c.method === 'deleteMessage').length, 0);

  await handleMessage({ chat: GROUP, from: { id: OWNER }, text: '/antiedit on' }, { api, db });

  const deleted = await handleEditedMessage(edit(MEMBER), { api, db });
  assert.equal(deleted.action, 'antiedit');
  assert.equal(deleted.deleted, true);
  assert.ok(sink.some((c) => c.method === 'deleteMessage' && c.params.message_id === 91));

  // Approved users are exempt…
  await db.run('INSERT INTO approved_users (chat_id, user_id, added_by, created_at) VALUES (?, ?, ?, ?)', [CHAT_ID, 555, OWNER, Date.now()]);
  const approved = await handleEditedMessage(edit(555), { api, db });
  assert.equal(approved.action, 'exempt');
  assert.equal(approved.reason, 'approved');

  // …admin edits are exempt (the API says administrator)…
  const adminApi = {
    ...makeApi(sink),
    getChatMember: async () => ({ status: 'administrator', can_restrict_members: true, can_promote_members: true }),
  };
  const admin = await handleEditedMessage(edit(666), { api: adminApi, db });
  assert.equal(admin.reason, 'admin');

  // …and the owner/sudo is always exempt.
  const owner = await handleEditedMessage(edit(OWNER), { api, db });
  assert.equal(owner.reason, 'sudo');
});

test('/raid shows status, verifies invite rights, then persists the shield', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);

  const status = await handleMessage({ chat: GROUP, from: { id: OWNER }, text: '/raid' }, { api, db });
  assert.equal(status.ok, true);
  assert.match(status.text, /Join-request raid shield: <b>off<\/b>/);
  assert.match(status.text, /Usage: \/raid on\|off/);

  // Without Invite users rights the shield must not change.
  const blocked = await handleMessage(
    { chat: GROUP, from: { id: OWNER }, text: '/raid on' },
    { api: { ...api, getChatMember: async () => ({ status: 'administrator', can_invite_users: false }) }, db, botId: 999 },
  );
  assert.equal(blocked.ok, false);
  assert.equal(blocked.error, 'missing_invite_rights');
  assert.match(blocked.text, /Bot needs Invite users administrator permission/);
  const stored = await db.get('SELECT value FROM chat_settings WHERE chat_id = ? AND key = ?', [CHAT_ID, 'raid']);
  assert.ok(stored === undefined || stored === null, 'raid row must not be written');

  const saved = await handleMessage(
    { chat: GROUP, from: { id: OWNER }, text: '/raid on' },
    { api: { ...api, getChatMember: async () => ({ status: 'administrator', can_invite_users: true }) }, db, botId: 999 },
  );
  assert.equal(saved.ok, true);
  assert.equal(saved.enabled, true);
  assert.match(saved.text, /Join-request raid shield <b>on<\/b>/);
  assert.match(saved.text, /No existing members were removed/);

  const off = await handleMessage({ chat: GROUP, from: { id: OWNER }, text: '/raid disable' }, { api, db });
  assert.equal(off.enabled, false);
});

test('Guardian commands are group-only and need owner or both admin rights', async () => {
  const db = await makeDb();

  const privateChat = await handleMessage(
    { chat: { id: 7, type: 'private' }, from: { id: OWNER }, text: '/setdelay 5m' },
    { api: makeApi([]), db },
  );
  assert.equal(privateChat.error, 'group_only');
  assert.match(privateChat.text, /^🛡️ <b>Guardian<\/b>/);
  assert.match(privateChat.text, /Guardian commands are group-only\./);

  // A plain member cannot configure Guardian.
  const memberSink = [];
  const member = await handleMessage(
    { chat: GROUP, from: { id: MEMBER }, text: '/guard on' },
    { api: makeApi(memberSink), db },
  );
  assert.equal(member.error, 'not_authorized');
  assert.match(member.text, /BOTH Ban users and Add admins rights/);

  // An admin missing `can_promote_members` is refused too.
  const partialAdmin = await handleMessage(
    { chat: GROUP, from: { id: MEMBER }, text: '/guard on' },
    { api: { ...makeApi([]), getChatMember: async () => ({ status: 'administrator', can_restrict_members: true, can_promote_members: false }) }, db },
  );
  assert.equal(partialAdmin.error, 'not_authorized');

  const saved = await handleMessage({ chat: GROUP, from: { id: OWNER }, text: '/guard on' }, { api: makeApi([]), db });
  assert.equal(saved.ok, true);
  assert.match(saved.text, /Saved\. Guardian: <b>on<\/b>/);
  assert.equal((await getGuardianSettings(db, CHAT_ID)).enabled, 1);

  const usage = await handleMessage({ chat: GROUP, from: { id: OWNER }, text: '/setdelay 9000h' }, { api: makeApi([]), db });
  assert.match(usage.text, /Use 1m–6h/);
});

test('/permit refuses arguments, anonymous targets and the 100-user cap', async () => {
  const db = await makeDb();
  const api = makeApi([]);

  const argsError = await handleMessage({ chat: GROUP, from: { id: OWNER }, text: '/permit 42', message_id: 1 }, { api, db });
  assert.match(argsError.text, /Reply to a user's message without extra arguments/);

  const noTarget = await handleMessage({ chat: GROUP, from: { id: OWNER }, text: '/permit', message_id: 2 }, { api, db });
  assert.match(noTarget.text, /Reply to an identifiable user's message/);

  const anonymous = await handleMessage(
    { chat: GROUP, from: { id: OWNER }, text: '/permit', message_id: 3, reply_to_message: { sender_chat: { id: -1009 }, from: { id: 88 } } },
    { api, db },
  );
  assert.match(anonymous.text, /anonymous\/channel senders cannot be permitted/);

  // Fill the cap, then a new user is refused.
  for (let index = 0; index < 100; index += 1) {
    await db.run(
      'INSERT INTO guardian_permits (chat_id, user_id, granted_by, expires_at, created_at) VALUES (?, ?, ?, ?, ?)',
      [CHAT_ID, 10_000 + index, OWNER, null, Date.now() + index],
    );
  }
  const capped = await handleMessage(
    { chat: GROUP, from: { id: OWNER }, text: '/permit', message_id: 4, reply_to_message: { from: { id: 555_555, first_name: 'New' } } },
    { api, db },
  );
  assert.match(capped.text, /Permit list is limited to 100 users/);

  const list = await handleMessage({ chat: GROUP, from: { id: OWNER }, text: '/permitlist' }, { api, db });
  assert.match(list.text, /^Permitted user IDs:/);
  assert.match(list.text, /<code>10000<\/code>/);
  assert.equal(list.action, 'permitlist');
});

test('/filter captures a replied message as a copy and rejects unsafe sources', async () => {
  const db = await makeDb();
  const sink = [];
  const api = { ...makeApi(sink), copyMessage: async (params) => { sink.push({ method: 'copyMessage', params }); return {}; } };

  const source = {
    message_id: 55,
    chat: GROUP,
    text: 'source post',
    reply_markup: { inline_keyboard: [[{ text: 'Site', url: 'https://example.com' }]] },
  };
  const saved = await handleMessage(
    { chat: GROUP, from: { id: OWNER }, message_id: 56, text: '/filter promo', reply_to_message: source },
    { api, db },
  );
  assert.equal(saved.ok, true);
  const row = await db.get('SELECT content FROM filters WHERE chat_id = ? AND keyword = ?', [CHAT_ID, 'promo']);
  assert.match(String(row.content), /^\u001eCHISA_FILTER_COPY_V1:/);

  // Matching the trigger replays it with copyMessage, not sendMessage.
  const before = sink.length;
  const hit = await handleMessage({ chat: GROUP, from: { id: MEMBER }, message_id: 57, text: 'need promo please' }, { api, db });
  assert.equal(hit.action, 'filter_reply');
  assert.equal(hit.kind, 'copy');
  const copy = sink.slice(before).find((c) => c.method === 'copyMessage');
  assert.deepEqual(
    { from_chat_id: copy.params.from_chat_id, message_id: copy.params.message_id, reply_to_message_id: copy.params.reply_to_message_id },
    { from_chat_id: CHAT_ID, message_id: 55, reply_to_message_id: 57 },
  );
  assert.deepEqual(copy.params.reply_markup, source.reply_markup);

  // Callback buttons and protected content cannot be stored as copies.
  const callbackSource = { ...source, message_id: 58, reply_markup: { inline_keyboard: [[{ text: 'Press', callback_data: 'x' }]] } };
  const rejected = await handleMessage(
    { chat: GROUP, from: { id: OWNER }, message_id: 59, text: '/filter bad', reply_to_message: callbackSource },
    { api, db },
  );
  assert.equal(rejected.error, 'capture_failed');
  assert.match(rejected.text, /Only URL buttons can be saved/);

  const protectedSource = { ...source, message_id: 60, has_protected_content: true, reply_markup: undefined };
  const protectedSave = await handleMessage(
    { chat: GROUP, from: { id: OWNER }, message_id: 61, text: '/filter secret', reply_to_message: protectedSource },
    { api, db },
  );
  assert.match(protectedSave.text, /Protected messages cannot be saved as copies/);

  // Cross-chat sources (a connected private chat) are refused too.
  const foreign = { ...source, message_id: 62, chat: { id: 999, type: 'private' }, reply_markup: undefined };
  const foreignSave = await handleMessage(
    { chat: GROUP, from: { id: OWNER }, message_id: 63, text: '/filter foreign', reply_to_message: foreign },
    { api, db },
  );
  assert.match(foreignSave.text, /Save source must be in the target group/);

  // Usage text when there is neither text nor a reply.
  const usage = await handleMessage({ chat: GROUP, from: { id: OWNER }, message_id: 64, text: '/filter lonely' }, { api, db });
  assert.match(usage.text, /reply to a message/);
});

test('/unfilterall asks the requester to confirm and deletes only the snapshot', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);
  for (const keyword of ['one', 'two']) {
    await handleMessage({ chat: GROUP, from: { id: OWNER }, text: `/filter ${keyword} body ${keyword}` }, { api, db });
  }

  const asked = await handleMessage({ chat: GROUP, from: { id: OWNER }, message_id: 70, text: '/unfilterall' }, { api, db });
  assert.equal(asked.ok, true);
  assert.equal(asked.pending, true);
  assert.equal(asked.count, 2);
  assert.match(asked.text, /Delete up to <b>2<\/b> filters/);
  const [deleteButton, cancelButton] = asked.markup.inline_keyboard[0];
  assert.match(deleteButton.callback_data, /^filterclear:[0-9a-f]+$/);
  assert.equal(deleteButton.style, 'danger');
  assert.match(cancelButton.callback_data, /^filtercancel:/);

  // The card message id is recorded after the send returns, so the callback is
  // bound to the exact message the buttons live on.
  const stored = await db.get('SELECT message_id FROM filter_clear_requests WHERE token = ?', [deleteButton.callback_data.split(':')[1]]);
  const message = { chat: GROUP, message_id: Number(stored.message_id) };
  // Another user cannot confirm it.
  const other = await handleCallbackQuery(
    { id: 'fc0', data: deleteButton.callback_data, from: { id: 999 }, message },
    { api, db },
  );
  assert.equal(other.error, 'expired_or_foreign');

  // The requester can, and only the snapshotted filters are removed.
  await db.run(
    'INSERT INTO filters (chat_id, keyword, content, source_message_id, updated_at) VALUES (?, ?, ?, ?, ?)',
    [CHAT_ID, 'later', 'added after the snapshot', null, Date.now()],
  );
  const confirmed = await handleCallbackQuery(
    { id: 'fc1', data: deleteButton.callback_data, from: { id: OWNER }, message },
    { api, db },
  );
  assert.equal(confirmed.action, 'filterclear');
  assert.match(confirmed.text, /Deleted 2 matching filters/);
  const remaining = await db.all('SELECT keyword FROM filters WHERE chat_id = ?', [CHAT_ID]);
  assert.deepEqual(remaining.map((r) => r.keyword), ['later']);
  assert.deepEqual(sink.filter((c) => c.method === 'editMessageText').pop().params.reply_markup, { inline_keyboard: [] });

  // A cancel path leaves everything intact and consumes the token.
  const again = await handleMessage({ chat: GROUP, from: { id: OWNER }, message_id: 71, text: '/unfilterall' }, { api, db });
  const cancel = again.markup.inline_keyboard[0][1];
  const cancelled = await handleCallbackQuery(
    { id: 'fc2', data: cancel.callback_data, from: { id: OWNER }, message: { chat: GROUP, message_id: Number((await db.get('SELECT message_id FROM filter_clear_requests WHERE token = ?', [cancel.callback_data.split(':')[1]])).message_id) } },
    { api, db },
  );
  assert.equal(cancelled.action, 'filtercancel');
  assert.match(cancelled.text, /Cancelled\. No filters deleted\./);
  assert.equal((await db.all('SELECT keyword FROM filters WHERE chat_id = ?', [CHAT_ID])).length, 1);
  const reuse = await handleCallbackQuery(
    { id: 'fc3', data: cancel.callback_data, from: { id: OWNER }, message: { chat: GROUP, message_id: 89 } },
    { api, db },
  );
  assert.equal(reuse.error, 'expired_or_foreign');
});

test('/logger toggles the global setting and test-delivers to LOGGER_ID only', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);

  // No argument is the status readout (`toggle_arg("")` → `sudo_toggle_status`).
  const status = await handleMessage({ chat: GROUP, from: { id: OWNER }, text: '/logger' }, { api, db });
  assert.equal(status.state, 'status');
  assert.equal(status.enabled, false);
  const statusText = sink.pop().params.text;
  assert.match(statusText, /<b>LOGGER<\/b>: <b>OFF<\/b>/);
  assert.match(statusText, /Usage: <code>\/logger on\|off<\/code>/);

  // A bad argument is the usage line.
  const badArg = await handleMessage({ chat: GROUP, from: { id: OWNER }, text: '/logger maybe' }, { api, db });
  assert.equal(badArg.error, 'usage');
  assert.match(sink.at(-1).params.text, /\/logger on\|off/);

  // With LOGGER_ID configured, enabling performs one Activity Center delivery.
  const enabled = await handleMessage(
    { chat: GROUP, from: { id: OWNER }, text: '/logger on' },
    { api, db, logChatId: -100999 },
  );
  assert.equal(enabled.ok, true);
  assert.equal(enabled.enabled, true);
  const delivery = sink.filter((c) => c.params.chat_id === -100999);
  assert.equal(delivery.length, 1);
  assert.match(delivery[0].params.text, /Activity Center/);
  // The toggle itself is global (chat 0), not per-chat.
  const global = await db.get('SELECT value FROM chat_settings WHERE chat_id = 0 AND key = ?', ['logger']);
  assert.equal(global.value, '1');
  assert.ok((await db.get('SELECT value FROM chat_settings WHERE chat_id = ? AND key = ?', [CHAT_ID, 'logger'])) == null);

  // `/autoend`-style siblings still work; disabling sends no card.
  const before = sink.length;
  const off = await handleMessage({ chat: GROUP, from: { id: OWNER }, text: '/logger off' }, { api, db, logChatId: -100999 });
  assert.equal(off.enabled, false);
  assert.equal(sink.slice(before).filter((c) => c.params.chat_id === -100999).length, 0);
  assert.equal((await db.get('SELECT value FROM chat_settings WHERE chat_id = 0 AND key = ?', ['logger'])).value, '0');

  // When the command chat *is* the log channel, no card is emitted.
  const selfChat = await handleMessage(
    { chat: { id: -100999, type: 'supergroup', title: 'Logs' }, from: { id: OWNER }, text: '/logger on' },
    { api, db, logChatId: -100999 },
  );
  assert.equal(selfChat.enabled, true);
  assert.equal(sink.filter((c) => c.params.chat_id === -100999 && /Activity Center/.test(String(c.params.text))).length, 1);
});
