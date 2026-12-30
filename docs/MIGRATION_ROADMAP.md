# ChisaTSL — Migration Roadmap (Serverless-First Hybrid)

## Phase 0 — Complete Repository Audit ✅
- Audited `Beasgohan-code/Multi-MusicBot` branch `arena/2a88ec45-multi-musicbot` (`b12a894`).
- Recorded baseline test suite: `165 tests run — OK (skipped=4)`.
- Produced all 8 docs in `docs/`.

## Phase 1 — Telegram Serverless Control Plane & Vertical Slice ✅
- Normalized SQLite schema (`tgcloud/schema.js`) + `node:sqlite` adapter (`tgcloud/lib/db.js`).
- Single authoritative playback & queue engine (`tgcloud/lib/playback.js`) with monotonic fencing tokens.
- Signed HMAC-SHA256 contract (`2026-12-v1`, `±60s` replay protection) in `tgcloud/lib/runtime_client.js` & `runtime_dispatch_client.js`.
- Atomic job claiming, least-loaded worker selection, bounded backoff retries, and `dead_letter` (`tgcloud/tasks/runtime_dispatch.js`).
- Duplicate event protection & auto-advance Now Playing UI (`tgcloud/endpoints/runtime_event.js`).

## Phase 2 — Exact Multi-MusicBot UI, Callbacks & Command Handlers ✅
- All `src/utils/inline.rs` keyboards replicated with exact callback IDs (`tgcloud/lib/ui.js`):
  - `buildStartKeyboard` (4-row Dev-free), `buildHelpGridKeyboard` (22 categories, 4 columns), `buildPlayerKeyboard` (6 rows, Stop custom emoji `6066654031588107383`)
  - `buildSettingMarkup`, `buildAudioQualityMarkup`, `buildVideoQualityMarkup`, `buildAuthUsersMarkup`
  - `buildPlaymodeUsersMarkup`, `buildCleanmodeSettingsMarkup`, `buildInstantplayMarkup`
  - `buildLanguagesKeyboard` (50 languages, 2-column grid, `languages:<code>`)
  - `buildStatsButtons`, `buildGetStatsMarkup`, `buildBackStatsButtons`, `buildQueueMarkup`, `buildQueueBackMarkup`, `buildAutoplayMarkup`
- All Chisa cards replicated (`buildPlayerCaption`, `buildQueueCard`, `buildPingCard`, `buildStatsCard`, `buildStartupCard`, `buildShutdownCard`).
- Wired handlers in `tgcloud/handlers/message.js` and `tgcloud/handlers/callback_query.js` backed by `playlists.js`, `dj.js`, `content.js`, and `moderation.js`.
- Automated tests: `npm test` → **20/20 passed** on real in-memory SQLite.

## Phase 3 — Remaining External / Production Work
- Import non-English translated YAML catalogues from `Multi-MusicBot/strings/` into `tgcloud/lib/i18n.js`.
- Deploy FFmpeg/font media worker for Quotly (`/q`, `/qt`) and sticker PNG conversion.
- Enable **Serverless** in `@BotFather` and run `npx tgcloud login && npx tgcloud push`.
- Connect the persistent Rust `tgcalls`/`ferogram` voice runtime to `POST /v1/jobs` and `endpoints/runtime_event.js` and verify live voice-chat playback.
