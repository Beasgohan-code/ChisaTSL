import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';

import handleMessage from '../tgcloud/handlers/message.js';
import { applySchema, createSqliteAdapter } from '../tgcloud/lib/db.js';

const OWNER = 1;
const CHAT_ID = -1004440001;

function makeApi(sink) {
  return {
    sendMessage: async (params) => {
      sink.push(params);
      return { message_id: 600 + sink.length };
    },
    getMe: async () => ({ id: 999, username: 'ChisaBot', first_name: 'Chisa' }),
    getChat: async ({ chat_id }) => ({ id: chat_id, title: 'Home' }),
    getChatMember: async () => ({ status: 'creator' }),
    getChatAdministrators: async () => [],
    answerCallbackQuery: async () => true,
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

async function addSession(db, { chatId, status = 'playing', title = 'Song', mediaMode = 'audio', assistant = 0 }) {
  await db.run(
    'INSERT INTO playback_sessions (chat_id, status, current_track_json, updated_at) VALUES (?, ?, ?, ?)',
    [chatId, status, JSON.stringify({ title }), Date.now()],
  );
  await db.run(
    `INSERT INTO queues (chat_id, position, track_id, title, source, requested_by, created_at, media_mode)
     VALUES (?, ?, ?, ?, 'youtube', ?, ?, ?)`,
    [chatId, 0, `vid-${chatId}`, title, OWNER, Date.now(), mediaMode],
  );
  if (assistant) {
    await db.run(
      'INSERT INTO assistant_assignments (chat_id, assistant_index, assigned_by, updated_at) VALUES (?, ?, ?, ?)',
      [chatId, assistant, OWNER, Date.now()],
    );
  }
}

let seq = 1700;
async function run(db, api, text) {
  seq += 1;
  return handleMessage({
    chat: { id: CHAT_ID, type: 'supergroup', title: 'Home' },
    from: { id: OWNER, first_name: 'Owner', username: 'owner' },
    message_id: seq,
    date: Math.floor(Date.now() / 1000),
    text,
  }, { api, db, botUsername: 'ChisaBot' });
}

test('/activevc lists voice calls with the upstream card', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);

  const empty = await run(db, api, '/activevc');
  assert.equal(empty.action, 'activevc');
  assert.deepEqual(empty.calls, []);
  assert.match(sink.at(-1).text, /ᴀᴄᴛɪᴠᴇ ᴠᴏɪᴄᴇ ᴄʜᴀᴛs/);
  assert.match(sink.at(-1).text, /No active voice chats right now\./);

  await addSession(db, { chatId: -2002, title: 'Song A', assistant: 2 });
  await addSession(db, { chatId: -2003, status: 'paused', title: 'Song <B>' });
  await addSession(db, { chatId: -2004, title: 'Video One', mediaMode: 'video' });

  const list = await run(db, api, '/activevoice');
  assert.equal(list.calls.length, 2, 'video calls are excluded from the voice list');
  const text = sink.at(-1).text;
  assert.match(text, /ᴀᴄᴛɪᴠᴇ ᴠᴏɪᴄᴇ ᴄʜᴀᴛs<\/b> \(2\)/);
  assert.match(text, /• <code>-2002<\/code> — Song A \(assistant #2, Playing\)/);
  assert.match(text, /• <code>-2003<\/code> — Song &lt;B&gt; \(assistant #0, Paused\)/);
});

test('/activevideo and /ac only list video calls', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);

  await addSession(db, { chatId: -3001, title: 'Audio only' });
  await addSession(db, { chatId: -3002, title: 'Watch me', mediaMode: 'video', assistant: 1 });

  for (const cmd of ['/activevideo', '/activevd', '/ac']) {
    const result = await run(db, api, cmd);
    assert.equal(result.action, 'activevideo', `${cmd} is the video family`);
    assert.equal(result.calls.length, 1);
    assert.equal(result.calls[0].chat_id, -3002);
  }
  const text = sink.at(-1).text;
  assert.match(text, /ᴀᴄᴛɪᴠᴇ ᴠɪᴅᴇᴏ ᴄʜᴀᴛs<\/b> \(1\)/);
  assert.match(text, /Watch me \(assistant #1, Playing, video\)/);
});

test('idle sessions are not active calls and the list caps at 50 rows', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);

  await db.run(
    'INSERT INTO playback_sessions (chat_id, status, updated_at) VALUES (?, ?, ?)',
    [-4000, 'idle', Date.now()],
  );
  assert.equal((await run(db, api, '/activevc')).calls.length, 0);

  for (let i = 1; i <= 53; i += 1) {
    await addSession(db, { chatId: -5000 - i, title: `Song ${i}`, assistant: 0 });
  }
  const many = await run(db, api, '/activevc');
  assert.equal(many.calls.length, 53);
  const text = sink.at(-1).text;
  assert.match(text, /ᴀᴄᴛɪᴠᴇ ᴠᴏɪᴄᴇ ᴄʜᴀᴛs<\/b> \(53\)/);
  assert.match(text, /… and 3 more\./);
  assert.equal((text.match(/• <code>/g) || []).length, 50, 'only the first 50 rows are rendered');
});

test('the active-call family stays owner/sudo only', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);
  seq += 1;
  const result = await handleMessage({
    chat: { id: CHAT_ID, type: 'supergroup', title: 'Home' },
    from: { id: 777, first_name: 'Member', username: 'member' },
    message_id: seq,
    date: Math.floor(Date.now() / 1000),
    text: '/activevc',
  }, { api, db, botUsername: 'ChisaBot' });
  assert.equal(result.action, 'sudo_only');
});

