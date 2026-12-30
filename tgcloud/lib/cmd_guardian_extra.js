/**
 * Guardian, permit and AFK commands — exact port of `src/plugins/guardian.rs`
 * (`on_message` / `configure`) plus the `afk` arm of `src/plugins/manage/mod.rs`.
 *
 * Guardian is its own command family upstream: it is group-only, replies with a
 * `🛡️ <b>Guardian</b>` card, and only the bot owner or an admin holding BOTH
 * Ban users and Add admins rights may configure it. Every reply below is the
 * upstream English literal — Guardian has no catalogued strings.
 */
import { parseGuardianDuration, parseDuration } from './permissions.js';
import { updateGuardianSettings, getGuardianSettings } from './moderation.js';

const HEADER = '🛡️ <b>Guardian</b>';
const card = (body) => `${HEADER}\n\n${body}`;

const GROUP_ONLY = 'Guardian commands are group-only.';
const NOT_AUTHORIZED = 'Only the bot owner, chat owner, or admins with BOTH Ban users and Add admins rights can use Guardian commands. Anonymous senders are not accepted.';
const STORAGE_ERROR = 'Storage operation not confirmed. No success is reported; check Guardian configuration before retrying.';
const DELAY_USAGE = 'Use 1m–6h (for example 5m), or off. /setdelay sets both timers; /editdelay disables the media timer; /mediadelay disables the edit timer.';
const GUARD_USAGE = 'Usage: /guard on or /guard off. Configure timers separately.';
const PERMIT_ARGS = "Reply to a user's message without extra arguments.";
const PERMIT_NO_TARGET = "Reply to an identifiable user's message; anonymous/channel senders cannot be permitted.";
const PERMIT_CAP = 'Permit list is limited to 100 users per chat. Remove a permit first.';
const PERMIT_LIST_USAGE = 'Usage: /permitlist';
const NO_PERMITS = 'No permitted users in this chat.';

const GUARDIAN_COMMANDS = new Set(['guard', 'setdelay', 'editdelay', 'mediadelay', 'permit', 'unpermit', 'permitlist']);

function savedCard(settings) {
  const on = Number(settings?.enabled) === 1 || settings?.enabled === true;
  const edit = Number(settings?.edit_delay_sec ?? 0) || 0;
  const media = Number(settings?.media_delay_sec ?? 0) || 0;
  return card(
    `Saved. Guardian: <b>${on ? 'on' : 'off'}</b>\n`
    + `Edit delay: ${edit}s · Media delay: ${media}s\n`
    + 'Earlier pending jobs are cancelled by this configuration change. '
    + 'Bot needs Delete messages rights. Other moderation rules remain independent.',
  );
}

/** Same character set as `guardian::authority` — verifies rights, never trusts cache. */
async function authorized(api, chatId, userId) {
  if (!api?.getChatMember) return false;
  try {
    const member = await api.getChatMember({ chat_id: chatId, user_id: userId });
    const status = member?.status;
    if (status === 'creator') return true;
    if (status !== 'administrator') return false;
    return Boolean(member.can_restrict_members && member.can_promote_members);
  } catch {
    return false;
  }
}

function permitTarget(message) {
  const replied = message?.reply_to_message;
  if (!replied || replied.sender_chat) return null;
  const user = replied.from;
  if (!user?.id) return null;
  return user;
}

const isGroup = (message) => message?.chat?.type === 'group' || message?.chat?.type === 'supergroup';

function parseOnOff(raw) {
  const value = String(raw ?? '').trim().toLowerCase();
  if (['on', 'enable', 'enabled', 'yes', 'true', '1'].includes(value)) return true;
  if (['off', 'disable', 'disabled', 'no', 'false', '0'].includes(value)) return false;
  return null;
}

/**
 * `guardian::configure` — one entry point for every Guardian command.
 * Returns the replied text (already wrapped in the Guardian card).
 */
