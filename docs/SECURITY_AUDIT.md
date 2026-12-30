# Chisa — Security Audit

_References to `src/...` and `strings/...` point at the upstream `Beasgohan-code/Multi-MusicBot` repository at commit `b12a894`._

## 1. Controls Already Present in Legacy Codebase
- Secret-redacted `Debug` implementation on `Config` (`src/config/mod.rs`).
- `METRICS_TOKEN` header (`x-metrics-token`) guard on `/metrics`.
- Owner-only enforcement on `/globalactions`, `/gmute`, `/gban`, `/assistant*`, `/logger`, `/qt`.
- Strict SSRF guard on Quotly `-img` URLs (allowlisted HTTPS hosts, public IPv4 pinning, 2 MiB cap, 2048px decode cap).
- Bounded `/purge` (max 1,000 IDs, fresh permission checks per batch, no blind retry on timeout).
- Heuristic redaction in `activity_logger.rs` (omits URLs, raw queries, and secret-like metadata).
- Dev/owner profile button removed from public `/start` keyboard.

## 2. Security Risks & Serverless Hardening Requirements
1. **Webhook Secret / Replay Protection**: Verify every incoming runtime webhook/callback with HMAC-SHA256 signatures and timestamp replay windows (`±60s`).
2. **Update Deduplication**: Record `update_id` in `processed_updates` table to prevent duplicate execution on retries.
3. **Zero Credentials in `tgcloud/`**: Never embed `BOT_TOKEN`, `API_HASH`, `STRING_SESSIONS`, or `MONGO_DB_URI` in JavaScript modules. Telegram Serverless injects Bot API access natively.
4. **No Cross-Replica Secret Leakage**: Keep `STRING_SESSIONS` exclusively inside the Persistent Music Runtime.
5. **Authorization Consistency**: Recheck requester permissions on every callback action (especially `unfilterall`, `global:*`, and the player's `ADMIN`/`VSkip`/`Pages` buttons).
6. **Input Validation**: Validate durations, lock types, URLs, and command arguments before mutating SQLite or dispatching runtime jobs.
7. **Rate Limiting**: Enforce per-user and per-chat token buckets for expensive commands (`/play`, `/search`, `/q`, `/tagall`).

## 3. Controls Implemented in `tgcloud/` (verified by tests)

| Control | Implementation | Test |
| --- | --- | --- |
| HMAC-SHA256 runtime contract (`2026-v1`) with ±60 s replay window | `lib/runtime_client.js` | `serverless.test.mjs` — "runtime HMAC signature verifies and rejects replay / tampering" |
| Sudo-only command gate (40+ commands) | `lib/commands.js` `SUDO_ONLY_COMMANDS` + `lib/dispatch.js` `scopeFor` | `command_parity.test.mjs` — sudo-only refusal for members |
| Admin-only gate for every moderation/settings command | `lib/dispatch.js` + `handlers/message.js` (`getChatMember`) | `command_parity.test.mjs` |
| Blacklisted-chat and blocked-user short-circuit before any handler runs | `handlers/message.js` preflight | `command_parity.test.mjs` — "disabled commands and blacklisted chats are enforced" |
| Maintenance-mode lockout (owner/sudo bypass) | `handlers/message.js` + `chat_settings(chat_id=0,'maintenance')` | `command_parity.test.mjs` |
| Duration clamping (60 s – 366 d) and 60 s – 6 h Guardian bounds | `lib/permissions.js` | `serverless.test.mjs` |
| Lock-type validation before mutation | `lib/permissions.js` `parseLockTypes` | `serverless.test.mjs` |
| No credentials in `tgcloud/` | `.gitignore` blocks `.env*`; `.env.example` is template-only | manual |
| Activity-log redaction of URLs, tokens and secrets | `lib/logger.js` `safeLabel` + `redactText` (upstream `safe_label` port) | `serverless.test.mjs` |
| Settings callbacks require group-admin rights (`settings_admin_only`) | `handlers/callback_query.js` `canModerate` gate | `callback_ui.test.mjs` |
| Player panel transport buttons only enqueue runtime jobs, never claim playback | `handlers/callback_query.js` `ADMIN`/`VSkip`/`GetTimer` handlers | `callback_ui.test.mjs` — "player panel callbacks map to runtime jobs" |
| Every command answers, including refusals (no silent drop) | `lib/replies.js` + denial replies in `handlers/message.js` | `command_parity.test.mjs` — "every canonical command answers Telegram" |
| Job idempotency via `idempotency_key` + `INSERT OR IGNORE` | `handlers/message.js`, `lib/jobs.js` | `playback_slice.test.mjs` |

### Still required before production
1. Per-user/per-chat rate limiting for `/play`, `/gcast`, `/tagall` (bounded batches exist; token buckets do not).
2. Allowlisted `-img` URLs for Quotly once the media worker lands (SSRF parity with `src/utils/quotly.rs`).
3. Rotate `RUNTIME_SHARED_SECRET` through the Serverless dashboard, never in Git.
