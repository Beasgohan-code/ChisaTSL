# ChisaTSL — Runtime Job Contract

_References to `src/...` point at the upstream `Beasgohan-code/Multi-MusicBot`
repository at commit `b12a894`. This file documents the **serverless side** of
the split: every operation that needs bytes, a socket, a voice stream or the bot
token leaves the isolate as a row in `jobs` and is executed by the persistent
runtime.*

## 1. Envelope

`lib/jobs.js::makeJob` writes one `jobs` row per request:

| Column | Meaning |
| --- | --- |
| `job_id` | `job_<epoch ms>_<random>` — the id the command answers with |
| `idempotency_key` | `<type>:<chat_id or global>:<ms>` unless the caller supplies one |
| `chat_id` | the chat the job belongs to (`NULL` for global jobs) |
| `type` | the job type in the table below |
| `payload_json` | the payload — **only** the keys documented for that type |
| `status` | `pending` → `running` → `done`/`failed` (runtime-owned) |
| `attempts` / `max_attempts` | retry budget, default 3 |
| `last_error` | the runtime's failure text, surfaced by `/errors`-style review |
| `available_at` | earliest claim time (`now` unless scheduled) |
| `created_at` / `updated_at` | bookkeeping stamps (`Date.now()`) |

`payload_json` is `JSON.stringify(payload)`, so a key whose value is `undefined`
is dropped: the transport helpers build one payload shape and only the branch the
command actually took survives (`/seek` sends `seek_seconds`/`direction`, not
`args`).

The isolate never claims a job. It answers the user **before** the runtime
picks the row up, so every command must be able to answer without the job's
result (that is why `/play` says searching, `/song` says downloading, and the
transport only toasts).

Two authority rules apply to every payload:

1. **The panel's chat is authoritative.** `ADMIN <action>|<chat_id>|<page>`,
   `VSkip|<chat_id>`, `AutoplayToggle|<chat_id>` and `GetSuggestions|<chat_id>`
   ignore the embedded id and pass the message's own chat as `target_chat_id`.
   The optional `<page>` field (`m` = player, `0`..`2` = controls menu) is only
   used to re-render the keyboard after the action; it never reaches a payload.
2. **No credentials in payloads.** Only ids, titles, urls, modes and counts —
   never a token, session string or API key (`lib/config.js` keeps those out of
   the control plane entirely).

## 2. Playback transport

| Job type | Emitted by | Payload keys | Worker responsibility |
| --- | --- | --- | --- |
| `runtime.play` | `/play`, `/playforce`, `/cplay`, `/cplayforce`, `/stream*`, `play_<vidid>` suggestion button | `query`, `vidid`, `command`, `media_mode`, `force`, `channel`, `streaming`, `requested_by`, `requested_by_name`, `target_chat_id` | resolve the query, enforce the duration/queue limits, join the voice chat and start the stream; `media_mode: 'video'` requests video |
| `runtime.play_playlist` | `/playplaylist`, `/vplayplaylist`, `plplay a`/`plplay v` | `tracks[{vidid,title}]`, `media_mode`, `vidid`, `title`, `requested_by` | queue the list in order and start playback |
| `runtime.pause` / `runtime.resume` | `/pause`, `/resume` | `args` | pause/resume the stream on the voice chat |
| `runtime.toggle_pause` | panel `ADMIN Pp` | `action`, `seek_seconds`, `target_chat_id` | flip the current pause state |
| `runtime.skip` | `/skip [n]`, panel `ADMIN Skip`, `VSkip` quorum, legacy `player:skip` | `args`, `action`, `reason`, `seek_seconds`, `target_chat_id`, `legacy` | drop the head track(s) and start the next; `reason: 'voteskip'` marks a vote-initiated skip |
| `runtime.stop` | `/stop`, panel `ADMIN Stop`, an empty-queue skip/vote, `player:stop` | `args`, `action`, `reason`, `seek_seconds`, `target_chat_id`, `legacy` | leave the voice chat and stop the stream |
| `runtime.replay` | panel `ADMIN Replay`, `player:replay` | `action`, `seek_seconds`, `target_chat_id`, `legacy` | restart the current track from `00:00` |
| `runtime.seek` / `runtime.seekback` | `/seek <s>`, `/seekback <s>`, panel `ADMIN 2`/`ADMIN 4` / `ADMIN 1`/`ADMIN 3` | `args`, `seek_seconds`, `direction`, `action`, `target_chat_id` | seek forward / backward by `seek_seconds` (`direction` = `forward`/`back`) |
| `runtime.shuffle` | `/shuffle`, panel `ADMIN Shuffle` | `args`, `action`, `target_chat_id` | re-shuffle the queue tail on the runtime side |
| `runtime.loop` | `/loop`, panel `ADMIN Loop` | `args`, `loop_mode`, `action`, `target_chat_id` | apply `Off` / `Queue` / `Single(n)` |
| `runtime.voteskip` | `/voteskip` | `args` | acknowledge the tally (the votes themselves live in `chat_settings`) |
| `runtime.mute` / `runtime.unmute` | `/vcmute`, `/vcunmute`, panel `ADMIN Mute`/`ADMIN Unmute` | `args`, `action`, `target_chat_id` | mute/unmute the stream |
| `runtime.autoplay` | `/autoplay`, `AutoplayToggle`, `player:autoplay` | `args`, `target_chat_id`, `legacy` | seed the next track when the queue empties |
| `runtime.radio` | `/radio`, `/radioplayforce` | `station`, `force` | resolve the station and stream it |

