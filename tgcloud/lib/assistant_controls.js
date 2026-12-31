/**
 * Owner-only, read-only assistant operations (`src/plugins/assistant_controls.rs`).
 *
 * Upstream keeps MTProto clients in process; the Serverless control plane has no
 * MTProto client at all, which is exactly upstream's non-`mtproto` build: no
 * connected client, no local health flag, no session ever leaves the deployment.
 * The cards, pages and copy below are the upstream English literals — this plugin
 * has never been localized.
 *
 * Every answer is derived from the control plane's own tables:
 * `assistant_assignments` (sticky slots) and `playback_sessions`
 * (which assistant an active call uses). Nothing is mutated.
 */

export const PAGE_SIZE = 8;

export const HELP = '<b>🎛 Assistant control panel · owners</b>\n\n<b>In private with the bot</b>\n<code>/assistants [page]</code> — configured slots, connection/health and load counters\n<code>/assistant INDEX</code> — one assistant\'s details and next steps\n\n<b>In a managed group</b>\n<code>/assistantcheck [INDEX]</code> — inspect the active call\'s assistant, or the existing sticky assignment; an explicit index only selects a diagnostic target\n\n<code>/assistanthelp</code> — this guide\n\n<i>Read-only: no assignment changes, forced health flags, joins, leaves or playback interruption. Fleet information is private-chat-only. Health/counters are local observations, not proof of Telegram authorization, voice readiness or sound. Group checks use fresh Bot API membership observations with bounded timeouts. Session strings are never displayed. English interface.</i>';

export const OWNER_ONLY = '🚫 Assistant controls are for configured bot owners only.';
export const PRIVATE_ONLY = 'Open a private chat with me for /assistants or /assistant INDEX. Use /assistantcheck here for this group only.';
export const GROUP_ONLY_CHECK = "Run /assistantcheck in the group you want to inspect. It never accepts another group's ID.";
export const NO_ASSIGNMENT = 'No active-call or sticky assistant assignment for this group. Nothing was allocated. An owner can inspect a configured slot with /assistantcheck INDEX.';
export const NOT_CONFIGURED = 'That assistant slot is not configured. Use /assistants.';
export const NOT_CONFIGURED_UNCHANGED = 'That assistant slot is not configured. No assignment was changed.';
export const BAD_INDEX = 'Use /assistant INDEX, for example /assistant 1. See /assistants for slots.';
export const BAD_CHECK_INDEX = 'Use /assistantcheck or /assistantcheck INDEX (positive slot number only).';

