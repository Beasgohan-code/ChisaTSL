/**
 * Guardian, permit and AFK commands — mirrors `src/plugins/guardian.rs`
 * and the `afk` arm of `src/plugins/manage/mod.rs`.
 */

import { parseGuardianDuration, parseDuration } from './permissions.js';
import { updateGuardianSettings, getGuardianSettings } from './moderation.js';
import { usage, resolveTarget, displayName } from './cmd_helpers.js';

export async function handleGuardianFamily(ctx) {
  const { canonical, args } = ctx;
  if (canonical === 'guard') {
    const mode = args.trim().toLowerCase();
    if (mode === 'on' || mode === 'off') {
      if (mode === 'off') {
        const next = await updateGuardianSettings(ctx.db, ctx.chatId, { enabled: 0 });
        return { ok: true, action: 'guard', enabled: false, settings: next };
      }
      const next = await updateGuardianSettings(ctx.db, ctx.chatId, { enabled: 1 });
      return { ok: true, action: 'guard', enabled: true, settings: next };
    }
    const parsed = parseGuardianDuration(args);
    if (!parsed.ok) return { ok: false, action: 'guard', error: parsed.error };
    const next = await updateGuardianSettings(ctx.db, ctx.chatId, {
      enabled: parsed.seconds ? 1 : 0,
      edit_delay_sec: parsed.seconds,
    });
    return {
      ok: true,
      action: 'guard',
      enabled: Boolean(parsed.seconds),
      seconds: parsed.seconds,
      revision: next.revision,
      settings: next,
    };
  }

  const field = canonical === 'editdelay'
    ? 'edit_delay_sec'
    : canonical === 'mediadelay'
      ? 'media_delay_sec'
      : 'edit_delay_sec';

  if (!args.trim()) {
    const current = await getGuardianSettings(ctx.db, ctx.chatId);
    return { ok: true, action: canonical, settings: current };
  }
  if (args.trim().toLowerCase() === 'off') {
    const next = await updateGuardianSettings(ctx.db, ctx.chatId, { [field]: null });
    return { ok: true, action: canonical, [field]: null, settings: next };
  }
  const parsed = parseGuardianDuration(args);
  if (!parsed.ok) return { ok: false, action: canonical, error: parsed.error };
  const next = await updateGuardianSettings(ctx.db, ctx.chatId, { [field]: parsed.seconds, enabled: 1 });
  return {
    ok: true,
    action: canonical,
    [field]: parsed.seconds,
    seconds: parsed.seconds,
    revision: next.revision,
    settings: next,
  };
}

export async function handlePermitFamily(ctx) {
  if (ctx.canonical === 'permitlist') {
    const rows = ctx.db?.all
      ? await ctx.db.all('SELECT user_id FROM guardian_permits WHERE chat_id = ? ORDER BY created_at ASC', [ctx.chatId])
      : [];
    return { ok: true, action: 'permitlist', users: rows.map((r) => Number(r.user_id)) };
  }
  const target = resolveTarget(ctx.message, ctx.args, ctx.usernameLookup);
  if (!target) return usage(ctx.canonical, `${ctx.canonical} (reply to a user) [duration]`);
  if (ctx.canonical === 'unpermit') {
    await ctx.db?.run?.('DELETE FROM guardian_permits WHERE chat_id = ? AND user_id = ?', [ctx.chatId, target.userId]);
    return { ok: true, action: 'unpermit', user_id: target.userId };
  }
  const token = (ctx.args || '').trim().split(/\s+/).find((t) => /^\d+[smhd]$/.test(t));
  const seconds = token ? parseDuration(token, { minSec: 60, maxSec: 7 * 86400 }) : 3600;
  const expiresAt = Date.now() + (seconds ?? 3600) * 1000;
  await ctx.db?.run?.(
    `INSERT INTO guardian_permits (chat_id, user_id, granted_by, expires_at, created_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(chat_id, user_id) DO UPDATE SET expires_at = excluded.expires_at`,
    [ctx.chatId, target.userId, ctx.userId, expiresAt, Date.now()],
  );
  return { ok: true, action: 'permit', user_id: target.userId, duration_sec: seconds, expires_at: expiresAt };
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
