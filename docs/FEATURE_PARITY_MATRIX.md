# Chisa — Feature Parity Matrix

Every feature from `Beasgohan-code/Multi-MusicBot` (`b12a894`) mapped to its current status and Telegram Serverless target module.

Status Legend: **Working** | **Partially working** | **Broken** | **Missing** | **Unverified**

| Domain | Feature | Legacy Source | Legacy Status | Serverless Target |
| --- | --- | --- | --- | --- |
| Core Bot | `/start` welcome, video/image, 4-row Dev-free keyboard | `src/core/bot/mod.rs` | Working | `tgcloud/handlers/message.js` + `lib/ui.js` |
| Core Bot | `/help` 22-category 4-column grid | `src/core/bot/mod.rs`, `src/utils/inline.rs` | Working | `tgcloud/handlers/callback_query.js` + `lib/ui.js` |
| Core Bot | `/ping` status card | `src/plugins/tools/mod.rs` | Working | `tgcloud/handlers/message.js` |
| Core Bot | `/lang` 50 languages + English fallback | `src/utils/i18n.rs`, `strings/` | Partially working (17 expanded, 33 starter) | `tgcloud/lib/i18n.js` + `schema.js` |
| Music | `/play`, `/vplay`, `/cplay`, `/playforce`, `/stream` | `src/plugins/play/mod.rs` | Working (unverified live) | `tgcloud/handlers/message.js` + `lib/music_jobs.js` |
| Music | Queue management (`queue`, `skip`, `prev`, `pause`, `resume`, `stop`, `seek`, `loop`, `shuffle`) | `src/core/music/mod.rs`, `src/plugins/admins/mod.rs` | Working (unverified live) | `tgcloud/lib/queue.js` + `tasks/runtime_dispatch.js` |
| Music | Autoplay & rich Up Next preview | `src/core/music/mod.rs`, `src/utils/rich_panels.rs` | Working (unverified live) | `tgcloud/endpoints/runtime_event.js` + `lib/ui.js` |
| Music | User playlists | `src/core/database/mod.rs` (`playlist`) | Working | `tgcloud/schema.js` (`playlists`) |
| Music | Voice chat join/leave & PCM/WebRTC streaming | `src/core/voice/mod.rs`, `src/core/userbot/mod.rs` | Unverified live | Persistent Rust Music Runtime |
| Platforms | YouTube, Spotify, Apple, SoundCloud, JioSaavn, Resso, Radio, Telegram | `src/platforms/*.rs` | Partially working | Runtime / Edge metadata resolvers |
| Moderation | `/warn`, `/unwarn`, `/ban`, `/kick`, `/mute` (timed) | `src/plugins/manage/mod.rs` | Working | `tgcloud/handlers/message.js` + `schema.js` |
| Moderation | `/purge`, `/del` (bounded batches, max 1000) | `src/utils/purge.rs` | Working (unverified live) | `tgcloud/handlers/message.js` |
| Moderation | `/lock`, `/unlock`, `/locks` | `src/utils/chat_locks.rs` | Working | `tgcloud/schema.js` (`chat_locks`) |
| Moderation | `/flood`, `/setflood`, `/setfloodtimer`, `/floodmode`, `/clearflood` | `src/utils/antiflood.rs` | Working | `tgcloud/schema.js` (`antiflood_state`) |
| Moderation | `/raid on\|off` join-request shield | `src/plugins/manage/mod.rs` | Working | `tgcloud/handlers/chat_join_request.js` |
| Guardian | `/setdelay`, `/editdelay`, `/mediadelay`, `/guard`, `/permit`, `/unpermit`, `/permitlist` | `src/plugins/guardian.rs` | Working (unverified live) | `tgcloud/tasks/guardian_sweep.js` + `schema.js` |
| Filters & Notes | `/filter`, `/unfilter`, `/unfilterall`, `/note`, `/notes` | `src/utils/saved_filters.rs` | Partially working (markup syntax missing) | `tgcloud/schema.js` (`filters`, `notes`) |
| Greetings | `/welcome`, `/goodbye`, `/cleangoodbye`, `/botperms` | `src/plugins/manage/mod.rs` | Partially working (media/markup missing) | `tgcloud/handlers/chat_member.js` |
| AFK | `/afk`, `.afk`, `/brb`, `brb`, `off` with 3m cleanup | `src/utils/afk.rs` | Working (in-memory only) | `tgcloud/schema.js` (`afk_state`) + scheduled task |
| Tagging | `/all`, `/tagall`, `@all`, `/tagstatus`, `/canceltag` | `src/utils/tag_sessions.rs` | Working (in-memory only) | `tgcloud/schema.js` (`tag_sessions`) + task |
| Global Actions | `/gmute`, `/ungmute`, `/gban`, `/ungban`, `/gmuted`, `/gbanned`, `/globalstatus` | `src/plugins/global_actions.rs` | Working (unverified live) | `tgcloud/schema.js` (`global_policies`, `global_ledger`) |
| Assistant Panel | `/assistants`, `/assistant`, `/assistantcheck`, `/assistanthelp` | `src/plugins/assistant_controls.rs` | Working (unverified live) | `tgcloud/endpoints/runtime_event.js` + `handlers/message.js` |
| Stickers | `/stickers`, `/stickerid`, `/stickerinfo`, `/getsticker`, `/getvideo` | `src/plugins/stickers.rs` | Working | `tgcloud/handlers/message.js` |
| Stickers | `/kang`, `/unkang`, `/getvidsticker`, `/mmf` | N/A | Missing | Future phase |
| Quotly | `/q`, `/qt`, `/quotly` | `src/plugins/quotes.rs` | Working (requires FFmpeg/fonts) | Persistent Media Worker |
| Updates | `/update`, `/up`, `/gitpull` (release check only) | `src/plugins/sudo/mod.rs` | Working (read-only) | `tgcloud/handlers/message.js` (GitHub API fetch) |
| Activity Feed | `LOGGER_ID` `#New_Start`, `#New_User`, `#New_Group`, song/playback cards | `src/utils/activity_logger.rs` | Working | `tgcloud/lib/logger.js` |
| Health/Metrics | `/`, `/health`, `/live`, `/ping`, `/metrics` | `src/web/mod.rs` | Working | `tgcloud/endpoints/health.js` |