test('/usage reports host metrics plus the control-plane counters', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);
  await addSession(db, { chatId: -6001, title: 'Live one' });
  await db.run(
    'INSERT INTO runtime_registry (worker_id, endpoint_url, active_sessions, status, last_heartbeat_at) VALUES (?, ?, ?, ?, ?)',
    ['w1', null, 1, 'healthy', Date.now()],
  );

  const result = await run(db, api, '/usage');
  assert.equal(result.action, 'usage');
  assert.equal(result.active_vc, 1);
  const text = sink.at(-1).text;
  assert.match(text, /<b>USAGE<\/b>/);
  assert.match(text, /CPU: <code>\d+\.\d%<\/code>/);
  assert.match(text, /RAM: <code>\d+\.\d%<\/code>/);
  assert.match(text, /Disk: <code>\d+\.\d%<\/code>/);
  assert.match(text, /Active VC: <code>1<\/code>/);
  assert.match(text, /Uptime: <code>[^<]*<\/code>/);
});

test('/logs answers sudo_log_empty, then renders the escaped tail with a small-caps title', async () => {
  const { logLine, recentLogLines } = await import('../tgcloud/lib/cmd_sudo.js');
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);

  // A fresh isolate has captured nothing yet.
  assert.deepEqual(recentLogLines(10), []);
  const empty = await run(db, api, '/logs');
  assert.equal(empty.state, 'empty');
  assert.match(sink.at(-1).text, /log buffer is empty/);

  logLine('boot: worker registered');
  logLine('play: queued <Song>');
  logLine('guarded: 1000 lines');
  const result = await run(db, api, '/get_log 2');
  assert.equal(result.state, 'lines');
  assert.equal(result.count, 2);
  const text = sink.at(-1).text;
  assert.match(text, /<b>ʙᴏᴛ ʟᴏɢs<\/b> \(last 2 lines\)/);
  assert.match(text, /guarded: 1000 lines/);
  assert.doesNotMatch(text, /boot: worker registered/, 'the tail respects the requested count');
  assert.match(text, /play: queued &lt;Song&gt;/, 'log bodies are escaped');
});

