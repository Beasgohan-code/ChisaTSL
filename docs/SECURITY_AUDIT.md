# Chisa — Security Audit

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
5. **Authorization Consistency**: Recheck requester permissions on every callback action (especially `unfilterall`, `global:*`, `player:stop/skip/pause`).
6. **Input Validation**: Validate durations, lock types, URLs, and command arguments before mutating SQLite or dispatching runtime jobs.
7. **Rate Limiting**: Enforce per-user and per-chat token buckets for expensive commands (`/play`, `/search`, `/q`, `/tagall`).
