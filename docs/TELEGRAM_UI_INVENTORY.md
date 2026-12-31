# Chisa — Telegram UI, Callback & Reply Inventory

_References to `src/...`, `strings/...`, `src/utils/inline.rs` and `src/utils/rich_panels.rs`
point at the upstream `Beasgohan-code/Multi-MusicBot` repository at commit `b12a894` —
not at this repo. Everything below is implemented in `tgcloud/` and covered by
`npm test`._

Last verified: 277 tests green (`npm test`), `node scripts/audit_replies.mjs` →
**510/510 dispatches answered, 0 silent, 0 errors**.

## 1. String catalogue (all 50 locales)

- `tgcloud/data/strings/*.js` — one generated module per upstream
  `strings/langs/<code>.yml` (50 codes, 1095 keys for English). `index.js` imports
  English eagerly and exposes lazy loaders for the other 49 locales.
- `tgcloud/lib/i18n.js` ports `I18n::get` exactly:
  requested locale → English → the raw key. A translation is only used when it
  declares the **same `{0}`/`{1}` placeholder set** as English
  (`usable_translation`), so a partially translated pack can never break a
  template.
- Helpers: `tr()` raw, `trf()` raw + `format_lang` substitution, `tm()` Markdown-aware,
  `t()` backwards-compatible Markdown-aware variant.
- Language is stored per chat (`chat_settings` key `lang`, falling back to
  `chats.lang`) and preloaded before rendering (`preloadLanguage`).

## 2. Markdown / emoji / caption pipeline

| Upstream | Port |
| --- | --- |
| `utils/premium_emoji.rs` (150 IDs + Fiona packs) | `tgcloud/lib/premium_emoji.js` |
| `utils/rich_msg.rs` (`rich_md`, `truncate_html`, `format_lang`, `pbtn*`) | `tgcloud/lib/rich_msg.js`, `pbtn` in `panels.js` |
| `utils/ui_cards.rs` (`status_card`, `expandable_status_card`, `blockquote_html`, `afk_card`) | `tgcloud/lib/ui_cards.js` |
| `utils/activity_logger.rs` (`event_card`, `song_queue_card`, `identity_card`, `startup_card`, `stopped_card`) | `tgcloud/lib/logger.js` |
| `utils/rich_panels.rs` + `utils/inline.rs` | `tgcloud/lib/panels.js` |

- `PREMIUM_EMOJIS=true` (default) promotes known glyphs to `<tg-emoji emoji-id="…">`;
  `false` strips the wrappers (`normalizeEmojiHtmlMode`) — no other formatting changes.
- Promotion consumes a trailing variation selector (`▶️` → one `<tg-emoji>`, never a
  stray `\uFE0F` after the tag), leaves `<tg-emoji>`/`<code>`/`<pre>` contents verbatim,
  and preserves unknown skin-tone/ZWJ sequences as plain text instead of splitting them.
- `truncate_html` runs `normalize → promote → blockquote_html → token-truncate`, so even
  short captions are blockquote-wrapped and closers/ellipsis are budgeted inside the
  limit; entities and astral characters are never split. `tests/rich_render.test.mjs`
  pins `fmt_secs`, `xeno_bar`, `pbtn*`, compaction, title linking, promotion, and
  truncation, plus `tr`/`trf`/`t` locale fallback.
- Every button icon uses `emoji_id(key)` (Fiona ID first, then the configured ID),
  which is what upstream `pbtn` sends.

## 3. Public `/start`

- **Group** caption: `start_7` (`ɪ'ᴍ ᴀʟɪᴠᴇ & ʀᴇᴀᴅʏ!` + `ᴜᴘᴛɪᴍᴇ : {0}`) — the group
  panel is the uptime card, not the private welcome card.
- **Private** caption: `welcome_headline` in bold, then `start_1` with `{0}` = bot
  mention and the first `<blockquote>` upgraded to `<blockquote expandable>`.
- `?start=help` deep link opens `help_1` + the help grid directly.
- Every caption goes through `rich_md` → premium promotion → `truncate_html`.
- Private keyboard — `inline::private_panel`, **4 rows**:
  1. `Add Me` (`t.me/<bot>?startgroup=true`)
  2. `Updates` | `Support`
  3. `Language` → callback **`LG`**
  4. `Commands` → callback **`settings_back_helper`** (help grid, `close: false`)
- Group keyboard — `inline::start_pannel`: `[Add Me, Settings(settings_helper)]`
  plus `[Updates, Support]` when the URLs are configured.

## 4. `/help`

- Group: `help_2` caption + `inline::private_help_panel` deep link
  (`https://t.me/<bot>?start=help`).
- Private: `help_1` caption + `paginate_help_keyboard(0, close=true)`.
- Grid — **25 categories**, **4 columns × 6 rows per page**: 9 music helpers
  (`Auth, Admin, Active, Play, G-cast, Bot, P-List, B-list, Dev`) then 16 management
  modules (`Admins, AFK, Bans, Blacklists, Group Tools, Locks, Muting, Notes &
  Filters, Purge, Security, Warns, Welcome, Guardian, Stickers, Quotly, Global
  Actions`). Page 0 = 24 cells + nav, page 1 = 1 cell + nav (2 pages).
- Labels: `short_help_label` → `help_cat_<short>` (`notes & filters→notes`,
  `group tools→tools`, `blacklists→blist`, `security→secure`, `muting→mute`),
  small-caps fallback. Icons: `help_emoji_key` (see `HELP_EMOJI_KEYS`).
- Captions go out through `lib/media.js` (`send_start_media` / `send_help_media`):
  the configured `START_VIDEO_URL` MP4 when it is not `off`, else the independent
  `START_IMG_URL` / `HELP_IMG_URL` image, else the same caption as text with the
  same keyboard. The Bot API accepts an HTTP URL in `photo`/`video`, so the first
  send hands over the URL and every later send reuses the returned `file_id`,
  cached in `media_cache` (upstream keeps the same map in process memory). A
  `400`/`404` rejection clears the cached id and falls back to text. `/stats`
  uses `STATS_IMG_URL` the same way.
- Nav: `ᴘʀᴇᴠ` (`help_prev_btn`, `help_prev(<page>,<close>)`), Close
  (`close`) **or** Back (`settingsback_helper`) depending on `close`, `ɴᴇxᴛ`
  (`help_next_btn`, `help_next(<page>,<close>)`).
- Category bodies: `help_helper(<Key>,<page>,<close>)` /
  `help_module(<lower>,<page>,<close>)` re-render the message text with
  `format_music_helper` / `help_mgmt_*` bodies.

### `/ping` probe

`/ping` is a real measurement, not a placeholder: it sends the `ping_check_title`
caption on `PING_IMG_URL`, times the acknowledged delivery, then edits **that**
card into `ping_status_panel` (`editMessageCaption` for the photo, `editMessageText`
for the text fallback) with the Support keyboard. If the edit fails the panel is
sent as a separate text result, exactly like `tools/mod.rs`. `ctx.pingMs` is gone —
the reported `latency_ms` is the measured round trip.

## 5. Now Playing panel

Caption = `rich_panels::now_playing_state_body`:

