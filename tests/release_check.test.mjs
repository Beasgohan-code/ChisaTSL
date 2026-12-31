import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';

import handleMessage from '../tgcloud/handlers/message.js';
import { applySchema, createSqliteAdapter } from '../tgcloud/lib/db.js';
import {
  githubReleasePage,
  githubReleaseRepo,
  releaseFailureMessage,
} from '../tgcloud/lib/cmd_sudo.js';

const OWNER = 1;
const CHAT_ID = -1005550001;

function makeApi(sink) {
  return {
    sendMessage: async (params) => {
      sink.push(params);
      return { message_id: 400 + sink.length };
    },
    getMe: async () => ({ id: 999, username: 'ChisaBot', first_name: 'Chisa' }),
    getChat: async ({ chat_id }) => ({ id: chat_id, title: 'Home' }),
    getChatMember: async () => ({ status: 'creator' }),
    getChatAdministrators: async () => [],
    answerCallbackQuery: async () => true,
  };
}

async function makeDb(vars = {}) {
  const raw = new DatabaseSync(':memory:');
  const db = createSqliteAdapter(raw);
  await applySchema(db);
  await db.run('INSERT INTO sudo_users (user_id, added_by, created_at) VALUES (?, ?, ?)', [OWNER, OWNER, Date.now()]);
  await db.run(
    'INSERT INTO chats (chat_id, title, username, lang, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
    [CHAT_ID, 'Home', 'home', 'en', Date.now(), Date.now()],
  );
  for (const [key, value] of Object.entries(vars)) {
    await db.run('INSERT INTO sudo_vars (key, value, updated_at) VALUES (?, ?, ?)', [key, value, Date.now()]);
  }
  return db;
}

let seq = 1500;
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

/** Install a fetch stub for one test and always restore the original. */
function stubFetch(impl, fn) {
  const original = globalThis.fetch;
  globalThis.fetch = impl;
  const restore = () => { globalThis.fetch = original; };
  return Promise.resolve(fn()).finally(restore);
}

test('github_release_repo accepts slugs and public URLs only', () => {
  assert.equal(githubReleaseRepo('Beasgohan-code/Multi-MusicBot'), 'Beasgohan-code/Multi-MusicBot');
  assert.equal(
    githubReleaseRepo('https://github.com/Beasgohan-code/Multi-MusicBot.git'),
    'Beasgohan-code/Multi-MusicBot',
  );
  for (const bad of [
    'https://example.com/a/b',
    'https://user:secret@github.com/a/b',
    'https://github.com/a/b?q=secret',
    'https://github.com/a/b#tag',
    'https://github.com:444/a/b',
    'a/b/c',
    'a/..',
    '../b',
    '',
  ]) {
    assert.equal(githubReleaseRepo(bad), null, `${bad} must be refused`);
  }
});

test('github_release_page keeps the tag inside the configured repo', () => {
  const url = githubReleasePage('Beasgohan-code/Multi-MusicBot', 'release/v2?x#y');
  const parsed = new URL(url);
  assert.equal(parsed.hostname, 'github.com');
  assert.ok(parsed.pathname.startsWith('/Beasgohan-code/Multi-MusicBot/releases/tag/'));
  assert.equal(parsed.search, '');
  assert.equal(parsed.hash, '');
  assert.ok(parsed.pathname.includes('%2F'));
  for (const tag of ['', ' ', '.', '..', 'v1\nInjected']) {
    assert.equal(githubReleasePage('owner/repo', tag), null);
  }
  assert.equal(githubReleasePage('owner/repo', 'x'.repeat(129)), null);
  assert.equal(githubReleasePage('https://example.com/a/b', 'v1'), null);
});

test('release failures distinguish rate limits from access problems', () => {
  assert.match(releaseFailureMessage(429, null), /rate limit reached/);
  assert.match(releaseFailureMessage(403, '0'), /rate limit reached/);
  for (const remaining of [null, '10', 'invalid']) {
    const text = releaseFailureMessage(403, remaining);
    assert.match(text, /cause is not confirmed/);
    assert.doesNotMatch(text, /rate limit reached/);
  }
  assert.match(releaseFailureMessage(500, null), /releases page/);
  for (const text of [
    releaseFailureMessage(429, null),
    releaseFailureMessage(403, null),
    releaseFailureMessage(500, null),
  ]) {
    assert.match(text, /No automatic retry or restart was performed/);
  }
});

