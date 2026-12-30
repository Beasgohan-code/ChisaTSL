# ChisaTSL — Telegram Serverless-First Architecture

Complete architectural transformation of [Beasgohan-code/Multi-MusicBot](https://github.com/Beasgohan-code/Multi-MusicBot) (`arena/2a88ec45-multi-musicbot`, commit `b12a894`) onto **Telegram Serverless** (`https://core.telegram.org/bots/serverless`), paired with a versioned signed contract for the persistent Rust voice-chat runtime (`tgcalls` / `ferogram`).

## Architecture

- **`tgcloud/`** — Telegram Serverless Control Plane (plain JS modules, zero credentials embedded)
  - `schema.js` — Built-in SQLite schema consolidating all 43 legacy MongoDB collections
  - `lib/` — `commands.js`, `ui.js`, `queue.js`, `jobs.js`, `runtime_client.js`, `i18n.js`
  - `handlers/` — `message.js`, `callback_query.js`, `inline_query.js`, `chat_member.js`, `chat_join_request.js`
  - `endpoints/` — `health.js`, `player.js`, `runtime_event.js`
  - `tasks/` — `runtime_dispatch.js`, `guardian_sweep.js`
- **`docs/`** — Phase 0 Audit & Architecture Deliverables
  - `SERVERLESS_ARCHITECTURE_AUDIT.md`
  - `FEATURE_PARITY_MATRIX.md`
  - `COMMAND_INVENTORY.md`
  - `TELEGRAM_UI_INVENTORY.md`
  - `DATABASE_AUDIT.md`
  - `SECURITY_AUDIT.md`
  - `MIGRATION_ROADMAP.md`
- **`tests/serverless.test.mjs`** — Automated Node.js test suite

## Run Tests

```bash
npm test
```

## Deploy to Telegram Serverless

1. Enable **Serverless** in `@BotFather` for your bot.
2. Authenticate and deploy:

```bash
npx tgcloud login
npx tgcloud status
npx tgcloud push
```
