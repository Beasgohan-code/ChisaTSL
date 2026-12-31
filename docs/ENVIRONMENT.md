# ChisaTSL — Environment & Secrets

The system has **two layers**. They have completely different configuration needs —
mixing them up is the most common deployment mistake.

```
Telegram Servers                      Your always-on host (VPS / Docker / Render)
┌──────────────────────────┐          ┌────────────────────────────────────────┐
│ tgcloud/ (V8 isolates)   │  HTTPS   │ Rust voice runtime                     │
│ • commands & callbacks   │ ───────► │ • tgcalls + ferogram userbot           │
│ • SQLite (built-in)      │  jobs    │ • FFmpeg / Quotly / media downloads    │
│ • Bot API (injected)     │ ◄─────── │ • heartbeats + playback events         │
└──────────────────────────┘  events  └────────────────────────────────────────┘
```

## 1. Telegram Serverless layer (`tgcloud/`)

**You do not set `BOT_TOKEN`, `API_HASH`, `STRING_SESSION` or any database URL here.**
Telegram injects the Bot API binding and the SQLite database into every isolate.

What you actually do:

1. `@BotFather` → your bot → **Bot Settings → Serverless** → enable it.
2. Copy the **CLI access token** BotFather gives you.
3. Deploy from the repo root:

```bash
npx tgcloud login      # paste the CLI access token
npx tgcloud status
npx tgcloud diff
npx tgcloud push       # uploads tgcloud/**/*.js
```

Only `.js` files under `tgcloud/` are deployed. Nothing else in the repo ships.

### Runtime context (`ctx`) the handlers actually read

Telegram injects the Bot API binding (`ctx.api`) and the SQLite handle (`ctx.db`).
Everything else is either derived or read from the database:

| Key | Where it comes from | Used for |
| --- | --- | --- |
| `ctx.api` / `ctx.db` | Injected by Telegram | Every send, edit and SQL query |
| `ctx.botUsername` | `getMe()` at boot (or config) | `Add Me` links, `start_1` `{0}`, `/help` deep link |
| `ctx.premiumEmojis` | `PREMIUM_EMOJIS` setting (default **true**) | `<tg-emoji>` promotion vs Unicode fallback |
| `ctx.supportGroup` | `SUPPORT_GROUP` setting | `help_1`/`help_2` `{0}`, Support button |
| `ctx.isSudo` / `ctx.isAdmin` | `sudo_users` table / `getChatMember` | Permission gates and callback moderation |
| `ctx.pingMs`, `ctx.uptimeSec`, `ctx.hostMemPct` | Host metrics passed by the entry | `/ping` card |
| `ctx.lang` | Fallback when a chat has no stored language | `/lang`, captions |

