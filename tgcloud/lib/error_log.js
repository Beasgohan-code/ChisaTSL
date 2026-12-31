/**
 * Runtime error log — `/errors`, the `err_*` callbacks and the alert channel.
 *
 * Ported from `Element-Network/File-Sharing-Bot-Serverless`
 * (`tgcloud/lib/helper/errorLog.js` + `tgcloud/lib/plugins/errors.js`), adapted
 * to this repo's SQLite adapter, sudo tier and panel helpers:
 *
 *  - every failure is **saved first** (`error_logs`) so `/errors` still shows it
 *    when the alert cannot be delivered,
 *  - the message/stack/extra text is redacted (tokens, bot-API keys, `key=…`,
 *    `token=…`, bearer headers, Mongo/Postgres URLs) and clipped,
 *  - the alert goes to `ERROR_LOG_CHANNEL` (`sudo_vars` → `process.env`), then
 *    to the global `chat_settings[chat_id = 0, key = 'error_log_channel']`,
 *  - the list/detail cards are English, like the source bot (the rest of the
 *    catalogue stays localised through `lib/i18n.js`).
 *
 * The cards and the keyboard are shared by the command and the callbacks, so a
 * page renders identically whether it was opened with `/errors` or a button.
 */
import { pbtn } from './panels.js';
import { configValue } from './config.js';
import { ERROR_DB_CHANNEL_ID } from './env.js';

export const ERROR_PAGE_SIZE = 5;
export const ERROR_TEXT_MAX = 500;
export const ERROR_STACK_MAX = 1500;
export const ERROR_EXTRA_MAX = 500;

/** Where the alert goes when nothing is configured. */
export const ERROR_CHANNEL_KEY = 'ERROR_LOG_CHANNEL';

const esc = (value) => String(value ?? '')
  .replaceAll('&', '&amp;')
  .replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;');

