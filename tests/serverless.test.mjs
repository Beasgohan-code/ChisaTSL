import test from 'node:test';
import assert from 'node:assert/strict';

import { parseCommand } from '../tgcloud/lib/commands.js';
import {
  buildStartKeyboard,
  buildHelpGridKeyboard,
  buildPlayerCaption,
  buildPlayerKeyboard,
  formatDuration,
  STOP_CUSTOM_EMOJI_ID,
} from '../tgcloud/lib/ui.js';
import {
  createQueueState,
  enqueueTrack,
  advanceQueue,
  shuffleQueue,
  stopPlayback,
} from '../tgcloud/lib/queue.js';
import {
  signRuntimePayload,
  verifyRuntimePayload,
} from '../tgcloud/lib/runtime_client.js';
import handleMessage from '../tgcloud/handlers/message.js';
import handleCallbackQuery from '../tgcloud/handlers/callback_query.js';
import handleRuntimeEvent from '../tgcloud/endpoints/runtime_event.js';
import health from '../tgcloud/endpoints/health.js';
import schema from '../tgcloud/schema.js';

test('schema defines normalized tables', () => {
  assert.equal(schema.version, 1);
  assert.ok(schema.tables.length >= 15);
});

test('command parser preserves Multi-MusicBot commands, aliases, and prefixes', () => {
  assert.equal(parseCommand('/play never gonna give you up')?.canonical, 'play');
  assert.equal(parseCommand('/vplay@ChisaBot song', 'ChisaBot')?.canonical, 'play');
  assert.equal(parseCommand('/vplay@OtherBot song', 'ChisaBot'), null);
  assert.equal(parseCommand('/next'), null); // not a Multi-MusicBot command
  assert.equal(parseCommand('/cskip')?.canonical, 'skip');
  assert.equal(parseCommand('/end')?.canonical, 'stop');
  assert.equal(parseCommand('/unfilterall')?.canonical, 'unfilterall');
  assert.equal(parseCommand('/removeallfilters')?.canonical, 'unfilterall');
  assert.equal(parseCommand('/stinfo')?.canonical, 'stickerinfo');
  assert.equal(parseCommand('/gitpull')?.canonical, 'update');
  assert.equal(parseCommand('.guard on')?.canonical, 'guard');
  assert.equal(parseCommand('.play song'), null);
  assert.equal(parseCommand('@all meeting now')?.canonical, 'tagall');
  assert.equal(parseCommand('@admins spam')?.canonical, 'report');
  assert.equal(parseCommand('brb lunch')?.canonical, 'afk');
  assert.equal(parseCommand('off sleeping')?.canonical, 'afk');
});

test('start keyboard has 4 rows and omits Dev button', () => {
  const kb = buildStartKeyboard({ botUsername: 'ChisaBot' });
  assert.equal(kb.inline_keyboard.length, 4);
  const allLabels = kb.inline_keyboard.flat().map((b) => b.text);
  assert.ok(!allLabels.some((l) => /dev/i.test(l)));
  assert.equal(kb.inline_keyboard[1][0].url, 'https://t.me/ChisaUpdates');
  assert.equal(kb.inline_keyboard[1][1].url, 'https://t.me/ChisaSupport');
  assert.equal(kb.inline_keyboard[2][0].style, 'primary');
});

