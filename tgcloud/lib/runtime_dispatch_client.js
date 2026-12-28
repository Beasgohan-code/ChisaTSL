import { signRuntimePayload, RUNTIME_CONTRACT_VERSION } from './runtime_client.js';

/**
 * Dispatch a single durable job to a Persistent Rust Music Runtime worker.
 */
export async function sendJobToWorker({
  workerUrl,
  job,
  secret,
  fetchImpl = fetch,
  nowSec = Math.floor(Date.now() / 1000),
}) {
  const body = JSON.stringify({
    contract_version: RUNTIME_CONTRACT_VERSION,
    job_id: job.job_id,
    idempotency_key: job.idempotency_key,
    chat_id: job.chat_id,
    type: job.type,
    payload: JSON.parse(job.payload_json),
  });

  const signature = await signRuntimePayload(body, nowSec, secret);
  const res = await fetchImpl(`${workerUrl.replace(/\/$/, '')}/v1/jobs`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-chisa-contract': RUNTIME_CONTRACT_VERSION,
      'x-chisa-timestamp': String(nowSec),
      'x-chisa-signature': signature,
    },
    body,
  });

  return { ok: res.ok, status: res.status };
}
