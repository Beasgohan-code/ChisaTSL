/**
 * Operator configuration for the Serverless control plane.
 *
 * Upstream reads these from the process environment (`src/config/mod.rs`), which
 * a V8 isolate does not get to choose. Here the same keys resolve from, in order:
 *
 * 1. `sudo_vars` — set at runtime with `/set_var KEY value` (survives redeploys),
 * 2. `process.env` — the deploy-time value, when the platform exposes it,
 * 3. the upstream default.
 *
 * Values are data, never secrets: bot tokens, API hashes and database URLs stay
 * out of the control plane.
 */

/** Upstream defaults from `src/config/mod.rs:390`. */
export const CONFIG_DEFAULTS = Object.freeze({
  START_IMG_URL: 'https://iili.io/UVmYMGJV.jpg',
  START_VIDEO_URL: 'https://files.catbox.moe/m4i9nv.mp4',
  HELP_IMG_URL: 'https://iili.io/UVmYMGJV.jpg',
  PING_IMG_URL: 'https://iili.io/Npq7fYdz.jpg',
  STATS_IMG_URL: 'https://iili.io/UVmYMGJV.jpg',
  PLAYLIST_IMG_URL: 'https://iili.io/UVmYMGJV.jpg',
  GLOBAL_IMG_URL: 'https://iili.io/UVmYMGJV.jpg',
  SUPPORT_GROUP: 'https://t.me/ChisaSupport',
  SUPPORT_CHANNEL: 'https://t.me/ChisaUpdates',
  PREMIUM_EMOJIS: 'true',
  GITHUB_REPO: 'https://github.com/Beasgohan-code/Multi-MusicBot',
});

function envValue(key) {
  if (typeof process === 'undefined') return undefined;
  const raw = process.env?.[key];
  return raw === undefined || raw === null || raw === '' ? undefined : String(raw);
}

/** Raw configured value for `key`, or `null` when nothing is configured. */
export async function configValue(db, key) {
  if (db?.get) {
    // Key case is forgiving: `/set_var start_img_url …` must work too.
    const row = await db.get(
      'SELECT value FROM sudo_vars WHERE key = ? COLLATE NOCASE ORDER BY updated_at DESC LIMIT 1',
      [key],
    );
    if (row?.value !== undefined && row?.value !== null && String(row.value) !== '') {
      return String(row.value);
    }
  }
  const fromEnv = envValue(key);
  if (fromEnv !== undefined) return fromEnv;
  return null;
}

/** Configured value with the upstream default applied. */
export async function configWithDefault(db, key) {
  return (await configValue(db, key)) ?? CONFIG_DEFAULTS[key] ?? null;
}

/** `off`/`no`/`false` disables the optional media, exactly like upstream. */
export function isOff(value) {
  return ['off', 'no', 'false', '0', 'disable'].includes(String(value ?? '').trim().toLowerCase());
}

/**
 * `config::parse_u64_list` — comma/space separated positive ids, deduplicated
 * and order-preserving. Anything else in the list is dropped silently.
 */
export function parseIdList(raw) {
  if (raw === undefined || raw === null) return [];
  const seen = new Set();
  const ids = [];
  for (const token of String(raw).split(/[\s,]+/)) {
    if (!/^\d{1,20}$/.test(token)) continue;
    const id = Number(token);
    if (!Number.isSafeInteger(id) || id <= 0 || seen.has(id)) continue;
    seen.add(id);
    ids.push(id);
  }
  return ids;
}

/**
 * Configured bot owners (`OWNER_ID`, `src/config/mod.rs:241`). Upstream refuses
 * owner-only commands when the list is empty; a self-hosted Serverless deploy
 * with no `OWNER_ID` keeps working because the sudo list then *is* the owner
 * set (the same assumption `assistant_controls.js` documents).
 */
export async function ownerIds(db) {
  return parseIdList(await configValue(db, 'OWNER_ID'));
}

/** Media source for a card, honouring `START_VIDEO_URL=off`. */
export async function mediaSource(db, kind) {
  const video = kind === 'start_video' || kind === 'help_video';
  if (video) return configWithDefault(db, 'START_VIDEO_URL');
  const key = {
    start_img: 'START_IMG_URL',
    help_img: 'HELP_IMG_URL',
    ping_img: 'PING_IMG_URL',
    stats_img: 'STATS_IMG_URL',
    playlist_img: 'PLAYLIST_IMG_URL',
    global_img: 'GLOBAL_IMG_URL',
  }[kind];
  return key ? configWithDefault(db, key) : null;
}

/**
 * Keys `/env` reports. Deliberately an allowlist: the command describes the
 * knobs an operator tunes from chat, never everything the platform happens to
 * export, so a stray `SUPABASE_KEY` in the environment can never be echoed back.
 * `ERROR_LOG_CHANNEL` and `OWNER_ID` have no upstream default but are resolved
 * through the same chain, so they belong in the same card.
 */
export const ENV_SNAPSHOT_KEYS = Object.freeze([
  ...Object.keys(CONFIG_DEFAULTS),
  'ERROR_LOG_CHANNEL',
  'OWNER_ID',
]);

/** Longest value `/env` prints before clipping (`…`). */
export const ENV_VALUE_MAX = 96;

/**
 * Effective value for `key` plus where it came from:
 * `chat` (a `/set_var` row), `env` (the deploy-time environment),
 * `default` (the upstream constant) or `unset`.
 */
export async function envEntry(db, key) {
  const name = String(key ?? '').toUpperCase();
  if (db?.get) {
    const row = await db.get(
      'SELECT value FROM sudo_vars WHERE key = ? COLLATE NOCASE ORDER BY updated_at DESC LIMIT 1',
      [name],
    );
    if (row?.value !== undefined && row?.value !== null && String(row.value) !== '') {
      return { key: name, value: String(row.value), source: 'chat' };
    }
  }
  const fromEnv = envValue(name);
  if (fromEnv !== undefined) return { key: name, value: fromEnv, source: 'env' };
  if (CONFIG_DEFAULTS[name] !== undefined) {
    return { key: name, value: String(CONFIG_DEFAULTS[name]), source: 'default' };
  }
  return { key: name, value: null, source: 'unset' };
}

/** Every allowlisted key, in declaration order. */
export async function envSnapshot(db, keys = ENV_SNAPSHOT_KEYS) {
  const out = [];
  for (const key of keys) out.push(await envEntry(db, key));
  return out;
}

/** Clip a value for a one-line card; `null` stays `null`. */
export function clipEnvValue(value, max = ENV_VALUE_MAX) {
  if (value === null || value === undefined) return null;
  const text = String(value);
  return text.length > max ? `${text.slice(0, Math.max(0, max - 1))}…` : text;
}
