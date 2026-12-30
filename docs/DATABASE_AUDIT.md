# Chisa — Database Audit

## 1. Legacy MongoDB Schema (`queen` database, 43 collections)

Extracted from `src/core/database/mod.rs`:

- **Core Music & Bot (14):** `playlist`, `tgusersdb`, `chats`, `blacklistChat`, `privatechats`, `authuser`, `gban`, `sudoers`, `blockedusers`, `queries`, `chatstats`, `userstats`, `playstats`, `autoplay`
- **Runtime Settings (15):** `Aoivideocalls`, `adminauth`, `autoend`, `cleanmode`, `commands`, `cplaymode`, `filters`, `instantplay`, `language`, `notes`, `onoffper`, `playmode`, `playtypedb`, `vc_lyrics`, `vc_lyrics_lang`
- **Assistants (1):** `assistants`
- **Group Management (13):** `mgmt_settings`, `mgmt_warns`, `mgmt_locks`, `mgmt_approve`, `mgmt_welcome`, `mgmt_rules`, `mgmt_notes`, `mgmt_filters`, `mgmt_blacklists`, `mgmt_blstickers`, `mgmt_antiflood`, `mgmt_afk`, `mgmt_connections`

## 2. Findings

1. **Fire-and-forget writes**: `Database::persist()` updates in-memory `DashMap` immediately and spawns an async MongoDB upsert; failures only log warnings.
2. **Duplicate legacy collections**: Both `filters`/`mgmt_filters` and `notes`/`mgmt_notes` coexist.
3. **Process-local state**: Antiflood counters, AFK timers, tag-all sessions, and confirmation tokens are not persisted across restarts.
4. **Telegram Serverless Built-in SQLite**: Telegram Serverless (`tgcloud/schema.js`) provides a zero-config, low-latency SQLite database sitting right next to the Bot API inside the V8 isolate.

## 3. Target Data Architecture

In **Telegram Serverless (`tgcloud/schema.js`)**, we consolidate the 43 MongoDB collections into normalized, indexed SQLite tables:

- `users`, `chats`, `chat_settings`, `chat_locks`, `chat_warns`, `chat_approved`, `auth_users`
- `playlists`, `queues`, `playback_sessions`, `runtime_registry`
- `jobs`, `processed_updates` (idempotency & deduplication)
- `guardian_settings`, `guardian_permits`, `guardian_jobs`
- `filters`, `notes`, `afk_state`, `antiflood_settings`, `tag_sessions`
- `global_policies`, `global_ledger`, `confirmations`, `stats_events`

MongoDB (`queen`) remains supported during migration via a one-way backfill script and can continue to serve the legacy Rust binary while traffic is validated.
