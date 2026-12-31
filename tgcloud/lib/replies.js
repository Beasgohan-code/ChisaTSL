/**
 * Reply renderer — turns every handler result into the upstream Telegram answer.
 *
 * Handlers return structured results; this module maps them onto the exact
 * `strings/langs/*.yml` templates so a command never finishes silently.
 * `renderReply()` returns `{ text, markup?, alert? }` or `null` when the
 * handler already sent its own message.
 */
import { tr, trf, tm } from './i18n.js';
import { escapeHtml, pe } from './premium_emoji.js';
import { pbtn, fmtSecs, mainRows, nowPlayingStateBody } from './panels.js';
import { toSmallCaps } from './help.js';

const ON_OFF = (value, lang) => (value ? tr('manage_on', lang) : tr('manage_off', lang));

/**
 * `manage::handle_toggle` wraps `manage_usage_toggle` in `manage_usage` and escapes
 * it, so Telegram never sees `<on|off>` as a tag.
 */
const toggleUsage = (cmd, lang) =>
  trf('manage_usage', lang, [escapeHtml(trf('manage_usage_toggle', lang, [cmd]))]);

/** Commands whose only argument is `on|off`, so usage is `manage_usage_toggle`. */
const TOGGLE_USAGE_COMMANDS = new Set([
  'welcome', 'goodbye', 'welcomemute', 'cleanwelcome', 'cleangoodbye',
  'cleanservice', 'antiedit', 'abuse', 'nsfw', 'biolink', 'cleanblue',
  'ignoreblue', 'unignoreblue', 'msgdelete', 'mediadelete', 'joinrequest',
  'autodemote', 'setautodemote', 'rmnight', 'setsticker', 'instantplay',
]);

function userCode(result) {
  return `<code>${result.user_id ?? result.chat_id ?? 0}</code>`;
}

/** `LoopMode` → the label upstream prints inside `admin_loop_mode`. */
function loopModeLabel(mode, lang) {
  const text = String(mode ?? 'Off');
  if (text === 'Off') return tr('admin_27', lang);
  return text;
}

/** `panels.spawn_now_playing` — caption + live player keyboard. */
export function nowPlayingReply(payload, lang) {
  const track = payload?.track ?? {};
  const tracks = Array.isArray(payload?.tracks) ? payload.tracks : [track];
  const paused = Boolean(payload?.paused);
  const autoplay = payload?.autoplay !== false;
  const total = Number(track.duration_secs ?? 0);
  return {
    text: nowPlayingStateBody({ track, tracks, autoplay, paused, lang }),
    markup: {
      inline_keyboard: mainRows({
        chatId: 0,
        vidid: String(track.id ?? '0'),
        played: '00:00',
        duration: fmtSecs(total),
        percent: 0,
        paused,
        autoplay,
        lang,
      }),
    },
  };
}

/** `sudo::format_id_list` — ✅ small-caps title, first 100 ids, `sudo_more` tail. */
function idList(ids, titleKey, emptyKey, lang) {
  const unique = [...new Set((Array.isArray(ids) ? ids : []).map((id) => Number(id)))].sort((a, b) => a - b);
  if (!unique.length) {
    return `${pe('CHECK_CIRCLE')} <b>${toSmallCaps(tr(titleKey, lang))}</b>\n\n${tr(emptyKey, lang)}`;
  }
  const body = unique.slice(0, 100).map((id) => `• <code>${id}</code>`).join('\n');
  const more = unique.length > 100 ? trf('sudo_more', lang, [unique.length - 100]) : '';
  return `${pe('CHECK_CIRCLE')} <b>${toSmallCaps(tr(titleKey, lang))}</b> (${unique.length})\n${body}${more}`;
}

function listText(rows, mapRow, empty) {
  if (!rows || !rows.length) return empty;
  return rows.map(mapRow).join('\n');
}

/**
 * Commands handed to the persistent runtime. Every one of them now has its own
 * upstream-shaped answer, so this map stays empty on purpose: a command that
 * slips in here would fall back to a meaningless header card.
 */
const RUNTIME_COMMANDS = {};

/** Plain on/off feature toggles (`manage_toggle_set`). */
const TOGGLE_LABELS = {
  antiedit: 'Anti-edit',
  approval: 'Approval',
  biofree: 'Bio-free',
  biounfree: 'Bio-unfree',
  ignoreblue: 'Ignore-blue',
  joinrequest: 'Join-request',
  mediadelete: 'Media delete',
  mediastatus: 'Media status',
  msgdelete: 'Message delete',
  msgstatus: 'Message status',
  nightmode: 'Night mode',
  nsfw: 'NSFW',
  nsfwfree: 'NSFW-free',
  nsfwunfree: 'NSFW-unfree',
  raid: 'Raid mode',
  reports: 'Reports',
  djauto: 'DJ auto',
  stickers: 'Stickers',
  strongwarn: 'Strong warns',
  videomode: 'Video mode',
};

