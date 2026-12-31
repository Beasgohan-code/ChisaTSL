/**
 * Chisa Telegram Serverless — Built-in SQLite Schema (`tgcloud/schema.js`)
 *
 * Consolidates all 43 legacy MongoDB collections from `queen` into
 * normalized, indexed SQLite tables with idempotency and multi-group isolation.
 */

export const SCHEMA_VERSION = 1;

export const TABLES_SQL = [
  // Idempotency & deduplication
  `CREATE TABLE IF NOT EXISTS processed_updates (
    update_id INTEGER PRIMARY KEY,
    handler TEXT NOT NULL,
    processed_at INTEGER NOT NULL
  );`,

  // Users & Chats
  `CREATE TABLE IF NOT EXISTS users (
    user_id INTEGER PRIMARY KEY,
    first_name TEXT,
    username TEXT,
    lang TEXT DEFAULT 'en',
    is_blocked INTEGER DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );`,

  `CREATE TABLE IF NOT EXISTS chats (
    chat_id INTEGER PRIMARY KEY,
    title TEXT,
    username TEXT,
    lang TEXT DEFAULT 'en',
    is_blacklisted INTEGER DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );`,

  `CREATE TABLE IF NOT EXISTS chat_settings (
    chat_id INTEGER NOT NULL,
    key TEXT NOT NULL,
    value TEXT NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (chat_id, key)
  );`,

  // Playback & Queue (single authoritative state per chat)
  `CREATE TABLE IF NOT EXISTS playback_sessions (
    chat_id INTEGER PRIMARY KEY,
    status TEXT NOT NULL DEFAULT 'idle',
    current_track_json TEXT,
    position_sec INTEGER NOT NULL DEFAULT 0,
    duration_sec INTEGER NOT NULL DEFAULT 0,
    loop_count INTEGER NOT NULL DEFAULT 0,
    autoplay INTEGER NOT NULL DEFAULT 1,
    volume INTEGER NOT NULL DEFAULT 100,
    runtime_worker_id TEXT,
    fence_token INTEGER NOT NULL DEFAULT 0,
    updated_at INTEGER NOT NULL
  );`,

  `CREATE TABLE IF NOT EXISTS queues (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    chat_id INTEGER NOT NULL,
    position INTEGER NOT NULL,
    track_id TEXT NOT NULL,
    title TEXT NOT NULL,
    duration_sec INTEGER,
    is_live INTEGER NOT NULL DEFAULT 0,
    source TEXT NOT NULL,
    media_mode TEXT NOT NULL DEFAULT 'audio',
    requested_by INTEGER NOT NULL,
    requested_by_name TEXT,
    created_at INTEGER NOT NULL
  );`,
  `CREATE INDEX IF NOT EXISTS idx_queues_chat_pos ON queues (chat_id, position);`,

  `CREATE TABLE IF NOT EXISTS playlists (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    track_id TEXT NOT NULL,
    title TEXT NOT NULL,
    source TEXT NOT NULL DEFAULT 'youtube',
    created_at INTEGER NOT NULL,
    UNIQUE (user_id, track_id)
  );`,

  // Durable Event / Job Queue (Control Plane -> Persistent Music Runtime)
  `CREATE TABLE IF NOT EXISTS jobs (
    job_id TEXT PRIMARY KEY,
    idempotency_key TEXT UNIQUE,
    chat_id INTEGER,
    type TEXT NOT NULL,
    payload_json TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    attempts INTEGER NOT NULL DEFAULT 0,
    max_attempts INTEGER NOT NULL DEFAULT 3,
    last_error TEXT,
    available_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );`,
  `CREATE INDEX IF NOT EXISTS idx_jobs_status_avail ON jobs (status, available_at);`,

  `CREATE TABLE IF NOT EXISTS runtime_registry (
    worker_id TEXT PRIMARY KEY,
    endpoint_url TEXT,
    active_sessions INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'healthy',
    last_heartbeat_at INTEGER NOT NULL
  );`,

  // Moderation, Guardian, Filters, Notes, AFK, Global Actions
  `CREATE TABLE IF NOT EXISTS chat_locks (
    chat_id INTEGER NOT NULL,
    lock_type TEXT NOT NULL,
    enabled INTEGER NOT NULL DEFAULT 1,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (chat_id, lock_type)
  );`,

  `CREATE TABLE IF NOT EXISTS chat_warns (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    chat_id INTEGER NOT NULL,
    user_id INTEGER NOT NULL,
    reason TEXT,
    warned_by INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  );`,
  `CREATE INDEX IF NOT EXISTS idx_warns_chat_user ON chat_warns (chat_id, user_id);`,

  `CREATE TABLE IF NOT EXISTS guardian_settings (
    chat_id INTEGER PRIMARY KEY,
    enabled INTEGER NOT NULL DEFAULT 0,
    edit_delay_sec INTEGER,
    media_delay_sec INTEGER,
    revision INTEGER NOT NULL DEFAULT 0,
    updated_at INTEGER NOT NULL
  );`,

  `CREATE TABLE IF NOT EXISTS guardian_permits (
    chat_id INTEGER NOT NULL,
    user_id INTEGER NOT NULL,
    granted_by INTEGER NOT NULL,
    expires_at INTEGER,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (chat_id, user_id)
  );`,

  `CREATE TABLE IF NOT EXISTS guardian_jobs (
    job_id TEXT PRIMARY KEY,
    chat_id INTEGER NOT NULL,
    message_id INTEGER NOT NULL,
    revision INTEGER NOT NULL,
    kind TEXT NOT NULL,
    due_at INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    claimed_at INTEGER
  );`,
  `CREATE INDEX IF NOT EXISTS idx_guardian_due ON guardian_jobs (status, due_at);`,

  `CREATE TABLE IF NOT EXISTS filters (
    chat_id INTEGER NOT NULL,
    keyword TEXT NOT NULL,
    content TEXT,
    source_message_id INTEGER,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (chat_id, keyword)
  );`,

  `CREATE TABLE IF NOT EXISTS filter_clear_requests (
    token TEXT PRIMARY KEY,
    chat_id INTEGER NOT NULL,
    message_id INTEGER NOT NULL,
    requester_id INTEGER NOT NULL,
    target_chat_id INTEGER NOT NULL,
    snapshot_json TEXT NOT NULL,
    expires_at INTEGER NOT NULL
  );`,

  `CREATE TABLE IF NOT EXISTS notes (
    chat_id INTEGER NOT NULL,
    name TEXT NOT NULL,
    content TEXT NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (chat_id, name)
  );`,

  `CREATE TABLE IF NOT EXISTS afk_state (
    chat_id INTEGER NOT NULL,
    user_id INTEGER NOT NULL,
    reason TEXT,
    media_message_id INTEGER,
    started_at INTEGER NOT NULL,
    PRIMARY KEY (chat_id, user_id)
  );`,

  `CREATE TABLE IF NOT EXISTS global_policies (
    user_id INTEGER NOT NULL,
    action TEXT NOT NULL,
    active INTEGER NOT NULL DEFAULT 1,
    reason TEXT,
    revision INTEGER NOT NULL DEFAULT 1,
    updated_by INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, action)
  );`,

  `CREATE TABLE IF NOT EXISTS confirmations (
    token TEXT PRIMARY KEY,
    action TEXT NOT NULL,
    chat_id INTEGER NOT NULL,
    requester_id INTEGER NOT NULL,
    snapshot_json TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    used INTEGER NOT NULL DEFAULT 0
  );`,

  // Legacy named playlists: upstream keeps one flat `(vidid, title)` list per
  // user in `playlists`, so the invented tables are dropped on sight.
  `DROP TABLE IF EXISTS playlist_tracks;`,
  `DROP TABLE IF EXISTS user_playlists;`,

  `CREATE INDEX IF NOT EXISTS idx_playlists_owner ON playlists (user_id, created_at);`,

  // Per-group DJ Roles
  `CREATE TABLE IF NOT EXISTS dj_roles (
    chat_id INTEGER NOT NULL,
    user_id INTEGER NOT NULL,
    added_by INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (chat_id, user_id)
  );`,

  // ── Owner / sudo layer (MongoDB `sudo_users`, `blacklisted_chats`, ...) ──
  `CREATE TABLE IF NOT EXISTS sudo_users (
    user_id INTEGER PRIMARY KEY,
    added_by INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  );`,
  `CREATE TABLE IF NOT EXISTS blacklisted_chats (
    chat_id INTEGER PRIMARY KEY,
    reason TEXT,
    added_by INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  );`,
  `CREATE TABLE IF NOT EXISTS global_bans (
    user_id INTEGER PRIMARY KEY,
    reason TEXT,
    added_by INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  );`,
  `CREATE TABLE IF NOT EXISTS global_mutes (
    user_id INTEGER PRIMARY KEY,
    reason TEXT,
    added_by INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  );`,
  `CREATE TABLE IF NOT EXISTS blocked_users (
    user_id INTEGER PRIMARY KEY,
    reason TEXT,
    added_by INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  );`,
  `CREATE TABLE IF NOT EXISTS authorized_chats (
    chat_id INTEGER PRIMARY KEY,
    added_by INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  );`,
  `CREATE TABLE IF NOT EXISTS sudo_vars (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  );`,

  // ── Per-chat moderation data (MongoDB `blacklist_words`, `blstickers`, `approvals`) ──
  `CREATE TABLE IF NOT EXISTS chat_blacklist_words (
    chat_id INTEGER NOT NULL,
    word TEXT NOT NULL,
    action TEXT NOT NULL DEFAULT 'delete',
    added_by INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (chat_id, word)
  );`,
  `CREATE TABLE IF NOT EXISTS chat_blacklist_stickers (
    chat_id INTEGER NOT NULL,
    file_unique_id TEXT NOT NULL,
    added_by INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (chat_id, file_unique_id)
  );`,
  `CREATE TABLE IF NOT EXISTS flood_state (
    chat_id INTEGER PRIMARY KEY,
    last_user INTEGER,
    consecutive_json TEXT NOT NULL DEFAULT '[]',
    latest_id INTEGER NOT NULL DEFAULT 0,
    touched_at INTEGER NOT NULL
  );`,

  `CREATE TABLE IF NOT EXISTS media_cache (
    cache_key TEXT PRIMARY KEY,
    file_id TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  );`,

  `CREATE TABLE IF NOT EXISTS flood_windows (
    chat_id INTEGER NOT NULL,
    user_id INTEGER NOT NULL,
    timestamps_json TEXT NOT NULL DEFAULT '[]',
    PRIMARY KEY (chat_id, user_id)
  );`,

  `CREATE TABLE IF NOT EXISTS flood_events (
    chat_id INTEGER NOT NULL,
    user_id INTEGER NOT NULL,
    message_id INTEGER NOT NULL,
    seen_at INTEGER NOT NULL,
    PRIMARY KEY (chat_id, user_id, message_id)
  );`,

  `CREATE TABLE IF NOT EXISTS approved_users (
    chat_id INTEGER NOT NULL,
    user_id INTEGER NOT NULL,
    added_by INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (chat_id, user_id)
  );`,
  `CREATE TABLE IF NOT EXISTS disabled_commands (
    chat_id INTEGER NOT NULL,
    command TEXT NOT NULL,
    disabled_by INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (chat_id, command)
  );`,
  `CREATE TABLE IF NOT EXISTS connected_chats (
    user_id INTEGER NOT NULL,
    chat_id INTEGER NOT NULL,
    connected_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, chat_id)
  );`,
  `CREATE TABLE IF NOT EXISTS assistant_assignments (
    chat_id INTEGER PRIMARY KEY,
    assistant_index INTEGER NOT NULL,
    assigned_by INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );`,
  // Runtime error log (`/errors`) — cheap, staff-readable history of handler
  // failures. Secrets are redacted before the insert (lib/error_log.js).
  `CREATE TABLE IF NOT EXISTS error_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    source TEXT NOT NULL,
    message TEXT NOT NULL,
    stack TEXT,
    actor_id INTEGER,
    actor_name TEXT,
    chat_id INTEGER,
    target TEXT,
    extra TEXT,
    created_at INTEGER NOT NULL
  );`,
  `CREATE INDEX IF NOT EXISTS idx_error_logs_created ON error_logs (created_at DESC);`,
  `CREATE INDEX IF NOT EXISTS idx_blacklist_words_chat ON chat_blacklist_words (chat_id);`,
  `CREATE INDEX IF NOT EXISTS idx_disabled_commands_chat ON disabled_commands (chat_id);`,
];

export default {
  version: SCHEMA_VERSION,
  tables: TABLES_SQL,
};