test('help grid matches paginate_help_keyboard: 25 categories, 4 columns, 2 pages', () => {
  const page0 = buildHelpGridKeyboard(0);
  // 6 category rows (24 cells) + navigation row.
  assert.equal(page0.inline_keyboard.length, 7);
  assert.equal(page0.inline_keyboard.slice(0, 6).flat().length, 24);
  // No Prev on the first page; Close + Next are present.
  const nav0 = page0.inline_keyboard[6].map((b) => b.callback_data);
  assert.deepEqual(nav0, ['close', 'help_next(1,1)']);

  const page1 = buildHelpGridKeyboard(1);
  assert.equal(page1.inline_keyboard.length, 2);
  assert.equal(page1.inline_keyboard[0].length, 1);
  const nav1 = page1.inline_keyboard[1].map((b) => b.callback_data);
  assert.deepEqual(nav1, ['help_prev(0,1)', 'close']);

  // 9 music helpers come first, in the upstream order.
  const firstRow = page0.inline_keyboard[0].map((b) => b.callback_data);
  assert.deepEqual(firstRow, [
    'help_helper(Auth,0,1)',
    'help_helper(Admin,0,1)',
    'help_helper(Active,0,1)',
    'help_helper(Play,0,1)',
  ]);

  // Back variant (opened from /start) uses settingsback_helper instead of close.
  const fromStart = buildHelpGridKeyboard(0, { close: false });
  assert.ok(fromStart.inline_keyboard.at(-1).some((b) => b.callback_data === 'settingsback_helper'));
});

test('player caption & 6-row keyboard preserve Chisa presentation and Stop icon', () => {
  assert.equal(formatDuration(125, false), '02:05');
  assert.equal(formatDuration(0, true), 'LIVE');
  assert.equal(formatDuration(NaN, false), 'Unknown');

  const caption = buildPlayerCaption({
    status: 'playing',
    track: { title: 'Test Song', duration_sec: 200, media_mode: 'audio', requested_by: 42, requested_by_name: 'Alice' },
    upNext: null,
    autoplay: false,
  });
  // Exact `now_playing_state_body` heading and Up-Next block.
  assert.match(caption, /<b>Chisa<\/b> · <i>sᴛᴀʀᴛᴇᴅ sᴛʀᴇᴀᴍɪɴɢ<\/i>/);
  assert.match(caption, /ǫᴜᴇᴜᴇ ᴇᴍᴘᴛʏ · \/play/);
  assert.match(caption, /ᴅᴜʀᴀᴛɪᴏɴ :<\/b> <code>03:20<\/code>/);
  assert.match(caption, /ᴛɢ:\/\/user\?id=42/.source ? /tg:\/\/user\?id=42/ : /x/);

  const richKb = buildPlayerKeyboard({
    chatId: -100123, vidid: 'vid1', paused: false, autoplay: true, premiumEmojis: true,
  });
  assert.equal(richKb.inline_keyboard.length, 6);
  // Exact `rich_panels::main_rows` callback IDs.
  assert.deepEqual(
    richKb.inline_keyboard.map((row) => row.map((b) => b.callback_data)),
    [
      ['GetTimer'],
      ['ADMIN Pp|-100123|m', 'ADMIN Skip|-100123|m'],
      ['ADMIN Replay|-100123|m', 'ADMIN Stop|-100123|m'],
      ['add_playlist vid1', 'AutoplayToggle|-100123'],
      ['PanelMarkup vid1|-100123', 'GetSuggestions|-100123'],
      ['GetQueued g|vid1', 'close'],
    ],
  );
  const stopRich = richKb.inline_keyboard[2][1];
  assert.equal(stopRich.style, 'danger');
  assert.equal(stopRich.icon_custom_emoji_id, STOP_CUSTOM_EMOJI_ID);
  assert.match(richKb.inline_keyboard[0][0].text, /^\d{2}:\d{2} .+ \d{2}:\d{2}$/);

  const plainKb = buildPlayerKeyboard({ chatId: -100123, vidid: 'vid1', paused: true, autoplay: false });
  // Labels come from the `panel_btn_*` string keys, not hard-coded text.
  assert.equal(plainKb.inline_keyboard[2][1].text, 'sᴛᴏᴘ');
  assert.equal(plainKb.inline_keyboard[2][1].icon_custom_emoji_id, STOP_CUSTOM_EMOJI_ID);
  assert.equal(plainKb.inline_keyboard[1][0].text, 'ʀᴇsᴜᴍᴇ');
  assert.equal(plainKb.inline_keyboard[3][1].text, 'ᴀᴜᴛᴏ : ᴏғғ');
});