```
{notes} <b>Chisa</b> · <i>{started_streaming|stream_paused}</i>

{🎵} <b>{title link ≤72 chars}</b>

<blockquote>{🕒} <b>ᴅᴜʀᴀᴛɪᴏɴ :</b> <code>{LIVE|MM:SS|Unknown}</code> · <i>{source}</i>
{👤} <b>ʀᴇǫᴜᴇsᴛᴇᴅ ʙʏ :</b> {requester}</blockquote>

<blockquote>{up_next | autoplay hint | queue empty · /play}</blockquote>
```

Keyboard = `rich_panels::main_rows`, **6 rows**, labels from `panel_btn_*` /
`CLOSE_BUTTON`:

| Row | Buttons (`callback_data`) |
| --- | --- |
| 1 | `00:00 ◉————————— 03:20` → `GetTimer` |
| 2 | `ᴘᴀᴜsᴇ`/`ʀᴇsᴜᴍᴇ` → `ADMIN Pp\|<chat>\|m`, `sᴋɪᴘ` → `ADMIN Skip\|<chat>\|m` |
| 3 | `ʀᴇᴘʟᴀʏ` → `ADMIN Replay\|<chat>\|m`, `sᴛᴏᴘ` (danger) → `ADMIN Stop\|<chat>\|m` |
| 4 | `ᴘʟᴀʏʟɪsᴛ` → `add_playlist <vidid>`, `ᴀᴜᴛᴏ : ᴏɴ/ᴏғғ` → `AutoplayToggle\|<chat>` |
| 5 | `ᴍᴇɴᴜ` → `PanelMarkup <vidid>\|<chat>`, `sᴜɢɢᴇsᴛ` → `GetSuggestions\|<chat>` |
| 6 | `ǫᴜᴇᴜᴇ` → `GetQueued g\|<vidid>`, `ᴄʟᴏsᴇ` → `close` |

The `ᴘʟᴀʏʟɪsᴛ` button answers `admin_playlist_added` / `admin_playlist_already`
(`admins/mod.rs:619`), storing into the same flat per-user list as `/addplaylist`.

`/playlist` sends `playlist_title` (`QUEUE_LIST` + count) followed by up to 30
`<b>N.</b> title <code>[vidid]</code>` rows, `playlist_more` for the remainder and
`playlist_delete_hint`; an empty list sends `playlist_empty`. Its keyboard is upstream
`playlist_keyboard` (`play/mod.rs:1014`): `ᴘʟᴀʏ ᴀᴜᴅɪᴏ` → `plplay a`, `ᴘʟᴀʏ ᴠɪᴅᴇᴏ` → `plplay v`,
`CLOSE_BUTTON` → `close`. `plplay a` / `plplay v` answer
`playlist_loading_alert` and enqueue `runtime.play_playlist` for the caller's list.

Controls menu = `rich_panels::menu_pages_rows`, 3 pages, nav row
`ᴘʀᴇᴠ` → `Pages Back|<page>|<vidid>|<chat>`, `ʙᴀᴄᴋ` (HOME icon) →
`MainMarkup <vidid>|<chat>`, `ɴᴇxᴛ` → `Pages Forw|<page>|<vidid>|<chat>`:

- page 0: `Pp`, `Skip`, `Stop` / `GetQueued g|…`, `ADMIN Loop|<chat>|<page>`
- page 1: `Mute` (danger), `Unmute` (success) / `Shuffle`, `VSkip|<chat>`
- page 2: `-10s` (`ADMIN 1`), `+10s` (`ADMIN 2`) / `-30s` (`ADMIN 3`), `+30s` (`ADMIN 4`)

All `ADMIN` actions enqueue a persistent-runtime job (`runtime.toggle_pause`,
`runtime.skip`, `runtime.stop`, `runtime.replay`, `runtime.seek`, …) — the isolate
never claims audible playback.

Every `ADMIN` callback carries the panel it was pressed on as a third field
(`m` = the six-row player, `0`/`1`/`2` = the controls-menu page), so the isolate
can re-render **that** keyboard in place after acting: the ⏯ label, the mute
state and the seek row always describe the state the press just produced,
instead of going stale until the next `Pages`/`PanelMarkup` press. The refresh
is keyboard-only (the caption belongs to the runtime), best-effort (an edit
failure never fails the action) and skipped when the press ended playback, since
there is then no panel to describe. Callbacks sent before the page field existed
(`ADMIN Pp|<chat>`) still work — they just leave their keyboard untouched.

## 6. Settings panel (`settings_helper` / `/settings`)

Caption `setting_1` (`{0}` chat title, `{1}` chat id, `**bold**` → HTML).
Keyboard `inline::setting_markup` — 5 rows:

```
[AQ Audio Quality, VQ Video Quality]
[AU Auth User's,   LG ʟᴀɴɢᴜᴀɢᴇ]
[PM Play Mode,     CM Clean Mode]
[IP Instant Play]
[close]
```

Sub-menus (each `editMessageReplyMarkup`, Back → `settingsback_helper`, Close → `close`):

- `AQ` → `LOW`, `MEDIUM`, `HIGH`, `STUDIO` (`audio_quality_set` toast)
- `VQ` → `SD_360p`, `SD_480p`, `HD_720p`, `FHD_1080p`, `QHD_2K`, `UHD_4K` (`video_quality_set`)
- `AU` → `AUTH` toggle (Admins/Everyone), `AUTHLIST` → `auth_users_count` alert
- `PM` → `SEARCHANSWER`, `MODECHANGE`, `AUTHANSWER`, `CHANNELMODECHANGE`,
  `PLAYTYPEANSWER`, `PLAYTYPECHANGE`
- `CM` → `CMANSWER`, `CLEANMODE`, `COMMANDANSWER`, `COMMANDELMODE`
- `IP` → `INSTANTPLAYANSWER`, `INSTANTPLAYCHANGE`
- Info alerts use `setting_3`, `setting_4`, `setting_11`, `setting_14`,
  `cleanmode_help`, `instantplay_help`.
- Group taps need admin rights: otherwise `settings_admin_only` alert.

## 7. Language panel

- `LG` edits the message text to `lang_1` and shows `inline::languages_keyboard`:
  2 columns of the 50 native names (`name` key of each pack), current locale
  styled success, then `[ʙᴀᴄᴋ, ᴄʟᴏsᴇ]`.
- `languages:<code>` → validate (`lang_invalid`), no-op when unchanged (`lang_same`),
  save failure (`lang_save_failed`), success alert `lang_2` **in the new locale**
  and a re-render.

## 8. Queue / stats / autoplay panels

- `GetQueued <cplay>|<vidid>` renders `queued_tracks_title` (`{0}` icon, `{1}` count),
  one line per track (`▶️` for the current one, `•` for the rest, `[duration]` —
  requester), `ʀᴇᴍᴏᴠᴇ #n` danger buttons for tracks 2–6 (`remove_btn`, callback
  `qdel <idx>|<cplay>`), then `queue_back_markup`.
- `/queue` command reply uses `queue_2` when empty, otherwise the same
  `queued_tracks_title` listing.
- `queue_markup`: `Queued list` → `GetQueued <cplay>|<vidid>`, `close`.
- `queue_back_markup`: `ʙᴀᴄᴋ` → `queue_back_timer <cplay>`, `close`.
- `get_stats_markup`: `Global Top 10 Stats` (`TOPMARKUPGET`), `GetStatsNow
  Tracks|Global`, `Chats|Global`, `Users|Global`, `Here|Global`, then Back
  (`GlobalStats`) + Close.
