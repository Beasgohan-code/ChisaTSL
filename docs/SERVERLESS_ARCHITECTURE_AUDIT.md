# Chisa — Serverless Architecture Audit

_References to `src/...` and `strings/...` point at the upstream `Beasgohan-code/Multi-MusicBot` repository at commit `b12a894`._

**Source Repository:** `https://github.com/Beasgohan-code/Multi-MusicBot`
**Source Branch:** `arena/2a88ec45-multi-musicbot`
**Source Commit:** `b12a894` (`Polish rich next-track controls and clarify GitHub release access errors`)
**Target Platform:** Telegram Serverless (`https://core.telegram.org/bots/serverless` / `tgcloud/`) + Persistent Voice Runtime
**Audit Date:** 2026-12-28

## 1. Executive Summary

The existing Multi-MusicBot (`Chisa`) is a **24,722-line Rust application** (`aoitgmusicbot` v1.0.0) using `teloxide` 0.17 (long polling), `mongodb` 3.1 (`queen` database, 43 collections), `ferogram` 0.6 (MTProto userbot), `tgcalls` 0.4.0-beta4 (WebRTC voice chat streaming), `axum` 0.8 (health/metrics HTTP server), and `image`/`ab_glyph` for local thumbnail and quote rendering.

There is **no Python runtime** in production; `scripts/` holds optional operator tooling and 165 unit tests (`161 passed, 4 skipped` in 4.314s).

Because **Telegram Serverless** runs plain JavaScript modules inside fast, isolated V8 sandboxes right next to the Bot API with a built-in SQLite database (`tgcloud/schema.js`), it is an ideal **stateless Control Plane** for updates, callbacks, configuration, permissions, queues, and Mini App endpoints. However, **long-lived MTProto userbot sessions and WebRTC voice-chat streaming (`tgcalls`/`ferogram`) CANNOT run inside short-lived V8 isolates** and must remain in a dedicated **Persistent Music Runtime**.

## 2. Current Architecture Inventory

| Layer | Technology | Entry / Files | Lines | Status |
| --- | --- | --- | ---: | --- |
| Bot Dispatcher | `teloxide` 0.17 (long polling) | `src/core/bot/mod.rs` | 1,986 | Working (unverified live) |
| Database | `mongodb` 3.1 (`queen`, 43 collections) + `DashMap`/`moka` | `src/core/database/mod.rs` | 1,337 | Working (unverified live) |
| Media API | Aoi Music API client | `src/core/media_api/mod.rs` | 708 | Working (unverified live) |
| Music Queue Engine | In-memory multi-group queue, loop, shuffle, seek, autoplay | `src/core/music/mod.rs` | 481 | Working |
| Userbot Manager | Pure-Rust Pyrogram v2 session decoder + multi-assistant | `src/core/userbot/mod.rs` | 486 | Partially working |
| Voice Transport | FFmpeg PCM/video + `tgcalls`/`ferogram` | `src/core/voice/mod.rs` | 888 | Unverified live |
| Platforms (10) | YouTube (1,538L), JioSaavn, Spotify, Radio, SoundCloud, Telegram, Apple, Resso, Carbon | `src/platforms/*.rs` | 2,215 | Partially working |
| Plugins (10) | `manage` (3,237L), `tools` (2,026L), `play` (1,415L), `sudo` (1,136L), `admins` (894L), `quotes`, `guardian`, `global_actions`, `stickers`, `assistant_controls` | `src/plugins/**` | 9,628 | Working / Partial |
| Utils & UI | `rich_msg`, `rich_panels`, `thumbnails`, `inline`, `premium_emoji`, `i18n` (50 locales), `activity_logger`, `antiflood`, `afk`, `tag_sessions`, `saved_filters` | `src/utils/*.rs` | 6,073 | Working |
| Web Server | `axum` 0.8 (`/`, `/health`, `/live`, `/ping`, `/metrics`) | `src/web/mod.rs` | 157 | Working |
| Config | 52 environment variables with redacted `Debug` | `src/config/mod.rs` | 545 | Working |

## 3. Target Telegram Serverless-First Hybrid Architecture

```text
Telegram Update (Message / CallbackQuery / InlineQuery / PreCheckout)
        │
        ▼
┌──────────────────────────────────────────────────────────┐
│  Telegram Serverless Control Plane (tgcloud/)            │
│  - handlers/message.js          (Commands, AFK, Flood)   │
│  - handlers/edited_message.js   (Guardian, antiedit)     │
│  - handlers/callback_query.js   (Player, Menus, Confirms)│
│  - handlers/inline_query.js     (Track search)           │
│  - handlers/chat_member.js      (Bot/User join events)   │
│  - handlers/chat_join_request.js(Raid shield)            │
│  - endpoints/health.js          (Status & diagnostics)   │
│  - endpoints/player.js          (Mini App / API state)   │
│  - endpoints/runtime_event.js   (Signed runtime callback)│
│  - tasks/guardian_sweep.js      (Scheduled delayed del)  │
│  - tasks/runtime_dispatch.js    (Durable job fanout)     │
│  - schema.js                    (Built-in SQLite DB)     │
│  - lib/                         (Shared modules)         │
└───────────────────────────┬──────────────────────────────┘
                            │ Versioned signed HTTP jobs (HMAC-SHA256)
                            ▼
┌──────────────────────────────────────────────────────────┐
│  Persistent Music Runtime (Rust / tgcalls + ferogram)    │
│  - Active MTProto userbot sessions (STRING_SESSIONS)     │
│  - WebRTC group-call streaming (FFmpeg + NTgCalls)       │
│  - Bounded concurrency, heartbeats, graceful shutdown    │
│  - Reports track-advance & disconnect events back to     │
│    endpoints/runtime_event.js                            │
└──────────────────────────────────────────────────────────┘
```

