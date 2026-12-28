import { sendJobToWorker } from '../lib/runtime_dispatch_client.js';

/**
 * Telegram Serverless scheduled/background task: `tasks/runtime_dispatch.js`
 * Atomically claims pending jobs (`status: pending -> claiming`), selects the
 * least-loaded healthy worker from `runtime_registry`, dispatches via signed HTTP,
 * applies bounded backoff retries, and moves exhausted jobs to `dead_letter`.
 */
export default async function dispatchRuntimeJobs(ctx = {}) {
  const db = ctx.db;
  if (!db?.all) return { ok: true, dispatched: 0, failed: 0, dead_lettered: 0 };

  const now = Date.now();
  const worker = db.get
    ? await db.get(
        `SELECT * FROM runtime_registry
         WHERE status = 'healthy' AND endpoint_url IS NOT NULL
         ORDER BY active_sessions ASC, last_heartbeat_at DESC
         LIMIT 1`,
      )
    : null;

  if (!worker?.endpoint_url || !ctx.runtimeSecret) {
    return { ok: true, dispatched: 0, failed: 0, dead_lettered: 0, reason: 'no_healthy_worker' };
  }

  const jobs = await db.all(
    `SELECT * FROM jobs
     WHERE status = 'pending' AND available_at <= ?
     ORDER BY created_at ASC
     LIMIT 20`,
    [now],
  );

  let dispatched = 0;
  let failed = 0;
  let deadLettered = 0;

  for (const job of jobs) {
    // Atomic claim prevents duplicate concurrent dispatchers
    const claim = await db.run(
      "UPDATE jobs SET status = 'claiming', updated_at = ? WHERE job_id = ? AND status = 'pending'",
      [now, job.job_id],
    );
    if (claim && claim.changes === 0) {
      continue;
    }

    const nextAttempts = (job.attempts || 0) + 1;
    try {
      const res = await sendJobToWorker({
        workerUrl: worker.endpoint_url,
        job,
        secret: ctx.runtimeSecret,
        fetchImpl: ctx.fetchImpl,
      });

      if (res.ok) {
        await db.run(
          'UPDATE jobs SET status = ?, attempts = ?, updated_at = ? WHERE job_id = ?',
          ['dispatched', nextAttempts, now, job.job_id],
        );
        dispatched += 1;
        continue;
      }

      const terminal = nextAttempts >= (job.max_attempts || 3);
      await db.run(
        'UPDATE jobs SET status = ?, attempts = ?, last_error = ?, available_at = ?, updated_at = ? WHERE job_id = ?',
        [
          terminal ? 'dead_letter' : 'pending',
          nextAttempts,
          `http_${res.status}`,
          now + Math.min(60_000, 2_000 * nextAttempts),
          now,
          job.job_id,
        ],
      );
      if (terminal) deadLettered += 1;
      else failed += 1;
    } catch (err) {
      const terminal = nextAttempts >= (job.max_attempts || 3);
      await db.run(
        'UPDATE jobs SET status = ?, attempts = ?, last_error = ?, available_at = ?, updated_at = ? WHERE job_id = ?',
        [
          terminal ? 'dead_letter' : 'pending',
          nextAttempts,
          String(err?.message || 'network_error').slice(0, 120),
          now + Math.min(60_000, 2_000 * nextAttempts),
          now,
          job.job_id,
        ],
      );
      if (terminal) deadLettered += 1;
      else failed += 1;
    }
  }

  return { ok: true, dispatched, failed, dead_lettered: deadLettered };
}
