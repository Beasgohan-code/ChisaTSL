import { TABLES_SQL } from '../schema.js';

/**
 * Apply the full Telegram Serverless SQLite schema.
 */
export async function applySchema(db) {
  for (const sql of TABLES_SQL) {
    await db.run(sql);
  }
}

/**
 * Wrap a synchronous `node:sqlite` `DatabaseSync` instance with the async
 * `{ get, all, run }` interface expected by `tgcloud/` modules.
 */
export function createSqliteAdapter(databaseSync) {
  return {
    async get(sql, params = []) {
      const stmt = databaseSync.prepare(sql);
      return stmt.get(...params) ?? null;
    },
    async all(sql, params = []) {
      const stmt = databaseSync.prepare(sql);
      return stmt.all(...params);
    },
    async run(sql, params = []) {
      const stmt = databaseSync.prepare(sql);
      const info = stmt.run(...params);
      return {
        changes: Number(info?.changes ?? 0),
        lastInsertRowid: Number(info?.lastInsertRowid ?? 0),
      };
    },
  };
}