- `stats_buttons`: `Overall Stats` (`TopOverall`) + `Bot Stats`
  (`bot_stats_sudo`, sudo only) and Close; `back_stats_buttons`: Back + Close.
- `autoplay_markup`: `autoplay_turn_off`/`autoplay_turn_on` →
  `AutoplayToggle|<chat>`, then Close.

## 9. `/ping`

`ping_check_title` probe (`📶 ᴘɪɴɢ ᴄʜᴇᴄᴋ`) is edited into `ping_status_panel` with
`{0}` `WIFI_PING`, `{1}` `BOLT_FAST`, `{2}` measured latency (ms), `{3}`
`CLOCK_DURATION`, `{4}` uptime, `{5}` `DATABASE`, `{6}` RAM %, `{7}` `CPU_SERVER`,
`{8}` CPU %, `{9}` `FOLDER`, `{10}` disk %, `{11}` `TIMER`, plus
`support_group_markup` (`sᴜᴘᴘᴏʀᴛ` URL button). Latency measures delivery of the
probe message, never callback latency.

## 10. `/logger` and `/setlog`

- `/setlog <channel_id>` parses an integer id, verifies reachability with
  `getChat` (`manage_log_channel_unreachable` on failure), persists
  `log_channel`, and posts `manage_modlog_set_announce` into that chat.
- `/unsetlog` → `manage_log_channel_unset`; `/logchannel` → `manage_log_channel`
  or `manage_no_log_channel`.
- `/logger on|off` renders `sudo_toggle_set` + `sudo_logger_note`.
- `/logger on|off` is a **global** toggle stored at `chat_settings[chat_id = 0]`,
  exactly like `setting_bool(0, "logger")`. With no argument it answers only
  `sudo_usage_toggle` (there is no status readout upstream). Enabling emits the
  `Activity Center` card to the configured **LOGGER_ID** (`ctx.logChatId`) and
  skips it when the command chat *is* that channel (`activity_logger::should_emit`).
- `/setlog <chat_id>` verifies reachability (`getChat`), persists `log_channel`,
  and announces `manage_modlog_set_announce` in the new channel.

## 11. Member events: greetings, welcome-mute, join requests

`handlers/chat_member.js` ports `handle_chat_member` (`src/core/bot/mod.rs:1426`)
and `handle_my_chat_member` (`:1560`); `handlers/chat_join_request.js` ports
`handle_chat_join_request` (`:1578`).

- **`chat_member` only greets humans.** Bots return early (`reason: 'bot_member'`)
  and non-group chats return early; `my_chat_member` owns bot add/remove and emits
  `#Bot_Added` / `#Bot_Removed` (`GroupMembership`) plus served-chat registration.
- **Placeholders** match `format_member_template`: `{first}`, `{last}`,
  `{fullname}`, `{username}`, `{mention}`, `{id}`, `{chatname}`, `{chatid}`,
  `{count}`, `{botuser}` — every value HTML-escaped, `{mention}` kept as a live
  `tg://user?id=` link, `{count}` fetched from `getChatMemberCount` only when the
  template uses it. `welcome_default` / `goodbye_default` (`this_group` for an
  untitled chat) are the fallbacks; output is `truncate_html(text, 4096)`, which
  also applies the upstream `<blockquote>` wrapper. `fill_named` is a single
  left-to-right scan (`utils/saved_filters.rs:44`): a substituted value is never
  re-scanned, so a member whose first name is `{chatid}` cannot inject a slot,
  and an unknown `{name}` or unterminated `{` is copied through untouched.
- **Settings keys** are the upstream ones: `welcome_on`, `welcome_text`,
  `cleanwelcome`, `welcomemute`, `goodbye_on`, `goodbye_text`, `cleangoodbye`,
  `raid`, `joinrequest`, with `last_welcome_msg` / `last_goodbye_msg` tracking the
  previous greeting so clean mode can delete it.
- **Welcome-mute** restricts first (`can_send_messages: false`), appends
  `verify_tap` and sends a `verify_btn` (`I am human — Verify`) button with
  callback `verify:<uid>`; the same branch also accepts `mgmt:wverify:<uid>`.
- **Verify callback** only answers the muted user (`verify_not_for_you` for anyone
  else), restores the chat's default permissions (or `standard_member_perms`),
  clears the keyboard and toasts `verify_done` / `verify_unmute_failed`.
- **Join requests**: `/raid on` declines owner/sudo/approved-exempt users first;
  `/joinrequest on` posts `joinreq_new` + optional `joinreq_bio` with
  `joinreq_approve_btn` / `joinreq_dismiss_btn` → `joinreq:approve:<uid>` /
  `joinreq:dismiss:<uid>` (aliases `mgmt:jr:ok:` / `mgmt:jr:no:`). Only
  moderators may press them (`joinreq_admin_only`); on success the card is edited
  to `joinreq_by` with `joinreq_approved` / `joinreq_dismissed` and the keyboard
  dropped, then `done_word` is toasted.
- **Global gates** run before any callback work: a gbanned presser gets
  `cb_gbanned`, and `maintenance=1` in chat `0` answers `cb_maintenance` (both
  alerts), exactly like the upstream preamble.

## 12. Edited messages and Guardian

`handlers/edited_message.js` ports `handle_edited_message` (`src/core/bot/mod.rs:1375`):

- groups/supergroups only; bot senders are ignored;
- a globally **banned or muted** sender's edit is deleted (reason `gban`/`gmute`),
  mirroring `global_actions::enforce_message`;
- the Guardian **edit timer** then schedules a `kind: 'edit'` job; repeat edits never
  extend the first deadline and `/permit` users are excluded (`guardian::active`);
- `/antiedit on` deletes the edit unless the sender is the bot owner/sudo, approved in
  the chat, the chat itself, or an admin (`getChatMember` creator/administrator).
- Media-only messages (no text/caption) now also run the enforcement loop, so photo
  locks, blacklisted stickers and the Guardian **media** timer fire on them too.

### Enforcement order, lock types and antiflood

`lib/enforcement.js` ports `enforce_message` stage for stage: exempt senders (sudo,
anonymous admin, approved, chat admin) → lockdown/nightmode → lock types → blacklisted
sticker pack → blacklisted words → anti-abuse counter → NSFW keywords → bio-link
(`getChat` bio cached for 600s) → antiflood v2 → legacy `flood_limit` → delayed
auto-delete (`mediadelay`/`msgdelay`, clamped 5–3600s). Saved filters, the Guardian
media timer and AFK notices then run for **every** member — exempt or not — exactly
where upstream returns `false`.

Locks use the 17 `chat_locks::LOCK_TYPES` (`all,msg,media,sticker,gif,game,inline,url,
photo,video,audio,voice,document,forward,bot,command,emoji`); the Python-only
`text,poll,contact,location` rows still match when stored. `/lock` cannot set them, and
the JS-only `edit` type is gone (it never existed upstream).

Antiflood (`lib/antiflood.js`, config key `antiflood_v2`) keeps consecutive and
timer-window counters in SQLite (`flood_state`, `flood_windows`, `flood_events`) so a
fresh isolate cannot reset them. Replies are the upstream literals: `/flood` status
card (`Consecutive / Timer / Action / Clear tracked flood messages`), `🌊 Usage:
/setflood &lt;2–100/off/no&gt;; …`, `🌊 Antiflood settings saved to MongoDB. Use /flood
to inspect.`, `⚠️ Antiflood settings were not confirmed saved. …`, and the confirmed
notice `🌊 Antiflood action confirmed: <b>{action}</b> for {mention}.` The legacy
`flood_limit` window is only migrated when an admin saves a config.