test('queue engine maintains single authoritative state and monotonic fence tokens', () => {
  let state = createQueueState(-100123);
  const r1 = enqueueTrack(state, { title: 'Track 1' });
  state = r1.state;
  assert.equal(r1.startedImmediately, true);
  assert.equal(state.fence_token, 1);

  const r2 = enqueueTrack(state, { title: 'Track 2' });
  state = r2.state;
  assert.equal(r2.startedImmediately, false);
  assert.equal(r2.slot, 1);

  state.loop_count = 1;
  const adv1 = advanceQueue(state);
  state = adv1.state;
  assert.equal(adv1.looped, true);
  assert.equal(adv1.track.title, 'Track 1');
  assert.equal(state.fence_token, 2);

  const adv2 = advanceQueue(state);
  state = adv2.state;
  assert.equal(adv2.looped, false);
  assert.equal(adv2.track.title, 'Track 2');

  state = shuffleQueue(state);
  state = stopPlayback(state);
  assert.equal(state.status, 'idle');
  assert.equal(state.current, null);
  assert.equal(state.queue.length, 0);
});

test('runtime HMAC signature verifies and rejects replay / tampering', async () => {
  const secret = 'test-secret-key';
  const body = JSON.stringify({ type: 'worker.heartbeat', worker_id: 'w1' });
  const nowSec = 1766900000;
  const sig = await signRuntimePayload(body, nowSec, secret);

  const ok = await verifyRuntimePayload({
    bodyString: body,
    timestampHeader: String(nowSec),
    signatureHeader: sig,
    secret,
    nowSec,
  });
  assert.equal(ok.ok, true);

  const stale = await verifyRuntimePayload({
    bodyString: body,
    timestampHeader: String(nowSec - 120),
    signatureHeader: sig,
    secret,
    nowSec,
  });
  assert.equal(stale.ok, false);
  assert.equal(stale.reason, 'timestamp_out_of_window');

  const bad = await verifyRuntimePayload({
    bodyString: body + 'x',
    timestampHeader: String(nowSec),
    signatureHeader: sig,
    secret,
    nowSec,
  });
  assert.equal(bad.ok, false);
});

test('handlers and endpoints operate end-to-end', async () => {
  const sent = [];
  const api = {
    sendMessage: async (p) => sent.push(p),
    answerCallbackQuery: async (p) => sent.push(p),
    editMessageReplyMarkup: async (p) => sent.push(p),
    deleteMessage: async (p) => sent.push(p),
  };

  const rStart = await handleMessage({ chat: { id: 1 }, from: { id: 2 }, text: '/start' }, { api });
  assert.equal(rStart.action, 'start');

  const rPlayUsage = await handleMessage({ chat: { id: 1 }, from: { id: 2 }, text: '/play' }, { api });
  assert.equal(rPlayUsage.action, 'play_usage');

  const rPlay = await handleMessage({ chat: { id: 1 }, from: { id: 2, first_name: 'Bob' }, message_id: 99, text: '/play test' }, { api });
  assert.equal(rPlay.action, 'queued_play');

  const rCb = await handleCallbackQuery({ id: 'cb1', data: 'help_menu', message: { chat: { id: 1 }, message_id: 5 } }, { api });
  assert.equal(rCb.action, 'help_menu');

  const h = await health();
  assert.equal(h.ok, true);
  assert.equal(h.playback, 'not_checked');

  const secret = 'runtime-secret';
  const rawBody = JSON.stringify({ type: 'worker.heartbeat', worker_id: 'rust-vc-1', active_sessions: 3 });
  const ts = String(Math.floor(Date.now() / 1000));
  const sig = await signRuntimePayload(rawBody, ts, secret);
  const re = await handleRuntimeEvent(
    { rawBody, headers: { 'x-chisa-timestamp': ts, 'x-chisa-signature': sig } },
    { runtimeSecret: secret },
  );
  assert.equal(re.ok, true);
  assert.equal(re.accepted, 'worker.heartbeat');
});

