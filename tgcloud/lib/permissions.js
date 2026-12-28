/**
 * Permission & input validation helpers preserving Multi-MusicBot rules.
 */

export const VALID_LOCK_TYPES = Object.freeze(new Set([
  'all', 'url', 'photo', 'video', 'voice', 'audio', 'document', 'sticker',
  'gif', 'forward', 'edit', 'media', 'bot', 'inline', 'game', 'poll',
]));

const UNIT_SECONDS = Object.freeze({
  s: 1,
  m: 60,
  h: 3600,
  d: 86400,
});

/**
 * Parse a duration token like `5m`, `2h`, `30s`, `3d`.
 * Returns seconds or `null` if invalid.
 */
export function parseDuration(input, { minSec = 1, maxSec = 365 * 86400 } = {}) {
  if (typeof input !== 'string') return null;
  const match = input.trim().toLowerCase().match(/^(\d+)([smhd])$/);
  if (!match) return null;
  const value = Number(match[1]);
  const unit = match[2];
  const seconds = value * UNIT_SECONDS[unit];
  if (!Number.isFinite(seconds) || seconds < minSec || seconds > maxSec) {
    return null;
  }
  return seconds;
}

/**
 * Parse Guardian duration (`60s` to `6h`, or `'off'`).
 */
export function parseGuardianDuration(input) {
  if (typeof input !== 'string') return { ok: false, error: 'invalid_duration' };
  const trimmed = input.trim().toLowerCase();
  if (trimmed === 'off' || trimmed === 'disable') {
    return { ok: true, seconds: null };
  }
  const seconds = parseDuration(trimmed, { minSec: 60, maxSec: 6 * 3600 });
  if (seconds === null) {
    return { ok: false, error: 'guardian_duration_range' };
  }
  return { ok: true, seconds };
}

/**
 * Parse and deduplicate lock types into `{ valid, unknown }`.
 */
export function parseLockTypes(args) {
  if (typeof args !== 'string' || !args.trim()) {
    return { valid: [], unknown: [] };
  }
  const seen = new Set();
  const valid = [];
  const unknown = [];
  for (const raw of args.trim().toLowerCase().split(/\s+/)) {
    if (seen.has(raw)) continue;
    seen.add(raw);
    if (VALID_LOCK_TYPES.has(raw)) {
      valid.push(raw);
    } else {
      unknown.push(raw);
    }
  }
  return { valid, unknown };
}

export function isOwner(userId, ownerIds = []) {
  return Number.isFinite(Number(userId)) && ownerIds.map(Number).includes(Number(userId));
}