`lib/cmd_guardian_extra.js` forwards `guardian.rs::on_message`:

- `/guard on|off` (a duration is a *usage error*; `/setdelay` arms both timers,
  `/editdelay` edits only + media off, `/mediadelay` media only + edit off);
- `/permit`, `/unpermit` (reply, no extra args, 100-user cap), `/permitlist`;
- every reply is the upstream English `🛡️ <b>Guardian</b>` card — Guardian has no
  catalogued strings — and the saved card reports `Edit delay: {}s · Media delay: {}s`;
- authorization is group-only + **owner or admin with BOTH Ban users and Add admins
  rights**; anonymous channel senders are refused. Guardian commands therefore carry
  their own `guardian` scope so the generic admin gate never answers for them.

`/raid` (`src/plugins/manage/mod.rs:1571`) answers a status card with usage, refuses
to enable unless the bot holds **Invite users** (proved via `getChatMember` when the
runtime supplies `botId`), and only then persists `raid`. `/joinrequest` stays a plain
`manage_toggle_set`. Both are admin-scoped.

## 13. Saved filters and confirmation cards

`lib/content.js` ports `src/utils/saved_filters.rs`:

- **Message-copy filters.** `/filter <keyword>` with a *reply* (and no explicit text)
  stores `\u001eCHISA_FILTER_COPY_V1:{chat,message,keyboard}` instead of text. Capture
  refuses cross-chat sources ("Save source must be in the target group…"), protected
  content, non-inline keyboards and any button without an `https://`/`http://`/`tg://`
  URL — callback/payment/login buttons are never replayed. Matching the trigger sends
  `copyMessage(from_chat_id, message_id, reply_to_message_id, reply_markup)`, so media,
  entities and custom emoji survive; a scope mismatch fails closed.
- **Legacy text filters** are sent as plain text (`parse_mode` omitted), so stored HTML
  is never reinterpreted — exactly the upstream `html=false` path.
- **`/unfilterall`** no longer deletes blindly: it snapshots the chat's filters into
  `filter_clear_requests`, replies `Delete up to <b>N</b> filters from the selected
  group? Only this snapshot is eligible. Confirmation expires in 2 minutes.` with
  `filterclear:<token>` (danger, `Delete saved filters`) and `filtercancel:<token>`
  (primary, `Cancel`) buttons. The token is single-use, requester-bound, chat-bound,
  bound to the sent card message and expires after 120s; confirmation re-checks
  moderator rights, deletes only rows whose `keyword`+`content` still match the
  snapshot and answers `Deleted N matching filters. New or changed filter contents
  were retained.` / `Cancelled. No filters deleted.` / `Deletion not fully confirmed…`.
- Errors answer the upstream literals (`Only URL buttons can be saved…`,
  `Expired or not your confirmation.`, `Current group moderator permission required.`).

## 14. Command replies

`tgcloud/lib/replies.js` renders an answer for **every** command result:

- commands are recognised with any of the upstream prefixes (`/`, `.`, `!`, `%`,
  `,`, `@`, `#`); `@all`/`@admins` stay the tag-all and report triggers, and the
  `.` prefix keeps its side-effect-free allowlist;
- permission refusals answer with `sudo_only`, `admin_only`, `disabled_command`,
  `maintenance_mode`;
- usage errors answer with `manage_usage` / per-command `manage_usage_*`;
- the sudo toggle family (`/logger`, `/autoend`) reads `sudo_toggle_status` +
  `sudo_usage_toggle`, sets `sudo_toggle_set` with `sudo_logger_note` /
  `sudo_autoend_note`, and answers bare on/off commands (`/welcome`, `/antiflood`,
  …) with `manage_usage_toggle` (`/{cmd} <on|off>`);
- `/videomode` and `/set_video_limit` are owner-or-sudo only (gated before the
  handler like upstream `play::handle_video_limit_command`) and answer
  `videomode_usage`, `videomode_status` (`Video mode is <b>ENABLED|DISABLED</b>`),
  `videomode_enabled` / `videomode_disabled`, `video_limit_usage`,
  `video_limit_status` (`video_limit_off` / `video_limit_minutes`),
  `video_limit_set` and `video_limit_disabled`; both settings live at `chat_id 0`
  so they apply to every group, exactly like upstream;
- the play family (`/play`, `/playforce`, `/vplay`, `/cvplay`, `/cplay*`, `/stream*`)
  runs `play::handle_play`'s gates before queueing a `runtime.play` job: a force
  play without playback control answers `force_play_admin_only`, `playtype_everyone
  = 0` limits members to playback control (`play_admins_only`), and a video
  variant answers `videomode_disabled_play` when the global (`chat_id 0`) or
  per-chat `videomode` switch is off. `cvplay`/`cvplayforce` are recognised as
  video (`media_mode: 'video'`), not audio;
- the sudo var family answers `sudo_usage_var`, `sudo_secret_var`, `sudo_var_value`,
  `sudo_var_not_set`, `sudo_var_set`, `sudo_var_deleted` and `sudo_var_was_not_set`
  with the `CHECK_CIRCLE` prefix upstream uses;
- families map onto their upstream keys (`manage_banned`, `manage_muted`,
  `manage_kicked`, `manage_warned`, `manage_locked`, `manage_toggle_set`,
  `manage_mode_set`, `manage_purged`, `manage_warns_header`, `queue_2`,
  `queued_tracks_title`, `play_1`, `lyrics_2`, …);
- handlers that already send (e.g. `ping`, `stats`, `/settings`, moderation `say()`)
  are left untouched — the renderer only fires when a handler stayed silent.

### `/usage` and `/logs`

`/usage` answers `🖥️ sudo_usage_stats`: CPU/RAM from `node:os` (load average per
CPU, used memory), disk from `statfs` when the runtime exposes it, the uptime
label, the active call count from `playback_sessions` and the assistant count
from `assistant_assignments` / `runtime_registry`.

`/logs`, `/log`, `/get_log`, `/logs` render `utils::logbuf::recent(n)` — `n` from
the argument, clamped to the 100-line buffer — through
`✅ sudo_bot_logs` (`to_small_caps("bot logs")`, line count, escaped `<pre>`
body). An empty buffer answers `sudo_log_empty`, exactly like upstream. The
buffer is per isolate instance (`logLine()`), so it starts empty after a cold
start.

### Assistant controls (`/assistant`, `/assistants`, `/assistantcheck`, `/assistanthelp`)

`assistant_controls.rs` ported as `lib/assistant_controls.js`: owner-only (the sudo
list is the owner set here), read-only, English-only, with upstream's exact copy —
`/assistanthelp` prints the guide verbatim, `/assistants [page]` pages the observed
slots 8 at a time (private chat only, `Configured: N · local healthy flags: M`,
`#N health · Call counter · sticky groups`, next/previous hints),
`/assistant INDEX` shows one slot with `MTProto compiled: false` and the next step,
and `/assistantcheck [INDEX]` inspects this group's active call or sticky
assignment.

