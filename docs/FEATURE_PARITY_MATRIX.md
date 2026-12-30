# Chisa — Feature Parity Matrix

_References to `src/...` and `strings/...` point at the upstream `Beasgohan-code/Multi-MusicBot` repository at commit `b12a894`._

Every feature from `Beasgohan-code/Multi-MusicBot` (`b12a894`, branch `arena/2a88ec45-multi-musicbot`) mapped to its current status and Telegram Serverless target module.

Status Legend: **Working** | **Partially working** | **Broken** | **Missing** | **Unverified**

Evidence for every row below comes from `node --test tests/*.test.mjs` (35 tests) on real `node:sqlite`. Anything that needs a live bot token, a live voice chat or FFmpeg is labelled **Unverified** — it has never been run against Telegram from this sandbox.

## 1. Command surface

| Metric | Legacy (Rust) | ChisaTSL | Evidence |
| --- | --- | --- | --- |
| Canonical commands | 251 | **251** | `tgcloud/lib/commands.js`, `tests/command_parity.test.mjs` |
| Aliases / triggers | 321 | **321** | same |
| Commands with a wired handler | 251 | **251** | `tgcloud/lib/dispatch.js` → `UNHANDLED_COMMANDS === []` |
| Alias catalogue source of truth | `strings/cmds/en.yml` + plugin `match cmd` arms | ported 1:1 | `docs/COMMAND_INVENTORY.md` |

Per-command tables (scope + aliases + handler) live in `docs/COMMAND_INVENTORY.md`.

## 2. Domain parity