test('permissions, Guardian duration bounds, lock validation, and moderation handlers', async () => {
  const { parseDuration, parseGuardianDuration, parseLockTypes } = await import('../tgcloud/lib/permissions.js');

  assert.equal(parseDuration('30m'), 1800);
  assert.equal(parseDuration('2h'), 7200);
  assert.equal(parseDuration('3d'), 259200);
  assert.equal(parseDuration('bad'), null);

  assert.deepEqual(parseGuardianDuration('5m'), { ok: true, seconds: 300 });
  assert.deepEqual(parseGuardianDuration('off'), { ok: true, seconds: null });
  assert.equal(parseGuardianDuration('10s').ok, false);
  assert.equal(parseGuardianDuration('12h').ok, false);

  assert.deepEqual(parseLockTypes('url photo url bogus'), {
    valid: ['url', 'photo'],
    unknown: ['bogus'],
  });

  const { DatabaseSync } = await import('node:sqlite');
  const { applySchema, createSqliteAdapter } = await import('../tgcloud/lib/db.js');
  const raw = new DatabaseSync(':memory:');
  await applySchema(createSqliteAdapter(raw));
  const db = createSqliteAdapter(raw);
  const sink = [];
  const api = {
    sendMessage: async (params) => {
      sink.push({ method: 'sendMessage', params });
      return { message_id: 500 + sink.length };
    },
    getChatMember: async () => ({ status: 'creator' }),
  };
  const GROUP = { id: -1001, type: 'supergroup', title: 'Test HQ' };
  await db.run('INSERT INTO sudo_users (user_id, added_by, created_at) VALUES (?, ?, ?)', [1, 1, Date.now()]);

  const rGuard = await handleMessage({ chat: GROUP, from: { id: 1 }, text: '/setdelay 5m' }, { api, db });
  assert.equal(rGuard.ok, true);
  assert.equal(rGuard.seconds, 300);
  assert.equal(rGuard.revision, 1);
  // `/setdelay` arms BOTH timers, exactly like `guardian::configure`.
  assert.match(rGuard.text, /Edit delay: 300s · Media delay: 300s/);

  // `/guard` takes only on|off; a duration is a usage error upstream.
  const rGuardUsage = await handleMessage({ chat: GROUP, from: { id: 1 }, text: '/guard 5m' }, { api, db });
  assert.equal(rGuardUsage.ok, true);
  assert.match(rGuardUsage.text, /Usage: \/guard on or \/guard off/);

  const rRaid = await handleMessage({ chat: GROUP, from: { id: 1 }, text: '/raid on' }, { api, db });
  assert.equal(rRaid.ok, true);
  assert.equal(rRaid.enabled, true);
  assert.match(rRaid.text, /Join-request raid shield <b>on<\/b>/);

  const rLock = await handleMessage({ chat: GROUP, from: { id: 1 }, text: '/lock url photo unknown1' }, { api, db });
  assert.equal(rLock.ok, true);
  assert.deepEqual(rLock.saved, ['url', 'photo']);
  assert.deepEqual(rLock.unknown, ['unknown1']);

  const rSkip = await handleMessage({ chat: { id: 10 }, from: { id: 1 }, message_id: 7, text: '/skip' }, {});
  assert.equal(rSkip.ok, true);
  assert.equal(rSkip.action, 'skip');

  const rAfk = await handleMessage({ chat: { id: 10 }, from: { id: 1 }, text: 'brb coffee' }, {});
  assert.equal(rAfk.ok, true);
  assert.equal(rAfk.action, 'afk');
  assert.equal(rAfk.reason, 'coffee');
});

