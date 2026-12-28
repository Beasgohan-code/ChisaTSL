# Chisa — Migration Roadmap (Serverless-First Hybrid)

## Phase 0 — Complete Repository Audit ✅
- Audited `Beasgohan-code/Multi-MusicBot` branch `arena/2a88ec45-multi-musicbot` (`b12a894`).
- Recorded baseline test suite: `165 tests run — OK (skipped=4)`.
- Produced all 7 audit documents in `docs/`.

## Phase 1 — Telegram Serverless Scaffold & Core Contracts ✅
- Created `tgcloud/` layout matching `https://core.telegram.org/bots/serverless`:
  - `tgcloud/schema.js` — Normalized SQLite schema (users, chats, settings, queues, playback_sessions, jobs, processed_updates, guardian, filters, global_policies, etc.).
  - `tgcloud/lib/` — Shared utilities: `i18n.js`, `ui.js`, `permissions.js`, `queue.js`, `jobs.js`, `runtime_client.js`, `logger.js`, `commands.js`, `db.js`.
  - `tgcloud/handlers/` — `message.js`, `callback_query.js`, `inline_query.js`, `chat_member.js`, `chat_join_request.js`.
  - `tgcloud/endpoints/` — `health.js`, `player.js`, `runtime_event.js`.
  - `tgcloud/tasks/` — `runtime_dispatch.js`, `guardian_sweep.js`.
- Added versioned contract tests (`tests/serverless.test.mjs`) runnable with `node --test`.

## Phase 2 — Feature Parity & Full Command Migration (In Progress)
- Complete 1:1 handlers for all moderation, Guardian, filters/notes, AFK, tag-all, stickers, and global action commands.
- Import all 50 locale catalogues from `strings/`.

## Phase 3 — Persistent Rust Music Runtime Integration
- Decouple `src/core/voice/` and `src/core/userbot/` into a standalone worker speaking the signed HMAC-SHA256 contract to `tgcloud/endpoints/runtime_event.js`.
- Verify multi-group voice chat isolation, queue ownership fencing, and disconnect recovery.

## Phase 4 — Performance, Security & Production Validation
- Enable Serverless in `@BotFather`, run `npx tgcloud login && npx tgcloud push`.
- Validate live webhooks, Guardian sweep timing, and real voice-chat playback.
- Run one-way MongoDB (`queen`) → SQLite backfill migration with rollback plan.