Because an isolate has no MTProto client, health is always
`🔴 no connected client` and the fresh-membership stage is skipped with upstream's
explanation. Slots are the assistant indices the control plane has observed
(`assistant_assignments`); nothing is ever mutated. Non-owners get
`🚫 Assistant controls are for configured bot owners only.`

### Speedtest (`/speedtest`, `/spt`)

`tools/mod.rs:952`: sudo-only. `speedtest_running` is sent first, then 10 MB are
downloaded from `https://speed.cloudflare.com/__down?bytes=10000000` (60 s
timeout) and the panel reports `ᴅᴏᴡɴʟᴏᴀᴅ` Mbps, transferred MB and seconds,
TTFB, then CPU/RAM/Disk/uptime inside `speedtest_panel`. A failed or empty
download keeps the same panel with `speedtest_failed`.

### Chat reboot (`/reboot`)

`admins/mod.rs:436` — a **chat-level** reboot for moderators, never a process
restart. It clears the chat's queue and its linked channel's
(`chat_settings.linked_channel`), sets the session back to `idle`, enqueues
`runtime.stop` for each target and answers `✅ admin_rebooted` with the moderator's
name. Non-moderators get `admin_playback_only` (the command is public in the
routing table precisely so this wording — not the generic `admin_only` — is what
they see).

### Active calls (`/activevc`, `/activevideo`, `/ac`)

`admins/mod.rs:460` keeps live calls in the voice manager; the control plane
derives them from `playback_sessions` (only `playing`/`paused`/`buffering`), the
queue head's `media_mode` and the chat's `assistant_assignments` row. `activevc`
lists voice calls, while `activevideo`, `activevd` and `ac` are the video family.
The card is `🛡️ admin_active_voice_title|admin_active_video_title` with
`admin_no_active_chats` when empty, otherwise `(N)` plus up to 50
`admin_active_chat_line` rows (`• <code>chat</code> — title (assistant #N,
Playing[, video])`) and `admin_more_chats` for the remainder.

### Release check (`/update`, `/gitpull`, `/up`)

`sudo::do_gitpull` is a **check**, never an install or a restart. `GITHUB_REPO`
resolves through `sudo_vars` → env → the upstream default
(`https://github.com/Beasgohan-code/Multi-MusicBot`) and is normalised by
`githubReleaseRepo` (bare `owner/repo` only, no credentials, ports, queries or
fragments). `GET https://api.github.com/repos/<repo>/releases/latest` is called
with a 15 s timeout, `redirect: 'error'`, `Accept: application/vnd.github+json`
and the `Chisa-ReleaseCheck/1.0` user agent.

A release answers `ℹ️ sudo_release_status` (name, tag, published date, a tag link
built with `githubReleasePage`, current build) plus a `Repository:` footer, and
every failure keeps upstream's wording — invalid repo, checker unavailable,
lookup failed/timed out, no published release, rate limit vs. 403 vs. other
refusals, invalid release response, missing/invalid tag, invalid link metadata.
None of them restart anything.

### Broadcast family

`/broadcast` and `/gcast` share `sudo::do_broadcast`. Flags may appear anywhere as
whole tokens — `-pin`, `-pinloud`, `-user`, `-assistant`, `-nobot` — and the text
is taken from the argument (newlines preserved when no flag is given) or from the
replied message's text/caption. No text answers `sudo_broadcast_usage`.

Targets are the first 500 served chats (`chats`) or, with `-user`, the first 500
served users (`users`, id > 0, sorted and deduped); a truncated list appends
`sudo_broadcast_chats_cap` / `sudo_broadcast_users_cap`. `-pin` pins each sent
message with `disable_notification` unless `-pinloud` was given, and `-pin`
without a chat broadcast adds `sudo_broadcast_pin_note`. The final summary is
`✅ sudo_broadcast_done` with `sudo_broadcast_chats` (+ `sudo_broadcast_pinned`)
and/or `sudo_broadcast_users` lines.

`-assistant`/`-nobot` need an MTProto assistant, which the isolate does not have —
the same situation as upstream's non-`mtproto` build — so the command answers
`sudo_assistant_broadcast_unavailable` and sends nothing.

### Playback controls (`/pause`, `/resume`, `/skip`, `/stop`, `/shuffle`, `/loop`, `/seek`, `/seekback`, `/vcmute`, `/vcunmute`, `/voteskip`)

`admins/mod.rs:101-360`. Every text control moves real state before the
`runtime.*` job is queued, so the answer is never just a toast:

- `/pause` → `admin_1` and `/resume` → `admin_3` flip
  `playback_sessions.status` (`paused`/`playing`); the repeat press answers
  `admin_2`/`admin_4` without changing anything.
- `/vcmute` → `admin_5` writes `volume = 0`, `/vcunmute` → `admin_7` restores
  `volume = 100` (repeat press: `admin_6`/`admin_8`). `/mute <user>` stays the
  moderation command — this pair is the stream mute.
- `/stop` → `admin_9` clears `queues` and resets the session (`status = idle`,
  `current_track_json = NULL`, `position_sec = 0`).
- `/skip [n]` deletes up to `n` head rows and answers with the successor's
  now-playing card; a queue that runs out lands on `admin_11`
  (`… No more music in queue`) and idles the session. While `loop_mode` is not
  `Off` the command refuses with `admin_12`.
- `/shuffle` keeps the playing head, re-numbers the tail (`position` 0…n-1) and
  answers `admin_23` with the new count (`admin_21` when there is nothing to
  shuffle).
- `/loop [enable|disable|1-10]` writes `chat_settings.loop_mode` (`Queue`,
  `Off`, `Single(n)`) and renders `admin_loop_mode` (`Off` degrades to
  `admin_27`).
- `/seek <secs>` / `/seekback <secs>` move `position_sec` inside
  `[0, duration]` and answer `admin_seeked` with the resulting `mm:ss`;
  `/seek` with no number is `admin_28`, and an idle session is `admin_30`.
- `/voteskip` records the caller in the per-track vote key
  `voteskip:<track_id>` against `chat_settings.vote_skip_limit` (default 3,
  `config/mod.rs:346`): below quorum it answers `admin_voteskip_recorded` with
  `v/n`, at quorum it clears the votes and advances (successor card, or
  `admin_voteskip_passed_ended` when the queue is empty).

### Player extras (`GetTimer`, `AutoplayToggle`, `GetSuggestions`, `play_<vidid>`)

- `GetTimer` toasts `⏱ mm:ss / duration_label` straight from the session, or
  `admin_nothing_playing` when nothing is loaded.
- `AutoplayToggle|<chat>` ignores the embedded chat id, requires playback
  control (`admin_only` alert), flips `chat_settings.autoplay` and toasts
  `autoplay_enabled_alert`/`autoplay_disabled_alert`; the now-playing panel is
  refreshed, or the `/autoplay` card is rewritten with `autoplay_panel` +
  `autoplay_markup` when no track is loaded.
- `GetSuggestions|<chat>` obeys `playtype_everyone` (otherwise
  `play_admins_only_alert`), toasts `suggestions_fetching`, and the runtime
  resolves the list.
- `play_<vidid>` — the suggestion button — repeats the playtype gate, toasts
  `suggestion_queuing`, and queues `https://www.youtube.com/watch?v=<id>`
  (or the URL given) as a `runtime.play` job carrying the requester.

### Queue panel (`GetQueued <g|c>|<vidid>`, `qdel <idx>|<g|c>`)

