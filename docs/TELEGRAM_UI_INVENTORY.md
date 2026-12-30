# Chisa — Telegram UI & Callback Inventory

## 1. Public Start Panel (`/start`)
- Media: `START_VIDEO_URL` (MP4, cached `file_id`) or `START_IMG_URL` fallback.
- Caption: Localized greeting + Chisa tagline + expandable feature `<blockquote>`.
- Keyboard (4 compact rows, **no Dev/owner profile button**):
  1. `Add Me` (`t.me/<bot>?startgroup=true`)
  2. `Updates` (`https://t.me/ChisaUpdates`) | `Support` (`https://t.me/ChisaSupport`)
  3. `Language` (primary style, callback `lang_menu`)
  4. `Commands` (callback `help_menu`)

## 2. Help Grid (`/help`)
- 22 categories laid out in **4 columns** (6 category rows, last row partial).
- Separate navigation row (Back / Close).
- Every category button carries a resolved custom emoji ID (when `PREMIUM_EMOJIS=true`) with Unicode fallback.

## 3. Rich Now Playing Player Card (`/player` & Auto-advance)
- Caption structure:
  - Chisa / status heading (Playing / Paused)
  - Bold linked track title (max 72 chars)
  - Compact `▸` metadata lines: monospace duration (`LIVE` / `MM:SS` / `Unknown`), italic stream type, linked requester
  - Dedicated `Up Next` blockquote preview (next track or `Queue empty · /play`)
- Keyboard (**6 rows**, semantic Telegram button styles):
  1. Progress bar (green / primary when paused)
  2. `Pause`/`Resume` | `Skip`
  3. `Replay` | `Stop` (red danger, custom emoji `6066654031588107383`, fallback `⏹`)
  4. `Playlist` | `Autoplay` (blue OFF / green ON)
  5. `Controls` | `Suggestions`
  6. `Queue` | `Close` (red danger)

## 4. Callback Data Namespaces
All callback identifiers preserved verbatim in `tgcloud/handlers/callback_query.js`:
- Player transport: `player:pause`, `player:resume`, `player:skip`, `player:replay`, `player:stop`, `player:progress`, `player:autoplay`, `player:playlist`, `player:controls`, `player:suggestions`, `player:queue`, `player:close`
- Navigation & Help: `help_menu`, `help_cat:<key>`, `lang_menu`, `lang_set:<code>`, `settings_back`, `close`
- Confirmations (requester/chat/TTL-bound): `unfilterall:confirm:<token>`, `unfilterall:cancel:<token>`, `global:confirm:<token>`, `global:cancel:<token>`

## 5. Premium Emoji & Compatibility Mode
- Default: `PREMIUM_EMOJIS=true` (promotes known emoji in shared HTML templates using Fiona's pinned packs: Summon, Rijif, News, Nyxa, Base).
- Compatibility: `PREMIUM_EMOJIS=false` strips custom emoji wrappers and uses Unicode fallbacks.
- Native `sendRichMessage` attempts fall back to expandable HTML on explicit Telegram HTTP 400/404 rejection; transport uncertainty is **never** retried.
