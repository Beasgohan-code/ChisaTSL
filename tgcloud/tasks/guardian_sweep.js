/**
 * Telegram Serverless scheduled task: `tasks/guardian_sweep.js`
 * Processes up to 20 due Guardian delayed-deletion jobs per pass.
 * Never retries ambiguous Telegram API outcomes.
 */
export default async function guardianSweep(ctx = {}) {
  const db = ctx.db;
  if (!db?.all) return { ok: true, processed: 0 };

  const now = Date.now();
  const dueJobs = await db.all(
    `SELECT * FROM guardian_jobs
     WHERE status = 'pending' AND due_at <= ?
     ORDER BY due_at ASC
     LIMIT 20`,
    [now],
  );

  let processed = 0;
  for (const job of dueJobs) {
    await db.run(
      'UPDATE guardian_jobs SET status = ?, claimed_at = ? WHERE job_id = ? AND status = ?',
      ['claimed', now, job.job_id, 'pending'],
    );
    if (ctx.api?.deleteMessage) {
      try {
        await ctx.api.deleteMessage({
          chat_id: job.chat_id,
          message_id: job.message_id,
        });
        await db.run('UPDATE guardian_jobs SET status = ? WHERE job_id = ?', ['done', job.job_id]);
      } catch {
        // Deliberately do not retry uncertain deletion outcomes
        await db.run('UPDATE guardian_jobs SET status = ? WHERE job_id = ?', ['failed_no_retry', job.job_id]);
      }
    }
    processed += 1;
  }

  return { ok: true, processed };
}
