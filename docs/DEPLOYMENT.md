# ChisaTSL — Deployment & Operations Guide

## 1. Architecture Overview

ChisaTSL runs as two decoupled services:

1. **Telegram Serverless Control Plane (`tgcloud/`)**
   - Hosted directly on Telegram's infrastructure (`https://core.telegram.org/bots/serverless`).
   - Handles updates, callbacks, inline queries, moderation, Guardian sweeps, queues, and Mini App endpoints.
   - Uses Telegram's built-in SQLite database (`tgcloud/schema.js`).
   - Stores **no** `BOT_TOKEN`, `API_HASH`, `STRING_SESSIONS`, or `MONGO_DB_URI`.

2. **Persistent Rust Music Runtime**
   - Hosted on any always-on container host (Render, Fly.io, VPS, Docker).
   - Holds active MTProto userbot sessions (`STRING_SESSIONS`) and WebRTC voice-chat streaming (`tgcalls` / `ferogram` + `ffmpeg`).
   - Exposes `POST /v1/jobs` and posts lifecycle events back to `tgcloud/endpoints/runtime_event.js`.
   - Authenticates every request with HMAC-SHA256 (`RUNTIME_CONTRACT_VERSION = "2026-12-v1"`) and `±60s` replay protection.

## 2. Deploying Telegram Serverless (`tgcloud/`)

1. Open `@BotFather` → select your bot → **Serverless** → turn it ON.
2. Copy the **CLI Access Token** (separate from `BOT_TOKEN`).
3. From the repository root:

```bash
npx tgcloud login
npx tgcloud status
npx tgcloud diff
npx tgcloud push
```

4. Verify locally before pushing (no network, no secrets):

```bash
npm test                         # 277 tests on real in-memory node:sqlite
node scripts/audit_replies.mjs   # 510 dispatches: answered/silent/errors
```

5. Smoke-test a handler in the cloud:

```bash
npx tgcloud run handlers/message '{ chat: { id: 1 }, from: { id: 2 }, text: "/ping" }'
npx tgcloud run handlers/callback_query '{ id: "1", data: "GetTimer", message: { chat: { id: 1 }, message_id: 2 } }'
```

6. Behavioural checklist after the first real update (each line is a manual check —
   none of it is claimed without evidence):

| Check | Expected |
| --- | --- |
| `/start` in PM | `start_1` caption + 4 rows (`Add Me`, `Updates\|Support`, `LG`, `settings_back_helper`) |
| `/help` in PM | `help_1` caption + 25-category grid, `close=1` nav |
| `/help` in group | `help_2` caption + `Open Help Menu` deep link |
| `/settings` in group | `setting_1` + 5 rows (`AQ`, `VQ`, `AU`, `LG`, `PM`, `CM`, `IP`, `close`) |
| `/lang` | 50 native names, selection persists and re-renders in the new locale |
| `/ping` | `ping_check_title` + uptime + Support button |
| `/play <song>` in a group with an active VC | `play_1` acknowledgement, then a runtime job; **playback itself is runtime-side** |
| Player panel | 6 rows, `GetTimer`, `ADMIN Pp\|…\|m`, `ADMIN Stop\|…\|m`, `close` |
| `/queue`, `/settings` taps | toasts/alerts localized (`audio_quality_set`, `settings_admin_only`, …) |

## 3. Environment Variables (Persistent Music Runtime Only)

| Variable | Required | Description |
| --- | --- | --- |
| `API_ID` / `API_HASH` | Yes | Telegram MTProto credentials |
| `STRING_SESSIONS` | Yes | Comma-separated Pyrogram v2 userbot sessions |
| `RUNTIME_SHARED_SECRET` | Yes | HMAC-SHA256 secret shared with control plane |
| `CONTROL_PLANE_EVENT_URL` | Yes | URL of `endpoints/runtime_event.js` |
| `MEDIA_API_URL` / `MEDIA_API_KEY` | Optional | Fast audio/video extraction API |
| `PORT` | Optional | HTTP port (default `8080`) |

## 4. Storage & data notes

- The control plane's source of truth is Telegram's built-in SQLite
  (`tgcloud/schema.js`, applied idempotently by `applySchema`).
- `chat_settings` holds per-chat configuration (`chat_id = 0` is the global row);
  `chats.lang` mirrors the language for fast lookups.
- String packs ship as generated modules under `tgcloud/data/strings/` (50 locales,
  ~1.7 MB). English is imported eagerly, the other 49 are lazy `import()`s — keep
  them inside `tgcloud/` so they are deployed.
- Nothing in `tgcloud/` reads a token, hash, session string or Mongo URI.

## 5. Rollback Procedure

1. Control plane: re-deploy the previous commit via `npx tgcloud push`.
2. Legacy fallback: the original Rust monolithic bot (`Beasgohan-code/Multi-MusicBot`) remains untouched and can resume polling at any time after disabling the Serverless webhook.
