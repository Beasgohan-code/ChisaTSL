/**
 * SQLite-backed moderation & Guardian helpers for Telegram Serverless.
 */

export async function setChatSetting(db, chatId, key, value, now = Date.now()) {
  if (!db?.run) return;
  await db.run(
    `INSERT INTO chat_settings (chat_id, key, value, updated_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(chat_id, key) DO UPDATE SET
       value = excluded.value,
       updated_at = excluded.updated_at`,
    [chatId, key, String(value), now],
  );
}

export async function getGuardianSettings(db, chatId) {
  if (!db?.get) return { chat_id: chatId, enabled: 0, edit_delay_sec: null, media_delay_sec: null, revision: 0 };
  const row = await db.get('SELECT * FROM guardian_settings WHERE chat_id = ?', [chatId]);
  return row || { chat_id: chatId, enabled: 0, edit_delay_sec: null, media_delay_sec: null, revision: 0 };
}

export async function updateGuardianSettings(db, chatId, patch, now = Date.now()) {
  const current = await getGuardianSettings(db, chatId);
  const next = {
    enabled: patch.enabled ?? current.enabled,
    edit_delay_sec: patch.edit_delay_sec !== undefined ? patch.edit_delay_sec : current.edit_delay_sec,
    media_delay_sec: patch.media_delay_sec !== undefined ? patch.media_delay_sec : current.media_delay_sec,
    revision: (current.revision || 0) + 1,
  };
  if (db?.run) {
    await db.run(
      `INSERT INTO guardian_settings (chat_id, enabled, edit_delay_sec, media_delay_sec, revision, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(chat_id) DO UPDATE SET
         enabled = excluded.enabled,
         edit_delay_sec = excluded.edit_delay_sec,
         media_delay_sec = excluded.media_delay_sec,
         revision = excluded.revision,
         updated_at = excluded.updated_at`,
      [chatId, next.enabled ? 1 : 0, next.edit_delay_sec, next.media_delay_sec, next.revision, now],
    );
    // Invalidate older pending jobs for this chat
    await db.run(
      "UPDATE guardian_jobs SET status = 'invalidated' WHERE chat_id = ? AND status = 'pending'",
      [chatId],
    );
  }
  return next;
}

export async function setLocks(db, chatId, lockTypes, enabled, now = Date.now()) {
  if (!db?.run || !lockTypes.length) return 0;
  for (const lockType of lockTypes) {
    await db.run(
      `INSERT INTO chat_locks (chat_id, lock_type, enabled, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(chat_id, lock_type) DO UPDATE SET
         enabled = excluded.enabled,
         updated_at = excluded.updated_at`,
      [chatId, lockType, enabled ? 1 : 0, now],
    );
  }
  return lockTypes.length;
}

/**
 * `guardian::active` — an enabled Guardian with a live timer never schedules for
 * a permitted user. Expired permits are ignored (and left for `/permitlist`).
 */
export async function guardianPermitted(db, chatId, userId, now = Date.now()) {
  if (!db?.get) return false;
  const row = await db.get(
    'SELECT expires_at FROM guardian_permits WHERE chat_id = ? AND user_id = ?',
    [chatId, userId],
  );
  if (!row) return false;
  const expires = Number(row.expires_at ?? 0);
  return !Number.isFinite(expires) || expires === 0 || expires > now;
}

/**
 * Schedule a Guardian delayed-deletion job for a message.
 * Returns the job id, or `null` when no delay applies.
 */
export async function enqueueGuardianJob(db, {
  chatId, messageId, kind = 'message', delaySec, revision = 0, now = Date.now(),
}) {
  if (!db?.run || !Number.isFinite(delaySec) || delaySec <= 0) return null;
  const jobId = `g:${chatId}:${messageId}:${kind}`;
  await db.run(
    // Duplicate updates/edits never extend the first observed deadline
    // (upstream inserts with `$setOnInsert`); MIN keeps the earliest one.
    `INSERT INTO guardian_jobs (job_id, chat_id, message_id, revision, kind, due_at, status)
     VALUES (?, ?, ?, ?, ?, ?, 'pending')
     ON CONFLICT(job_id) DO UPDATE SET
       due_at = MIN(guardian_jobs.due_at, excluded.due_at),
       revision = excluded.revision,
       status = 'pending'`,
    [jobId, chatId, messageId, revision, kind, now + delaySec * 1000],
  );
  return jobId;
}
