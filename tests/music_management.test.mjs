import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';

import { applySchema, createSqliteAdapter } from '../tgcloud/lib/db.js';
import {
  addToPlaylist,
  clearPlaylist,
  getPlaylist,
  parsePlaylistDeleteArg,
  removeFromPlaylist,
} from '../tgcloud/lib/playlists.js';
import {
  addDj,
  removeDj,
  listDjs,
  setDjMode,
  canControlPlayback,
} from '../tgcloud/lib/dj.js';

async function setupDb() {
  const raw = new DatabaseSync(':memory:');
  const db = createSqliteAdapter(raw);
  await applySchema(db);
  return db;
}

test('per-user playlists keep the upstream (vidid, title) list', async () => {
  const db = await setupDb();
  const alice = 1001;
  const bob = 1002;

  assert.deepEqual(await getPlaylist(db, alice), []);

  assert.equal((await addToPlaylist(db, alice, 'dQw4w9WgXcQ', 'Never Gonna Give You Up')).added, true);
  assert.equal((await addToPlaylist(db, alice, 'abc123XYZ', 'Track B')).added, true);
  // Re-adding the same video id is refused, exactly like `add_to_playlist`.
  assert.equal((await addToPlaylist(db, alice, 'dQw4w9WgXcQ', 'Same again')).added, false);

  const list = await getPlaylist(db, alice);
  assert.deepEqual(list.map((item) => item.vidid), ['dQw4w9WgXcQ', 'abc123XYZ']);
  assert.equal(list[0].title, 'Never Gonna Give You Up');

  // Lists are per user.
  assert.deepEqual(await getPlaylist(db, bob), []);

  assert.equal((await removeFromPlaylist(db, alice, 'dQw4w9WgXcQ')).removed, true);
  assert.equal((await removeFromPlaylist(db, alice, 'missing')).removed, false);
  assert.deepEqual((await getPlaylist(db, alice)).map((item) => item.vidid), ['abc123XYZ']);

  assert.equal((await clearPlaylist(db, alice)).deleted, 1);
  assert.deepEqual(await getPlaylist(db, alice), []);
});

test('parse_playlist_delete_arg mirrors the upstream parser', () => {
  assert.deepEqual(parsePlaylistDeleteArg(''), { kind: 'usage' });
  assert.deepEqual(parsePlaylistDeleteArg('   '), { kind: 'usage' });
  assert.deepEqual(parsePlaylistDeleteArg('0'), { kind: 'usage' });
  assert.deepEqual(parsePlaylistDeleteArg('all'), { kind: 'all' });
  assert.deepEqual(parsePlaylistDeleteArg('WHOLE'), { kind: 'all' });
  assert.deepEqual(parsePlaylistDeleteArg('3'), { kind: 'index', index: 3 });
  assert.deepEqual(parsePlaylistDeleteArg('dQw4w9WgXcQ'), { kind: 'vidid', vidid: 'dQw4w9WgXcQ' });
  assert.deepEqual(
    parsePlaylistDeleteArg('https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=RD123'),
    { kind: 'vidid', vidid: 'dQw4w9WgXcQ' },
  );
});

test('DJ roles and per-group playback authorization', async () => {
  const db = await setupDb();
  const chatId = -100555;
  const admin = 1;
  const djUser = 2;
  const member = 3;

  // DJ mode off: everyone can control playback
  assert.equal(await canControlPlayback(db, chatId, member), true);

  // Enable DJ mode: regular member blocked, admin allowed
  await setDjMode(db, chatId, true);
  assert.equal(await canControlPlayback(db, chatId, member), false);
  assert.equal(await canControlPlayback(db, chatId, admin, { isAdmin: true }), true);

  // Grant DJ role
  await addDj(db, chatId, djUser, admin);
  assert.equal((await listDjs(db, chatId)).length, 1);
  assert.equal(await canControlPlayback(db, chatId, djUser), true);

  // Revoke DJ role
  await removeDj(db, chatId, djUser);
  assert.equal(await canControlPlayback(db, chatId, djUser), false);
});

