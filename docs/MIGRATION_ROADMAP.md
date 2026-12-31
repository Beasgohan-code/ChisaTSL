# ChisaTSL — Migration Roadmap (Serverless-First Hybrid)

_References to `src/...` and `strings/...` point at the upstream `Beasgohan-code/Multi-MusicBot` repository at commit `b12a894`._

## Phase 0 — Complete Repository Audit ✅
- Audited `Beasgohan-code/Multi-MusicBot` branch `arena/2a88ec45-multi-musicbot` (`b12a894`).
- Recorded baseline test suite: `165 tests run — OK (skipped=4)`.
- Produced the 8 audit documents in `docs/`.

## Phase 1 — Telegram Serverless Control Plane & Vertical Slice ✅
- Normalized SQLite schema (`tgcloud/schema.js`) — **38 tables**.
- Single authoritative playback & queue engine (`tgcloud/lib/playback.js`) with monotonic fencing tokens.
- Signed HMAC-SHA256 contract (`2026-12-v1`, `±60s` replay protection) in `tgcloud/lib/runtime_client.js` & `runtime_dispatch_client.js`.
- Atomic job claiming, least-loaded worker selection, bounded backoff retries, and `dead_letter` (`tgcloud/tasks/runtime_dispatch.js`).
- Duplicate event protection & auto-advance Now Playing UI (`tgcloud/endpoints/runtime_event.js`).

## Phase 2 — Exact UI, Callbacks & Full Command Surface ✅
- **253 canonical commands / 323 aliases**, regenerated from `strings/cmds/en.yml` plus every
  `match cmd` arm in the ten upstream plugin modules — see `docs/COMMAND_INVENTORY.md`.
- Every command has a handler and a permission scope (`public` / `admin` / `sudo`) in
  `tgcloud/lib/dispatch.js`; `UNHANDLED_COMMANDS` is empty.
- Handler modules: `cmd_admin`, `cmd_settings`, `cmd_sudo`, `cmd_core`, `cmd_music`,
  `cmd_media`, `cmd_guardian_extra`, plus the enforcement loop in `lib/enforcement.js`.
- All `src/utils/inline.rs` + `src/utils/rich_panels.rs` keyboards replicated with exact
  callback IDs (`tgcloud/lib/panels.js`, re-exported by `tgcloud/lib/ui.js`); every emitted
  callback is dispatched (`tests/callback_ui.test.mjs`).
- Now Playing caption = `now_playing_state_body`, player keyboard = `main_rows`,
  controls menu = `menu_pages_rows`, settings panel + sub-menus = `setting_markup`,
  `audio_quality_markup`, `video_quality_markup`, `auth_users_markup`,
  `playmode_users_markup`, `cleanmode_settings_markup`, `instantplay_markup`,
  `languages_keyboard`.
- Help system = `paginate_help_keyboard` + `format_music_helper`: 25 categories,
  4 columns × 6 rows/page, `help_helper`/`help_module`/`help_prev`/`help_next`.
- All 50 `strings/langs/*.yml` catalogues ported to `tgcloud/data/strings/` with
  upstream `usable_translation` placeholder checks; premium emoji registry (150 IDs
  + Fiona packs), `rich_md`, `truncate_html`, `ui_cards`, activity cards ported 1:1.
- Every command answers: `tgcloud/lib/replies.js` plus denial replies; verified by
  `node scripts/audit_replies.mjs` (**502/502 dispatches answered, 0 silent**).
- Live group behaviour wired: locks delete (all 17 `chat_locks::LOCK_TYPES`), blacklisted
  words/sticker packs delete or punish, anti-abuse/NSFW/bio-link guards fire, antiflood v2
  (`antiflood_v2`: consecutive + timer window, `ban|mute|kick|delete|tban|tmute`, `/clearflood`
  cleanup) and the legacy `flood_limit` window both punish with the upstream notice, delayed
  auto-delete schedules jobs, saved filters auto-reply, AFK notices fire, `/raid on` declines
  join requests, welcome/goodbye greetings render `{mention}`, `{chat}`, `{count}` with
  clean-welcome deletion.
- Automated tests: **164 tests** (`npm test`) on real in-memory `node:sqlite`.

## Phase 3 — Remaining External / Production Work
| Item | Why it is not done here | Owner action |
| --- | --- | --- |
| Media worker execution (`/q`, `/qt`, `setgpic`, sticker PNG, MP4 extraction) | Every decision, caption, limit and refusal is in the isolate and tested; the byte work (FFmpeg + fonts, multipart `setChatPhoto`) needs a long-lived host, and arrives as `runtime.media_upload` jobs with kinds `set_chat_photo`, `delete_chat_photo`, `sticker_png`, `animation_extract` | Implement those four job kinds in the Rust runtime |
| `npx tgcloud push` | Requires the Serverless CLI access token from @BotFather | Enable Serverless, then `npx tgcloud login && npx tgcloud push` |
| Live voice-chat playback | Needs the persistent Rust `tgcalls`/`ferogram` runtime answering `POST /v1/jobs` and posting signed events | Deploy runtime, then verify in a real group VC |
| Rate limiting for `/play`, `/gcast`, `/tagall` | Bounded batches exist; per-user token buckets do not | Implement before public launch |