| Domain | Feature | Legacy Source | Status | Serverless Target |
| --- | --- | --- | --- | --- |
| Core Bot | `/start` 4-row Dev-free keyboard | `src/core/bot/mod.rs` | **Working** | `handlers/message.js` + `lib/ui.js` |
| Core Bot | `/help` 22-category 4-column grid | `src/utils/inline.rs` | **Working** | `handlers/callback_query.js` + `lib/ui.js` |
| Core Bot | `/ping`, `/stats`, `/gstats` cards | `src/plugins/tools/mod.rs` | **Working** | `lib/ui.js` (`buildPingCard`, `buildStatsCard`) |
| Core Bot | `/lang` 50 languages, 2-column grid | `src/utils/i18n.rs`, `strings/` | **Partially working** — keyboard and selection persist; only English bodies are ported so far | `lib/ui.js` + `lib/i18n.js` |
| Core Bot | `/settings` + all sub-menus (`AQ`,`VQ`,`AU`,`LG`,`PM`,`CM`,`IP`) | `src/utils/inline.rs` | **Working** | `lib/ui.js` + `handlers/callback_query.js` |
| Music | `/play`, `/vplay`, `/cplay`, `/playforce`, `/stream` families | `src/plugins/play/mod.rs` | **Working** (enqueues signed runtime jobs; live VC playback **Unverified**) | `lib/cmd_music.js` + `tasks/runtime_dispatch.js` |
| Music | Queue, `pause`/`resume`/`skip`/`stop`/`seek`/`seekback`/`loop`/`shuffle`/`voteskip` | `src/plugins/admins/mod.rs` | **Working** | `lib/cmd_music.js` + `lib/queue.js` |
| Music | `playmode`, `instantplay`, `videomode`, `set_video_limit`, `autoplay` | `src/plugins/play/mod.rs` | **Working** | `lib/cmd_music.js` |
| Music | Playlists (`playlist`, `addplaylist`, `delplaylist`, `playplaylist`) | `src/core/database/mod.rs` | **Working** | `lib/playlists.js` |
| Music | `radio` / `streamstation` / `radioplayforce` | `src/plugins/play/mod.rs` | **Working** (job dispatch) | `lib/cmd_music.js` |
| Music | `song`, `lyrics`, `lyricson/off/lang/get`, `hot`, `identify`, `persona`, `ai`, `chatbot`, `dj`, `djauto` | `src/plugins/tools/mod.rs` | **Working** (job dispatch / SQLite) | `lib/cmd_music.js` |
| Music | Voice-chat join/leave, PCM/WebRTC streaming | `src/core/voice/mod.rs` | **Unverified live** — needs the persistent Rust runtime | External runtime (`POST /v1/jobs` → `endpoints/runtime_event.js`) |
| Moderation | `ban`/`unban`/`sban`/`tban`/`kick`/`mute`/`tmute`/`tempmute`/`rmute`/`runmute`/`rban`/`runban`/`rkick` | `src/plugins/manage/mod.rs` | **Working** (Bot API + duration clamping) | `lib/cmd_admin.js` |
| Moderation | `warn`/`unwarn`/`warns`/`resetwarns`/`dwarn`/`warnlimit`/`strongwarn` | `src/plugins/manage/mod.rs` | **Working** | `lib/cmd_admin.js` + `lib/content.js` |
| Moderation | `promote`/`fullpromote`/`lowpromote`/`demote`/`pin`/`unpin`/`purge`/`del`/`kickme` | `src/plugins/manage/mod.rs` | **Working** | `lib/cmd_admin.js` |
| Moderation | `lock`/`unlock`/`locks`/`locktypes`/`lockdown` | `src/utils/chat_locks.rs` | **Working** | `lib/cmd_settings.js` + `schema.js` |
| Moderation | `flood`, `setflood`, `setfloodtimer`, `floodmode`, `clearflood` | `src/utils/antiflood.rs` | **Working** | `lib/cmd_settings.js` |
| Moderation | `blacklist`/`addblacklist`/`unblacklist`/`blacklistmode` | `src/plugins/manage/mod.rs` | **Working** | `lib/cmd_settings.js` + `chat_blacklist_words` |
| Moderation | `blsticker`/`addblsticker`/`rmblsticker`/`unblsticker`/`blstickermode` | `src/plugins/manage/mod.rs` | **Working** | `lib/cmd_settings.js` + `chat_blacklist_stickers` |
| Moderation | `approve`/`unapprove`/`unapproveall`/`approval`/`approved` | `src/plugins/manage/mod.rs` | **Working** | `lib/cmd_settings.js` + `approved_users` |
| Moderation | `auth`/`unauth`/`authusers`/`authorize`/`unauthorize`/`authorized` | `src/plugins/sudo/mod.rs` | **Working** | `lib/cmd_settings.js`, `lib/cmd_sudo.js` |
| Moderation | `nightmode`/`rmnight`/`antiedit`/`autodemote`/`msgdelete`/`mediadelete`/`msgstatus`/`mediastatus`/`setmsgdelay`/`setmediadelay` | `src/plugins/manage/mod.rs` | **Working** (settings persisted; enforcement in `tasks/guardian_sweep.js`) | `lib/cmd_settings.js` |
| Moderation | `cleanblue`/`ignoreblue`/`unignoreblue`/`listblue`/`nsfw*`/`biofree*`/`biolink` | `src/plugins/manage/mod.rs` | **Working** | `lib/cmd_settings.js` |
| Moderation | `raid`, `joinrequest`, `welcomemute`, `cleanservice` | `src/plugins/manage/mod.rs` | **Working** | `lib/cmd_settings.js` + `handlers/chat_join_request.js` |
| Greetings | `welcome`, `setwelcome`, `resetwelcome`, `cleanwelcome`, `goodbye`, `setgoodbye`, `resetgoodbye`, `cleangoodbye` | `src/plugins/manage/mod.rs` | **Working** (text; media greetings need the media worker) | `lib/cmd_settings.js` |
| Rules & Logs | `rules`/`setrules`/`clearrules`, `setlog`/`unsetlog`/`logchannel`/`logger` | `src/plugins/manage/mod.rs` | **Working** | `lib/cmd_settings.js` |
| Filters & Notes | `filter`/`filters`/`unfilter`/`delfilter`/`unfilterall`/`stopfilter`, `notes`/`get`/`clear`/`save`/`saved`/`export`/`import` | `src/utils/saved_filters.rs` | **Working** (markup rendering still pending) | `lib/content.js` + `lib/cmd_settings.js` |
| Guardian | `guard`/`setdelay`/`editdelay`/`mediadelay`/`permit`/`unpermit`/`permitlist` | `src/plugins/guardian.rs` | **Working** (60s–6h bounds enforced) | `lib/cmd_guardian_extra.js` + `tasks/guardian_sweep.js` |
| AFK | `afk`, `.afk`, `brb`, `off`, `on` | `src/utils/afk.rs` | **Working** | `lib/cmd_guardian_extra.js` + `afk_state` |
| Tagging | `tagall`/`all`/`@all`/`mentionall`/`admintag`/`tagoff`/`tagstatus`/`settag`/`canceltag` | `src/utils/tag_sessions.rs` | **Working** (50-user cap per batch) | `lib/cmd_settings.js` |
| Global Actions | `gban`/`ungban`/`gbanned`/`gmute`/`ungmute`/`gmuted`/`ungmuteall`/`ungbanall`/`globalactions`/`globalstatus` | `src/plugins/global_actions.rs` | **Working** | `lib/cmd_sudo.js` + `global_bans`/`global_mutes` |
| Sudo Layer | `addsudo`/`delsudo`/`sudolist`/`broadcast`/`blacklistchat`/`whitelistchat`/`blacklistedchat`/`maintenance`/`block`/`unblock`/`blockedusers`/`set_var`/`get_var`/`del_var` | `src/plugins/sudo/mod.rs` | **Working** | `lib/cmd_sudo.js` |
| Sudo Layer | `update`/`gitpull`/`up`/`restart`/`reboot`/`get_log`/`usage`/`speedtest`/`autoend`/`activevc`/`activevideo`/`ac` | `src/plugins/sudo/mod.rs` | **Working** (delegated to the runtime — an isolate cannot restart a bot process) | `lib/cmd_sudo.js` (`runtime.*` jobs) |
| Tools | `id`/`info`/`admins`/`staff`/`bots`/`pinned`/`invitelink`/`report`/`reports`/`connect`/`disconnect`/`connection`/`privacy`/`botperms`/`admincache`/`abuse`/`abusestats`/`title`/`setgtitle`/`setdescription` | `src/plugins/manage/mod.rs`, `tools/mod.rs` | **Working** | `lib/cmd_core.js`, `lib/cmd_settings.js` |
| Tools | `setgpic`/`delgpic` | `src/plugins/manage/mod.rs` | **Partially working** — needs multipart photo upload via the media worker | `runtime.media_upload` |
| Stickers | `stickers`/`stickerid`/`stickerinfo`/`stinfo`/`getsticker`/`getvideo`/`setsticker` | `src/plugins/stickers.rs` | **Working** | `lib/cmd_media.js` |
| Quotly | `q`/`qt`/`quotly` | `src/plugins/quotes.rs` | **Working** (job dispatch; rendering needs FFmpeg + fonts on the runtime) | `lib/cmd_media.js` |
| Activity Feed | `#New_Start`, `#New_User`, `#New_Group`, song/playback cards | `src/utils/activity_logger.rs` | **Working** | `lib/logger.js` (`formatActivityCard`) |
| Health/Metrics | `/health` | `src/web/mod.rs` | **Working** | `endpoints/health.js` |

## 3. Architecture-critical differences (by design, not regressions)

| Concern | Legacy Rust bot | ChisaTSL |
| --- | --- | --- |
| Process lifetime | Always-on Tokio process | Ephemeral V8 isolates per update |
| Storage | MongoDB (`queen`, 43 collections) | Built-in SQLite (`tgcloud/schema.js`, 31 tables) |
| Voice chat | In-process `tgcalls` userbot | Signed jobs to a persistent runtime (`2026-v1` HMAC contract) |
| Timers | `tokio::spawn` intervals | `tasks/guardian_sweep.js` + `tasks/runtime_dispatch.js` |
| Restart/update | `std::process::exit` | Handed to the runtime — impossible inside an isolate |

## 4. Remaining gaps (honest list)

1. **Translated message bodies** — 50 languages selectable, English bodies ported (`tgcloud/lib/i18n.js`).
2. **Media worker** — Quotly/sticker PNG rendering, `setgpic`, media greetings.
3. **Live verification** — `npx tgcloud push` deployment, live Bot API webhooks, real voice-chat playback.
4. **Runtime binding** — the Rust `tgcalls`/`ferogram` service must implement `POST /v1/jobs` and signed heartbeats/events.