`tools/mod.rs:1823-1900`. `GetQueued` renders `queued_tracks_title` with up to
15 tracks (`▶️` for the head, `•` for the rest, title + `[mm:ss]` + requester),
`ʀᴇᴍᴏᴠᴇ #n` danger buttons for tracks 2–6 (`qdel n|g|c`) and the
`queue_back_markup` row (`queue_back_timer <cplay>` + `close`). The `c`
variant reads the channel saved by `/channelplay` (`chat_settings.linked_channel`).
An empty queue answers `queue_2` as an alert.

`qdel` needs playback control (`admin_only` alert otherwise), never removes
index 0 (the playing track) — that path answers `track_not_found` — and on a
real removal toasts `removed_track {title}` and re-renders the same queue card
with the remaining tracks and the back row.

### Control-menu paging (`PanelMarkup`, `MainMarkup`, `Pages Back|…`, `Pages Forw|…`)

`PanelMarkup <vidid>|<chat>` opens the three-page control menu at page 0 and
`MainMarkup <vidid>|<chat>` returns to the transport view. `Pages Forw|c|vidid|chat`
lands on `(c + 1) % 3` and `Pages Back|c|vidid|chat` on `(c + 2) % 3`, and the
keyboard's own nav row is re-stamped with the new page (`ᴘʀᴇᴠ` / `ʙᴀᴄᴋ` →
`MainMarkup` / `ɴᴇxᴛ`). All three ignore the chat id carried in the callback
data — the panel's chat is authoritative (`admins/mod.rs:573-615`).

### Now-playing panel transport (`ADMIN <action>|<chat_id>|<page>`)

The panel's transport row is `admins/mod.rs:677`. The embedded chat id is
ignored — the panel's own chat is authoritative — and the caller must have
playback control (admin, `auth_user:<id>`, `group_auth` chat, owner/sudo or a
private chat), otherwise the alert is `admin_playback_only_alert`.

Each button toasts the upstream string, moves the same state the text command
does, and then posts the matching `runtime.*` job: `Pp`
(`admin_paused_by`/`admin_resumed_by` with the caller's name, flipping
`playback_sessions.status`), `Pause`/`Resume` (`admin_paused`/`admin_resumed`),
`Replay` (`admin_replaying` with `position_sec = 0`, or
`admin_nothing_to_replay` when no track is loaded), `Skip` (`admin_skipped`,
deleting the head row and rewinding to `00:00`; an empty tail clears the queue,
idles the session and swaps the job for `runtime.stop`), `Stop`
(`admin_stopped`, clearing `queues` and the session track), `Mute` / `Unmute`
(`admin_muted`/`admin_unmuted`, volume 0/100), `Shuffle` (`admin_shuffled {n}`,
keeping the head and renumbering the tail), `Loop` (`admin_loop_alert`, cycling
`Off → Queue → Single(1) → Off` through `chat_settings.loop_mode`), and the four
seek buttons (`admin_seek_back_10`, `admin_seek_fwd_10`, `admin_seek_back_30`,
`admin_seek_fwd_30` with the clamped, stored `mm:ss`). An unknown action answers
`unknown_callback` and posts nothing.

`VSkip|<chat>` is not a bare job: it records one vote per presser in
`chat_settings[voteskip:<track_id>]` against `chat_settings.vote_skip_limit`
(default 3, `config/mod.rs:346`). Below quorum the toast is
`admin_voteskip_count` (`Vote-skip: n/required`); at quorum it answers
`admin_voteskip_passed`, burns the tally, deletes the head row and sends the
successor's now-playing card plus a `runtime.skip` job — or, when the queue runs
out, idles the session with a `runtime.stop` job and no card. With nothing
playing it alerts `admin_nothing_playing`. The embedded chat id is ignored.

### Stats navigation (`/stats` card, `GlobalStats`, `TopOverall`, `GetStatsNow <view>`)

`GlobalStats` edits the caption to `📊 ʙᴏᴛ sᴛᴀᴛɪsᴛɪᴄs` + `bot_statistics_title` +
`rich_md(gstats_11)` with the bot's `@username` filled in, and attaches
`stats_buttons` (the sudo-only host button included for owners).

`TopOverall`, `TOPMARKUPGET` and `GETSTATS` all render `overall_stats_panel`:
served chats/users (`chats`, `users`), active voice chats (`playback_sessions`
in `playing`/`paused`), queued chats (distinct `queues.chat_id`), assistants
`0/{configured} healthy`, play-stat rows (`queues`), and the uptime label —
with the `TOPMARKUPGET` keyboard.

`GetStatsNow <view>` renders `stats_view_title` with a per-view body and the
back keyboard: `Tracks` = top ten `hot_line` entries from the recorded
current tracks (or `stats_tracks_no_data`), `Chats` = `stats_chats_body`,
`Users` = `stats_users_body`, `Here` = `stats_here_body` (chat id, current
track with duration, queue length, VC active, autoplay, playtype), and any
other view = `stats_unknown_view` with the name HTML-escaped.

### Synced-lyrics panel (`/lyrics`, `/lyricsstatus`, `/lyricsget`, `/lyricson`, `/lyricsoff`, `/lyricslang`)

A bare `/lyrics`, `/lyricsstatus` or `/lyricsget` sends `lyrics_status_panel`
(`🎵 sʏɴᴄᴇᴅ ʟʏʀɪᴄs`, `sᴛᴀᴛᴜs` = `ENABLED`/`DISABLED` from `vc_lyrics`,
`ʟᴀɴɢᴜᴀɢᴇ` from `vc_lyrics_lang`, default `auto`) with the
`lyrics_status_keyboard`: `lyrics|on` / `lyrics|off` (labels flip between
`ᴏɴ`/`ᴛᴜʀɴ ᴏɴ` and `ᴏғғ`/`ᴛᴜʀɴ ᴏғғ`) plus a `close` button. A query
(`/lyrics <song>`) is handed to the persistent runtime as a `runtime.lyrics`
job and acknowledged with `lyrics_2`.

`/lyricson`, `/lyricsenable`, `/lyricsoff` and `/lyricsdisable` require
playback control (owner/sudo, chat admin or an `auth_user:<id>` entry) and
answer `lyrics_admin_only` otherwise; a success is `lyrics_toggled` with
`enabled_word`/`disabled_word`. They write `vc_lyrics` as `true`/`false`.

`/lyricslang` and `/lyricslanguage` with no argument send `lyrics_lang_panel`
plus the three-button keyboard (`lyricslang|auto`, `lyricslang|hindi`,
`lyricslang|english`, `close`); `auto|hindi|english|hi|en` is saved to
`vc_lyrics_lang` (`hi`/`en` normalise) and answers `lyrics_lang_set`, a bad
value answers `lyrics_lang_usage`, and non-controllers get
`lyrics_lang_admin_only`.

The callbacks are shifted: in a group the caller must be an admin or an
`auth_user:<id>`, otherwise the alert is `admin_only`; then the setting is
written, the panel is re-rendered with `editMessageText` and the toast is
`saved_ok`.

### `/sh <command>` (owner/sudo)

`sudo/mod.rs:784`. Without an argument the answer is `sudo_usage_sh`. A
Telegram Serverless isolate cannot spawn a subprocess, so a real command is
refused with the upstream error template (`<code>Error: …</code>`) naming the
reason — no shell, no timeout path, nothing executed.