## 4. Key Architectural Bottlenecks in Legacy Code

1. **Long-polling single consumer**: Clears pending updates on startup; cannot horizontally scale update handling.
2. **Process-local state**: `antiflood` counters, `afk` timers, `tag_sessions`, `unfilterall` confirmations, and `lock` mutex stripes are lost on restart and not replica-safe.
3. **Coupled control & voice plane**: Any update handler panic or slow image render shares the same Tokio runtime as voice streaming.
4. **Heavy binary cold-start & RAM**: 24.7k LoC Rust + FFmpeg + font assets bundled into one container even for simple `/settings`, `/lang`, `/warn`, or callback queries.
5. **Best-effort MongoDB writes**: `Database::persist()` spawns fire-and-forget writes for several settings, creating cache/DB divergence risk.

## 5. Test Evidence

Ported control plane (`tgcloud/`), measured in this sandbox:

| Check | Command | Result |
| --- | --- | --- |
| Unit/integration suite | `npm test` | **274/274 pass** on real in-memory `node:sqlite` |
| Reply coverage | `node scripts/audit_replies.mjs` | **510/510 dispatches answered, 0 silent, 0 errors** |
| Command surface | `tests/command_parity.test.mjs` | 328 aliases → 255 canonical, `UNHANDLED_COMMANDS === []` |
| Callback surface | `tests/callback_ui.test.mjs` | every emitted `callback_data` is dispatched |
| Localized templates | `tests/command_parity.test.mjs` | no rendered reply leaves an unfilled `{n}` |
| Render primitives | `tests/rich_render.test.mjs` | `fmt_secs`, `xeno_bar`, `pbtn*`, `promote_mode`, `truncate_html`, `tr`/`trf`/`t` |
| Edits & Guardian | `tests/edits_guardian.test.mjs` | gban/gmute edit deletion, Guardian edit timer + permits, `/antiedit` exemptions, `/raid` rights pre-flight, Guardian authorization |
| Antiflood & locks | `tests/antiflood.test.mjs` | `antiflood_v2` bounds, all six actions, timer + consecutive windows, legacy `flood_limit` migration, 17 lock types, message-kind classification |
| Media tools | `tests/media_tools.test.mjs` | reply scope, protected-content refusal, 8 MiB limits, validated pack links, `runtime.media_upload` job payloads |
| Sudo vars | `tests/sudo_vars.test.mjs` | name validation, secret-name rejection, upper-cased round trip, `/set_var` → operator config |
| Job contract | `tests/job_contract.test.mjs` | every emitted `runtime.*` type is documented, every static payload key is documented, envelope + authority rules pinned |
| Media cards | `tests/media_cards.test.mjs` | `sudo_vars` → env → default config precedence, `file_id` reuse through `media_cache`, `START_VIDEO_URL=off`, 400/404 text fallback, `/ping` measured probe and caption edit |
| Help grid | `tests/serverless.test.mjs`, `tests/callback_ui.test.mjs` | 25 categories, 4 cols × 6 rows, 2 pages, exact nav callbacks |

Upstream baseline (recorded earlier, this sandbox):

- **Python operator/contract tests:** `python3 -m unittest discover -s scripts -p 'test_*.py'`
  → **165 tests run in 4.314s — OK (skipped=4)**
- **Rust toolchain (`cargo`):** not installed here, so `cargo test` remains unverified locally.
- **Live Telegram / MongoDB / Voice:** never verified from this sandbox.

## Media worker contract

An isolate has no bot token for `getFile` downloads, no image codec and no
multipart upload path, so every byte-level operation leaves as a signed job. The
commands still validate, refuse and answer entirely in-isolate:

| Job type | `kind` | Emitted by | Worker responsibility |
| --- | --- | --- | --- |
| `runtime.media_upload` | `set_chat_photo` | `/setgpic` | download the replied photo, POST multipart `setChatPhoto` |
| `runtime.media_upload` | `delete_chat_photo` | `/delgpic` | `deleteChatPhoto` |
| `runtime.media_upload` | `sticker_png` | `/getsticker` | WebP → PNG inside 512px / 8 MiB limits, send as document |
| `runtime.media_upload` | `animation_extract` | `/getvideo` | download the MP4 animation and re-send it untouched |
| `runtime.quote` | — | `/q`, `/qt`, `/quotly` | Quotly render and upload |

`/getsticker` and `/getvideo` already refuse video/animated stickers, non-MP4
animations, oversized media and protected/cross-chat replies with the upstream
literals, so the worker only ever receives a request that would have succeeded
upstream.

The full queue contract — envelope columns, every `runtime.*` type, the two
authority rules for chat ids and the retry/failure policy — lives in
[`JOB_CONTRACT.md`](JOB_CONTRACT.md). `tests/job_contract.test.mjs` keeps it
honest in both directions: a new job type or a new payload key fails the suite
until the contract is updated.