/** `parse_positive` — digits only, strictly positive. */
export function parsePositive(value) {
  const raw = String(value ?? '').trim();
  if (!raw || !/^[0-9]+$/.test(raw)) return null;
  const parsed = Number(raw);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

/** `page_bounds` — `[page, pages, startIndex]`, or null when the page is invalid. */
export function pageBounds(args, total) {
  const page = String(args ?? '').trim() === '' ? 1 : parsePositive(args);
  if (!page) return null;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  if (page > pages) return null;
  return [page, pages, (page - 1) * PAGE_SIZE];
}

/** `health_label`. */
export function healthLabel(healthy, connected) {
  if (healthy && connected) return '🟢 locally healthy / client present';
  if (connected) return '🟡 unhealthy / client present';
  return '🔴 no connected client';
}

/** `next_step`. */
export function nextStep(healthy, connected) {
  if (!connected) {
    return 'Check deployment MTProto support, configured sessions and startup authorization. Never paste a session into chat.';
  }
  if (!healthy) {
    return 'Review sanitized deployment logs and account authorization. Do not force the health flag or reassign an active call.';
  }
  return 'Run /assistantcheck in the target group. A healthy client does not prove membership, voice-chat availability or audio delivery.';
}

/** `member_label` for a Bot API `ChatMember`. */
export function memberLabel(member) {
  switch (member?.status) {
    case 'creator': return 'group owner';
    case 'administrator': return 'administrator';
    case 'member': return 'member';
    case 'restricted': return 'restricted (voice permission not established)';
    case 'left': return 'not a member';
    case 'kicked': return 'banned';
    default: return 'unknown';
  }
}

/** `bot_rights` for the bot's own `ChatMember`. */
export function botRights(member) {
  if (!member) return 'Bot permissions: unknown — no rights assumed';
  if (member.status === 'creator') return 'Bot permissions: group owner';
  if (member.status === 'administrator') {
    const yes = (value) => (value ? 'yes' : 'no');
    return `Bot permissions: invite users ${yes(member.can_invite_users)} · manage video chats ${yes(member.can_manage_video_chats)}`;
  }
  return 'Bot is not an admin; membership reads/invite preparation may fail. Grant only the permissions needed.';
}

/** Distinct assistant slots the control plane has observed. */
async function configuredSlots(db) {
  if (!db?.all) return [];
  const rows = await db.all(
    'SELECT assistant_index, COUNT(*) AS assignments FROM assistant_assignments GROUP BY assistant_index ORDER BY assistant_index ASC',
  );
  return rows.map((row) => ({
    index: Number(row.assistant_index),
    assignments: Number(row.assignments ?? 0),
  }));
}

/** Calls currently pinned to `index` (`playback_sessions` × sticky assignment). */
async function activeCallsFor(db, index) {
  if (!db?.get) return 0;
  const row = await db.get(
    `SELECT COUNT(*) AS total FROM playback_sessions s
     JOIN assistant_assignments a ON a.chat_id = s.chat_id
     WHERE a.assistant_index = ? AND s.status IN ('playing','paused','buffering')`,
    [index],
  );
  return Number(row?.total ?? 0);
}

const isPrivate = (ctx) => String(ctx.message?.chat?.type ?? '') === 'private';
const isGroup = (ctx) => ['group', 'supergroup'].includes(String(ctx.message?.chat?.type ?? ''));

/**
 * `/assistants [page]`, `/assistant INDEX`, `/assistantcheck [INDEX]`,
 * `/assistanthelp` — `assistant_controls::handle`.
 */
export async function handleAssistantControls(ctx) {
  const cmd = ctx.canonical;
  const args = String(ctx.args ?? '');

  // The sudo list is the owner set in the Serverless build.
  if (!ctx.isSudo) return { ok: false, action: cmd, text: OWNER_ONLY };

  if (cmd === 'assistanthelp' || ['help', '-h', '--help'].includes(args.trim())) {
    return { ok: true, action: cmd, text: HELP };
  }

  const slots = await configuredSlots(ctx.db);
  const total = slots.length;
  // No MTProto client exists in an isolate, so nothing is locally connected.
  const healthyCount = 0;

  if (cmd !== 'assistantcheck') {
    if (!isPrivate(ctx)) return { ok: true, action: cmd, text: PRIVATE_ONLY };

    if (cmd === 'assistants') {
      const bounds = pageBounds(args, total);
      if (!bounds) {
        return { ok: true, action: cmd, text: 'Invalid page. Use /assistants or /assistants 2.' };
      }
      const [page, pages, start] = bounds;
      let text = `<b>🎛 Assistants · ${page}/${pages}</b>\nConfigured: ${total} · local healthy flags: ${healthyCount}\n\n`;
      if (total === 0) {
        text += 'No assistant slots configured. Configure sessions securely in the deployment environment, not in Telegram.\n';
      }
      for (const slot of slots.slice(start, start + PAGE_SIZE)) {
        const calls = await activeCallsFor(ctx.db, slot.index);
        text += `<b>#${slot.index}</b> ${healthLabel(false, false)}\nCall counter: ${calls} · sticky groups: ${slot.assignments}\n`;
      }
      text += '\nUse /assistant INDEX for next steps. Counters are approximate, process-local snapshots, not proof of live calls. No state was changed.';
      if (page < pages) text += `\nNext: <code>/assistants ${page + 1}</code>`;
      if (page > 1) text += `\nPrevious: <code>/assistants ${page - 1}</code>`;
      return { ok: true, action: cmd, text };
    }

    const index = parsePositive(args);
    if (!index) return { ok: true, action: cmd, text: BAD_INDEX };
    const slot = slots.find((entry) => entry.index === index);
    if (!slot) return { ok: true, action: cmd, text: NOT_CONFIGURED };
    const calls = await activeCallsFor(ctx.db, index);
    const text = `<b>🎛 Assistant #${index}</b>\n\n${healthLabel(false, false)}\nMTProto compiled: false\nCall counter: ${calls}\nSticky group assignments: ${slot.assignments}\n\n<b>Next step</b>\n${nextStep(false, false)}\n\n<i>Read-only local snapshot. No credentials, dialogs or cross-group identifiers displayed.</i>`;
    return { ok: true, action: cmd, text };
  }

  // /assistantcheck — this group only.
  if (!isGroup(ctx)) return { ok: true, action: cmd, text: GROUP_ONLY_CHECK };

  const activeRow = await ctx.db?.get?.(
    `SELECT a.assistant_index FROM playback_sessions s
     JOIN assistant_assignments a ON a.chat_id = s.chat_id
     WHERE s.chat_id = ? AND s.status IN ('playing','paused','buffering')`,
    [ctx.chatId],
  );
  const stickyRow = await ctx.db?.get?.(
    'SELECT assistant_index FROM assistant_assignments WHERE chat_id = ?',
    [ctx.chatId],
  );
  const active = activeRow ? Number(activeRow.assistant_index) : null;
  const sticky = stickyRow ? Number(stickyRow.assistant_index) : null;

  let index;
  let source;
  if (args.trim() === '') {
    if (active == null && sticky == null) return { ok: true, action: cmd, text: NO_ASSIGNMENT };
    index = active ?? sticky;
    source = active != null ? 'active call record' : 'sticky assignment';
  } else {
    const explicit = parsePositive(args);
    if (!explicit) return { ok: true, action: cmd, text: BAD_CHECK_INDEX };
    index = explicit;
    source = 'explicit diagnostic target; assignment unchanged';
  }

  const slot = slots.find((entry) => entry.index === index);
  if (!slot) return { ok: true, action: cmd, text: NOT_CONFIGURED_UNCHANGED };

  const healthy = false;
  const connected = false;
  let text = `<b>🔎 Group assistant check · #${index}</b>\nSelection: ${source}\n${healthLabel(healthy, connected)}\n`;
  if (active != null) text += `Active call record uses assistant #${active}.\n`;
  if (sticky != null) text += `Sticky assignment: #${sticky}.\n`;
  if (active != null && sticky != null && active !== sticky) {
    text += '⚠️ Call and sticky assignment differ. This check will not reconcile or reassign them.\n';
  }

  if (!healthy || !connected) {
    text += '\nFresh membership checks skipped: the assistant is not locally healthy and connected. Inspect /assistant INDEX privately. No health flags or playback state were changed.';
    return { ok: true, action: cmd, text };
  }

  // Unreachable without MTProto, kept so the shape matches upstream if a client appears.
  const assistantId = 0;
  const botId = Number(ctx.botId ?? 0);
  const assistantMember = assistantId && ctx.api?.getChatMember
    ? await ctx.api.getChatMember({ chat_id: ctx.chatId, user_id: assistantId }).catch(() => null)
    : null;
  const botMember = botId && ctx.api?.getChatMember
    ? await ctx.api.getChatMember({ chat_id: ctx.chatId, user_id: botId }).catch(() => null)
    : null;
  text += `\n<b>Fresh membership observations</b>\nAssistant: ${assistantMember ? memberLabel(assistantMember) : 'unknown — timeout, unavailable identity or API refusal'}\n`;
  text += botRights(botMember);
  text += '\n\n<i>This does not test MTProto authorization, an open voice chat, ability to speak or audible playback. No invite links were created, and no account joined, left or changed assignment.</i>';
  return { ok: true, action: cmd, text };
}