### Global actions (`/gban`, `/gmute`, `/gbanned`, `/globalstatus`, bulk clear)

`global_actions.rs`. One policy row per user (`global_bans` / `global_mutes`,
`reason` ≤ 240 characters folded to one line), and the answers are the upstream
`gban_*` templates:

- `/gban <id|reply> [reason]` refuses a self-target (`gban_1`), the bot itself
  (`gban_2`), protected owners/sudoers (`sudo_cannot_gban_owner`) and a
  duplicate (`gban_4`); a real ban answers `gban_6` with the served-group count.
- `/ungban <id>` answers `gban_7` when nothing is stored and `gban_9` otherwise.
- `/gbanned` renders `sudo_title_gbanned_users` + the id list, or `gban_10`.
- `/gmute`, `/ungmute`, `/gmuted` mirror the same guards over
  `manage_toggle_set`.
- `/globalstatus <id>` prints that user's policy, reason and actor;
  `/globalstatus` alone and `/globalactions` print the two counters.
- `/ungbanall` / `/ungmuteall` are **two-step**: the first call stores a random
  token in `chat_settings[bulk_confirm:<kind>]` bound to the chat and operator
  for 120 s, the second call with that token clears the table and burns it. A
  wrong, reused, expired or other-chat token only issues a fresh token.

Enforcement follows `global_actions::enforce_message`: a banned or muted
sender's group message is deleted before any other enforcement stage
(`enforced_delete`, `kind` = `ban`/`mute`), owners and sudoers are never
touched, and a banned user who presses a command in private gets `cb_gbanned`.

### Audit log (`/errors`, `err_*`) — ported from `Element-Network/File-Sharing-Bot-Serverless`

`lib/error_log.js` keeps a staff-readable history of runtime failures in
`error_logs` (`source`, `message`, `stack`, `actor_id`, `actor_name`, `chat_id`,
`target`, `extra`, `created_at`). Everything is **saved before** anything is
alerted, so a dead channel never loses the evidence, and every string is run
through `redactSecrets` (`token=…`, `api_key=…`, `"key":"…"` in JSON,
`Bearer …`, `123456:AA…` bot tokens, `scheme://user:pass@host`) and clipped
(500 / 1500 / 500 characters) before it is stored.

- `handlers/message.js` and `handlers/callback_query.js` export a wrapper around
  their implementation: an unexpected throw is captured
  (`captureError` → row + `🚨 Runtime Error Alert` card) and answered with
  `{ ok: false, action: 'error' }` (callbacks additionally alert
  `⚠️ Something went wrong — it is saved in /errors.`), so one bad update cannot
  kill the isolate.
- `/errors [page]` (aliases `err`, `errorlogs`) is sudo/owner only and reuses the
  same cards: `🚨 Error Logs` with five `#id` blocks per page, `Total/Page`,
  `#id` → detail (`🐞 Error #id`), `Newer`/`Older` paging, `Refresh`,
  `Clear All` → `err_ask` confirmation, and `Close`.
  `/errors <n>` is clamped; `/errors channel [chat_id]` points the alert channel
  at a chat and confirms with `✅ Error alerts now go to …`.
- Callbacks: `err_list:<page>`, `err_view:<id>:<page>`, `err_del:<id>:<page>`,
  `err_ask`, `err_clear`, `err_solve:<id>` (the alert's `Solved` button deletes
  the row and stamps the message), `err_done`. Every card is re-rendered in
  place (`editMessageText`), and a non-staff press only gets the `sudo_only`
  alert — nothing is rendered.
- The channel is `ERROR_LOG_CHANNEL` (`sudo_vars` → `process.env`) with
  `chat_settings[chat_id = 0, key = 'error_log_channel']` as the fallback; the
  chat that just failed is skipped, and a refused send is ignored after the row
  is written.
- The cards are English, like the source bot (its `/errors` is English-only);
  the rest of the catalogue stays localised.

### Effective configuration (`/env`) — the read-only half of File-Sharing-Bot-Serverless' `/env`

The source bot's `/env` dumps its whole config module, secrets included; that is
the one part of it that must not be ported line for line. `/env` (`envs`, sudo
only) instead prints the **allowlist** from `lib/config.js`
(`ENV_SNAPSHOT_KEYS`: the ten media/config knobs plus `ERROR_LOG_CHANNEL` and
`OWNER_ID`) with the value that actually wins and where it came from:

```
🧩 Effective configuration
chat = /set_var · env = deploy environment · default = upstream
• START_IMG_URL · chat · https://cdn.example/start.jpg
• START_VIDEO_URL · default · https://files.catbox.moe/m4i9nv.mp4
• ERROR_LOG_CHANNEL · unset
…
Secrets are never listed: names containing TOKEN/KEY/SECRET/SESSION are refused
by /get_var too. Change a value with /set_var KEY value; values clip at 96
characters.
```

- Resolution order is the same one `configValue` uses everywhere
  (`sudo_vars` → `process.env` → `CONFIG_DEFAULTS`), so the card can never
  disagree with the bot's behaviour.
- Nothing outside the allowlist is printed, so a platform variable such as
  `SUPABASE_SERVICE_KEY` or `RUNTIME_SHARED_SECRET` can never be echoed;
  secret-looking names are filtered from the card a second time before rendering.
- Values are HTML-escaped and clipped at 96 characters; a key with no value
  prints `<i>unset</i>` rather than an invented default.
- Read-only by construction: there is no `/env set`, because `/set_var` already
  exists and validates names.

### Owner tier (`OWNER_ID`)

`sudo/mod.rs:26` keeps nine commands owner-only (`OWNER_ONLY`): `addsudo`,
`delsudo`, `sh`, `restart`, `broadcast`/`gcast`, and `gitpull`/`up`/`update`.
The canonical set is `OWNER_ONLY_COMMANDS` in `lib/commands.js` —
`addsudo`, `delsudo`, `sh`, `restart`, `broadcast`, `update` (the other three are
aliases).

`OWNER_ID` (`config/mod.rs:241`, comma/space separated ids) resolves through
`sudo_vars` → `process.env` (`lib/config.js::ownerIds`, parsed by
`parseIdList`). A configured owner needs no `sudo_users` row — ownership
implies sudo. A sudoer who is *not* an owner, running one of those commands,
gets `owner_only` (`🚫 This command is for the owner only.`) and no handler run;
every other sudo command stays reachable for them.

When `OWNER_ID` is unset the tier is inert and the sudo list is the owner set,
so an existing single-operator deployment does not lock itself out.

### Sudo chat and user lists

`sudo::format_id_list` renders every list as `✅ <b>{toSmallCaps(title)}</b>`
with the id count, one `• <code>id</code>` line per sorted, deduped id, the first
100 only and `sudo_more` for the remainder; an empty table answers the matching
`sudo_no_*` string instead.

- `/blacklistchat <chat_id>` / `/whitelistchat <chat_id>` require the id
  (`sudo_usage_chat_id` otherwise) and answer `sudo_blacklisted_chat` (plus
  `sudo_bot_left_chat` after a real `leaveChat`) / `sudo_whitelisted_chat`.
- `/blacklistedchat`, `/authorized`, `/blockedusers` list
  `sudo_title_blacklisted_chats` / `sudo_title_authorized_chats` /
  `sudo_title_blocked_users`.
