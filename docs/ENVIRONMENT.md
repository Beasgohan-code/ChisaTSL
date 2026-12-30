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
npm test                        # 83 tests, no network, no secrets
node scripts/audit_replies.mjs   # 502 dispatches → answered/silent/errors
npx tgcloud diff                # shows exactly what will deploy
curl https://<deployment>/health # { ok: true, playback: "not_checked" }
```

`/health` deliberately reports `playback: "not_checked"` until a live runtime heartbeat
has been received — the system does not claim playback works without evidence.