test('/update reports the latest release and never enqueues a job', async () => {
  const db = await makeDb({ GITHUB_REPO: 'Beasgohan-code/Multi-MusicBot' });
  const sink = [];
  const api = makeApi(sink);
  const calls = [];

  await stubFetch(async (url, options) => {
    calls.push({ url, options });
    return {
      ok: true,
      status: 200,
      headers: { get: () => null },
      json: async () => ({
        tag_name: 'v1.4.0',
        name: 'Version 1.4.0',
        published_at: '2026-12-01T10:00:00Z',
      }),
    };
  }, async () => {
    const result = await run(db, api, '/update');
    assert.equal(result.state, 'release');
    assert.equal(result.repo, 'Beasgohan-code/Multi-MusicBot');
    const text = sink.at(-1).text;
    assert.match(text, /Latest release: <b>Version 1\.4\.0<\/b> \(<code>v1\.4\.0<\/code>\)/);
    assert.match(text, /releases\/tag\/v1\.4\.0/);
    assert.match(text, /Check only — no binary was installed and no restart was performed/);
    assert.match(text, /Repository: <code>Beasgohan-code\/Multi-MusicBot<\/code>/);
  });

  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://api.github.com/repos/Beasgohan-code/Multi-MusicBot/releases/latest');
  assert.equal(calls[0].options.redirect, 'error');
  assert.equal(calls[0].options.headers['user-agent'], 'Chisa-ReleaseCheck/1.0');
  assert.deepEqual(await db.all('SELECT * FROM jobs'), [], 'a release check is not a restart');
});

test('/update surfaces the GitHub refusal reasons verbatim', async () => {
  const db = await makeDb();
  const sink = [];
  const api = makeApi(sink);

  await stubFetch(async () => ({
    ok: false,
    status: 403,
    headers: { get: (name) => (name === 'x-ratelimit-remaining' ? '0' : null) },
    json: async () => ({}),
  }), async () => {
    const result = await run(db, api, '/gitpull');
    assert.equal(result.state, 'unavailable');
    assert.match(sink.at(-1).text, /GitHub API rate limit reached/);
    assert.match(sink.at(-1).text, /Releases: https:\/\/github\.com\/Beasgohan-code\/Multi-MusicBot\/releases/);
  });

  await stubFetch(async () => ({
    ok: false,
    status: 404,
    headers: { get: () => null },
    json: async () => ({}),
  }), async () => {
    await run(db, api, '/up');
    assert.match(sink.at(-1).text, /No accessible published release found/);
  });

  await stubFetch(async () => { throw new Error('offline'); }, async () => {
    await run(db, api, '/update');
    assert.match(sink.at(-1).text, /Release lookup failed or timed out/);
  });

  await stubFetch(async () => ({
    ok: true,
    status: 200,
    headers: { get: () => null },
    json: async () => ({ name: 'no tag here' }),
  }), async () => {
    await run(db, api, '/update');
    assert.match(sink.at(-1).text, /Release tag missing or invalid/);
  });
});

test('/update refuses an unsafe GITHUB_REPO instead of calling GitHub', async () => {
  const db = await makeDb({ GITHUB_REPO: 'https://user:secret@github.com/a/b' });
  const sink = [];
  const api = makeApi(sink);
  let called = false;

  await stubFetch(async () => {
    called = true;
    return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({}) };
  }, async () => {
    const result = await run(db, api, '/update');
    assert.equal(result.state, 'invalid_repo');
    assert.match(sink.at(-1).text, /Invalid GITHUB_REPO/);
    assert.match(sink.at(-1).text, /No restart was performed/);
  });

  assert.equal(called, false, 'an invalid repo never reaches the network');
});
