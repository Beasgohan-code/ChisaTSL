/**
 * Reply-coverage audit: dispatch every canonical command as sudo + plain user
 * against real SQLite and report which ones never send anything back.
 *
 * Usage: node scripts/audit_replies.mjs [--json]
 */
import { DatabaseSync } from 'node:sqlite';
import { applySchema, createSqliteAdapter } from '../tgcloud/lib/db.js';
import handleMessage from '../tgcloud/handlers/message.js';
import { ALL_CANONICAL_COMMANDS } from '../tgcloud/lib/dispatch.js';
import { COMMAND_ALIASES } from '../tgcloud/lib/commands.js';

/** First real alias for each canonical command (`lyrics_on` → `lyricson`). */
const ALIAS_FOR = (() => {
  const map = new Map();
  for (const [alias, canonical] of Object.entries(COMMAND_ALIASES)) {
    if (!map.has(canonical)) map.set(canonical, alias);
  }
  return map;
})();

const SUDO_USER = 1;
const PLAIN_USER = 3;
const ADMIN_USER = 2;
const BASE_CHAT = -1009000000000;

function makeApi(sink) {
  const record = (name) => async (params) => {
    sink.push({ method: name, params });
    return { ok: true, message_id: 500 + sink.length };
  };
  return {
    sendMessage: record('sendMessage'),
    editMessageText: record('editMessageText'),
    editMessageReplyMarkup: record('editMessageReplyMarkup'),
    deleteMessage: record('deleteMessage'),
    deleteMessages: record('deleteMessages'),
    getMe: async () => ({ id: 999, username: 'ChisaBot', first_name: 'Chisa', is_bot: true }),
    getChat: async () => ({ id: BASE_CHAT, title: 'Audit Group', pinned_message: null }),
    getChatMember: async (params) => ({
      status: [SUDO_USER, ADMIN_USER].includes(params.user_id) ? 'administrator' : 'member',
      user: { id: params.user_id, first_name: 'U' },
    }),
    getChatAdministrators: async () => [
      { status: 'creator', user: { id: SUDO_USER, first_name: 'Owner', is_bot: false } },
      { status: 'administrator', user: { id: ADMIN_USER, first_name: 'Admin', is_bot: false } },
    ],
    exportChatInviteLink: async () => 'https://t.me/+invitehash',
    restrictChatMember: record('restrictChatMember'),
    banChatMember: record('banChatMember'),
    unbanChatMember: record('unbanChatMember'),
    promoteChatMember: record('promoteChatMember'),
    pinChatMessage: record('pinChatMessage'),
    unpinChatMessage: record('unpinChatMessage'),
    setChatTitle: record('setChatTitle'),
    setChatDescription: record('setChatDescription'),
    answerCallbackQuery: record('answerCallbackQuery'),
    getFile: async () => ({ file_path: 'music/file.mp3' }),
  };
}

async function makeDb() {
  const raw = new DatabaseSync(':memory:');
  const db = createSqliteAdapter(raw);
  await applySchema(db);
  await db.run('INSERT INTO sudo_users (user_id, added_by, created_at) VALUES (?, ?, ?)', [SUDO_USER, SUDO_USER, Date.now()]);
  return db;
}

const SEND_METHODS = new Set(['sendMessage', 'sendPhoto', 'sendVideo', 'sendDocument', 'sendAudio', 'editMessageText']);

async function runAs(canonical, userId, index) {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);
  const chatId = BASE_CHAT - index;
  await db.run(
    'INSERT INTO chats (chat_id, title, username, lang, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
    [chatId, 'Audit Group', 'auditgroup', 'en', Date.now(), Date.now()],
  );
  const message = {
    chat: { id: chatId, type: 'supergroup', title: 'Audit Group' },
    from: { id: userId, first_name: 'Auditor', username: 'auditor' },
    message_id: 42,
    text: `/${ALIAS_FOR.get(canonical) || canonical} 123456 5m photo test`,
    reply_to_message: {
      message_id: 41,
      from: { id: 444, first_name: 'Target', username: 'target' },
      text: 'replied content',
      sticker: { file_id: 'f', file_unique_id: 'u', emoji: '🙂' },
    },
  };
  let result;
  try {
    result = await handleMessage(message, { api, db, botUsername: 'ChisaBot', isSudo: userId === SUDO_USER });
  } catch (error) {
    return { canonical, userId, replied: false, error: String(error?.message || error) };
  }
  const replied = sink.some((call) => SEND_METHODS.has(call.method));
  const texts = sink.filter((call) => SEND_METHODS.has(call.method)).map((call) => String(call.params?.text ?? ''));
  const leftover = texts.filter((text) => /\{\d+\}/.test(text));
  const shape = result ? Object.keys(result).sort().join(',') : '';
  return {
    canonical,
    userId,
    replied,
    resultAction: result?.action ?? null,
    shape,
    leftover,
    sample: texts[0] ? texts[0].replace(/\n/g, ' ⏎ ').slice(0, 120) : '',
    sends: sink.filter((call) => SEND_METHODS.has(call.method)).length,
    resultHasText: typeof result?.text === 'string' && result.text.length > 0,
  };
}

const rows = [];
let index = 0;
for (const canonical of ALL_CANONICAL_COMMANDS) {
  for (const userId of [SUDO_USER, PLAIN_USER]) {
    index += 1;
    rows.push(await runAs(canonical, userId, index));
  }
}

const silent = rows.filter((row) => !row.replied && !row.resultHasText);
const errored = rows.filter((row) => row.error);
const answered = rows.filter((row) => row.replied || row.resultHasText);

if (process.argv.includes('--leftovers')) {
  const bad = rows.filter((row) => row.leftover.length);
  console.log(`rows with unfilled placeholders: ${bad.length}`);
  for (const row of bad) console.log(`${row.canonical}\t${row.sample}`);
} else if (process.argv.includes('--shapes')) {
  for (const row of rows) {
    console.log(`${row.canonical}\t${row.userId}\t${row.resultAction}\t${row.shape}`);
  }
} else if (process.argv.includes('--json')) {
  console.log(JSON.stringify({ total: rows.length, answered: answered.length, silent, errored }, null, 2));
} else {
  console.log(`dispatches: ${rows.length}`);
  console.log(`answered (Telegram send or renderable text): ${answered.length}`);
  console.log(`silent: ${silent.length}`);
  console.log(`errors: ${errored.length}`);
  if (errored.length) {
    for (const row of errored.slice(0, 20)) console.log(`  ERR ${row.canonical} (${row.userId}): ${row.error}`);
  }
  const byCommand = new Map();
  for (const row of silent) {
    byCommand.set(row.canonical, (byCommand.get(row.canonical) || 0) + 1);
  }
  const silentCommands = [...byCommand.keys()];
  console.log(`commands with a silent dispatch: ${silentCommands.length}`);
  console.log(silentCommands.join(' '));
}