## 3. Catalogue, search and text tools

| Job type | Emitted by | Payload keys | Worker responsibility |
| --- | --- | --- | --- |
| `runtime.download` | `/song`, `/vsong` | `query`, `kind` | download the track (`kind: 'audio'`/`'video'`) and upload it |
| `runtime.lyrics` | `/lyrics <query>`, `/lyricsfind` | `query` | fetch synced lyrics and render the card |
| `runtime.suggestions` | `GetSuggestions / <chat>` | `target_chat_id` | resolve the suggestion list for the current track |
| `runtime.identify` | `/songname` (nothing playing) | `query` | identify the audio through the media provider |
| `runtime.top_played` | `/hot` | `query` | serve the global chart (`/hot` also answers from `playback_sessions` in-isolate) |
| `runtime.persona` | `/persona` | `query` | store/apply the assistant persona |
| `runtime.ai` | `/ai` | `query` | answer through the configured model |
| `runtime.chatbot` | `/chatbot` | `query` | toggle the chatbot mode |
| `runtime.quote` | `/q`, `/qt`, `/quotly` | `message_id`, `style` | render the Quotly image and upload it |

## 4. Media and mirror operations

| Job type | Emitted by | Payload keys | Worker responsibility |
| --- | --- | --- | --- |
| `runtime.media_upload` | `/setgpic` (`kind: 'set_chat_photo'`), `/delgpic` (`'delete_chat_photo'`), `/getsticker` (`'sticker_png'`), `/getvideo` (`'animation_extract'`) | `kind`, `chat_id`, `file_id`, `file_unique_id`, `reply_to_message_id`, `source_message_id`, `file_name`, `width`, `height`, `max_pixels`, `max_bytes` | download bytes with the bot token and perform the byte-level operation (multipart `setChatPhoto`, WebP→PNG, re-send the MP4) |

## 5. Owner / sudo operations

| Job type | Emitted by | Payload keys | Worker responsibility |
| --- | --- | --- | --- |
| `runtime.restart` | `/restart` | `command`, `args` | restart the worker process |
| `runtime.autoend` | `/autoend` | `enabled` | arm/disarm the idle-stream timer |

## 6. Failure handling

- The row is written **before** the answer; a runtime that is offline leaves a
  `pending` job rather than a lost command.
- `attempts`/`max_attempts`/`last_error` carry the retry state, so a job that
  never succeeds is visible (`SELECT type, last_error FROM jobs WHERE status =
  'failed'`), and `background_jobs`-style retries stay bounded (default 3).
- Any in-isolate exception is captured by `lib/error_log.js` and listed by
  `/errors`, never as a fake success.

## 7. Keeping this file honest

`tests/job_contract.test.mjs` scrapes every `runtime.*` literal out of
`tgcloud/` and compares it with the tables above in both directions: an
undocumented job type fails the test, and a documented type that is no longer
emitted fails too. Payload keys of the static call sites are checked against the
documented key lists, so adding a key to a payload without documenting it breaks
the build the same way.
