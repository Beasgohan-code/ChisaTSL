import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';

import { applySchema, createSqliteAdapter } from '../tgcloud/lib/db.js';
import {
  enqueueTrackPersistent,
  getSession,
  getQueueItems,
} from '../tgcloud/lib/playback.js';
import { signRuntimePayload } from '../tgcloud/lib/runtime_client.js';
import handleMessage from '../tgcloud/handlers/message.js';
import handleRuntimeEvent from '../tgcloud/endpoints/runtime_event.js';
import dispatchRuntimeJobs from '../tgcloud/tasks/runtime_dispatch.js';

async function setupDb() {
  const raw = new DatabaseSync(':memory:');
  const db = createSqliteAdapter(raw);
  await applySchema(db);
  return { raw, db };
}

async function signEvent(event, secret) {
  const rawBody = JSON.stringify(event);
  const ts = String(Math.floor(Date.now() / 1000));
  const sig = await signRuntimePayload(rawBody, ts, secret);
  return {
    rawBody,
    body: event,
    headers: { 'x-chisa-timestamp': ts, 'x-chisa-signature': sig },
  };
}

test('full music playback vertical slice on real SQLite', async () => {
  const { db } = await setupDb();
  const secret = 'vertical-slice-secret';
  const chatId = -100999;

  // 1. Persistent enqueue: track 1 starts immediately, track 2 & 3 queue
  const e1 = await enqueueTrackPersistent(db, chatId, {
    track_id: 'yt_1',
    title: 'First Song',
    duration_sec: 180,
    requested_by: 101,
    requested_by_name: 'Alice',
  });
  assert.equal(e1.startedImmediately, true);
  assert.equal(e1.fence_token, 1);

  const e2 = await enqueueTrackPersistent(db, chatId, {
    track_id: 'yt_2',
    title: 'Second Song',
    duration_sec: 210,
    requested_by: 102,
    requested_by_name: 'Bob',
  });
  assert.equal(e2.startedImmediately, false);
  assert.equal(e2.slot, 1);

  const e3 = await enqueueTrackPersistent(db, chatId, {
    track_id: 'yt_3',
    title: 'Third Song',
    duration_sec: 240,
    requested_by: 103,
    requested_by_name: 'Carol',
  });
  assert.equal(e3.slot, 2);

  // 2. /play command persists idempotent job (duplicate ignored)
  const msg = { chat: { id: chatId }, from: { id: 101, first_name: 'Alice' }, message_id: 500, text: '/play First Song' };
  const p1 = await handleMessage(msg, { db });
  const p2 = await handleMessage(msg, { db });
  assert.equal(p1.action, 'queued_play');
  assert.equal(p2.action, 'queued_play');
  const jobs = await db.all('SELECT * FROM jobs');
  assert.equal(jobs.length, 1);

  // 3. No healthy worker -> job stays pending safely
  const noWorker = await dispatchRuntimeJobs({ db, runtimeSecret: secret });
  assert.equal(noWorker.reason, 'no_healthy_worker');

  // 4. Register two workers via signed heartbeats; pick least-loaded
  await handleRuntimeEvent(
    await signEvent({ type: 'worker.heartbeat', worker_id: 'w-busy', endpoint_url: 'https://busy.example', active_sessions: 5 }, secret),
    { db, runtimeSecret: secret },
  );
  await handleRuntimeEvent(
    await signEvent({ type: 'worker.heartbeat', worker_id: 'w-free', endpoint_url: 'https://free.example', active_sessions: 1 }, secret),
    { db, runtimeSecret: secret },
  );

  // 5. Dispatch picks w-free and marks job dispatched
  let dispatchedUrl = null;
  const dispatchRes = await dispatchRuntimeJobs({
    db,
    runtimeSecret: secret,
    fetchImpl: async (url) => {
      dispatchedUrl = url;
      return { ok: true, status: 202 };
    },
  });
  assert.equal(dispatchRes.dispatched, 1);
  assert.equal(dispatchedUrl, 'https://free.example/v1/jobs');

  // 6. Stale fence token is rejected (409)
  const stale = await handleRuntimeEvent(
    await signEvent({ type: 'playback.started', chat_id: chatId, fence_token: 0 }, secret),
    { db, runtimeSecret: secret },
  );
  assert.equal(stale.ok, false);
  assert.equal(stale.status, 409);
  assert.equal(stale.error, 'stale_fence');

  // 7. Valid playback.started succeeds
  const started = await handleRuntimeEvent(
    await signEvent({ type: 'playback.started', chat_id: chatId, fence_token: 1, position_sec: 0 }, secret),
    { db, runtimeSecret: secret },
  );
  assert.equal(started.ok, true);

  // 8. playback.advanced pops Track 2, updates UI, and deduplicates repeat event_id
  const sentMessages = [];
  const api = { sendMessage: async (m) => sentMessages.push(m) };
  const advReq = await signEvent(
    { type: 'playback.advanced', event_id: 9001, chat_id: chatId, fence_token: 1 },
    secret,
  );
  const adv1 = await handleRuntimeEvent(advReq, { db, api, runtimeSecret: secret });
  assert.equal(adv1.ok, true);
  assert.equal(adv1.track.title, 'Second Song');
  assert.equal(sentMessages.length, 1);
  assert.match(sentMessages[0].text, /Second Song/);

  const advDup = await handleRuntimeEvent(advReq, { db, api, runtimeSecret: secret });
  assert.equal(advDup.duplicate, true);
  assert.equal(sentMessages.length, 1);

  // 9. playback.stopped clears session and remaining queue
  const stopped = await handleRuntimeEvent(
    await signEvent({ type: 'playback.stopped', chat_id: chatId, fence_token: 2 }, secret),
    { db, runtimeSecret: secret },
  );
  assert.equal(stopped.ok, true);
  const finalSession = await getSession(db, chatId);
  assert.equal(finalSession.status, 'idle');
  assert.equal(finalSession.current_track_json, null);
  assert.equal((await getQueueItems(db, chatId)).length, 0);
});

test('runtime dispatch retries on failure and transitions to dead_letter', async () => {
  const { db } = await setupDb();
  const secret = 'retry-secret';

  await handleRuntimeEvent(
    await signEvent({ type: 'worker.heartbeat', worker_id: 'w1', endpoint_url: 'https://w1.example', active_sessions: 0 }, secret),
    { db, runtimeSecret: secret },
  );
  await db.run(
    `INSERT INTO jobs (job_id, idempotency_key, chat_id, type, payload_json, status, attempts, max_attempts, available_at, created_at, updated_at)
     VALUES ('j_fail', 'k_fail', 1, 'runtime.play', '{}', 'pending', 0, 2, 0, 0, 0)`,
  );

  const failingFetch = async () => ({ ok: false, status: 503 });

  const r1 = await dispatchRuntimeJobs({ db, runtimeSecret: secret, fetchImpl: failingFetch });
  assert.equal(r1.failed, 1);
  assert.equal(r1.dead_lettered, 0);

  // Fast-forward available_at for second attempt
  await db.run('UPDATE jobs SET available_at = 0 WHERE job_id = ?', ['j_fail']);

  const r2 = await dispatchRuntimeJobs({ db, runtimeSecret: secret, fetchImpl: failingFetch });
  assert.equal(r2.dead_lettered, 1);
  const row = await db.get('SELECT status, attempts, last_error FROM jobs WHERE job_id = ?', ['j_fail']);
  assert.equal(row.status, 'dead_letter');
  assert.equal(row.attempts, 2);
  assert.equal(row.last_error, 'http_503');
});