test('callback_query persists exact Multi-MusicBot settings callbacks on real SQLite', async () => {
  const { default: handleCallbackQuery } = await import('../tgcloud/handlers/callback_query.js');
  const db = await setupDb();
  const chatId = -100777;
  const edits = [];
  const api = {
    editMessageReplyMarkup: async (p) => edits.push(p),
    answerCallbackQuery: async () => {},
    deleteMessage: async () => {},
  };
  const base = (data) => ({ id: 'q1', data, message: { chat: { id: chatId }, message_id: 10 } });

  assert.equal((await handleCallbackQuery(base('AQ'), { db, api })).current, 'HIGH');
  assert.equal((await handleCallbackQuery(base('STUDIO'), { db, api })).value, 'STUDIO');
  assert.equal((await handleCallbackQuery(base('AQ'), { db, api })).current, 'STUDIO');

  assert.equal((await handleCallbackQuery(base('UHD_4K'), { db, api })).value, 'UHD_4K');
  assert.equal((await handleCallbackQuery(base('VQ'), { db, api })).current, 'UHD_4K');

  // `AUTH` toggles `nonadmin_chat`; default is admins-only, so the first tap
  // switches the chat to "Everyone" exactly like `toggle_nonadmin_chat`.
  assert.equal((await handleCallbackQuery(base('AUTH'), { db, api })).everyone, true);
  assert.equal((await handleCallbackQuery(base('CLEANMODE'), { db, api })).value, true);
  assert.equal((await handleCallbackQuery(base('COMMANDELMODE'), { db, api })).value, true);
  assert.equal((await handleCallbackQuery(base('INSTANTPLAYCHANGE'), { db, api })).enabled, false);
  assert.equal((await handleCallbackQuery(base(`AutoplayToggle|${chatId}`), { db, api })).enabled, false);
  assert.equal((await handleCallbackQuery(base('TopOverall'), { db, api })).action, 'TopOverall');
  assert.equal((await handleCallbackQuery(base('GlobalStats'), { db, api })).action, 'GlobalStats');
  assert.equal((await handleCallbackQuery(base('settingsback_helper'), { db, api })).action, 'settingsback_helper');
  for (const cb of [
    'SEARCHANSWER', 'AUTHANSWER', 'PLAYTYPEANSWER',
    'CMANSWER', 'COMMANDANSWER', 'INSTANTPLAYANSWER',
    'AUTHLIST', 'TOPMARKUPGET', 'GetStatsNow Tracks|Global',
  ]) {
    const r = await handleCallbackQuery(base(cb), { db, api });
    assert.equal(r.ok, true);
    assert.notEqual(r.action, 'unhandled');
  }
  assert.ok(edits.length >= 10);
});

test('warns, filters, and notes persist on real SQLite', async () => {
  const {
    addWarn, removeLatestWarn, getWarns, resetWarns,
    saveFilter, listFilters, removeFilter,
    saveNote, getNote, listNotes, deleteNote,
  } = await import('../tgcloud/lib/content.js');

  const db = await setupDb();
  const chatId = -100888;
  const target = 55;

  assert.equal((await addWarn(db, chatId, target, 1, 'spam')).count, 1);
  assert.equal((await addWarn(db, chatId, target, 1, 'flood')).count, 2);
  assert.equal((await getWarns(db, chatId, target)).length, 2);
  assert.equal((await removeLatestWarn(db, chatId, target)).removed, true);
  assert.equal((await getWarns(db, chatId, target)).length, 1);
  assert.equal((await resetWarns(db, chatId, target)).cleared, 1);

  assert.equal((await saveFilter(db, chatId, 'hello', 'hi there')).ok, true);
  assert.equal((await listFilters(db, chatId)).length, 1);
  assert.equal((await removeFilter(db, chatId, 'hello')).ok, true);
  assert.equal((await listFilters(db, chatId)).length, 0);

  assert.equal((await saveNote(db, chatId, 'rules', 'Be kind')).ok, true);
  assert.equal((await getNote(db, chatId, 'rules')).content, 'Be kind');
  assert.equal((await listNotes(db, chatId)).length, 1);
  assert.equal((await deleteNote(db, chatId, 'rules')).ok, true);
  assert.equal(await getNote(db, chatId, 'rules'), null);
});
