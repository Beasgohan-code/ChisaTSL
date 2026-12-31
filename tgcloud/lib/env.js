/**
 * Environment module — the one place that reads deploy-time configuration.
 *
 * Ported from `Element-Network/File-Sharing-Bot-Serverless`, whose
 * `tgcloud/lib/env.js` is a hand-edited constants file:
 *
 *     import { api } from "sdk";
 *     export const OWNER_ID = 7225682334;      // your Telegram user ID
 *     export const SECRET_KEY = "change-me";
 *     export const ERROR_DB_CHANNEL_ID = "-100";
 *     ...
 *     export let BOT_USERNAME = null;
 *     export async function getBotUsername() { ... }
 *
 * The export names, the shapes and `getBotUsername()` are kept 1:1 so the two
 * projects read the same way. Two things differ on purpose:
 *
 * 1. **No secrets in the file.** Every constant resolves from `process.env`
 *    (with the upstream default when unset), so a deploy never edits and commits
 *    a credential. A blank value means "not configured", exactly like the
 *    source bot's empty strings.
 * 2. **No `sdk` import.** The isolate has no module-level `api`; handlers pass
 *    `ctx.api` in, so `getBotUsername(api)` memoises the first lookup and every
 *    later caller reuses it (`BOT_USERNAME`, mutable like upstream).
 *
 * Runtime-tunable values (`/set_var`) are layered on top by `lib/config.js`,
 * which reads this module first and only then `sudo_vars`.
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

/** Deploy-time value for `key`, or `undefined` when unset/empty. */
export function envValue(key) {
  if (typeof process === 'undefined') return undefined;
  const raw = process.env?.[key];
  return raw === undefined || raw === null || raw === '' ? undefined : String(raw);
}

/** Deploy-time value, else the default from `CONFIG_DEFAULTS`, else `fallback`. */
export function envDefault(key, fallback = undefined) {
  return envValue(key) ?? CONFIG_DEFAULTS[key] ?? fallback;
}

// ── Upstream constants (same names, same shapes, no secrets in source) ──────

/** `OWNER_ID` — the bot owner's Telegram id, `null` when unset. */
export const OWNER_ID = (() => {
  const raw = envValue('OWNER_ID');
  if (raw === undefined || !/^\d{1,20}$/.test(raw)) return null;
  const id = Number(raw);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
})();

/**
 * `SECRET_KEY` — the HMAC key for signed runtime calls. Empty means "use the
 * `RUNTIME_SHARED_SECRET` the host already has"; it is never logged and never
 * echoed by any command.
 */
export const SECRET_KEY = envValue('SECRET_KEY') ?? envValue('RUNTIME_SHARED_SECRET') ?? '';

/** `ERROR_DB_CHANNEL_ID` — where `/errors` alerts go (`ERROR_LOG_CHANNEL` wins). */
export const ERROR_DB_CHANNEL_ID = envValue('ERROR_LOG_CHANNEL')
  ?? envValue('ERROR_DB_CHANNEL_ID')
  ?? '';

/** `Tutorial` — the support/tutorial link used by the shortener and start cards. */
export const Tutorial = envDefault('TUTORIAL_URL', 'https://t.me/+2ITANi8WV204M2M1');

/** `BYPASS_URL` — media bypass host used by the worker, not by the isolate. */
export const BYPASS_URL = envValue('BYPASS_URL') ?? '';

/** `ADMIN_KEY` — the worker's admin API key, not a chat-tunable knob. */
export const ADMIN_KEY = envValue('ADMIN_KEY') ?? '';

/** `DB_CHANNEL` — the log/DB channel id (`LOG_CHANNEL` wins when set). */
export const DB_CHANNEL = envValue('LOG_CHANNEL') ?? envValue('DB_CHANNEL') ?? '';

/** `MINIAPP_URL` — the WebApp host; `{APP_ID}` is filled in by the runtime host. */
export const MINIAPP_URL = envValue('MINIAPP_URL') ?? 'https://app{APP_ID}.tgcloud.ai/';

/** Upload credentials for the media worker — blank means "not configured". */
export const IMGBB_API_KEY = envValue('IMGBB_API_KEY') ?? '';
export const FREEIMAGE_API_KEY = envValue('FREEIMAGE_API_KEY') ?? '';
export const CATBOX_USERHASH = envValue('CATBOX_USERHASH') ?? '';

/**
 * `BOT_USERNAME` — lazily filled by `getBotUsername()`. Mutable like upstream so
 * a webhook that already knows the username can seed it without a `getMe` call.
 */
export let BOT_USERNAME = envValue('BOT_USERNAME') ?? null;

/** Seed the username from a webhook payload or `ctx.botUsername`. */
export function setBotUsername(username) {
  if (username && !BOT_USERNAME) BOT_USERNAME = String(username);
  return BOT_USERNAME;
}

/**
 * `getBotUsername(api)` — memoised `getMe().username`.
 *
 * Upstream calls `api.getMe()` through the `sdk` import; here the api comes from
 * the caller (`ctx.api`), so the first call that has one fills the cache and
 * every later call works without it.
 */
export async function getBotUsername(api) {
  if (BOT_USERNAME) return BOT_USERNAME;
  if (!api?.getMe) return null;
  try {
    const me = await api.getMe();
    if (me?.username) BOT_USERNAME = me.username;
  } catch {
    return null;
  }
  return BOT_USERNAME;
}

/** Test seam: forget the cached username (deploys and tests only). */
export function resetBotUsername() {
  BOT_USERNAME = null;
}

// ── Configuration snapshot (the `/errors`-era diagnostics allowlist) ────────

/**
 * Keys the diagnostics layer reports. Deliberately an allowlist: it describes
 * the knobs an operator tunes from chat, never everything the platform happens
 * to export, so a stray `SUPABASE_KEY` can never be echoed back.
 */
export const ENV_SNAPSHOT_KEYS = Object.freeze([
  ...Object.keys(CONFIG_DEFAULTS),
  'ERROR_LOG_CHANNEL',
  'OWNER_ID',
]);

/** Longest value the snapshot prints before clipping (`…`). */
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