test('/reboot clears the chat queue and answers admin_rebooted for moderators', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);
  await addSession(db, { chatId: CHAT_ID, title: 'Song to drop' });
  await db.run(
    `INSERT INTO chat_settings (chat_id, key, value, updated_at) VALUES (?, 'linked_channel', ?, ?)`,
    [CHAT_ID, '-1009999', Date.now()],
  );

  const result = await run(db, api, '/reboot');
  assert.equal(result.action, 'reboot');
  assert.deepEqual(result.targets, [CHAT_ID, -1009999]);
  assert.deepEqual(await db.all('SELECT * FROM queues WHERE chat_id = ?', [CHAT_ID]), []);
  const session = await db.get('SELECT status, current_track_json FROM playback_sessions WHERE chat_id = ?', [CHAT_ID]);
  assert.equal(session.status, 'idle');
  assert.equal(session.current_track_json, null);
  const stops = await db.all("SELECT * FROM jobs WHERE type = 'runtime.stop'");
  assert.equal(stops.length, 2, 'both the chat and its linked channel are stopped');
  assert.match(sink.at(-1).text, /ʀᴇʙᴏᴏᴛᴇᴅ<\/b> — stream stopped, queue cleared, assistant left the voice chat/);
  assert.match(sink.at(-1).text, /Owner/, 'the moderator name is included');

  // A regular member gets the playback refusal, not the generic admin gate.
  const memberApi = {
    ...makeApi(sink),
    getChatMember: async ({ user_id }) => ({ status: user_id === OWNER ? 'creator' : 'member' }),
  };
  seq += 1;
  const denied = await handleMessage({
    chat: { id: CHAT_ID, type: 'supergroup', title: 'Home' },
    from: { id: 778, first_name: 'Member', username: 'member' },
    message_id: seq,
    date: Math.floor(Date.now() / 1000),
    text: '/reboot',
  }, { api: memberApi, db, botUsername: 'ChisaBot' });
  assert.equal(denied.error, 'admin_playback_only');
  assert.match(sink.at(-1).text, /Only admins \/ auth users can control playback/);
});

test('/restart answers sudo_restarting and dispatches runtime.restart', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);

  const result = await run(db, api, '/restart');
  assert.equal(result.action, 'restart');
  assert.equal(result.delegated, 'runtime.restart');
  assert.ok(result.job_id, 'the worker is told to restart');
  const job = await db.get('SELECT type FROM jobs WHERE job_id = ?', [result.job_id]);
  assert.equal(job.type, 'runtime.restart');
  assert.match(sink.at(-1).text, /Restarting…/);
});

test('/speedtest downloads from Cloudflare and renders the upstream panel', async () => {
  const { mbps } = await import('../tgcloud/lib/cmd_sudo.js');
  assert.equal(mbps(1_000_000, 1).toFixed(2), '8.00');
  assert.equal(mbps(0, 1), 0);

  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);
  const calls = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (url, options) => {
    calls.push({ url, options });
    return {
      ok: true,
      status: 200,
      arrayBuffer: async () => new ArrayBuffer(1_250_000),
    };
  };
  try {
    const result = await run(db, api, '/speedtest');
    assert.equal(result.state, 'measured');
    assert.equal(result.megabytes, '1.3');
    assert.match(sink[0].text, /Running speedtest \(10 MB download\)/);
    const panel = sink.at(-1).text;
    assert.match(panel, /sᴘᴇᴇᴅᴛᴇsᴛ<\/b>/);
    assert.match(panel, /ᴅᴏᴡɴʟᴏᴀᴅ :<\/b> <code>\d+\.\d+ Mbps<\/code>/);
    assert.match(panel, /ᴛʀᴀɴsғᴇʀʀᴇᴅ :<\/b> <code>1\.3 MB in \d+\.\d+s<\/code>/);
    assert.match(panel, /ʟᴀᴛᴇɴᴄʏ \(ᴛᴛғʙ\) :/);
    assert.match(panel, /ᴄᴘᴜ :/);
  } finally {
    globalThis.fetch = original;
  }
  assert.equal(calls[0].url, 'https://speed.cloudflare.com/__down?bytes=10000000');
});

test('/speedtest reports a failed download in the same panel', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);
  const original = globalThis.fetch;

  globalThis.fetch = async () => ({ ok: false, status: 503, arrayBuffer: async () => new ArrayBuffer(0) });
  try {
    const failed = await run(db, api, '/speedtest');
    assert.equal(failed.state, 'failed');
    assert.equal(failed.detail, 'HTTP 503');
    assert.match(sink.at(-1).text, /ᴅᴏᴡɴʟᴏᴀᴅ :<\/b> <code>test failed<\/code> \(HTTP 503\)/);
  } finally {
    globalThis.fetch = original;
  }

  globalThis.fetch = async () => ({ ok: true, status: 200, arrayBuffer: async () => new ArrayBuffer(0) });
  try {
    const empty = await run(db, api, '/speedtest');
    assert.equal(empty.detail, 'empty response');
    assert.match(sink.at(-1).text, /test failed<\/code> \(empty response\)/);
  } finally {
    globalThis.fetch = original;
  }
});