export async function configureGuardian(ctx) {
  const { canonical, args = '', chatId, api, db } = ctx;
  const raw = args.trim();

  if (canonical === 'permitlist') {
    if (raw) return PERMIT_LIST_USAGE;
    const rows = db?.all
      ? await db.all('SELECT user_id FROM guardian_permits WHERE chat_id = ? ORDER BY created_at ASC', [chatId])
      : [];
    if (!rows.length) return NO_PERMITS;
    return `Permitted user IDs:\n${rows.map((row) => `<code>${row.user_id}</code>`).join('\n')}`;
  }

  if (canonical === 'permit' || canonical === 'unpermit') {
    if (raw) return PERMIT_ARGS;
    const target = permitTarget(ctx.message);
    if (!target) return PERMIT_NO_TARGET;
    if (canonical === 'permit') {
      const existing = db?.all
        ? await db.all('SELECT user_id FROM guardian_permits WHERE chat_id = ?', [chatId])
        : [];
      const already = existing.some((row) => Number(row.user_id) === Number(target.id));
      if (!already && existing.length >= 100) return PERMIT_CAP;
      await db?.run?.(
        `INSERT INTO guardian_permits (chat_id, user_id, granted_by, expires_at, created_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(chat_id, user_id) DO UPDATE SET expires_at = excluded.expires_at`,
        [chatId, target.id, ctx.userId ?? 0, null, Date.now()],
      );
    } else {
      await db?.run?.('DELETE FROM guardian_permits WHERE chat_id = ? AND user_id = ?', [chatId, target.id]);
    }
    return savedCard(await getGuardianSettings(db, chatId));
  }

  if (canonical === 'guard') {
    const want = parseOnOff(raw);
    if (want === null) return GUARD_USAGE;
    const next = await updateGuardianSettings(db, chatId, { enabled: want ? 1 : 0 });
    return savedCard(next);
  }

  // setdelay (both), editdelay (edits only), mediadelay (media only).
  const parsed = parseGuardianDuration(raw);
  if (!parsed.ok) return DELAY_USAGE;
  const seconds = parsed.seconds ?? 0;
  const patch = canonical === 'mediadelay'
    ? { media_delay_sec: seconds, edit_delay_sec: 0 }
    : canonical === 'editdelay'
      ? { edit_delay_sec: seconds, media_delay_sec: 0 }
      : { edit_delay_sec: seconds, media_delay_sec: seconds };
  const next = await updateGuardianSettings(db, chatId, { ...patch, enabled: seconds > 0 ? 1 : 0 });
  return savedCard(next);
}

export async function handleGuardianFamily(ctx) {
  const { canonical, chatId, api } = ctx;
  if (!GUARDIAN_COMMANDS.has(canonical)) {
    return { ok: false, action: canonical, error: 'not_guardian_command', text: card('Unknown Guardian command.') };
  }
  if (!isGroup(ctx.message)) {
    return { ok: false, action: canonical, error: 'group_only', text: card(GROUP_ONLY) };
  }
  // Anonymous channel senders are never attributable, so they can never configure.
  if (ctx.message?.sender_chat) {
    return { ok: false, action: canonical, error: 'not_authorized', text: card(NOT_AUTHORIZED) };
  }
  const permitted = Boolean(ctx.isSudo) || (await authorized(api, chatId, ctx.userId));
  if (!permitted) {
    return { ok: false, action: canonical, error: 'not_authorized', text: card(NOT_AUTHORIZED) };
  }
  let text;
  try {
    text = await configureGuardian(ctx);
  } catch {
    return { ok: false, action: canonical, error: 'storage_unconfirmed', text: card(STORAGE_ERROR) };
  }
  const settings = await getGuardianSettings(ctx.db, chatId);
  return {
    ok: true,
    action: canonical === 'permitlist' ? 'permitlist' : canonical,
    text,
    seconds: Number(settings?.edit_delay_sec ?? 0) || undefined,
    enabled: Number(settings?.enabled) === 1,
    revision: settings?.revision,
    settings,
  };
}

/** `/permit`, `/unpermit`, `/permitlist` keep their own handler entry point. */
export async function handlePermitFamily(ctx) {
  return handleGuardianFamily(ctx);
}

export async function handleAfk(ctx) {
  const reason = ctx.args?.trim() || 'AFK';
  if (ctx.canonical === 'on' || ctx.canonical === 'off') {
    return { ok: true, action: 'afk_toggle', value: ctx.canonical === 'on' };
  }
  await ctx.db?.run?.(
    `INSERT INTO afk_state (chat_id, user_id, reason, started_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(chat_id, user_id) DO UPDATE SET reason = excluded.reason, started_at = excluded.started_at`,
    [ctx.chatId, ctx.userId, reason, Date.now()],
  );
  return { ok: true, action: 'afk', user_id: ctx.userId, reason };
}

export { parseGuardianDuration, parseDuration };