/** `helper/errorLog.js::redact` — keep secrets out of the log and the alert. */
export function redactSecrets(value) {
  return String(value ?? '')
    // `token=…`, `api_key=…`, `secret=…` in URLs, JSON and stack traces
    .replace(/\b(api|apikey|api[_-]?key|key|token|secret|password|passwd|auth)=[^&\s"'`]+/gi, '$1=***')
    // bot tokens look like `<digits>:<35 base64-ish chars>`
    .replace(/\b\d{6,}:[\w-]{30,}\b/g, '***')
    // `Bearer …` / `Basic …` authorization headers
    .replace(/\b(Bearer|Basic)\s+[\w.\-+/=]{8,}/gi, '$1 ***')
    // the same keys inside JSON (`"api_key":"…"`)
    .replace(/("(?:api|apikey|api[_-]?key|key|token|secret|password|passwd|auth)"\s*:\s*")([^"]*)(")/gi, '$1***$3')
    // credentials embedded in a connection string
    .replace(/\b([a-z][a-z0-9+.-]*:\/\/)[^\s:@/]+:[^\s@/]+@/gi, '$1***:***@');
}

/** Astral-safe clip with an ellipsis, matching the source bot's `clip`. */
export function clipText(value, max = 140) {
  const chars = [...String(value ?? '')];
  return chars.length > max ? `${chars.slice(0, max).join('')}…` : chars.join('');
}

/** `YYYY-MM-DD HH:MM:SS UTC` — stable, locale-independent stamps. */
export function errorStamp(value) {
  const ms = Number(value);
  if (!Number.isFinite(ms) || ms <= 0) return 'unknown time';
  return `${new Date(ms).toISOString().slice(0, 19).replace('T', ' ')} UTC`;
}

function stringifyExtra(extra) {
  if (extra === undefined || extra === null || extra === '') return null;
  if (typeof extra === 'string') return extra;
  try {
    return JSON.stringify(extra);
  } catch {
    return String(extra);
  }
}

/**
 * The chat that receives error alerts: `ERROR_LOG_CHANNEL` first, then the
 * global `error_log_channel` setting. `null` means "store only".
 */
export async function errorLogChannel(db) {
  const fromConfig = await configValue(db, ERROR_CHANNEL_KEY);
  if (fromConfig) return String(fromConfig).trim();
  // Upstream name (`lib/env.js` `ERROR_DB_CHANNEL_ID`); `ERROR_LOG_CHANNEL` wins.
  const fromEnvModule = String(ERROR_DB_CHANNEL_ID ?? '').trim();
  if (fromEnvModule) return fromEnvModule;
  const row = db?.get
    ? await db.get("SELECT value FROM chat_settings WHERE chat_id = 0 AND key = 'error_log_channel'")
    : null;
  const value = String(row?.value ?? '').trim();
  return value || null;
}

export async function setErrorLogChannel(db, chatId) {
  if (!db?.run) return;
  await db.run(
    `INSERT INTO chat_settings (chat_id, key, value, updated_at) VALUES (0, 'error_log_channel', ?, ?)
     ON CONFLICT(chat_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    [String(chatId ?? ''), Date.now()],
  );
}

/**
 * Save one failure. Never throws: logging must not mask the original error.
 * Returns the new row id, or `null` when the table refused the insert.
 */
export async function logError(db, error, {
  source = 'unknown', actor = null, chat = null, target = null, extra = null,
} = {}) {
  const message = clipText(
    redactSecrets(error?.message || error?.description || error || 'Unknown error'),
    ERROR_TEXT_MAX,
  );
  const stack = error?.stack ? clipText(redactSecrets(error.stack), ERROR_STACK_MAX) : null;
  const extraText = extra === null || extra === undefined
    ? null
    : clipText(redactSecrets(stringifyExtra(extra)), ERROR_EXTRA_MAX);
  const actorId = Number(actor?.id ?? 0) || null;
  const actorName = actor
    ? clipText([actor.first_name, actor.last_name].filter(Boolean).join(' ') || String(actor.id ?? ''), 120)
    : 'System';
  const chatId = Number(chat?.id ?? 0) || null;
  const targetText = target === null || target === undefined ? null : clipText(String(target), 160);

  if (!db?.run) return null;
  try {
    const res = await db.run(
      `INSERT INTO error_logs (source, message, stack, actor_id, actor_name, chat_id, target, extra, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        clipText(String(source || 'unknown'), 120),
        message,
        stack,
        actorId,
        actorName,
        chatId,
        targetText,
        extraText,
        Date.now(),
      ],
    );
    return res?.lastInsertRowid ?? (Number.isInteger(res) ? res : null);
  } catch {
    return null;
  }
}

/**
 * `🚨 Runtime Error Alert` — the channel card, with a one-tap `Solved` button
 * when the row was saved (the button deletes it: `err_solve:<id>`).
 */
export function errorAlertText({
  source = 'unknown', error = null, actor = null, chat = null, target = null, extra = null, at = Date.now(),
} = {}) {
  const message = clipText(redactSecrets(error?.message || error?.description || error || 'Unknown error'), ERROR_TEXT_MAX);
  const stack = error?.stack ? clipText(redactSecrets(error.stack), 1200) : null;
  const extraText = extra === null || extra === undefined
    ? null
    : clipText(redactSecrets(stringifyExtra(extra)), ERROR_EXTRA_MAX);
  const actorName = actor
    ? [actor.first_name, actor.last_name].filter(Boolean).join(' ') || String(actor.id ?? '')
    : 'System';
  return [
    '🚨 <b>Runtime Error Alert</b>',
    `• <b>Time:</b> <code>${esc(errorStamp(at))}</code>`,
    `• <b>Source:</b> <code>${esc(clipText(source, 120))}</code>`,
    `• <b>Actor:</b> ${actor?.id
      ? `<a href="tg://user?id=${actor.id}">${esc(actorName)}</a> (<code>${actor.id}</code>)`
      : esc(actorName)}`,
    chat?.id ? `• <b>Chat:</b> <code>${chat.id}</code>` : null,
    target ? `• <b>Target:</b> <code>${esc(clipText(String(target), 160))}</code>` : null,
    `• <b>Error:</b> <code>${esc(message)}</code>`,
    extraText ? `• <b>Details:</b> <code>${esc(extraText)}</code>` : null,
    stack ? `\n<blockquote expandable><code>${esc(stack)}</code></blockquote>` : null,
    '\nOpen /errors to see the history.',
  ].filter(Boolean).join('\n');
}

/**
 * Save then alert. The alert is best-effort: a channel that is unset, equal to
 * the chat that failed, or unreachable never blocks the log row.
 */
export async function captureError({
  api = null, db = null, error = null, source = 'unknown', actor = null, chat = null, target = null, extra = null,
} = {}) {
  const at = Date.now();
  const id = await logError(db, error, { source, actor, chat, target, extra });
  let channel = null;
  let alerted = false;
  if (api?.sendMessage) {
    try {
      channel = await errorLogChannel(db);
      if (channel && String(channel) !== String(chat?.id ?? '')) {
        await api.sendMessage({
          chat_id: channel,
          text: errorAlertText({ source, error, actor, chat, target, extra, at }),
          parse_mode: 'HTML',
          link_preview_options: { is_disabled: true },
          ...(id ? { reply_markup: { inline_keyboard: [[pbtn('Solved', `err_solve:${id}`, 'success', 'CHECK_CIRCLE')]] } } : {}),
        });
        alerted = true;
      }
    } catch {
      alerted = false;
    }
  }
  return { id, channel, alerted };
}

/** Paginated history, newest first. */
export async function listErrors(db, page = 0) {
  const total = db?.get
    ? Number((await db.get('SELECT COUNT(*) AS c FROM error_logs'))?.c ?? 0)
    : 0;
  const pages = Math.max(Math.ceil(total / ERROR_PAGE_SIZE), 1);
  const current = Math.min(Math.max(Math.trunc(Number(page) || 0), 0), pages - 1);
  const rows = total && db?.all
    ? await db.all(
      `SELECT id, source, message, stack, actor_id, actor_name, chat_id, target, extra, created_at
       FROM error_logs ORDER BY id DESC LIMIT ? OFFSET ?`,
      [ERROR_PAGE_SIZE, current * ERROR_PAGE_SIZE],
    )
    : [];
  return { rows, total, page: current, pages };
}

export async function getError(db, id) {
  if (!db?.get) return null;
  return db.get('SELECT * FROM error_logs WHERE id = ?', [Number(id) || 0]);
}

export async function deleteError(db, id) {
  if (!db?.run) return false;
  await db.run('DELETE FROM error_logs WHERE id = ?', [Number(id) || 0]);
  return true;
}

export async function clearErrors(db) {
  if (!db?.run) return 0;
  const total = Number((await db.get('SELECT COUNT(*) AS c FROM error_logs'))?.c ?? 0);
  await db.run('DELETE FROM error_logs');
  return total;
}

const closeRow = () => [pbtn('Close', 'close', 'danger', 'CLOSE')];

function errorBlock(row) {
  return `<blockquote><b>#${row.id}</b>  •  <code>${esc(row.source)}</code>\n`
    + `${esc(clipText(row.message, 140))}\n`
    + `<i>${esc(errorStamp(row.created_at))} • ${esc(row.actor_name || 'System')}</i></blockquote>`;
}

/**
 * The list card: `🚨 Error Logs`, five blocks, page counter, `#id` buttons, a
 * Newer/Older row and Refresh / Clear All / Close.
 */
export async function errorListCard(db, page = 0, note = '') {
  const state = await listErrors(db, page);
  const blocks = (state.rows ?? []).map(errorBlock);
  const text = [
    '🚨 <b>Error Logs</b>',
    note || null,
    blocks.join('\n') || '✅ <b>No errors. Everything looks healthy.</b>',
    state.total
      ? `<b>Total:</b> <code>${state.total}</code>  •  <b>Page:</b> <code>${state.page + 1}/${state.pages}</code>\nTap a number for full details.`
      : null,
  ].filter(Boolean).join('\n\n');

  const keyboard = [];
  if (state.rows.length) {
    keyboard.push(state.rows.map((row) => pbtn(`#${row.id}`, `err_view:${row.id}:${state.page}`, 'primary')));
  }
  const nav = [];
  if (state.page > 0) nav.push(pbtn('Newer', `err_list:${state.page - 1}`, 'primary', 'BACK_ARROW'));
  if (state.page < state.pages - 1) nav.push(pbtn('Older', `err_list:${state.page + 1}`, 'primary', 'FORWARD_ARROW'));
  if (nav.length) keyboard.push(nav);
  keyboard.push([
    pbtn('Refresh', 'err_list:0', 'success', 'REFRESH'),
    ...(state.total ? [pbtn('Clear All', 'err_ask', 'danger', 'TRASH_DELETE')] : []),
  ]);
  keyboard.push(closeRow());

  return { text, markup: { inline_keyboard: keyboard }, ...state };
}

/** The detail card for one failure, with Back / Delete / Close. */
export async function errorDetailCard(db, id, page = 0) {
  const row = await getError(db, id);
  if (!row) {
    return errorListCard(db, page, '⚠️ <b>That error was already deleted.</b>');
  }
  const lines = [
    `<b>Time:</b> <code>${esc(errorStamp(row.created_at))}</code>`,
    `<b>Source:</b> <code>${esc(row.source)}</code>`,
    `<b>User:</b> ${row.actor_id
      ? `<a href="tg://user?id=${row.actor_id}">${esc(row.actor_name || row.actor_id)}</a> (<code>${row.actor_id}</code>)`
      : esc(row.actor_name || 'System')}`,
    row.chat_id ? `<b>Chat:</b> <code>${row.chat_id}</code>` : null,
    row.target ? `<b>Target:</b> <code>${esc(row.target)}</code>` : null,
  ].filter(Boolean).join('\n');
  const text = [
    `🐞 <b>Error #${row.id}</b>`,
    lines,
    `<b>Message</b>\n<pre>${esc(clipText(row.message, ERROR_TEXT_MAX))}</pre>`,
    row.extra ? `<b>Details</b>\n<pre>${esc(clipText(row.extra, ERROR_EXTRA_MAX))}</pre>` : null,
    row.stack
      ? `<b>Stack trace</b>\n<blockquote expandable><code>${esc(clipText(row.stack, ERROR_STACK_MAX))}</code></blockquote>`
      : null,
  ].filter(Boolean).join('\n\n');

  return {
    text,
    markup: {
      inline_keyboard: [
        [
          pbtn('Back', `err_list:${Math.trunc(Number(page) || 0)}`, 'success', 'BACK_ARROW'),
          pbtn('Delete', `err_del:${row.id}:${Math.trunc(Number(page) || 0)}`, 'danger', 'TRASH_DELETE'),
        ],
        closeRow(),
      ],
    },
    row,
    id: row.id,
    page: Math.trunc(Number(page) || 0),
  };
}

/** `Clear All` asks first: an irreversible delete never happens on one tap. */
export function errorClearPrompt(db, total = 0) {
  return {
    text: `⚠️ <b>Delete every saved error?</b>\n\n<b>Total:</b> <code>${total}</code>`,
    markup: {
      inline_keyboard: [
        [
          pbtn('Yes, clear', 'err_clear', 'danger', 'TRASH_DELETE'),
          pbtn('Keep', 'err_list:0', 'success', 'CHECK_CIRCLE'),
        ],
        closeRow(),
      ],
    },
  };
}