- `/authorize` / `/unauthorize` default to the current chat and answer
  `sudo_chat_authorized` / `sudo_chat_unauthorized`; `/block` and `/unblock`
  answer `sudo_blocked` / `sudo_unblocked`, with `sudo_usage_user_id` when no
  target resolves.

### `/disable`, `/enable`, `/disabled`

Moderator-only (`disable_admin_only`). The command name is validated
(`disable_usage`), the bookkeeping commands are refused (`disable_locked`), and
the reply is `disable_done` / `enable_done` or `disable_already`. `/disabled`
lists the chat's disabled commands as `disabled_list` (`disabled_none` when
empty). `/disabled` was missing from `lib/commands.js` and is now recognised
(upstream only declares these three as handlers, not in `strings/cmds/en.yml`).

### `/blacklistmode`, `/blstickermode`

`manage::handle_mode` — no argument prints `manage_mode_status` with the command
name, current mode and `delete | mute | kick | ban`; a listed value saves and
answers `manage_mode_set`; anything else answers `manage_usage_mode` inside
`manage_usage`.

### `/botperms`, `/channelplay`, `/identify`, `/dj`, `/djauto`

`/botperms` prints `<b>Current bot membership and permissions</b>` with a
`<pre>` JSON snapshot of the bot's member record, or
`Bot permissions could not be fetched.` `/channelplay` follows
`play::handle_channelplay`: `channelplay_admin_only`, `cplay_7` for `disable`,
`channelplay_not_channel`, `channelplay_no_access`,
`channelplay_save_failed`, `channelplay_linked` and the `cplay_1` usage text.
Upstream declares `IDENTIFY_COMMAND`/`DJ_COMMAND`/`DJAUTO_COMMAND` without a
handler, so `/identify` reports the queue head (`queue_2` when nothing is
queued) and `/dj`/`/djauto` report the control-plane state.

## 15. Activity cards (log channel)

`logger.js` ports `event_card` variants verbatim: `#New_Start`/`#New_User`
(`identity_card`), `#New_Group`, `#Bot_Added`/`#Bot_Removed`, `🎧 #Playing ·
Transport accepted`, `#Playback_Not_Accepted`, `#Voice_Released`, `#Voice_Action`,
`#Song_Queued` (`song_queue_card` with `<blockquote expandable>` and the
`Chat info / Requested by / Track details` groups), `#BotStarted` (`startup_card`),
`#BotStopped` (`stopped_card`), `Activity Center` test delivery. Titles are
`split_once(' ')`-style stripped exactly like upstream `activity_card`, and
`safe_label` drops link/secret-like text.

## 16. Callback namespace (all dispatched)

- Help: `help_menu`, `settings_back_helper`, `help_prev(<p>,<c>)`,
  `help_next(<p>,<c>)`, `help_helper(<Key>,<p>,<c>)`, `help_module(<name>,<p>,<c>)`
- Start/settings: `settings_helper`, `settingsback_helper`, `close`
- Settings: `AQ`, `VQ`, `AU`, `AUTH`, `AUTHLIST`, `PM`, `MODECHANGE`,
  `CHANNELMODECHANGE`, `PLAYTYPECHANGE`, `CM`, `CLEANMODE`, `COMMANDELMODE`,
  `IP`, `INSTANTPLAYCHANGE`, `LOW`, `MEDIUM`, `HIGH`, `STUDIO`, `SD_360p`,
  `SD_480p`, `HD_720p`, `FHD_1080p`, `QHD_2K`, `UHD_4K`, `SEARCHANSWER`,
  `AUTHANSWER`, `PLAYTYPEANSWER`, `CMANSWER`, `COMMANDANSWER`, `INSTANTPLAYANSWER`
- Language: `LG`, `languages:<code>`
- Player: `GetTimer`, `ADMIN <Pp|Skip|Replay|Stop|Mute|Unmute|Shuffle|Loop|1..4>|<chat>|<page>`
  (`<page>` = `m` for the player, `0`..`2` for the controls menu; absent on pre-refresh messages),
  `VSkip|<chat>`, `add_playlist <vidid>`, `AutoplayToggle|<chat>`,
  `plplay a`, `plplay v`,
  `PanelMarkup <vidid>|<chat>`, `MainMarkup <vidid>|<chat>`,
  `Pages Back|<page>|<vidid>|<chat>`, `Pages Forw|<page>|<vidid>|<chat>`,
  `GetSuggestions|<chat>`, `GetQueued <cplay>|<vidid>`, `qdel <i>|<cplay>`,
  `queue_back_timer <cplay>`
- Stats: `TopOverall`, `TOPMARKUPGET`, `GetStatsNow <tab>|Global`, `GlobalStats`,
  `bot_stats_sudo`
- Member events: `verify:<uid>` (`mgmt:wverify:<uid>`), `joinreq:approve:<uid>`,
  `joinreq:dismiss:<uid>` (`mgmt:jr:ok:<uid>`, `mgmt:jr:no:<uid>`)
- Saved filters: `filterclear:<token>`, `filtercancel:<token>`

`tests/callback_ui.test.mjs` iterates every `callback_data` emitted by every
builder in `tgcloud/lib/ui.js` and asserts `callback_query.js` handles it — a new
button cannot ship unrouted.

> The `confirmations` table exists in `tgcloud/schema.js` but is unused: upstream
> confirms destructive actions through MongoDB write acks, not callback tokens.

## 17. Sticker, quote and chat-photo tools

`lib/cmd_media.js` ports `src/plugins/stickers.rs` decision-for-decision; the
byte work is queued to the runtime (`runtime.media_upload`, kinds
`set_chat_photo`, `delete_chat_photo`, `sticker_png`, `animation_extract`).

- `/stickers` posts the upstream help card verbatim (`Stickers & extraction`,
  8 MiB, two jobs at a time, and the explicit "not yet available" note for
  `/kang`, `/unkang`, `/getvidsticker`, `/mmf`).
- Every sticker command is reply-scoped. The notices are the upstream literals:
  `Reply to a sticker (or MP4 animation for /getvideo). See /stickers.`,
  `Protected or cross-chat content cannot be extracted.` (cross-chat reply,
  protected message, protected reply or protected chat),
  `This command takes no arguments. Reply to the media; see /stickers.`,
  `/getsticker supports static stickers only. WebM/TGS conversion is not yet
  available.`, `Sticker exceeds the 8 MiB limit.`, `Media exceeds the 8 MiB
  limit.`, `Reply to a Telegram MP4 animation. Actual GIF transcoding is not yet
  available.`
- `/stickerid` copies `<code>{file_id}</code>` under a `📋 Sticker file ID`
  header. `/stickerinfo` renders the `✏️ Sticker details` blockquote
  (`Type · Emoji · Dimensions · Bytes · Pack · Unique ID`), the file id below it
  and, when the pack name is `[A-Za-z0-9_]{1,64}`, an `Open sticker pack` URL
  button — `t.me/addstickers/<name>`, or `t.me/addemoji/<name>` for custom emoji
  packs. Unsafe names never become buttons.
- `/setgpic` picks the largest replied photo size and queues the upload;
  `/delgpic` queues the removal. Both answer `… queued for the media worker.` so
  the confirmation is not a false success claim.
- `/stickers` doubles as the `/setsticker on|off` status card; the value is
  stored as `chat_settings.sticker_kang`.