export function renderReply({ canonical, result, lang = 'en', premium = true } = {}) {
  if (!result) return null;
  const r = result;

  // Denials and pre-flight gates.
  if (r.action === 'sudo_only') return { text: tr('sudo_only', lang) };
  if (r.action === 'admin_only') return { text: tr('admin_only', lang) };
  if (r.action === 'command_disabled') return { text: tr('disabled_command', lang) };
  if (r.action === 'ignored_maintenance') return { text: tr('maintenance_mode', lang) };
  if (r.action === 'ignored_blacklisted_chat' || r.action === 'ignored_blocked_user') return null;
  if (r.action === 'pass' || r.action === 'ignored') return null;
  if (r.action === 'unhandled') return null;

  // Sudo toggles use `sudo_usage_toggle` (`sudo/mod.rs` `toggle_arg`).
  if (r.error === 'usage' && ['logger', 'autoend'].includes(canonical)) {
    return { text: trf('sudo_usage_toggle', lang, [canonical]) };
  }
  // `warn`/`dwarn` share `manage_usage_warn` with the command name substituted.
  if (r.error === 'usage' && ['warn', 'dwarn'].includes(canonical)) {
    const body = trf('manage_usage_warn', lang, [canonical]);
    return { text: trf('manage_usage', lang, [escapeHtml(body)]) };
  }
  // `/reboot` refusals use the playback wording (`admin_playback_only`).
  if (r.error === 'admin_playback_only') return { text: tr('admin_playback_only', lang) };
  // `do_broadcast` answers `sudo_broadcast_usage`, not the generic `manage_usage`.
  if (r.error === 'usage' && canonical === 'broadcast') {
    return { text: tr('sudo_broadcast_usage', lang) };
  }
  // `play::handle_video_limit_command` has its own usage lines.
  if (r.error === 'usage' && canonical === 'videomode') return { text: tr('videomode_usage', lang) };
  if (r.error === 'usage' && canonical === 'set_video_limit') {
    return { text: tr('video_limit_usage', lang) };
  }

  // `/get_var`, `/set_var`, `/del_var` have their own upstream usage template.
  if (r.error === 'usage' && ['get_var', 'set_var', 'del_var'].includes(canonical)) {
    return { text: trf('sudo_usage_var', lang, [r.cmd ?? canonical, r.value_suffix ?? '']) };
  }

  // A handler may name the exact upstream usage template (`sudo_usage_chat_id`).
  // `manage::handle_mode` names its own usage template.
  if (r.error === 'usage' && r.mode_label) {
    const body = trf('manage_usage_mode', lang, [r.mode_label, (r.allowed || []).join('|')]);
    return { text: trf('manage_usage', lang, [escapeHtml(body)]) };
  }
  if (r.error === 'usage' && r.usage_key) {
    return { text: trf(r.usage_key, lang, [canonical]) };
  }
  // Usage errors prefer the per-command `manage_usage_*` template.
  if (r.error === 'usage') {
    // A handler that already knows the exact upstream literal keeps it (antiflood).
    if (r.text) return { text: r.text, markup: r.markup };
    // Plain on/off toggles answer `manage_usage_toggle` (`handle_toggle`).
    if (TOGGLE_USAGE_COMMANDS.has(canonical)) return { text: toggleUsage(canonical, lang) };
    const specific = `manage_usage_${canonical}`;
    if (tr(specific, lang) !== specific) {
      // Usage templates take `{0}` = command, then optional hint slots.
      return { text: tm(specific, lang, [`/${canonical}`, '', '', '']) };
    }
    return { text: trf('manage_usage', lang, [`/${canonical}`]) };
  }

  // A handler that authored its own refusal text wins over the generic case.
  // (`/update`/`/gitpull` still append their repository footer in their case.)
  if (r.text && !r.error && r.ok === false && !['update', 'gitpull', 'up'].includes(canonical)) {
    return { text: r.text, ...(r.markup ? { markup: r.markup } : {}) };
  }
  switch (canonical) {
    // ── Music / playback (jobs handed to the persistent runtime) ──
    case 'play':
    case 'playforce':
    case 'stream':
    case 'streamforce':
    case 'cplay':
    case 'cplayforce':
    case 'cstream':
    case 'cstreamforce': {
      // `play/mod.rs:256-296` refusals run before the job is queued.
      if (r.state === 'force_admin_only') return { text: tr('force_play_admin_only', lang) };
      if (r.state === 'admins_only') return { text: tr('play_admins_only', lang) };
      if (r.state === 'videomode_disabled') return { text: tr('videomode_disabled_play', lang) };
      return { text: tr('play_1', lang) };
    }
    case 'pause':
      // `admins/mod.rs:101` — `admin_1` when already paused, else `admin_2`.
      return {
        text: r.state === 'already'
          ? tr('admin_1', lang)
          : trf('admin_2', lang, [escapeHtml(String(r.user ?? ''))]),
      };
    case 'resume':
      return {
        text: r.state === 'already'
          ? tr('admin_3', lang)
          : trf('admin_4', lang, [escapeHtml(String(r.user ?? ''))]),
      };
    case 'vcmute':
      return {
        text: r.state === 'already'
          ? tr('admin_5', lang)
          : trf('admin_6', lang, [escapeHtml(String(r.user ?? ''))]),
      };
    case 'vcunmute':
      return {
        text: r.state === 'already'
          ? tr('admin_7', lang)
          : trf('admin_8', lang, [escapeHtml(String(r.user ?? ''))]),
      };
    case 'stop':
      return { text: trf('admin_9', lang, [escapeHtml(String(r.user ?? ''))]) };
    case 'skip': {
      if (r.state === 'looped') return { text: tr('admin_12', lang) };
      if (r.state === 'ended' || !r.next) {
        return { text: trf('admin_10', lang, [escapeHtml(String(r.user ?? ''))]) };
      }
      return nowPlayingReply(r.next, lang);
    }
    case 'shuffle': {
      if (r.state === 'empty') return { text: tr('admin_21', lang) };
      return {
        text: trf('admin_23', lang, [escapeHtml(String(r.user ?? ''))]) + ` (${Number(r.count ?? 0)})`,
      };
    }
    case 'loop':
      return {
        text: `${pe('REPEAT')} ${trf('admin_loop_mode', lang, [
          escapeHtml(loopModeLabel(r.mode, lang)), escapeHtml(String(r.user ?? '')),
        ])}`,
      };
    case 'seek':
    case 'seekback': {
      if (r.state === 'nothing_playing') return { text: tr('admin_30', lang) };
      if (r.error === 'usage') return { text: tr('admin_28', lang) };
      return {
        text: `${pe('FORWARD_ARROW')} ${trf('admin_seeked', lang, [
          escapeHtml(fmtSecs(Number(r.position_sec ?? 0))), escapeHtml(String(r.user ?? '')),
        ])}`,
      };
    }
    case 'voteskip': {
      if (r.state === 'recorded') {
        return {
          text: `${pe('USERS_GROUP')} ${trf('admin_voteskip_recorded', lang, [r.count, r.required])}`,
        };
      }
      if (r.state === 'passed_ended' || !r.next) {
        return {
          text: `${pe('CHECK_CIRCLE')} ${trf('admin_voteskip_passed_ended', lang, [r.count, r.required])}`,
        };
      }
      return nowPlayingReply(r.next, lang);
    }
    case 'queue': {
      const total = Number(r.total ?? 0);
      if (!total) return { text: tr('queue_2', lang) };
      const header = trf('queued_tracks_title', lang, ['♪', total]);
      const rows = listText(r.tracks || [], (track, index) => {
        const title = escapeHtml(String(track.title ?? 'Unknown').slice(0, 60));
        const dur = track.duration_label ?? track.duration ?? '';
        return `${index + 1}. <b>${title}</b> <code>${escapeHtml(String(dur))}</code>`;
      }, '');
      return { text: `${header}${rows}`, count: total };
    }
    case 'playlist': {
      // `play::handle_playlist_command` — title, up to 30 numbered rows, "more"
      // line, delete hint, and the plplay/close keyboard.
      const items = Array.isArray(r.items) ? r.items : [];
      if (!items.length) return { text: tr('playlist_empty', lang) };
      const lines = [trf('playlist_title', lang, [pe('QUEUE_LIST'), items.length])];
      for (const [index, item] of items.slice(0, 30).entries()) {
        const title = escapeHtml(String(item.title ?? item.vidid ?? ''));
        lines.push(`<b>${index + 1}.</b> ${title} <code>[${escapeHtml(String(item.vidid ?? ''))}]</code>`);
      }
      if (items.length > 30) lines.push(trf('playlist_more', lang, [items.length - 30]));
      lines.push(tr('playlist_delete_hint', lang));
      return {
        text: lines.join('\n'),
        markup: {
          inline_keyboard: [
            [
              pbtn(tr('playlist_play_audio_btn', lang), 'plplay a', 'primary', 'PLAY'),
              pbtn(tr('playlist_play_video_btn', lang), 'plplay v', 'primary', 'PLAY'),
            ],
            [pbtn(tr('CLOSE_BUTTON', lang), 'close', 'danger', 'CLOSE')],
          ],
        },
      };
    }
    case 'addplaylist': {
      return {
        text: r.added
          ? tm('admin_playlist_added', lang, [escapeHtml(String(r.title ?? r.vidid ?? ''))])
          : tr('admin_playlist_already', lang),
      };
    }
    case 'delplaylist': {
      switch (r.state) {
        case 'empty':
          return { text: tr('playlist_already_empty', lang) };
        case 'deleted_all':
          return { text: trf('playlist_deleted_all', lang, [r.deleted ?? 0]) };
        case 'removed':
          return { text: trf('playlist_removed', lang, [escapeHtml(String(r.title ?? ''))]) };
        case 'removed_song':
          return { text: tr('playlist_removed_song', lang) };
        case 'song_not_found':
          return { text: tr('playlist_song_not_found', lang) };
        case 'no_song_number':
          return { text: trf('playlist_no_song_number', lang, [r.index ?? 0, r.total ?? 0]) };
        case 'vid_not_found':
          return { text: tr('playlist_vid_not_found', lang) };
        default:
          return { text: tr('deleteplaylist_usage', lang) };
      }
    }
    case 'playplaylist': {
      switch (r.state) {
        case 'group_only':
          return { text: tr('playplaylist_group_only', lang) };
        case 'admins_only':
          return { text: tr('play_admins_only', lang) };
        case 'videomode_disabled':
          return { text: tr('videomode_disabled_playlist', lang) };
        case 'empty':
          return { text: tr('playlist_empty_nothing', lang) };
        default:
          return {
            text: `${trf('playlist_queued', lang, [pe('QUEUE_LIST'), r.queued ?? 0,
              r.media_mode === 'video' ? tr('playlist_queued_video_suffix', lang) : ''])}`,
          };
      }
    }
    case 'sh':
      // `sudo/mod.rs:784` — the isolate cannot spawn a shell, so the answer is
      // the upstream `sudo_sh_error` template with the real reason.
      return { text: trf('sudo_sh_error', lang, [escapeHtml(String(r.detail ?? ''))]) };
    case 'channelplay': {
      // `play::handle_channelplay` — disabled / linked / not-a-chat / no access /
      // save failure, else the `cplay_1` usage text.
      switch (r.state) {
        case 'disabled':
          return { text: tr('cplay_7', lang) };
        case 'not_channel':
          return { text: tr('channelplay_not_channel', lang) };
        case 'no_access':
          return {
            text: trf('channelplay_no_access', lang, [r.chat_id ?? '', escapeHtml(String(r.detail ?? ''))]),
          };
        case 'save_failed':
          return { text: trf('channelplay_save_failed', lang, [escapeHtml(String(r.detail ?? ''))]) };
        case 'linked':
          return {
            text: trf('channelplay_linked', lang, [pe('CHECK_CIRCLE'), r.chat_id ?? '']),
          };
        default:
          return { text: trf('cplay_1', lang, [r.chat_id ?? '', 'channelplay']) };
      }
    }
    case 'botperms': {
      // `manage/mod.rs:2398` — pretty JSON of the bot's member record.
      const member = r.member;
      if (!member) return { text: r.text ?? 'Bot permissions could not be fetched.' };
      const snapshot = {
        status: member.status ?? 'unknown',
        can_invite_users: member.can_invite_users ?? null,
        can_manage_video_chats: member.can_manage_video_chats ?? null,
        can_delete_messages: member.can_delete_messages ?? null,
        can_restrict_members: member.can_restrict_members ?? null,
        can_pin_messages: member.can_pin_messages ?? null,
      };
      return {
        text: `<b>Current bot membership and permissions</b>\n<pre>${escapeHtml(JSON.stringify(snapshot, null, 2))}</pre>`,
      };
    }
    case 'identify':
      // No upstream handler; the current queue head is the honest answer.
      if (r.state === 'nothing_playing' || !r.title) return { text: tr('queue_2', lang) };
      return { text: `${pe('MUSIC_NOTE')} <b>${escapeHtml(String(r.title))}</b>${r.vidid ? ` <code>[${escapeHtml(String(r.vidid))}]</code>` : ''}` };
    case 'dj':
      return {
        text: `${pe('CHECK')} ${trf('manage_toggle_status', lang, [
          'DJ mode',
          r.mode ? tr('enabled_caps', lang) : tr('disabled_caps', lang),
        ])}${Array.isArray(r.djs) && r.djs.length ? `\n${listText(r.djs, (dj) => `• <code>${dj.user_id}</code>`, '')}` : `\n${tr('manage_none', lang)}`}`,
      };
    case 'lyrics':
    case 'lyrics_text': {
      // `tools/mod.rs:602` — bare `/lyrics` is the synced-lyrics status panel.
      if (r.state !== 'status') return { text: tr('lyrics_2', lang) };
      const body = trf('lyrics_status_panel', lang, [
        pe('MUSIC_NOTE'),
        r.enabled ? tr('enabled_caps', lang) : tr('disabled_caps', lang),
        escapeHtml(String(r.lang ?? 'auto')),
      ]);
      return {
        text: body,
        markup: {
          inline_keyboard: [
            [
              pbtn(tr(r.enabled ? 'lyrics_on_btn' : 'lyrics_turn_on_btn', lang), 'lyrics|on', 'success', 'CHECK_CIRCLE'),
              pbtn(tr(r.enabled ? 'lyrics_turn_off_btn' : 'lyrics_off_btn', lang), 'lyrics|off', 'danger', 'BAN_BLOCK'),
            ],
            [pbtn(tr('CLOSE_BUTTON', lang), 'close', 'danger', 'CLOSE')],
          ],
        },
      };
    }
    case 'lyrics_on':
    case 'lyrics_off':
      return {
        text: trf('lyrics_toggled', lang, [
          pe(r.enabled ? 'CHECK_CIRCLE' : 'BAN_BLOCK'),
          tr(r.enabled ? 'enabled_word' : 'disabled_word', lang),
        ]),
      };
    case 'lyrics_lang': {
      if (r.state === 'set') {
        return { text: trf('lyrics_lang_set', lang, [pe('CHECK_CIRCLE'), escapeHtml(String(r.lang ?? ''))]) };
      }
      return {
        text: trf('lyrics_lang_panel', lang, [pe('MUSIC_NOTE'), escapeHtml(String(r.lang ?? 'auto'))]),
        markup: {
          inline_keyboard: [
            [
              pbtn(tr('lyrics_lang_auto_btn', lang), 'lyricslang|auto', 'success', null),
              pbtn(tr('lyrics_lang_hindi_btn', lang), 'lyricslang|hindi', 'success', null),
              pbtn(tr('lyrics_lang_english_btn', lang), 'lyricslang|english', 'success', null),
            ],
            [pbtn(tr('CLOSE_BUTTON', lang), 'close', 'danger', 'CLOSE')],
          ],
        },
      };
    }
    case 'song':
      return { text: tr('lyrics_2', lang) };
    case 'radio':
      return { text: trf('stream_1', lang, [r.station ?? '', '', '0', '']) };
    case 'persona':
    case 'ai':
      return { text: tr('queue_1', lang) };
    case 'quotly':
    case 'quote':
    case 'quote_custom':
      return { text: tr('queue_1', lang) };

    // ── Moderation ──
    case 'ban':
    case 'tban':
    case 'sban':
    case 'rban':
    case 'runban':
      return {
        text: r.banned
          ? trf('manage_banned', lang, [r.user_id ?? '', r.duration_sec ? ` (${r.duration_sec}s)` : ''])
          : trf('manage_ban_failed', lang, [tr('general_1', lang)]),
      };
    case 'kick':
    case 'rkick':
      return {
        text: r.kicked
          ? trf('manage_kicked', lang, [r.user_id ?? '', r.duration_sec ? ` (${r.duration_sec}s)` : ''])
          : trf('manage_kick_failed', lang, [tr('general_1', lang)]),
      };
    case 'unban':
      return { text: r.banned === false ? trf('manage_unbanned', lang, [r.user_id ?? '']) : trf('manage_unban_failed', lang, [r.user_id ?? '']) };
    case 'mute':
    case 'tmute':
    case 'rmute':
    case 'runmute':
      return { text: r.muted === false ? trf('manage_unmuted', lang, [r.user_id ?? '']) : trf('manage_muted', lang, [r.user_id ?? '']) };
    case 'unmute':
    case 'vcunmute':
      return { text: trf('manage_unmuted', lang, [r.user_id ?? '']) };
    case 'kickme':
      return { text: trf('manage_kicked', lang, [String(r.user_id ?? ''), '']) };
    case 'warn':
    case 'dwarn':
      return {
        text: trf('manage_warned', lang, [r.user_id ?? '', r.count ?? 0, r.limit ?? 3, escapeHtml(String(r.reason ?? ''))]),
      };
    case 'unwarn':
      return { text: trf('manage_warns_reset', lang, [r.user_id ?? '']) };
    case 'warns':
      return {
        text: Array.isArray(r.warns) && r.warns.length
          ? trf('manage_warns_header', lang, [r.user_id ?? '', r.warns.length, r.limit ?? 3])
          : trf('manage_warns_none', lang, [r.user_id ?? '', r.limit ?? 3]),
      };
    case 'resetwarns':
      return { text: trf('manage_warns_reset', lang, [r.user_id ?? '']) };
    case 'warnlimit':
      return { text: trf('manage_warn_limit_set', lang, [r.limit ?? r.value ?? 3]) };
    case 'purge':
      return { text: trf('manage_purged', lang, [r.deleted ?? 0]) };
    case 'pin':
      return { text: r.pin_failed ? trf('manage_pin_failed', lang, ['']) : trf('manage_pinned', lang, [r.message_id ?? '']) };
    case 'unpin':
      return { text: tr('manage_unpinned', lang) };
    case 'pinned':
      return { text: r.pinned_message ? tr('manage_pinned_message', lang) : tr('manage_no_pinned', lang) };
    case 'report':
      return { text: Number(r.notified ?? 0) ? tr('manage_report_sent', lang) : tr('manage_report_no_admin', lang) };
    case 'abuse':
      return { text: trf('manage_abuse_stats', lang, [r.chat_id ?? '', r.limited ?? 0]) };
    case 'abusestats':
      return { text: trf('manage_abuse_stats', lang, [r.chat_id ?? '', r.warns ?? 0]) };
    case 'id':
      return { text: trf('manage_info_chat_id', lang, [r.chat_id ?? '']) };
    case 'info': {
      const user = r.user || {};
      const lines = [tr('manage_user_label', lang)];
      if (user.id || r.user_id) lines.push(trf('manage_info_user_id', lang, [user.id ?? r.user_id]));
      if (user.first_name || user.name) lines.push(trf('manage_info_name', lang, [escapeHtml(String(user.first_name ?? user.name))]));
      if (user.username) lines.push(trf('manage_info_username', lang, [escapeHtml(String(user.username))]));
      if (r.chat_id) lines.push(trf('manage_info_chat_id', lang, [r.chat_id]));
      return { text: lines.join('\n') };
    }

    // ── Locks ──
    case 'lock':
    case 'unlock': {
      const changed = Array.isArray(r.lock_types) ? r.lock_types : [];
      if (!changed.length) return { text: tr('manage_no_valid_lock', lang) };
      const verb = canonical === 'lock' ? 'manage_locked' : 'manage_unlocked';
      let text = changed.map((type) => trf(verb, lang, [escapeHtml(String(type))])).join('\n');
      if (Array.isArray(r.unknown) && r.unknown.length) {
        text += trf('manage_unknown_lock_types', lang, [r.unknown.join(', ')]);
      }
      return { text };
    }
    case 'locks': {
      const active = Array.isArray(r.locks) ? r.locks : [];
      return {
        text: active.length
          ? trf('manage_active_locks', lang, [active.join(', ')]) + `\n${tr('manage_no_valid_lock', lang)}`
          : tr('manage_no_active_locks', lang),
      };
    }
    case 'locktypes': {
      const types = Array.isArray(r.types) ? r.types : [];
      return { text: trf('manage_lock_types', lang, [types.length, escapeHtml(types.join(', '))]) };
    }
    case 'lockdown':
      return { text: r.error === 'usage' ? tr('manage_usage_lockdown', lang) : trf('manage_lockdown_status', lang, [ON_OFF(r.enabled, lang)]) };

    // ── Filters / notes / rules ──
    case 'filter':
      // `/filter` capture and usage failures answer with their own text.
      if (r.text) return { text: r.text };
      return {
        text: r.saved
          ? trf('manage_filter_saved', lang, [escapeHtml(String(r.keyword ?? ''))])
          : trf('manage_filter_not_found', lang, [escapeHtml(String(r.keyword ?? ''))]),
      };
    case 'stopfilter':
    case 'unfilter':
      return { text: trf('manage_filter_deleted', lang, [escapeHtml(String(r.keyword ?? ''))]) };
    case 'unfilterall':
      // Bulk deletion is confirmed first (`saved_filters::request_clear`).
      if (r.text) return { text: r.text, ...(r.markup ? { markup: r.markup } : {}) };
      return { text: trf('manage_filters_deleted', lang, [r.cleared ?? 0]) };
    case 'filters':
      return { text: Array.isArray(r.filters) && r.filters.length ? listText(r.filters, (f) => `• <code>${escapeHtml(String(f))}</code>`, '') : tr('manage_no_filters', lang) };
    case 'save':
      return { text: trf('manage_note_saved', lang, ['', r.name ?? '']) };
    case 'saved':
      return { text: r.name ? trf('manage_note_saved', lang, ['', r.name]) : tr('manage_no_notes', lang) };
    case 'notes':
      return { text: Array.isArray(r.notes) && r.notes.length ? listText(r.notes, (n) => `• <code>${escapeHtml(String(n))}</code>`, '') : tr('manage_no_notes', lang) };
    case 'note_clear':
      return { text: trf('manage_notes_deleted', lang, [r.cleared ?? 0]) };
    case 'note_get':
      return {
        text: String(r.note?.content ?? r.text ?? '')
          || trf('manage_note_not_found_short', lang, [String(r.requested ?? r.name ?? '')]),
      };
    case 'rules':
      return { text: r.rules ? tr('manage_rules_updated', lang) : tr('manage_no_rules', lang) };
    case 'setrules':
      return { text: tr('manage_rules_updated', lang) };
    case 'clearrules':
      return { text: tr('manage_rules_cleared', lang) };

    // ── Welcome / goodbye ──
    case 'setwelcome':
      return {
        text: r.error === 'usage'
          ? tr('manage_usage_setwelcome', lang)
          : trf('manage_welcome_set', lang, ['Welcome', escapeHtml(String(r.value ?? '').slice(0, 200))]),
      };
    case 'resetwelcome':
      return { text: trf('manage_welcome_reset', lang, ['Welcome']) };
    case 'welcome':
      return { text: r.error === 'usage' ? tr('manage_usage_setwelcome', lang) : trf('manage_toggle_set', lang, ['Welcome', ON_OFF(r.enabled, lang)]) };
    case 'setgoodbye':
      return { text: tr('manage_goodbye_label', lang) };
    case 'resetgoodbye':
      return { text: tr('manage_goodbye_label', lang) };
    case 'goodbye':
      return { text: trf('manage_toggle_set', lang, ['Goodbye', ON_OFF(r.enabled, lang)]) };
    case 'welcomemute':
      return { text: trf('manage_toggle_set', lang, ['Welcome mute', ON_OFF(r.enabled, lang)]) };
    case 'cleanwelcome':
    case 'cleangoodbye':
    case 'cleanblue':
    case 'cleanservice':
      return { text: trf('manage_toggle_set', lang, [canonical, ON_OFF(r.enabled, lang)]) };

    // ── Chat metadata ──
    case 'setgtitle':
    case 'title':
      return { text: r.error === 'usage' ? tr('manage_usage_title', lang) : trf('manage_group_title_set', lang, [escapeHtml(String(r.value ?? r.title ?? ''))]) };
    case 'setdescription':
      return { text: tr('manage_group_desc_updated', lang) };
    case 'setgpic':
    case 'delgpic':
      // `setChatPhoto` needs the bytes; the handler queues a media-worker job.
      if (r.error === 'usage') return { text: tr('manage_usage_setgpic', lang) };
      return { text: r.text ?? (canonical === 'delgpic'
        ? tr('manage_group_photo_removed', lang)
        : tr('manage_group_photo_updated', lang)) };
    case 'invitelink':
      return { text: String(r.invite_link ?? '') || tr('manage_invite_link_failed', lang) };
    case 'setlog':
      if (r.error === 'usage') return { text: tr('manage_usage_setlog', lang) };
      if (r.error === 'unreachable') {
        return { text: trf('manage_log_channel_unreachable', lang, [escapeHtml(String(r.detail ?? ''))]) };
      }
      return {
        text: trf('manage_log_channel_set', lang, [
          escapeHtml(String(r.title ?? tr('manage_log_chat_fallback', lang))),
          escapeHtml(String(r.value ?? '')),
        ]),
      };
    case 'unsetlog':
      return { text: tr('manage_log_channel_unset', lang) };
    case 'logchannel':
      return { text: r.log_channel ? trf('manage_log_channel', lang, [r.log_channel]) : tr('manage_no_log_channel', lang) };
    case 'logger':
    case 'autoend': {
      // Sudo toggle: usage, status readout, or the set acknowledgement
      // (`sudo/mod.rs:605`). Both keys are global (`chat_id 0`).
      if (r.error === 'usage') return { text: trf('sudo_usage_toggle', lang, [canonical]) };
      if (r.error === 'sudo_only') return { text: tr('sudo_only', lang) };
      const onOff = r.enabled ? tr('sudo_on', lang) : tr('sudo_off', lang);
      const label = String(canonical).toUpperCase();
      if (r.state === 'status') {
        return { text: `${pe('SLIDERS_EQ')} ${trf('sudo_toggle_status', lang, [label, onOff, canonical])}` };
      }
      const note = canonical === 'autoend' ? tr('sudo_autoend_note', lang) : tr('sudo_logger_note', lang);
      return { text: `${pe('SLIDERS_EQ')} ${trf('sudo_toggle_set', lang, [label, onOff, note])}` };
    }

    // ── Promotions ──
    case 'promote':
    case 'fullpromote':
    case 'lowpromote':
      return {
        text: r.promoted
          ? trf('manage_promoted', lang, [r.user_id ?? '', r.full ? 'full rights' : 'admin rights', ''])
          : trf('manage_promote_failed', lang, [r.user_id ?? '']),
      };
    case 'demote':
      return { text: r.demoted === false ? trf('manage_demote_failed', lang, [r.user_id ?? '']) : trf('manage_demoted', lang, [r.user_id ?? '']) };

    // ── Admin list / staff / bots ──
    case 'admins':
    case 'admincache':
      if (canonical === 'admincache' && r.refreshed) return { text: tr('admin_20', lang) };
      return {
        text: Array.isArray(r.admins) && r.admins.length
          ? listText(r.admins, (a) => `• <code>${a.id ?? a}</code>`, '')
          : tr('manage_admin_list_failed', lang),
      };
    case 'bots':
      return { text: Array.isArray(r.admins) && r.admins.length ? listText(r.admins, (a) => `• <code>${a.id ?? a}</code>`, '') : tr('manage_no_admin_bots', lang) };
    case 'staff':
      return { text: trf('manage_title_admins', lang, [Array.isArray(r.admins) ? r.admins.length : 0]) };

    // ── Sudo user lists ──
    case 'addsudo':
      return { text: r.added ? trf('sudo_2', lang, [`<code>${r.user_id}</code>`]) : trf('sudo_1', lang, [`<code>${r.user_id}</code>`]) };
    case 'delsudo':
      return { text: r.removed === false ? tr('sudo_3', lang) : tr('sudo_4', lang) };
    case 'sudolist':
      return { text: Array.isArray(r.users) && r.users.length ? listText(r.users, (u) => `• <code>${u}</code>`, '') : tr('sudo_7', lang) };
    case 'authorize':
      // `sudo/mod.rs:858` — ✅ + `sudo_chat_authorized` for the given chat id.
      return { text: `${pe('CHECK_CIRCLE')} ${trf('sudo_chat_authorized', lang, [r.chat_id ?? ''])}` };
    case 'unauthorize':
      return { text: `${pe('CHECK_CIRCLE')} ${trf('sudo_chat_unauthorized', lang, [r.chat_id ?? ''])}` };
    case 'authorized':
      return { text: idList(r.chats, 'sudo_title_authorized_chats', 'sudo_no_authorized_chats', lang) };
    case 'blacklistmode':
    case 'blstickermode': {
      // `manage::handle_mode` — status, `manage_mode_set`, or `manage_usage_mode`.
      if (r.error === 'usage') {
        const body = trf('manage_usage_mode', lang, [r.mode_label ?? '', (r.allowed || []).join('|')]);
        return { text: trf('manage_usage', lang, [escapeHtml(body)]) };
      }
      if (r.state === 'status') {
        return {
          text: `${pe('CHECK')} ${trf('manage_mode_status', lang, [
            r.label ?? '', escapeHtml(String(r.mode ?? '')), (r.allowed || []).join(' | '),
          ])}`,
        };
      }
      return {
        text: `${pe('CHECK_CIRCLE')} ${trf('manage_mode_set', lang, [r.label ?? '', escapeHtml(String(r.mode ?? ''))])}`,
      };
    }
    case 'disable': {
      if (!r.changed) {
        return { text: trf('disable_already', lang, [r.command ?? '', tr('disabled_word', lang)]) };
      }
      return { text: trf('disable_done', lang, [escapeHtml(String(r.command ?? ''))]) };
    }
    case 'enable': {
      if (!r.changed) {
        return { text: trf('disable_already', lang, [r.command ?? '', tr('enabled_word', lang)]) };
      }
      return { text: trf('enable_done', lang, [escapeHtml(String(r.command ?? ''))]) };
    }
    case 'disabled': {
      const commands = Array.isArray(r.commands) ? r.commands : [];
      if (!commands.length) return { text: tr('disabled_none', lang) };
      return {
        text: trf('disabled_list', lang, [
          commands.length,
          commands.map((cmd) => `<code>/${escapeHtml(String(cmd))}</code>`).join(' '),
        ]),
      };
    }
    case 'blacklistchat': {
      const left = r.left ? tr('sudo_bot_left_chat', lang) : '';
      return { text: `${pe('CHECK_CIRCLE')} ${trf('sudo_blacklisted_chat', lang, [r.chat_id ?? '', left])}` };
    }
    case 'whitelistchat':
      return { text: `${pe('CHECK_CIRCLE')} ${trf('sudo_whitelisted_chat', lang, [r.chat_id ?? ''])}` };
    case 'blacklistedchat':
      return { text: idList(r.chats, 'sudo_title_blacklisted_chats', 'sudo_no_blacklisted_chats', lang) };
    case 'block':
      return { text: `${pe('CHECK_CIRCLE')} ${trf('sudo_blocked', lang, [r.user_id ?? ''])}` };
    case 'unblock':
      return { text: `${pe('CHECK_CIRCLE')} ${trf('sudo_unblocked', lang, [r.user_id ?? ''])}` };
    case 'blockedusers':
      return { text: idList(r.users, 'sudo_title_blocked_users', 'sudo_no_blocked_users', lang) };
    // `global_actions.rs` — upstream `gban_1..gban_11` wording for bans and the
    // `manage_toggle_set` card for the Rust-only global mutes.
    case 'gban': {
      const id = `<code>${r.user_id ?? ''}</code>`;
      switch (r.state) {
        case 'self': return { text: tr('gban_1', lang) };
        case 'bot': return { text: tr('gban_2', lang) };
        case 'protected': return { text: tr('sudo_cannot_gban_owner', lang) };
        case 'already': return { text: trf('gban_4', lang, [id]) };
        default: return { text: trf('gban_6', lang, [id, String(r.chats ?? 0)]) };
      }
    }
    case 'ungban': {
      const id = `<code>${r.user_id ?? ''}</code>`;
      if (r.state === 'not_banned') return { text: trf('gban_7', lang, [id]) };
      return { text: trf('gban_9', lang, [id, String(r.chats ?? 0)]) };
    }
    case 'gbanned':
      return {
        text: Array.isArray(r.users) && r.users.length
          ? `${tr('sudo_title_gbanned_users', lang)}\n${listText(r.users, (u) => `• <code>${u}</code>`, '')}`
          : tr('gban_10', lang),
      };
    case 'gmute': {
      const id = `<code>${r.user_id ?? ''}</code>`;
      switch (r.state) {
        case 'self': return { text: tr('gban_1', lang) };
        case 'bot': return { text: tr('gban_2', lang) };
        case 'protected': return { text: tr('sudo_cannot_gban_owner', lang) };
        case 'already': return { text: trf('manage_toggle_set', lang, ['Global mute', ON_OFF(true, lang)]) };
        default: return { text: trf('manage_toggle_set', lang, [`Global mute · ${id}`, ON_OFF(true, lang)]) };
      }
    }
    case 'ungmute':
      if (r.state === 'not_banned') {
        return { text: trf('manage_toggle_set', lang, ['Global mute', ON_OFF(false, lang)]) };
      }
      return { text: trf('manage_toggle_set', lang, [`Global mute · <code>${r.user_id ?? ''}</code>`, ON_OFF(false, lang)]) };
    case 'gmuted':
      return { text: Array.isArray(r.users) && r.users.length ? listText(r.users, (u) => `• <code>${u}</code>`, '') : tr('manage_none', lang) };
    // One-use confirmation: the first call hands out the token, the second clears.
    case 'ungbanall':
    case 'ungmuteall': {
      if (r.state === 'confirm') {
        const key = canonical === 'ungmuteall' ? 'Bulk global mute clear' : 'Bulk global ban clear';
        return {
          text: `<b>${key}</b>\nRepeat <code>/${canonical} ${r.token}</code> in this chat within ${
            r.expires_sec ?? 120}s to clear every policy.\nNo retry, no blind re-run: an expired or reused token changes nothing.`,
        };
      }
      return { text: trf('manage_filters_deleted', lang, [r.cleared ?? 0]) };
    }
    // `/errors` — the staff error log card (`lib/error_log.js`), English like the
    // source bot. `state: 'channel'` is the `/errors channel <id>` confirmation.
    case 'errors': {
      if (r.state === 'channel') {
        return { text: `✅ Error alerts now go to <code>${r.channel_id}</code>.` };
      }
      if (r.error === 'usage') return { text: 'Usage: <code>/errors [page]</code> or <code>/errors channel &lt;chat_id&gt;</code>' };
      return { text: r.text, markup: r.markup };
    }
    // `/env` — the effective-configuration card (`lib/config.js` allowlist).
    case 'env':
      return { text: r.text };
    case 'globalactions':
      return { text: trf('manage_list_header', lang, ['Global actions', `${r.gbanned ?? 0} bans · ${r.gmuted ?? 0} mutes`]) };
    case 'globalstatus': {
      if (r.state === undefined) {
        return { text: trf('manage_list_header', lang, ['Global actions', `${r.gbanned ?? 0} bans · ${r.gmuted ?? 0} mutes`]) };
      }
      const id = `<code>${r.user_id ?? ''}</code>`;
      const head = `<b>${r.kind === 'mute' ? 'Global mute' : 'Global ban'} · ${id}</b>`;
      if (r.state === 'absent') return { text: `${head}\nNo active policy.` };
      const reason = r.reason ? escapeHtml(String(r.reason)) : '<i>no reason</i>';
      return {
        text: `${head}\nReason: ${reason}\nBy: <code>${r.added_by ?? ''}</code>`,
      };
    }
    case 'blacklist':
    case 'addblacklist':
      return {
        text: r.saved
          ? trf('manage_blacklist_added', lang, [1, escapeHtml(String(r.word ?? ''))])
          : trf('manage_blacklist_removed', lang, [1, escapeHtml(String(r.word ?? ''))]),
      };
    case 'unblacklist':
      return { text: trf('manage_blacklist_removed', lang, [1, escapeHtml(String(r.word ?? ''))]) };
    case 'addblsticker':
      return { text: r.already ? tr('manage_blsticker_already', lang) : trf('manage_blsticker_added', lang, [escapeHtml(String(r.file_unique_id ?? ''))]) };
    case 'unblsticker':
    case 'rmblsticker':
      return { text: r.removed ? trf('manage_blsticker_removed', lang, [escapeHtml(String(r.file_unique_id ?? ''))]) : tr('manage_blsticker_not_present', lang) };
    case 'blsticker':
      return { text: Array.isArray(r.stickers) && r.stickers.length ? listText(r.stickers, (s) => `• <code>${escapeHtml(String(s))}</code>`, '') : tr('manage_no_blacklist_stickers', lang) };
    // `manage/mod.rs:1932` — add/remove one user from a CSV exemption list.
    case 'biofree':
    case 'biounfree':
    case 'nsfwfree':
    case 'nsfwunfree': {
      if (r.error === 'usage') return { text: trf('manage_usage_user_reply', lang, [canonical]) };
      const key = `manage_${r.state ?? 'biofree_added'}`;
      return { text: `${pe('CHECK_CIRCLE')} ${trf(key, lang, [String(r.user_id ?? '')])}` };
    }
    case 'biofreelist':
    case 'nsfwlist': {
      if (!Array.isArray(r.users) || !r.users.length) {
        return { text: tr(r.empty_state ?? 'manage_none', lang) };
      }
      return {
        text: trf('manage_list_header', lang, [
          tr(r.label ?? 'manage_title_biolink_exempt', lang),
          String(r.users.length),
        ]) + '\n' + r.users.map((u) => `• <code>${escapeHtml(String(u))}</code>`).join('\n'),
      };
    }
    case 'listblue':
      return { text: Array.isArray(r.chats) && r.chats.length ? listText(r.chats, (c) => `• <code>${c}</code>`, '') : tr('manage_none', lang) };
    case 'biolink':
      return {
        text: r.error === 'usage'
          ? toggleUsage(canonical, lang)
          : trf('manage_toggle_set', lang, ['Bio link', ON_OFF(r.enabled, lang)]),
      };

    // ── AFK ──
    case 'afk':
      return { text: trf('afk_status_set', lang, [escapeHtml(String(r.reason ?? 'AFK'))]) };
    case 'on': {
      const value = String(r.value ?? '');
      return { text: value ? trf('afk_status_set', lang, [escapeHtml(value)]) : tr('manage_yes_bot', lang) };
    }
    case 'off':
      return { text: trf('afk_status_return', lang, ['', '0m']) };

    // ── Toggles (generic on/off families) ──
    case 'instantplay':
      return { text: trf('manage_toggle_set', lang, ['Instant play', ON_OFF(r.enabled, lang)]) };
    case 'playmode':
      return { text: trf('manage_mode_set', lang, ['Play mode', String(r.mode ?? '')]) };
    case 'persona':
    case 'chatbot':
      return { text: trf('manage_toggle_set', lang, ['Chatbot', ON_OFF(r.enabled, lang)]) };
    case 'setautodemote':
      return { text: trf('manage_toggle_set', lang, ['Auto-demote', ON_OFF(r.enabled, lang)]) };
    case 'nightmode':
    case 'rmnight':
      return { text: trf('manage_toggle_set', lang, ['Night mode', ON_OFF(r.enabled, lang)]) };
    case 'antiedit':
    case 'raid':
      if (r.text) return { text: r.text };
      return { text: trf('manage_toggle_set', lang, ['Raid mode', ON_OFF(r.enabled, lang)]) };
    case 'stickers':
      if (r.text) return { text: r.text };
      // fall through to the toggle family when only `enabled` is set
    case 'videomode':
      if (r.error === 'sudo_only') return { text: tr('sudo_only', lang) };
      if (r.error === 'usage') return { text: tr('videomode_usage', lang) };
      if (r.state === 'enabled') return { text: tr('videomode_enabled', lang) };
      if (r.state === 'disabled') return { text: tr('videomode_disabled', lang) };
      return {
        text: trf('videomode_status', lang, [
          r.enabled ? tr('enabled_caps', lang) : tr('disabled_caps', lang),
        ]),
      };
    case 'strongwarn':
    case 'djauto':
    case 'reports':
    case 'approval':
    case 'nsfw':
    case 'nsfwfree':
    case 'nsfwunfree':
    case 'biofree':
    case 'biounfree':
    case 'ignoreblue':
    case 'unignoreblue':
    case 'joinrequest':
    case 'mediadelete':
    case 'mediastatus':
    case 'msgdelete':
    case 'msgstatus':
      if (r.state === 'status') {
        return {
          text: `${pe('CHECK')} ${trf('manage_toggle_status', lang, [
            TOGGLE_LABELS[canonical] ?? canonical,
            r.enabled ? tr('enabled_caps', lang) : tr('disabled_caps', lang),
          ])}`,
        };
      }
      return {
        text: trf('manage_toggle_set', lang, [TOGGLE_LABELS[canonical] ?? canonical, ON_OFF(r.enabled, lang)]),
      };
    case 'setflood':
    case 'flood':
    case 'setfloodtimer':
    case 'setfloodmode':
    case 'floodmode':
    case 'clearflood':
      // Antiflood v2 answers with the upstream English literals (`manage/mod.rs:1864`).
      if (r.text) return { text: r.text };
      return { text: r.error === 'usage' ? tr('manage_usage_setflood', lang) : trf('manage_flood_limit_set', lang, [r.value ?? r.limit ?? 0]) };
    case 'flood_status':
      return { text: r.text };
    case 'setdelay':
    case 'editdelay':
    case 'mediadelay':
    case 'setmediadelay':
    case 'setmsgdelay':
      // Guardian's own timers answer with the upstream card; the manage
      // `setmsgdelay`/`setmediadelay` family keeps the localized toggle text.
      if (r.text) return { text: r.text };
      return {
        text: r.error === 'usage'
          ? tr('manage_usage_setflood', lang)
          : trf('manage_toggle_set', lang, [canonical, String(r.seconds ?? r.value ?? 0)]),
      };
    case 'guard':
    case 'permit':
    case 'unpermit':
    case 'permitlist':
      // `src/plugins/guardian.rs` replies are English literals, already carded.
      if (r.text) return { text: r.text };
      return { text: toggleUsage(canonical, lang) };
    case 'approve':
      return { text: trf('manage_approved', lang, [String(r.user_id ?? '')]) };
    case 'unapprove':
      return { text: trf('manage_approved_removed', lang, [1]) };
    case 'approved':
      return { text: Array.isArray(r.users) && r.users.length ? listText(r.users, (u) => `• <code>${u}</code>`, '') : tr('manage_no_approved', lang) };
    case 'unapproveall':
      return { text: trf('manage_approved_removed', lang, [r.cleared ?? 0]) };
    case 'auth':
      return { text: trf('manage_toggle_set', lang, ['Authorized user', ON_OFF(true, lang)]) };
    case 'unauth':
      return { text: trf('manage_toggle_set', lang, ['Authorized user', ON_OFF(false, lang)]) };
    case 'authusers':
      return { text: Array.isArray(r.users) && r.users.length ? listText(r.users, (u) => `• <code>${u}</code>`, '') : tr('manage_none', lang) };
    case 'tagall':
    case 'mentionall':
    case 'admintag':
      return {
        text: trf('manage_tagging', lang, [
          r.max_users ?? 0,
          r.admins_only ? tr('manage_tagall_note', lang) : '',
        ]),
      };
    case 'canceltag':
    case 'tagoff':
      return { text: r.cancelled ? tr('manage_tagging_stopped', lang) : tr('manage_no_tagging_session', lang) };
    case 'tagstatus':
      return { text: r.tag ? trf('manage_tagall_note', lang, [r.tag]) : tr('manage_no_tagging_session', lang) };
    case 'settag':
      return { text: trf('manage_tagall_note', lang, [escapeHtml(String(r.tag ?? ''))]) };
    case 'maintenance':
      return { text: trf('sudo_toggle_set', lang, ['MAINTENANCE', ON_OFF(r.enabled, lang), '']) };
    case 'get_log': {
      // `sudo/mod.rs:975` — CHECK_CIRCLE + small-caps title + escaped tail.
      if (r.state !== 'lines' || !Array.isArray(r.lines) || !r.lines.length) {
        return { text: tr('sudo_log_empty', lang) };
      }
      const title = tr('sudo_title_bot_logs', lang).toLowerCase();
      return {
        text: `${pe('CHECK_CIRCLE')} ${trf('sudo_bot_logs', lang, [
          toSmallCaps(title),
          r.lines.length,
          escapeHtml(r.lines.join('\n')),
        ])}`,
      };
    }
    case 'usage': {
      // `sudo_usage_stats` — CPU/RAM/Disk percentages, uptime, VC and assistants.
      return {
        text: `${pe('CPU_SERVER')} ${trf('sudo_usage_stats', lang, [
          r.cpu ?? '0.0',
          r.ram ?? '0.0',
          r.disk ?? '0.0',
          r.uptime ?? '',
          r.active_vc ?? 0,
          r.assistants ?? 0,
          r.assistants_total ?? 0,
        ])}`,
      };
    }
    case 'reboot':
      return {
        text: `${pe('CHECK_CIRCLE')} ${trf('admin_rebooted', lang, [escapeHtml(String(r.user_name ?? ''))])}`,
      };
    case 'activevc':
    case 'activevideo':
    case 'ac': {
      // `admins/mod.rs:460` — 🛡️ title, optional call lines and the "more" tail.
      const videoOnly = Boolean(r.video_only) || canonical === 'activevideo' || canonical === 'ac';
      const title = tr(videoOnly ? 'admin_active_video_title' : 'admin_active_voice_title', lang);
      const calls = Array.isArray(r.calls) ? r.calls : [];
      if (!calls.length) {
        const kind = tr(videoOnly ? 'admin_video' : 'admin_voice', lang);
        return {
          text: `${pe('SHIELD_ADMIN')} <b>${title}</b>\n\n${trf('admin_no_active_chats', lang, [kind])}`,
        };
      }
      const lines = calls.slice(0, 50).map((call) => trf('admin_active_chat_line', lang, [
        escapeHtml(String(call.chat_id ?? '')),
        escapeHtml(String(call.title ?? '')),
        call.assistant_index ?? 0,
        escapeHtml(String(call.status ?? '')),
        call.is_video ? tr('admin_video_suffix', lang) : '',
      ]));
      const more = calls.length > 50 ? trf('admin_more_chats', lang, [calls.length - 50]) : '';
      return {
        text: `${pe('SHIELD_ADMIN')} <b>${title}</b> (${calls.length})\n\n${lines.join('\n')}${more}`,
      };
    }
    case 'update': {
      // `do_gitpull`: a release *check*, never an install or a restart.
      if (r.state === 'release') {
        const published = r.published ? ` · ${escapeHtml(r.published)}` : '';
        const body = trf('sudo_release_status', lang, [
          escapeHtml(String(r.name ?? '')),
          escapeHtml(String(r.tag ?? '')),
          published,
          escapeHtml(String(r.url ?? '')),
          escapeHtml(String(r.version ?? '')),
        ]);
        return {
          text: `${pe('INFO')} ${body}\n\nRepository: <code>${escapeHtml(String(r.repo ?? ''))}</code>`,
        };
      }
      if (typeof r.text === 'string' && r.text.trim()) {
        const repo = r.repo ? `\n\nRepository: ${escapeHtml(String(r.repo))}\nReleases: https://github.com/${escapeHtml(String(r.repo))}/releases` : '';
        return { text: `${r.text}${repo}` };
      }
      return { text: tr('general_2', lang) };
    }
    case 'broadcast': {
      // `do_broadcast` renders and sends its own summary; these are the early
      // exits that never fan out.
      if (r.state === 'assistant_unavailable') {
        return { text: tr('sudo_assistant_broadcast_unavailable', lang) };
      }
      if (r.error === 'usage' || !r.summary) return { text: tr('sudo_broadcast_usage', lang) };
      return { text: r.summary };
    }
    case 'connect':
      return { text: trf('manage_connected', lang, [escapeHtml(String(r.title ?? r.chat_id ?? '')), r.chat_id ?? '']) };
    case 'disconnect':
      return { text: trf('manage_disconnected', lang, [r.chat_id ?? '']) };
    case 'connection':
      return {
        text: r.chat_id
          ? trf('manage_connection', lang, [escapeHtml(String(r.title ?? '')), r.chat_id])
          : tr('manage_not_connected', lang),
      };
    case 'export':
      return { text: trf('manage_export_caption', lang, [r.chat_id ?? '', r.settings ?? 0, r.notes ?? 0, r.filters ?? 0, r.locks ?? 0, r.blacklist ?? 0]) };
    case 'import':
      return { text: trf('manage_import_done', lang, [r.settings ?? 0, r.notes ?? 0, r.filters ?? 0, r.rules ?? 0, r.locks ?? 0, r.blacklist ?? 0]) };
    case 'getsticker':
    case 'getvideo':
    case 'stickerid':
    case 'stickerinfo':
      // `stickers.rs` answers with fixed English notices and captions.
      return { text: r.text ?? tr('general_2', lang), markup: r.markup };
    case 'privacy':
      return { text: String(r.text ?? r.privacy ?? '') || tr('general_2', lang) };
    // `sudo/mod.rs` — upper-cased names, secret rejection, distinct states.
    case 'get_var':
    case 'set_var':
    case 'del_var': {
      if (r.error === 'secret_var') return { text: tr('sudo_secret_var', lang) };
      if (r.error === 'usage') {
        return { text: trf('sudo_usage_var', lang, [r.cmd ?? canonical, r.value_suffix ?? '']) };
      }
      const name = escapeHtml(String(r.name ?? r.key ?? ''));
      if (r.state === 'deleted') return { text: `${pe('CHECK_CIRCLE')} ${trf('sudo_var_deleted', lang, [name])}` };
      if (r.state === 'was_not_set') return { text: trf('sudo_var_was_not_set', lang, [name]) };
      if (r.state === 'set') return { text: `${pe('CHECK_CIRCLE')} ${trf('sudo_var_set', lang, [name])}` };
      if (r.state === 'not_set') return { text: trf('sudo_var_not_set', lang, [name]) };
      return { text: trf('sudo_var_value', lang, [name, escapeHtml(String(r.value ?? ''))]) };
    }
    case 'save':
    case 'saved':
      return { text: tr('manage_note_saved', lang) };
    case 'setsticker':
      return { text: r.error === 'usage' ? tr('manage_usage_setsticker', lang) : tr('manage_sticker_set_set', lang) };
    case 'set_video_limit':
      if (r.error === 'sudo_only') return { text: tr('sudo_only', lang) };
      if (r.error === 'usage') return { text: tr('video_limit_usage', lang) };
      if (r.state === 'disabled') return { text: tr('video_limit_disabled', lang) };
      if (r.state === 'set') return { text: trf('video_limit_set', lang, [String(r.minutes ?? 0)]) };
      return {
        text: trf('video_limit_status', lang, [
          Number(r.minutes ?? 0) > 0
            ? trf('video_limit_minutes', lang, [String(r.minutes)])
            : tr('video_limit_off', lang),
        ]),
      };
    case 'hot':
      return { text: tr('queue_1', lang) };
    case 'ping':
    case 'stats':
    case 'gstats':
      return null;
    default:
      break;
  }

  // `/restart` answers `sudo_restarting` before the worker takes over.
  if (canonical === 'restart') return { text: tr('sudo_restarting', lang) };

  // Commands forwarded to the persistent voice runtime.
  if (RUNTIME_COMMANDS[canonical]) {
    return { text: trf('manage_list_header', lang, [canonical.toUpperCase(), RUNTIME_COMMANDS[canonical]]) };
  }

  // Result carried its own text (ping/stats/privacy style handlers).
  if (typeof r.text === 'string' && r.text.trim()) return { text: r.text };

  // Every remaining result still gets an acknowledgement, never silence.
  if (r.ok === false) return { text: tr('general_2', lang) };
  return { text: trf('manage_toggle_set', lang, [canonical, tr('manage_on', lang)]) };
}
