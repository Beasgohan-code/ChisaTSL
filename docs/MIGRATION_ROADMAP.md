# ChisaTSL — Migration Roadmap (Serverless-First Hybrid)

_References to `src/...` and `strings/...` point at the upstream `Beasgohan-code/Multi-MusicBot` repository at commit `b12a894`._

## Phase 0 — Complete Repository Audit ✅
- Audited `Beasgohan-code/Multi-MusicBot` branch `arena/2a88ec45-multi-musicbot` (`b12a894`).
- Recorded baseline test suite: `165 tests run — OK (skipped=4)`.
- Produced the 8 audit documents in `docs/`.

## Phase 1 — Telegram Serverless Control Plane & Vertical Slice ✅
- Normalized SQLite schema (`tgcloud/schema.js`) — **35 tables**.
- Single authoritative playback & queue engine (`tgcloud/lib/playback.js`) with monotonic fencing tokens.
- Signed HMAC-SHA256 contract (`2026-12-v1`, `±60s` replay protection) in `tgcloud/lib/runtime_client.js` & `runtime_dispatch_client.js`.
- Atomic job claiming, least-loaded worker selection, bounded backoff retries, and `dead_letter` (`tgcloud/tasks/runtime_dispatch.js`).
- Duplicate event protection & auto-advance Now Playing UI (`tgcloud/endpoints/runtime_event.js`).

## Phase 2 — Exact UI, Callbacks & Full Command Surface ✅
- **251 canonical commands / 321 aliases**, regenerated from `strings/cmds/en.yml` plus every
  `match cmd` arm in the ten upstream plugin modules — see `docs/COMMAND_INVENTORY.md`.
- Every command has a handler and a permission scope (`public` / `admin` / `sudo`) in
  `tgcloud/lib/dispatch.js`; `UNHANDLED_COMMANDS` is empty.
- Handler modules: `cmd_admin`, `cmd_settings`, `cmd_sudo`, `cmd_core`, `cmd_music`,
  `cmd_media`, `cmd_guardian_extra`, plus the enforcement loop in `lib/enforcement.js`.
- All `src/utils/inline.rs` keyboards replicated with exact callback IDs (`tgcloud/lib/ui.js`);
  every emitted callback is dispatched (`tests/callback_ui.test.mjs`).
- Chisa cards replicated: `buildPlayerCaption`, `buildQueueCard`, `buildPingCard`,
  `buildStatsCard`, `buildStartupCard`, `buildShutdownCard`.
- Live group behaviour wired: locks delete, blacklisted words/stickers delete, saved filters
  auto-reply, AFK notices fire, `/raid on` declines join requests, welcome/goodbye greetings
  render `{mention}`, `{chat}`, `{count}` with clean-welcome deletion.
- Automated tests: **34 tests** (`npm test`) on real in-memory `node:sqlite`.

## Phase 3 — Remaining External / Production Work
| Item | Why it is not done here | Owner action |
| --- | --- | --- |
| Non-English message bodies | 50 languages are selectable and persisted; only the English catalogue is ported into `tgcloud/lib/i18n.js` | Port `strings/langs/*.yml` (50 files) |
| Media worker (`/q`, `/qt`, `setgpic`, sticker PNG) | Needs FFmpeg + fonts on a long-lived host; V8 isolates have neither | Deploy alongside the Rust runtime |
| `npx tgcloud push` | Requires the Serverless CLI access token from @BotFather | Enable Serverless, then `npx tgcloud login && npx tgcloud push` |
| Live voice-chat playback | Needs the persistent Rust `tgcalls`/`ferogram` runtime answering `POST /v1/jobs` and posting signed events | Deploy runtime, then verify in a real group VC |
| Rate limiting for `/play`, `/gcast`, `/tagall` | Bounded batches exist; per-user token buckets do not | Implement before public launch |
