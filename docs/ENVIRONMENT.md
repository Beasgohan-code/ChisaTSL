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

Optional variables the handler reads from the deploy context (`ctx`) if you provision
them in the Serverless dashboard:

| Name | Purpose |
| --- | --- |
| `RUNTIME_SHARED_SECRET` | HMAC-SHA256 secret shared with the voice runtime (`2026-v1` contract) |
| `RUNTIME_BASE_URL` | Base URL of the persistent runtime (`https://vc.example.com`) |
| `OWNER_IDS` | Comma-separated Telegram user ids treated as owner (bypasses sudo gates) |
| `LOG_CHANNEL_ID` | Activity feed target (`#New_Start` cards) |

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
npm test                      # 27 tests, no network, no secrets
npx tgcloud diff              # shows exactly what will deploy
curl https://<deployment>/health   # { ok: true, playback: "not_checked" }
```

`/health` deliberately reports `playback: "not_checked"` until a live runtime heartbeat
has been received — the system does not claim playback works without evidence.
