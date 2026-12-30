/**
 * Versioned HMAC-SHA256 contract between Telegram Serverless Control Plane
 * and the Persistent Rust Music Runtime (`tgcalls` / `ferogram`).
 */

export const RUNTIME_CONTRACT_VERSION = '2026-12-v1';
export const MAX_CLOCK_SKEW_SEC = 60;

async function importHmacKey(secret) {
  const enc = new TextEncoder();
  return crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify'],
  );
}

function toHex(buffer) {
  return [...new Uint8Array(buffer)]
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function signRuntimePayload(bodyString, timestampSec, secret) {
  const key = await importHmacKey(secret);
  const data = new TextEncoder().encode(`${RUNTIME_CONTRACT_VERSION}.${timestampSec}.${bodyString}`);
  const sig = await crypto.subtle.sign('HMAC', key, data);
  return toHex(sig);
}

export async function verifyRuntimePayload({
  bodyString,
  timestampHeader,
  signatureHeader,
  secret,
  nowSec = Math.floor(Date.now() / 1000),
}) {
  if (!secret || !timestampHeader || !signatureHeader) {
    return { ok: false, reason: 'missing_signature_headers' };
  }
  const ts = Number(timestampHeader);
  if (!Number.isFinite(ts) || Math.abs(nowSec - ts) > MAX_CLOCK_SKEW_SEC) {
    return { ok: false, reason: 'timestamp_out_of_window' };
  }
  const expected = await signRuntimePayload(bodyString, ts, secret);
  if (expected.length !== signatureHeader.length) {
    return { ok: false, reason: 'signature_mismatch' };
  }
  // Constant-time comparison
  let diff = 0;
  for (let i = 0; i < expected.length; i += 1) {
    diff |= expected.charCodeAt(i) ^ signatureHeader.charCodeAt(i);
  }
  return diff === 0 ? { ok: true } : { ok: false, reason: 'signature_mismatch' };
}
