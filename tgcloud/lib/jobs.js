/**
 * Idempotency, update deduplication, and durable job creation.
 */

export function makeJob({
  type,
  chatId = null,
  payload = {},
  idempotencyKey = null,
  maxAttempts = 3,
  now = Date.now(),
}) {
  const jobId = `job_${now}_${Math.random().toString(36).slice(2, 10)}`;
  return {
    job_id: jobId,
    idempotency_key: idempotencyKey || `${type}:${chatId ?? 'global'}:${now}`,
    chat_id: chatId,
    type,
    payload_json: JSON.stringify(payload),
    status: 'pending',
    attempts: 0,
    max_attempts: maxAttempts,
    last_error: null,
    available_at: now,
    created_at: now,
    updated_at: now,
  };
}

export async function isDuplicateUpdate(db, updateId, handler, now = Date.now()) {
  if (!db || typeof updateId !== 'number') return false;
  const existing = await db.get(
    'SELECT update_id FROM processed_updates WHERE update_id = ?',
    [updateId],
  );
  if (existing) return true;
  await db.run(
    'INSERT INTO processed_updates (update_id, handler, processed_at) VALUES (?, ?, ?)',
    [updateId, handler, now],
  );
  return false;
}
