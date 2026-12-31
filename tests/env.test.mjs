import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';

import { applySchema, createSqliteAdapter } from '../tgcloud/lib/db.js';
import * as env from '../tgcloud/lib/env.js';
import {
  CONFIG_DEFAULTS,
  ENV_SNAPSHOT_KEYS,
  ENV_VALUE_MAX,
  clipEnvValue,
  envEntry,
  envSnapshot,
} from '../tgcloud/lib/env.js';
import { configValue, configWithDefault } from '../tgcloud/lib/config.js';
import { errorLogChannel } from '../tgcloud/lib/error_log.js';
import { COMMAND_ALIASES } from '../tgcloud/lib/commands.js';

async function makeDb() {
  const db = createSqliteAdapter(new DatabaseSync(':memory:'));
  await applySchema(db);
  return db;
}

test('lib/env.js keeps the upstream export surface', async () => {
  // Every constant the File-Sharing-Bot-Serverless module exports must exist here
  // under the same name, so a ported handler can import it unchanged.
  for (const name of [
    'OWNER_ID', 'SECRET_KEY', 'ERROR_DB_CHANNEL_ID', 'Tutorial', 'BYPASS_URL',
    'ADMIN_KEY', 'BOT_USERNAME', 'DB_CHANNEL', 'MINIAPP_URL', 'IMGBB_API_KEY',
    'FREEIMAGE_API_KEY', 'CATBOX_USERHASH',
  ]) {
    assert.ok(name in env, `missing env.${name}`);
  }
  assert.equal(typeof env.getBotUsername, 'function');
  assert.equal(typeof env.envValue, 'function');
  assert.equal(env.MINIAPP_URL.startsWith('https://'), true);
  assert.equal(typeof env.OWNER_ID === 'number' || env.OWNER_ID === null, true);
});

test('deploy-time values win over the built-in defaults', async () => {
  process.env.TUTORIAL_URL = 'https://t.me/MyTutorial';
  process.env.MINIAPP_URL = 'https://mini.example/app';
  try {
    assert.equal(env.envDefault('TUTORIAL_URL'), 'https://t.me/MyTutorial');
    assert.equal(env.envDefault('START_IMG_URL'), CONFIG_DEFAULTS.START_IMG_URL);
    assert.equal(env.envDefault('NOT_A_KEY', 'fallback'), 'fallback');
    assert.equal(env.envValue(''), undefined);
    assert.equal(env.envValue('DEFINITELY_UNSET_KEY'), undefined);
  } finally {
    delete process.env.TUTORIAL_URL;
    delete process.env.MINIAPP_URL;
  }
});

test('getBotUsername memoises one getMe call', async () => {
  env.resetBotUsername();
  let calls = 0;
  const api = { getMe: async () => { calls += 1; return { username: 'ChisaBot' }; } };

  assert.equal(await env.getBotUsername(api), 'ChisaBot');
  assert.equal(await env.getBotUsername(api), 'ChisaBot');
  assert.equal(calls, 1, 'the username is cached like upstream BOT_USERNAME');
  // Without an api the cache still answers.
  assert.equal(await env.getBotUsername(undefined), 'ChisaBot');

  // A failing getMe must not throw or poison the cache.
  env.resetBotUsername();
  assert.equal(await env.getBotUsername({ getMe: async () => { throw new Error('nope'); } }), null);
  assert.equal(env.setBotUsername('SeededBot'), 'SeededBot');
  assert.equal(await env.getBotUsername(undefined), 'SeededBot');
  env.resetBotUsername();
});

test('values resolve chat -> env -> default -> unset', async () => {
  const db = await makeDb();

  const base = await envEntry(db, 'START_IMG_URL');
  assert.equal(base.source, 'default');
  assert.equal(base.value, CONFIG_DEFAULTS.START_IMG_URL);

  process.env.HELP_IMG_URL = 'https://cdn.example/help.jpg';
  try {
    const fromEnv = await envEntry(db, 'HELP_IMG_URL');
    assert.equal(fromEnv.source, 'env');
    assert.equal(fromEnv.value, 'https://cdn.example/help.jpg');
  } finally {
    delete process.env.HELP_IMG_URL;
  }

  await db.run(
    'INSERT INTO sudo_vars (key, value, updated_at) VALUES (?, ?, ?)',
    ['START_IMG_URL', 'https://cdn.example/start.jpg', Date.now()],
  );
  const fromChat = await envEntry(db, 'start_img_url');
  assert.equal(fromChat.key, 'START_IMG_URL');
  assert.equal(fromChat.source, 'chat');
  assert.equal(fromChat.value, 'https://cdn.example/start.jpg');

  // `lib/config.js` reads through the same chain.
  assert.equal(await configValue(db, 'START_IMG_URL'), 'https://cdn.example/start.jpg');
  assert.equal(await configWithDefault(db, 'PING_IMG_URL'), CONFIG_DEFAULTS.PING_IMG_URL);
});

test('keys without a default report unset instead of inventing one', async () => {
  const db = await makeDb();
  const entry = await envEntry(db, 'ERROR_LOG_CHANNEL');
  assert.equal(entry.source, 'unset');
  assert.equal(entry.value, null);

  const snapshot = await envSnapshot(db);
  assert.equal(snapshot.length, ENV_SNAPSHOT_KEYS.length);
  assert.ok(snapshot.every((item) => ['chat', 'env', 'default', 'unset'].includes(item.source)));
  assert.ok(ENV_SNAPSHOT_KEYS.every((key) => !/TOKEN|KEY|SECRET|SESSION/.test(key)),
    'the snapshot allowlist must not contain a secret-looking name');
});

test('long values clip at the documented width', async () => {
  assert.equal(clipEnvValue(null), null);
  assert.equal(clipEnvValue('short'), 'short');
  const clipped = clipEnvValue('x'.repeat(ENV_VALUE_MAX + 20));
  assert.equal(clipped.length, ENV_VALUE_MAX);
  assert.ok(clipped.endsWith('…'));
});

test('the error channel accepts the upstream ERROR_DB_CHANNEL_ID name', async () => {
  const db = await makeDb();
  // `ERROR_LOG_CHANNEL` is resolved first; the upstream constant covers the rest.
  assert.equal(await errorLogChannel(db), env.ERROR_DB_CHANNEL_ID || null);

  await db.run(
    "INSERT INTO chat_settings (chat_id, key, value, updated_at) VALUES (0, 'error_log_channel', ?, ?)",
    ['-100777', Date.now()],
  );
  assert.equal(await errorLogChannel(db), '-100777');
  assert.equal(COMMAND_ALIASES.env, undefined, 'the /env command was removed');
  assert.equal(COMMAND_ALIASES.envs, undefined);
});
