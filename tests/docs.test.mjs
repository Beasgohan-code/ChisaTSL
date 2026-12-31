/**
 * Documentation drift guard.
 *
 * The audit docs make numeric and naming claims about the code. This test reads
 * the code as the source of truth and fails when a doc contradicts it, so the
 * docs cannot silently rot after a refactor.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const DOCS = path.join(ROOT, 'docs');

const read = (file) => readFileSync(path.join(ROOT, file), 'utf8');
const docFiles = readdirSync(DOCS).filter((name) => name.endsWith('.md'));

const {
  ALL_CANONICAL_COMMANDS,
  UNHANDLED_COMMANDS,
} = await import('../tgcloud/lib/dispatch.js');
const { COMMAND_ALIASES } = await import('../tgcloud/lib/commands.js');
const { LANGUAGE_CODES, ENGLISH_PACK } = await import('../tgcloud/data/strings/index.js');
const { ALL_HELP_CATEGORIES } = await import('../tgcloud/lib/help.js');
const { PREMIUM_EMOJIS } = await import('../tgcloud/lib/premium_emoji.js');

function testCount() {
  // `npm test` output is authoritative; here we count test( declarations.
  let count = 0;
  for (const file of readdirSync(path.join(ROOT, 'tests'))) {
    if (!file.endsWith('.test.mjs')) continue;
    const body = readFileSync(path.join(ROOT, 'tests', file), 'utf8');
    count += (body.match(/^test\(/gm) || []).length;
  }
  return count;
}

test('docs directory is complete and non-empty', () => {
  const expected = [
    'COMMAND_INVENTORY.md',
    'DATABASE_AUDIT.md',
    'DEPLOYMENT.md',
    'ENVIRONMENT.md',
    'FEATURE_PARITY_MATRIX.md',
    'JOB_CONTRACT.md',
    'MIGRATION_ROADMAP.md',
    'SECURITY_AUDIT.md',
    'SERVERLESS_ARCHITECTURE_AUDIT.md',
    'TELEGRAM_UI_INVENTORY.md',
  ];
  for (const name of expected) assert.ok(docFiles.includes(name), `missing docs/${name}`);
  for (const name of docFiles) {
    const body = read(path.join('docs', name));
    assert.ok(body.trim().length > 200, `docs/${name} looks empty`);
  }
});

test('docs quote the real command / alias / locale counts', () => {
  const canonical = ALL_CANONICAL_COMMANDS.length;
  const aliases = Object.keys(COMMAND_ALIASES).length;
  const locales = LANGUAGE_CODES.length;
  assert.equal(UNHANDLED_COMMANDS.length, 0);

  const matrix = read('docs/FEATURE_PARITY_MATRIX.md');
  assert.match(matrix, new RegExp(`\\| Canonical commands \\| ${canonical} \\| \\*\\*${canonical}\\*\\*`));
  assert.match(matrix, new RegExp(`\\| Aliases / triggers \\| ${aliases} \\| \\*\\*${aliases}\\*\\*`));

  const inventory = read('docs/COMMAND_INVENTORY.md');
  assert.match(inventory, new RegExp(`${canonical}`), 'command inventory must mention the canonical count');
  assert.match(inventory, new RegExp(`${aliases}`), 'command inventory must mention the alias count');

  const ui = read('docs/TELEGRAM_UI_INVENTORY.md');
  assert.match(ui, new RegExp(`${locales} locales|50 locales|all 50`), 'UI inventory must state the locale count');
});

test('docs quote the current test count', () => {
  const total = testCount();
  const matrix = read('docs/FEATURE_PARITY_MATRIX.md');
  assert.match(matrix, new RegExp(`\\(${total} tests\\)`), `parity matrix must say ${total} tests`);
  const roadmap = read('docs/MIGRATION_ROADMAP.md');
  assert.match(roadmap, new RegExp(`\\*\\*${total} tests\\*\\*`), `roadmap must say ${total} tests`);
  const readme = read('README.md');
  assert.match(readme, new RegExp(`\\*\\*${total}\\*\\*`), `README must say ${total} tests`);
});

test('UI inventory matches the implemented help system', () => {
  const ui = read('docs/TELEGRAM_UI_INVENTORY.md');
  assert.match(ui, new RegExp(`${ALL_HELP_CATEGORIES.length} categories`));
  assert.match(ui, /4 columns × 6 rows per page/);
  assert.doesNotMatch(ui, /22 categ/, 'the old 22-category grid is gone');
  assert.doesNotMatch(ui, /lang_menu/, 'Language now uses the LG callback');
  assert.doesNotMatch(ui, /player:pause/, 'the player uses ADMIN/GetTimer callbacks now');
});

test('every callback documented in the UI inventory exists in the handler', () => {
  const ui = read('docs/TELEGRAM_UI_INVENTORY.md');
  const handler = read('tgcloud/handlers/callback_query.js');
  const documented = [
    'GetTimer', 'GetSuggestions', 'GetQueued', 'PanelMarkup', 'MainMarkup',
    'Pages Back', 'Pages Forw', 'VSkip', 'AutoplayToggle', 'add_playlist',
    'settingsback_helper', 'settings_back_helper', 'settings_helper', 'help_menu',
    'TopOverall', 'TOPMARKUPGET', 'GlobalStats', 'bot_stats_sudo',
    'err_list', 'err_view', 'err_del', 'err_ask', 'err_clear', 'err_solve',
  ];
  for (const name of documented) {
    assert.ok(ui.includes(name), `UI inventory should document ${name}`);
    assert.ok(handler.includes(name), `callback_query.js should handle ${name}`);
  }
});

test('premium emoji claims match the registry', () => {
  assert.equal(PREMIUM_EMOJIS.size, 150);
  const ui = read('docs/TELEGRAM_UI_INVENTORY.md');
  assert.match(ui, /150 IDs/);
  const matrix = read('docs/FEATURE_PARITY_MATRIX.md');
  assert.ok(matrix.includes('150'), 'parity matrix should mention the 150 configured emoji');
});

test('docs never claim a live Telegram / voice verification', () => {
  for (const name of docFiles) {
    const body = read(path.join('docs', name));
    assert.doesNotMatch(body, /playback confirmed|audible output confirmed|live-tested ok/i,
      `docs/${name} must not claim live verification`);
  }
  // The parity matrix must keep labelling runtime-only work as unverified.
  assert.match(read('docs/FEATURE_PARITY_MATRIX.md'), /Unverified/);
  const strings = ENGLISH_PACK;
  assert.ok(Object.keys(strings).length > 1000, 'English pack should carry the full catalogue');
});
