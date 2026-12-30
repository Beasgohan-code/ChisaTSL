# Chisa — Command Inventory

All commands extracted from `Beasgohan-code/Multi-MusicBot` (`b12a894`). Prefixes: `/` (and `.` for supported moderation/Guardian/AFK commands).

## 1. Core & Utility
- `/start` — Start screen with MP4/artwork, localized heading, expandable feature blockquote, 4-row Dev-free keyboard.
- `/help` — 22-category 4-column inline help grid.
- `/ping` — Latency and host resource card.
- `/stats` — Global bot statistics card.
- `/lang` — Language selector (50 locales).
- `/settings` — Group playback & moderation settings panel.
- `/botperms` — Live bot membership and rights inspection.

## 2. Music & Playback
- `/play`, `/vplay`, `/cplay`, `/cvplay`, `/playforce`, `/vplayforce`, `/cplayforce`, `/cvplayforce` — Play audio/video in group or linked channel.
- `/stream`, `/vstream`, `/cstream` — Direct stream URL playback.
- `/player` — Interactive Now Playing snapshot with 6-row controls.
- `/queue` — Show current playback queue.
- `/skip`, `/next` — Skip current track (or vote-skip).
- `/pause`, `/resume` — Pause/resume playback.
- `/stop`, `/end` — Stop playback and clear queue.
- `/seek`, `/seekback` — Seek forward/backward.
- `/loop` — Set repeat count/mode.
- `/shuffle` — Shuffle queue.
- `/playlist`, `/addplaylist`, `/delplaylist` — Manage personal playlists.
- `/channelplay` — Link a channel for `c`-prefixed play commands.
- `/autoplay` — Toggle autoplay mode.
- `/auth`, `/unauth`, `/authusers` — Manage chat music-auth users.

## 3. Group Moderation & Safety
- `/ban`, `/unban`, `/kick`, `/mute`, `/unmute` (supports timed mute `30m`, `2h`)
- `/warn`, `/unwarn`, `/warns`, `/resetwarns`
- `/purge [count]`, `/del` (reply required, max 1,000 IDs)
- `/lock <types...>`, `/unlock <types...>`, `/locks`
- `/flood`, `/setflood`, `/setfloodtimer`, `/floodmode`, `/setfloodmode`, `/clearflood`
- `/raid on|off` — Join-request shield.
- `/approve`, `/unapprove`, `/approved`, `/clearapproved`
- `/promote`, `/fullpromote`, `/demote`
- `/report`, `@admin`, `@admins`
- `/all`, `/tagall`, `@all`, `/tagstatus`, `/canceltag`

## 4. Guardian (Delayed Media/Edit Deletion)
- `/setdelay <dur|off>` — Set both edit & media timers (`60s`–`6h`).
- `/editdelay <dur>` — Edit timer only.
- `/mediadelay <dur>` — Media timer only.
- `/guard on|off` — Toggle Guardian.
- `/permit`, `/unpermit`, `/permitlist` — Manage per-chat exempt user IDs.

## 5. Filters, Notes, Greetings & AFK
- `/filter <key> [text|reply]`, `/unfilter <key>`, `/unfilterall`, `/removeallfilters`, `/filters`
- `/note`, `/get`, `/notes`, `/clear`
- `/welcome`, `/setwelcome`, `/goodbye`, `/setgoodbye`, `/cleangoodbye`
- `/afk`, `.afk`, `/brb`, `brb`, `off` (optional reason + same-chat media attachment)

## 6. Stickers & Quotly
- `/stickers`, `/stickerid`, `/stickerinfo` (`/stinfo`), `/getsticker`, `/getvideo`
- `/q`, `/qt`, `/quotly`

## 7. Owner / Sudo / Diagnostics
- `/logger enable|disable` — Toggle `LOGGER_ID` activity feed.
- `/gmute`, `/ungmute`, `/gban`, `/ungban`, `/gmuted`, `/gbanned` (`/gbannedusers`), `/globalactions`, `/globalstatus`, `/ungmuteall`, `/ungbanall`
- `/assistants [page]`, `/assistant <index>`, `/assistantcheck [index]`, `/assistanthelp`
- `/update`, `/up`, `/gitpull` — Read-only GitHub release check against `GITHUB_REPO`.
