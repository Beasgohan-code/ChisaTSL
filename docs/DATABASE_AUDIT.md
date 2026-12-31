# Chisa — Database Audit

_References to `src/...` and `strings/...` point at the upstream `Beasgohan-code/Multi-MusicBot` repository at commit `b12a894`._

## 1. Legacy MongoDB Schema (`queen` database, 43 collections)

Extracted from `src/core/database/mod.rs`:

- **Core Music & Bot (14):** `playlist`, `tgusersdb`, `chats`, `blacklistChat`, `privatechats`, `authuser`, `gban`, `sudoers`, `blockedusers`, `queries`, `chatstats`, `userstats`, `playstats`, `autoplay`
- **Runtime Settings (15):** `Aoivideocalls`, `adminauth`, `autoend`, `cleanmode`, `commands`, `cplaymode`, `filters`, `instantplay`, `language`, `notes`, `onoffper`, `playmode`, `playtypedb`, `vc_lyrics`, `vc_lyrics_lang`
- **Assistants (1):** `assistants`
- **Group Management (13):** `mgmt_settings`, `mgmt_warns`, `mgmt_locks`, `mgmt_approve`, `mgmt_welcome`, `mgmt_rules`, `mgmt_notes`, `mgmt_filters`, `mgmt_blacklists`, `mgmt_blstickers`, `mgmt_antiflood`, `mgmt_afk`, `mgmt_connections`

## 2. Findings

1. **Fire-and-forget writes**: `Database::persist()` updates in-memory `DashMap` immediately and spawns an async MongoDB upsert; failures only log warnings.
2. **Duplicate legacy collections**: Both `filters`/`mgmt_filters` and `notes`/`mgmt_notes` coexist.
3. **Process-local state**: Antiflood counters, AFK timers and tag-all sessions are not persisted across restarts. Destructive confirmations *are* persisted (`confirmations`, `filter_clear_requests`) because each Telegram update may land in a fresh isolate.
4. **Telegram Serverless Built-in SQLite**: Telegram Serverless (`tgcloud/schema.js`) provides a zero-config, low-latency SQLite database sitting right next to the Bot API inside the V8 isolate.

## 3. Target Data Architecture

In **Telegram Serverless (`tgcloud/schema.js`)**, we consolidate the 43 MongoDB collections into normalized, indexed SQLite tables:

**Implemented: 39 tables in `tgcloud/schema.js`** (verified by `tests/command_parity.test.mjs`):

- Identity & chats: `users`, `chats`, `chat_settings`
- Playback: `playback_sessions`, `queues`, `playlists`, `dj_roles`
- Dispatch: `jobs`, `runtime_registry`, `processed_updates`
- Guardian: `guardian_settings`, `guardian_permits`, `guardian_jobs`
- Moderation: `chat_locks`, `chat_warns`, `chat_blacklist_words`, `chat_blacklist_stickers`, `approved_users`, `disabled_commands`
- Antiflood: `flood_state`, `flood_windows`, `flood_events`
- Content: `filters`, `notes`, `filter_clear_requests`, `afk_state`
- Owner / sudo: `sudo_users`, `sudo_vars`, `blacklisted_chats`, `blocked_users`, `authorized_chats`, `connected_chats`
- Global: `global_policies`, `global_bans`, `global_mutes`, `confirmations`
- Media: `media_cache`
- Diagnostics: `error_logs`
- Assistants: `assistant_assignments`

Mapping of the 43 legacy collections to these tables (one MongoDB collection → one table or one `chat_settings` key):

| Legacy collection | ChisaTSL target |
| --- | --- |
| `playlist` | `playlists` (`user_id`, `track_id` = video id, `title`) |
| `tgusersdb` | `users` |
| `chats` | `chats` |
| `blacklistChat` | `blacklisted_chats` |
| `privatechats` | `authorized_chats` |
| `authuser` / `adminauth` | `chat_settings` key `auth_user:<id>` |
| `gban` / `blockedusers` | `global_bans`, `blocked_users` |
| `sudoers` | `sudo_users` |
| `mgmt_warns` | `chat_warns` |
| `mgmt_locks` | `chat_locks` |
| `mgmt_approve` | `approved_users` |
| `mgmt_welcome` / `mgmt_rules` / `cleanmode` / `instantplay` / `playmode` / `playtypedb` / `cplaymode` / `language` / `autoend` / `onoffper` / `vc_lyrics` / `vc_lyrics_lang` | `chat_settings` keys |
| `mgmt_filters` / `filters` | `filters` |
| `mgmt_notes` / `notes` | `notes` |
| `mgmt_blacklists` | `chat_blacklist_words` |
| `mgmt_blstickers` | `chat_blacklist_stickers` |
| `mgmt_antiflood` | `chat_settings` key `antiflood_v2` (JSON document) + `flood_state`, `flood_windows`, `flood_events` |
| `mgmt_afk` | `afk_state` |
| `mgmt_connections` | `connected_chats` |
| `assistants` | `assistant_assignments` + `runtime_registry` |
| — (new) | `error_logs` — `/errors` history, English cards, secrets redacted |
| `queries` / `chatstats` / `userstats` / `playstats` | `jobs` + `playback_sessions` aggregates |
| `autoplay` | `playback_sessions.autoplay` |
| `commands` | `disabled_commands` |
| `Aoivideocalls` | `runtime_registry` |

MongoDB (`queen`) remains supported during migration via a one-way backfill script and can continue to serve the legacy Rust binary while traffic is validated.