Per-chat configuration is **data, not env**: it lives in SQLite
(`chat_settings` keyed by `chat_id`), so `/setlog`, `/maintenance`,
`/setvar PREMIUM_EMOJIS false`, `/lang`, `/settings`… all work without a redeploy.
`chat_id = 0` holds the global settings row (upstream's `setting(0, …)`).

Secrets you still must never add here: `BOT_TOKEN`, `API_HASH`, `STRING_SESSION`,
`MONGO_DB_URI`. The control plane never needs them.

### Operator config inside the isolate

Upstream reads card artwork and support links from the process environment
(`src/config/mod.rs`). An isolate does not choose its environment, so the same
keys resolve from `tgcloud/lib/config.js` in this order:

1. `sudo_vars` — set at runtime with `/set_var KEY value` (survives redeploys),
2. `process.env`, when the platform exposes it,
3. the upstream default.

| Key | Default | Used by |
| --- | --- | --- |
| `START_VIDEO_URL` | `https://files.catbox.moe/m4i9nv.mp4` | `/start`, `/help` captioned video (`off` disables it) |
| `START_IMG_URL` | `https://iili.io/UVmYMGJV.jpg` | `/start` image when the video is `off` |
| `HELP_IMG_URL` | `https://iili.io/UVmYMGJV.jpg` | `/help` image when the video is `off` |
| `PING_IMG_URL` | `https://iili.io/Npq7fYdz.jpg` | the `/ping` latency probe |
| `STATS_IMG_URL` | `https://iili.io/UVmYMGJV.jpg` | the `/stats` card |
| `SUPPORT_GROUP` / `SUPPORT_CHANNEL` | `https://t.me/ChisaSupport` / `…/ChisaUpdates` | Support button, `help_*` `{0}` |
| `OWNER_ID` | unset | configured bot owners (comma/space separated ids) — the owner tier around `addsudo`/`delsudo`/`sh`/`restart`/`broadcast`/`update` |
| `ERROR_LOG_CHANNEL` | unset | chat/channel that receives `🚨 Runtime Error Alert` cards (`/errors` keeps the history either way) |

The Bot API accepts an HTTP URL in `photo`/`video`, so no media worker is needed
for these cards: the first send hands over the URL and the returned `file_id` is
cached in `media_cache` for every later send. A `400`/`404` rejection drops the
cached id and the very same caption is delivered as text with the same keyboard.
`/set_var START_VIDEO_URL off` therefore downgrades `/start` and `/help` to their
images without a redeploy.

`ERROR_LOG_CHANNEL` is read the same way (`lib/error_log.js::errorLogChannel`),
with the global `chat_settings[chat_id = 0, key = 'error_log_channel']` as the
fallback — `/errors channel <chat_id>` writes that row, so the alert target can be
moved from chat without a redeploy. With neither set the card is only stored:
`/errors` still lists it, nothing is pushed anywhere.

`OWNER_ID` is read the same way (`lib/config.js::ownerIds`). With a value, a
sudoer who is not on that list is refused with `owner_only` for the owner-tier
commands and every other sudo command still works; the owner does not need a
`sudo_users` row. Unset (the default) leaves the tier inert and treats the sudo
list as the owner set.

`/env` (alias `envs`, owner/sudo) is the read-only view of the same chain: it
prints an allowlist (`ENV_SNAPSHOT_KEYS` in `tgcloud/lib/config.js` — the media
and config knobs plus `ERROR_LOG_CHANNEL` and `OWNER_ID`) with the value that
actually wins and whether it came from chat, the environment or the upstream
default. Values clip at 96 characters, and nothing outside the allowlist is ever
printed, so a platform secret in the environment cannot be echoed back.

Var names are 1–64 ASCII alphanumerics/underscores and are stored upper-cased
(`Database::set_var` upstream). Names containing `TOKEN`, `KEY`, `SECRET`,
`PASSWORD`, `PASSWD`, `SESSION`, `URI`, `HASH`, `AUTH`, `PRIVATE`, `CREDENTIAL`,
`MONGO`, `DSN` or `COOKIE` are refused with `sudo_secret_var` — those belong in the
hosting panel, never in chat, and `/get_var` will not echo them either.

## 2. Persistent voice-runtime layer

Copy `.env.example` → `.env` **on that host only**:

```bash
cp .env.example .env
```

| Variable | Required | Meaning |
| --- | --- | --- |
| `API_ID` | ✅ | MTProto app id from https://my.telegram.org |
| `API_HASH` | ✅ | MTProto app hash |
| `STRING_SESSIONS` | ✅ | Pyrogram v2 session string(s) used by the assistant userbot to join voice chats. Comma-separated for multiple assistants |
| `RUNTIME_SHARED_SECRET` | ✅ | Must equal the value in the Serverless layer |
| `CONTROL_PLANE_EVENT_URL` | ✅ | `https://<deployed-bot>/runtime_event` — where heartbeats and playback events are POSTed |
| `MEDIA_API_URL` / `MEDIA_API_KEY` | optional | Media extraction service (default `https://www.aoinetwork.in`) |
| `PORT` | optional | HTTP port for `POST /v1/jobs` (default `8080`) |
| `WORKER_ID` | optional | Stable worker name registered in `runtime_registry` |

`.env` and `.env.*` are git-ignored (`.env.example` is the only committed template).

### Values that deliberately stay in the worker

Upstream keeps a handful of constants that only the byte-level / MTProto side
needs. They are **not** mirrored into `sudo_vars`, `/env` or the control plane,
because the isolate never uses them and putting them in chat would only widen the
blast radius:

| Upstream constant | Where it belongs | Why the isolate does not read it |
| --- | --- | --- |
| `BYPASS_URL` | runtime `.env` | the isolate never downloads media; it enqueues `runtime.download` |
| `ADMIN_KEY` | runtime `.env` | worker admin API key, not a chat-tunable knob |
| `MINIAPP_URL` | runtime `.env` | the WebApp is served by the runtime host, not by a function |
| `IMGBB_API_KEY` / `CATBOX_*` | runtime `.env` | upload credentials for the media worker (and blocked by `sudo_secret_var`) |
| `API_ID` / `API_HASH` / `STRING_SESSIONS` | runtime `.env` | MTProto credentials — the isolate has no `getFile` access at all |

The control plane only carries data an operator can reasonably change from chat;
everything above is a deployment secret for the host that owns the socket.

## 3. Secrets never committed

- Bot tokens, API hashes, string sessions, database credentials.
- `.gitignore` blocks `.env`, `.env.*`, `.node_modules/`, `.tgcloud/` (CLI credentials).
- `tgcloud/lib/logger.js` redacts URLs and `token=`/`key=`/`secret=` values before
  anything is written to the activity feed.

## 4. Optional connected apps

These are **not required** for the bot to run:

| App | Reasonable use | Notes |
| --- | --- | --- |
| **Vercel** | Host the public landing page / dashboard proxy in front of `endpoints/health.js` | It cannot host the voice runtime: WebRTC + FFmpeg need a long-lived process, not a serverless function |
| **Supabase** | Read-only mirror of `playback_sessions` for analytics, or an external ops console | The bot's source of truth stays Telegram's built-in SQLite; do not dual-write playback state |
| **Dropbox** | Versioned backups of the SQLite snapshot and playlist exports | Use a scheduled task, never inline in a hot handler |

## 5. Verifying configuration

```bash
npm test                        # 277 tests, no network, no secrets
node scripts/audit_replies.mjs   # 510 dispatches → answered/silent/errors
npx tgcloud diff                # shows exactly what will deploy
curl https://<deployment>/health # { ok: true, playback: "not_checked" }
```

`/health` deliberately reports `playback: "not_checked"` until a live runtime heartbeat
has been received — the system does not claim playback works without evidence.