test('activity logger redacts URLs and secrets; dispatch client signs jobs', async () => {
  const { redactText, formatActivityCard } = await import('../tgcloud/lib/logger.js');
  const { sendJobToWorker } = await import('../tgcloud/lib/runtime_dispatch_client.js');

  const safe = redactText('track https://secret.example/a?x=1 token=abc123');
  assert.ok(!safe.includes('secret.example'));
  assert.ok(!safe.includes('abc123'));

  const card = formatActivityCard('New_Start', { chat_id: -1001, user_id: 42, title: 'Song' });
  assert.match(card, /<b>#New_Start<\/b>/);

  let captured;
  const mockFetch = async (url, init) => {
    captured = { url, init };
    return { ok: true, status: 202 };
  };
  const res = await sendJobToWorker({
    workerUrl: 'https://runtime.example/',
    job: { job_id: 'j1', idempotency_key: 'k1', chat_id: 1, type: 'runtime.play', payload_json: '{"q":"hi"}' },
    secret: 'sec',
    fetchImpl: mockFetch,
    nowSec: 1766900000,
  });
  assert.equal(res.ok, true);
  assert.equal(captured.url, 'https://runtime.example/v1/jobs');
  assert.ok(captured.init.headers['x-chisa-signature']);
});

test('settings, audio quality, video quality, and auth markups match src/utils/inline.rs callbacks', async () => {
  const {
    buildSettingMarkup,
    buildAudioQualityMarkup,
    buildVideoQualityMarkup,
    buildAuthUsersMarkup,
  } = await import('../tgcloud/lib/ui.js');

  const st = buildSettingMarkup();
  assert.equal(st.inline_keyboard.length, 5);
  assert.deepEqual(
    st.inline_keyboard.flat().map((b) => b.callback_data),
    ['AQ', 'VQ', 'AU', 'LG', 'PM', 'CM', 'IP', 'close'],
  );

  const aq = buildAudioQualityMarkup('STUDIO');
  assert.equal(aq.inline_keyboard.length, 3);
  assert.equal(aq.inline_keyboard[1][1].style, 'success');
  assert.deepEqual(
    aq.inline_keyboard.flat().map((b) => b.callback_data),
    ['LOW', 'MEDIUM', 'HIGH', 'STUDIO', 'settingsback_helper', 'close'],
  );

  const vq = buildVideoQualityMarkup('HD_720p');
  assert.equal(vq.inline_keyboard.length, 4);
  assert.equal(vq.inline_keyboard[1][0].style, 'success');
  assert.deepEqual(
    vq.inline_keyboard.flat().map((b) => b.callback_data),
    ['SD_360p', 'SD_480p', 'HD_720p', 'FHD_1080p', 'QHD_2K', 'UHD_4K', 'settingsback_helper', 'close'],
  );

  const au = buildAuthUsersMarkup(true);
  assert.equal(au.inline_keyboard.length, 3);
  assert.deepEqual(
    au.inline_keyboard.flat().map((b) => b.callback_data),
    ['AUTH', 'AUTHLIST', 'settingsback_helper', 'close'],
  );
});

test('playmode, cleanmode, and instantplay markups match src/utils/inline.rs callbacks', async () => {
  const {
    buildPlaymodeUsersMarkup,
    buildCleanmodeSettingsMarkup,
    buildInstantplayMarkup,
  } = await import('../tgcloud/lib/ui.js');

  const pm = buildPlaymodeUsersMarkup({ direct: true, groupAuth: false, playtypeEveryone: true });
  assert.equal(pm.inline_keyboard.length, 4);
  assert.deepEqual(
    pm.inline_keyboard.flat().map((b) => b.callback_data),
    [
      'SEARCHANSWER', 'MODECHANGE',
      'AUTHANSWER', 'CHANNELMODECHANGE',
      'PLAYTYPEANSWER', 'PLAYTYPECHANGE',
      'settingsback_helper', 'close',
    ],
  );

  const cm = buildCleanmodeSettingsMarkup({ cleanmode: true, commanddelete: false });
  assert.equal(cm.inline_keyboard.length, 3);
  assert.equal(cm.inline_keyboard[0][1].style, 'success');
  assert.equal(cm.inline_keyboard[1][1].style, 'danger');
  assert.deepEqual(
    cm.inline_keyboard.flat().map((b) => b.callback_data),
    ['CMANSWER', 'CLEANMODE', 'COMMANDANSWER', 'COMMANDELMODE', 'settingsback_helper', 'close'],
  );

  const ip = buildInstantplayMarkup(true);
  assert.equal(ip.inline_keyboard.length, 2);
  assert.equal(ip.inline_keyboard[0][1].style, 'success');
  assert.deepEqual(
    ip.inline_keyboard.flat().map((b) => b.callback_data),
    ['INSTANTPLAYANSWER', 'INSTANTPLAYCHANGE', 'settingsback_helper', 'close'],
  );
});

test('stats, queue, and autoplay markups match src/utils/inline.rs callbacks', async () => {
  const {
    buildStatsButtons,
    buildGetStatsMarkup,
    buildBackStatsButtons,
    buildQueueMarkup,
    buildQueueBackMarkup,
    buildAutoplayMarkup,
  } = await import('../tgcloud/lib/ui.js');

  assert.deepEqual(
    buildStatsButtons(true).inline_keyboard.flat().map((b) => b.callback_data),
    ['TopOverall', 'bot_stats_sudo', 'close'],
  );
  assert.deepEqual(
    buildStatsButtons(false).inline_keyboard.flat().map((b) => b.callback_data),
    ['TopOverall', 'close'],
  );
  assert.deepEqual(
    buildGetStatsMarkup().inline_keyboard.flat().map((b) => b.callback_data),
    [
      'TOPMARKUPGET',
      'GetStatsNow Tracks|Global', 'GetStatsNow Chats|Global',
      'GetStatsNow Users|Global', 'GetStatsNow Here|Global',
      'GlobalStats', 'close',
    ],
  );
  assert.deepEqual(
    buildBackStatsButtons().inline_keyboard.flat().map((b) => b.callback_data),
    ['GlobalStats', 'close'],
  );
  assert.deepEqual(
    buildQueueMarkup('abc123', 'g').inline_keyboard.flat().map((b) => b.callback_data),
    ['GetQueued g|abc123', 'close'],
  );
  assert.deepEqual(
    buildQueueBackMarkup('g').inline_keyboard.flat().map((b) => b.callback_data),
    ['queue_back_timer g', 'close'],
  );

  const apOn = buildAutoplayMarkup(-1001, true);
  assert.equal(apOn.inline_keyboard[0][0].callback_data, 'AutoplayToggle|-1001');
  assert.equal(apOn.inline_keyboard[0][0].style, 'danger');

  const apOff = buildAutoplayMarkup(-1001, false);
  assert.equal(apOff.inline_keyboard[0][0].style, 'success');
});

test('queue, ping, stats, startup, and shutdown cards match Multi-MusicBot layout', async () => {
  const {
    buildQueueCard,
    buildPingCard,
    buildStatsCard,
    buildStartupCard,
    buildShutdownCard,
  } = await import('../tgcloud/lib/ui.js');

  const q = buildQueueCard({
    chatTitle: 'Music Lounge',
    chatId: -100123,
    requesterName: 'Alice',
    requesterId: 42,
    trackTitle: 'Night Song',
    source: 'youtube',
    slot: 2,
    mediaMode: 'audio',
  });
  assert.match(q, /<b>Chat info<\/b>/);
  assert.match(q, /<b>Requested by<\/b>/);
  assert.match(q, /<b>Track details<\/b>/);
  assert.match(q, /Added to Queue \(#2\)/);

  assert.match(buildPingCard({ latencyMs: 18, uptimeLabel: '2h', hostMemPct: 44 }), /18ms/);
  assert.match(buildStatsCard({ users: 10, chats: 5, tracks: 20, activeSessions: 2 }), /Active Sessions: <code>2<\/code>/);
  assert.match(buildStartupCard({ botName: 'Chisa', botUsername: 'ChisaBot' }), /Not checked/);
  assert.match(buildShutdownCard({ botName: 'Chisa', botUsername: 'ChisaBot', uptimeLabel: '1h', stoppedAt: '12:00 IST' }), /#BotStopped/);
});
