# ChisaTSL — Telegram Serverless-First Architecture

Complete architectural transformation of [Beasgohan-code/Multi-MusicBot](https://github.com/Beasgohan-code/Multi-MusicBot)
(`arena/2a88ec45-multi-musicbot`, commit `b12a894`) onto **Telegram Serverless**
(`https://core.telegram.org/bots/serverless`), paired with a versioned signed contract for
the persistent Rust voice-chat runtime (`tgcalls` / `ferogram`).

## Status at a glance

| Metric | Value |
| --- | --- |
| Canonical commands / aliases | **254 / 326** (regenerated from the upstream sources) |
| Commands with a wired handler | **254** (`UNHANDLED_COMMANDS === []`) |
| SQLite tables | **39** |
| Automated tests | **277** (`npm test`, no network, no secrets) |
| Reply coverage | **508/508** dispatches answered (`node scripts/audit_replies.mjs`) |
| Verified live on Telegram | **No** — deployment and voice-chat playback need your credentials |

## Architecture

- **`tgcloud/`** — Telegram Serverless Control Plane (plain JS modules, zero credentials embedded)
  - `schema.js` — Built-in SQLite schema consolidating the 43 legacy MongoDB collections
  - `lib/commands.js` — canonical command registry + alias parser
  - `lib/dispatch.js` — canonical command → handler + permission scope table
  - `lib/cmd_admin.js` — ban/kick/mute/warn/promote/purge/dwarn family
  - `lib/env.js` — deploy-time environment module (upstream export names, no secrets in source)
  - `lib/config.js` — `sudo_vars` → env → default resolution, media sources, owner ids
  - `lib/error_log.js` — `/errors` history, secret redaction, `ERROR_LOG_CHANNEL` alerts
  - `lib/cmd_settings.js` — greetings, rules, flood, locks, blacklists, approvals, tags, logs
  - `lib/cmd_sudo.js` — sudo users, chat blacklist, vars, gban/gmute, maintenance, broadcast
  - `lib/cmd_core.js` — id/info/admins/report/connect/privacy/botperms
  - `lib/cmd_music.js` — play families, playback controls, playlists, radio, lyrics, dj
  - `lib/cmd_media.js` — stickers & quotes
  - `lib/enforcement.js` — live moderation loop (locks, blacklists, filters, AFK, Guardian)
  - `lib/ui.js` — every upstream inline keyboard + Chisa cards
  - `lib/queue.js`, `lib/jobs.js`, `lib/playback.js` — single authoritative playback state
  - `lib/runtime_client.js`, `lib/runtime_dispatch_client.js` — HMAC-SHA256 `2026-12-v1` contract
  - `handlers/` — `message.js`, `edited_message.js`, `callback_query.js`, `inline_query.js`, `chat_member.js`, `chat_join_request.js`
  - `endpoints/` — `health.js`, `player.js`, `runtime_event.js`
  - `tasks/` — `runtime_dispatch.js`, `guardian_sweep.js`
- **`docs/`**
  - `SERVERLESS_ARCHITECTURE_AUDIT.md`
  - `FEATURE_PARITY_MATRIX.md`
  - `COMMAND_INVENTORY.md` — every command, alias, scope and handler
  - `JOB_CONTRACT.md` — every `runtime.*` job the isolate enqueues, with its payload keys
  - `TELEGRAM_UI_INVENTORY.md`
  - `DATABASE_AUDIT.md`
  - `SECURITY_AUDIT.md`
  - `MIGRATION_ROADMAP.md`
  - `DEPLOYMENT.md`
  - `ENVIRONMENT.md` — what belongs in `tgcloud/` vs the runtime host
- **`tgcloud/data/strings/`** — generated string packs for all 50 upstream locales
  (`en.js` is eager, the other 49 are lazy imports)
- **`scripts/audit_replies.mjs`** — dispatches every command as sudo and as a plain user
  and reports any silent/erroring command
- **`tests/`** — `serverless.test.mjs`, `playback_slice.test.mjs`, `music_management.test.mjs`,
  `job_contract.test.mjs`, `env.test.mjs`,
  `command_parity.test.mjs` (all 254 commands × 3 roles + reply coverage),
  `callback_ui.test.mjs` (every emitted callback), `docs.test.mjs` (doc/code drift)

## Run tests

```bash
npm test                        # 277 tests, real in-memory node:sqlite
node scripts/audit_replies.mjs  # 508 dispatches → answered / silent / errors
```

## Deploy to Telegram Serverless

1. Enable **Serverless** in `@BotFather` for your bot and copy the CLI access token.
2. Authenticate and deploy:

```bash
npx tgcloud login
npx tgcloud status
npx tgcloud diff
npx tgcloud push
```

3. Deploy the persistent voice runtime (see `docs/ENVIRONMENT.md`) and point
   `CONTROL_PLANE_EVENT_URL` at your `runtime_event` endpoint.

## What is intentionally not claimed

`/health` reports `playback: "not_checked"` until a live runtime heartbeat arrives, and the
parity matrix labels every voice-chat, FFmpeg and deployment item **Unverified**. Nothing in
this repository asserts that real Telegram playback has been observed.
