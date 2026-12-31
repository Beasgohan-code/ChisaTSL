import {
  buildHelpGridKeyboard,
  buildStartKeyboard,
  buildSettingMarkup,
  buildAudioQualityMarkup,
  buildVideoQualityMarkup,
  buildAuthUsersMarkup,
  buildPlaymodeUsersMarkup,
  buildCleanmodeSettingsMarkup,
  buildInstantplayMarkup,
  buildGetStatsMarkup,
  buildStatsButtons,
  buildBackStatsButtons,
  buildLanguagesKeyboard,
  buildAutoplayMarkup,
} from '../lib/ui.js';
import { setChatSetting } from '../lib/moderation.js';
import {
  buildGroupStartPanel,
  buildPrivateHelpPanel,
  buildSupportGroupMarkup,
} from '../lib/ui.js';
import { parseHelpCallback, helpKeyboardRows, helpBodyWithExtras } from '../lib/help.js';
import {
  buildPlayerKeyboard,
  buildControlsMenuKeyboard,
} from '../lib/ui.js';
import { makeJob } from '../lib/jobs.js';
import { addToPlaylist, getPlaylist } from '../lib/playlists.js';
import {
  loadFilterClearRequest,
  deleteFilterSnapshot,
  dropFilterClearRequest,
} from '../lib/content.js';
import { preloadLanguage, t, tr, trf } from '../lib/i18n.js';
import { fmtSecs, mainRows, menuPagesRows, pbtn } from '../lib/panels.js';
import { voteSkip } from '../lib/cmd_music.js';
import { nowPlayingReply } from '../lib/replies.js';
import { getBotUsername } from '../lib/env.js';
import { captureError } from '../lib/error_log.js';
import {
  clearErrors, deleteError, errorClearPrompt, errorDetailCard, errorListCard, listErrors,
} from '../lib/error_log.js';
import { escapeHtml, pe } from '../lib/premium_emoji.js';
import { richMd } from '../lib/rich_msg.js';

const AUDIO_QUALITIES = new Set(['LOW', 'MEDIUM', 'HIGH', 'STUDIO']);
const VIDEO_QUALITIES = new Set(['SD_360p', 'SD_480p', 'HD_720p', 'FHD_1080p', 'QHD_2K', 'UHD_4K']);

/** `format_uptime` — compact `2d 4h 12m`, used by `overall_stats_panel`. */
function formatUptime(totalSeconds = 0) {
  const secs = Math.max(0, Number(totalSeconds) || 0);
  const days = Math.floor(secs / 86400);
  const hours = Math.floor((secs % 86400) / 3600);
  const mins = Math.floor((secs % 3600) / 60);
  const bits = [];
  if (days) bits.push(`${days}d`);
  if (hours) bits.push(`${hours}h`);
  bits.push(`${mins}m`);
  return bits.join(' ');
}

/** `state.can_control_playback` for callback callers (owner/sudo, auth, admin). */
async function canControlPlaybackHere(db, chatId, userId, { isPrivate = false, isAdmin = false } = {}) {
  if (isPrivate || isAdmin) return true;
  if (!userId) return false;
  if (db?.get) {
    const sudo = await db.get('SELECT user_id FROM sudo_users WHERE user_id = ?', [userId]);
    if (sudo) return true;
    const auth = await db.get('SELECT value FROM chat_settings WHERE chat_id = ? AND key = ?', [
      chatId, `auth_user:${userId}`,
    ]);
    if (auth) return true;
    const nonadmin = await db.get('SELECT value FROM chat_settings WHERE chat_id = ? AND key = ?', [
      chatId, 'group_auth',
    ]);
    if (nonadmin?.value === '1') return true;
  }
  return false;
}

/** Counts behind the stats panels (`overall_stats_panel`, `stats_*_body`). */
async function statsCounts(db) {
  const one = async (sql, params = []) => {
    if (!db?.get) return 0;
    const row = await db.get(sql, params);
    return Number(row?.c ?? 0);
  };
  return {
    chats: await one('SELECT COUNT(*) AS c FROM chats'),
    users: await one('SELECT COUNT(*) AS c FROM users'),
    activeVoice: await one("SELECT COUNT(*) AS c FROM playback_sessions WHERE status IN ('playing', 'paused')"),
    queuedChats: await one('SELECT COUNT(DISTINCT chat_id) AS c FROM queues'),
    assistants: await one('SELECT COUNT(*) AS c FROM assistant_assignments'),
    playStats: await one('SELECT COUNT(*) AS c FROM queues'),
    blacklistedChats: await one('SELECT COUNT(*) AS c FROM blacklisted_chats'),
    sudoers: await one('SELECT COUNT(*) AS c FROM sudo_users'),
    gbanned: await one('SELECT COUNT(*) AS c FROM global_bans'),
    blocked: await one('SELECT COUNT(*) AS c FROM blocked_users'),
  };
}

/** `top_tracks` — most-played titles across the queue history. */
async function topTracks(db, limit = 10) {
  const rows = db?.all ? await db.all('SELECT current_track_json FROM playback_sessions LIMIT 200') : [];
  const counts = new Map();
  for (const row of rows) {
    try {
      const track = JSON.parse(row.current_track_json);
      const title = track?.title || track?.query;
      if (title) counts.set(title, (counts.get(title) || 0) + 1);
    } catch {
      /* ignore malformed rows */
    }
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([title, plays]) => ({ title, plays }));
}

async function getSetting(db, chatId, key, fallback) {
  if (!db?.get) return fallback;
  const row = await db.get(
    'SELECT value FROM chat_settings WHERE chat_id = ? AND key = ?',
    [chatId, key],
  );
  return row ? row.value : fallback;
}

/**
 * Telegram Serverless update handler: `handlers/callback_query.js`
 * Preserves exact Multi-MusicBot callback IDs, layouts, and SQLite state transitions.
 */
async function handleCallbackQueryImpl(query, ctx = {}) {
  if (!query?.data) return { ok: true, ignored: true };

  const data = query.data;
  const chatId = query.message?.chat?.id;
  const messageId = query.message?.message_id;
  const api = ctx.api;
  const db = ctx.db;
  const botUsername = ctx.botUsername || (await getBotUsername(api)) || 'ChisaBot';

  const editMarkup = async (reply_markup) => {
    if (api?.editMessageReplyMarkup) {
      await api.editMessageReplyMarkup({ chat_id: chatId, message_id: messageId, reply_markup });
    }
  };
  /** Edit the whole message text (`tg_rich.edit_message`). */
  const editText = async (text, reply_markup = undefined) => {
    if (api?.editMessageText) {
      await api.editMessageText({
        chat_id: chatId,
        message_id: messageId,
        text,
        parse_mode: 'HTML',
        ...(reply_markup ? { reply_markup } : {}),
      });
    } else {
      await editMarkup(reply_markup);
    }
  };
  const answer = async (text, show_alert = false) => {
    if (api?.answerCallbackQuery) {
      await api.answerCallbackQuery({ callback_query_id: query.id, ...(text ? { text, show_alert } : {}) });
    }
  };

  // Chat language drives every label below (`db.get_lang` upstream).
  const lang = (await getSetting(db, chatId, 'lang', 'en')) || 'en';
  await preloadLanguage(lang);
  // ── `/errors` log: `err_list:<page>`, `err_view:<id>:<page>`,
  // `err_del:<id>:<page>`, `err_ask`, `err_clear`, `err_solve:<id>` ──
  // Staff only (owner/sudo), and every card is re-rendered in place so the
  // history stays a single message.
  if (data.startsWith('err_')) {
    const [errAction, first, second] = data.split(':');
    if (errAction === 'err_done') {
      await answer();
      return { ok: true, action: 'err_done' };
    }
    if (!(ctx.isSudo || ctx.isAdmin)) {
      await answer(tr('sudo_only', lang), true);
      return { ok: false, action: errAction, error: 'sudo_only' };
    }
    const paint = async (card) => {
      if (!api?.editMessageText || !chatId || !messageId) return false;
      try {
        await api.editMessageText({
          chat_id: chatId,
          message_id: messageId,
          text: card.text,
          parse_mode: 'HTML',
          reply_markup: card.markup,
        });
        return true;
      } catch {
        return false;
      }
    };

    if (errAction === 'err_list') {
      const card = await errorListCard(db, Number(first) || 0);
      await paint(card);
      await answer();
      return { ok: true, action: 'err_list', page: card.page, total: card.total };
    }
    if (errAction === 'err_view') {
      const card = await errorDetailCard(db, Number(first), Number(second) || 0);
      await paint(card);
      await answer();
      return { ok: true, action: 'err_view', id: Number(first), page: card.page ?? 0 };
    }
    if (errAction === 'err_del') {
      const deleted = Number(first);
      await deleteError(db, deleted);
      const card = await errorListCard(db, Number(second) || 0, `✅ <b>Deleted #${deleted}</b>`);
      await paint(card);
      await answer();
      return { ok: true, action: 'err_del', id: deleted, total: card.total };
    }
    if (errAction === 'err_ask') {
      const { total } = await listErrors(db, 0);
      await paint(errorClearPrompt(db, total));
      await answer();
      return { ok: true, action: 'err_ask', total };
    }
    if (errAction === 'err_clear') {
      const cleared = await clearErrors(db);
      const card = await errorListCard(db, 0, '✅ <b>All errors cleared.</b>');
      await paint(card);
      await answer();
      return { ok: true, action: 'err_clear', cleared };
    }
    if (errAction === 'err_solve') {
      const id = Number(first);
      await deleteError(db, id);
      await answer('Marked as solved and deleted');
      if (api?.editMessageReplyMarkup && chatId && messageId) {
        try {
          await api.editMessageReplyMarkup({
            chat_id: chatId,
            message_id: messageId,
            reply_markup: {
              inline_keyboard: [[{
                text: `☑️ Solved by ${query.from?.first_name ?? 'staff'}`,
                callback_data: 'err_done',
              }]],
            },
          });
        } catch {
          /* the row is deleted even when the alert message is gone */
        }
      }
      return { ok: true, action: 'err_solve', id };
    }
    await answer();
    return { ok: true, action: errAction };
  }

  const isPrivate = Boolean(query.message?.chat?.type === 'private'
    || !query.message?.chat?.title);
  const isAdmin = Boolean(ctx.isAdmin || ctx.isSudo);
  const canModerate = async () => {
    if (isPrivate || isAdmin) return true;
    if (!api?.getChatMember) return false;
    try {
      const member = await api.getChatMember({ chat_id: chatId, user_id: query.from?.id });
      return ['creator', 'administrator'].includes(member?.status);
    } catch {
      return false;
    }
  };

  // --- Global gates (upstream `handle_callback` preamble) ---
  const fromId = query.from?.id;
  if (db?.get && fromId && !ctx.isSudo) {
    const banned = await db.get('SELECT user_id FROM global_bans WHERE user_id = ?', [fromId]);
    if (banned) {
      await answer(tr('cb_gbanned', lang), true);
      return { ok: false, action: 'gbanned', error: 'gbanned' };
    }
  }
  if (db?.get) {
    const m = await db.get(
      'SELECT value FROM chat_settings WHERE chat_id = 0 AND key = ?',
      ['maintenance'],
    );
    if (m?.value === '1') {
      await answer(tr('cb_maintenance', lang), true);
      return { ok: false, action: 'maintenance', error: 'maintenance' };
    }
  }

  // --- Welcome-mute verification: only the muted user themselves ---
  const verifyUid = Number(
    (data.startsWith('verify:') ? data.slice('verify:'.length) : null)
      ?? (data.startsWith('mgmt:wverify:') ? data.slice('mgmt:wverify:'.length) : NaN),
  );
  if (Number.isFinite(verifyUid) && (data.startsWith('verify:') || data.startsWith('mgmt:wverify:'))) {
    if (fromId !== verifyUid) {
      await answer(tr('verify_not_for_you', lang), true);
      return { ok: false, action: 'verify', error: 'not_for_you' };
    }
    if (messageId) {
      // Restore the group's default permissions, not ALL of them.
      let perms;
      try {
        const chat = await api?.getChat?.({ chat_id: chatId });
        perms = chat?.permissions;
      } catch {
        perms = undefined;
      }
      const restore = perms || {
        can_send_messages: true,
        can_send_audios: true,
        can_send_documents: true,
        can_send_photos: true,
        can_send_videos: true,
        can_send_video_notes: true,
        can_send_voice_notes: true,
        can_send_polls: true,
        can_send_other_messages: true,
        can_add_web_page_previews: true,
        can_invite_users: true,
      };
      try {
        await api.restrictChatMember({ chat_id: chatId, user_id: verifyUid, permissions: restore });
        await editMarkup({ inline_keyboard: [] });
        await answer(tr('verify_done', lang));
        return { ok: true, action: 'verified', chat_id: chatId, user_id: verifyUid };
      } catch {
        await answer(tr('verify_unmute_failed', lang), true);
        return { ok: false, action: 'verify', error: 'unmute_failed' };
      }
    }
    return { ok: true, action: 'verify', ignored: true };
  }

  // --- Join-request Approve/Dismiss: moderators only ---
  const joinPrefix = ['joinreq:approve:', 'mgmt:jr:ok:', 'joinreq:dismiss:', 'mgmt:jr:no:']
    .find((prefix) => data.startsWith(prefix));
  if (joinPrefix) {
    const approve = joinPrefix.endsWith('approve:') || joinPrefix === 'mgmt:jr:ok:';
    const uid = Number(data.slice(joinPrefix.length));
    if (!messageId) return { ok: true, ignored: true, action: 'joinreq' };
    if (!Number.isFinite(uid)) return { ok: false, action: 'joinreq', error: 'bad_user' };
    if (!(await canModerate())) {
      await answer(tr('joinreq_admin_only', lang), true);
      return { ok: false, action: 'joinreq', error: 'admin_only' };
    }
    try {
      if (approve) {
        await api.approveChatJoinRequest({ chat_id: chatId, user_id: uid });
      } else {
        await api.declineChatJoinRequest({ chat_id: chatId, user_id: uid });
      }
      const status = tr(approve ? 'joinreq_approved' : 'joinreq_dismissed', lang);
      const who = `<a href="tg://user?id=${fromId ?? 0}">${escapeHtml(
        [query.from?.first_name, query.from?.last_name].filter(Boolean).join(' ').trim() || 'User',
      )}</a>`;
      if (api?.editMessageText) {
        await api.editMessageText({
          chat_id: chatId,
          message_id: messageId,
          text: trf('joinreq_by', lang, [status, who]),
          parse_mode: 'HTML',
          reply_markup: { inline_keyboard: [] },
        });
      }
      await answer(tr('done_word', lang));
      return { ok: true, action: approve ? 'joinreq_approved' : 'joinreq_dismissed', user_id: uid };
    } catch (err) {
      await answer(trf('failed_error', lang, [String(err?.message ?? err)]), true);
      return { ok: false, action: 'joinreq', error: 'request_failed' };
    }
  }

  // --- Saved-filter bulk deletion confirmation (`filterclear:` / `filtercancel:`) ---
  if (data.startsWith('filterclear:') || data.startsWith('filtercancel:')) {
    const cancelling = data.startsWith('filtercancel:');
    const token = data.slice(cancelling ? 'filtercancel:'.length : 'filterclear:'.length);
    const pending = await loadFilterClearRequest(db, token, {
      userId: query.from?.id,
      chatId,
      messageId,
    });
    if (!pending) {
      await answer('Expired or not your confirmation.', true);
      return { ok: false, action: 'filter_clear', error: 'expired_or_foreign' };
    }
    if (!(await canModerate())) {
      await answer('Current group moderator permission required.', true);
      return { ok: false, action: 'filter_clear', error: 'admin_only' };
    }
    let text;
    if (cancelling) {
      text = 'Cancelled. No filters deleted.';
    } else {
      try {
        const deleted = await deleteFilterSnapshot(db, pending.targetChatId, pending.snapshot);
        text = `Deleted ${deleted} matching filters. New or changed filter contents were retained.`;
      } catch {
        text = 'Deletion not fully confirmed; some filters may have been removed. Inspect /filters before retrying.';
      }
    }
    await dropFilterClearRequest(db, token);
    if (api?.editMessageText) {
      await api.editMessageText({
        chat_id: chatId,
        message_id: messageId,
        text,
        parse_mode: 'HTML',
        reply_markup: { inline_keyboard: [] },
      });
    }
    await answer();
    return { ok: true, action: cancelling ? 'filtercancel' : 'filterclear', text };
  }

  // --- Navigation & Help ---
  if (data === 'help_menu') {
    await editMarkup(buildHelpGridKeyboard(0));
    await answer();
    return { ok: true, action: 'help_menu' };
  }

  // `settings_back_helper` (private /start row 4) and `settings_helper`
  // (group /start row 1) open the commands grid / settings panel exactly like
  // `inline::private_panel` and `inline::start_pannel`.
  if (data === 'settings_back_helper') {
    await editMarkup(buildHelpGridKeyboard(0, { close: false }));
    await answer();
    return { ok: true, action: 'settings_back_helper' };
  }
  if (data === 'settings_helper') {
    await editMarkup(buildSettingMarkup(lang));
    await answer();
    return { ok: true, action: 'settings_helper' };
  }

  // Help pagination + category drill-down: `help_helper(Auth,0,1)`,
  // `help_module(afk,0,1)`, `help_prev(0,1)`, `help_next(1,1)`.
  const helpCallback = parseHelpCallback(data);
  if (helpCallback) {
    if (helpCallback.kind === 'help_helper' || helpCallback.kind === 'help_module') {
      const text = helpBodyWithExtras(helpCallback.category);
      const { rows } = helpKeyboardRows(helpCallback.page, { close: helpCallback.close });
      if (api?.editMessageText) {
        await api.editMessageText({
          chat_id: chatId,
          message_id: messageId,
          text,
          parse_mode: 'HTML',
          reply_markup: { inline_keyboard: rows },
        });
      } else if (api?.editMessageReplyMarkup) {
        await api.editMessageReplyMarkup({
          chat_id: chatId,
          message_id: messageId,
          reply_markup: { inline_keyboard: rows },
        });
      }
      await answer();
      return { ok: true, action: 'help_category', category: helpCallback.category, page: helpCallback.page };
    }
    const { rows, page, maxPages } = helpKeyboardRows(helpCallback.page, { close: helpCallback.close });
    if (api?.editMessageText) {
      await api.editMessageText({
        chat_id: chatId,
        message_id: messageId,
        text: t('help_caption'),
        parse_mode: 'HTML',
        reply_markup: { inline_keyboard: rows },
      });
    } else {
      await editMarkup({ inline_keyboard: rows });
    }
    await answer();
    return { ok: true, action: helpCallback.kind, page, maxPages };
  }
  if (data.startsWith('help_cat:')) {
    const category = data.slice('help_cat:'.length);
    await answer(`Category: ${category}`);
    return { ok: true, action: 'help_cat', category };
  }
  if (data === 'settings_back') {
    await editMarkup(buildStartKeyboard({ botUsername }));
    await answer();
    return { ok: true, action: 'settings_back' };
  }
  if (data === 'settingsback_helper') {
    // Private chats return to the `/start` panel; groups return to settings —
    // exactly `tools/mod.rs:settingsback_helper`.
    if (isPrivate) {
      await editMarkup(buildStartKeyboard({ botUsername }));
    } else {
      await editMarkup(buildSettingMarkup(lang));
    }
    await answer();
    return { ok: true, action: 'settingsback_helper' };
  }
  if (data === 'lyrics|on' || data === 'lyrics|off' || data.startsWith('lyricslang|')) {
    // `tools/mod.rs:1425` — playback control gate, then edit the same panel.
    if (!isPrivate && !(await canModerate())) {
      const auth = db?.get
        ? await db.get('SELECT value FROM chat_settings WHERE chat_id = ? AND key = ?', [
          chatId, `auth_user:${query.from?.id}`,
        ])
        : null;
      if (!auth) {
        await answer(tr('admin_only', lang), true);
        return { ok: false, action: 'lyrics', error: 'admin_only' };
      }
    }
    if (data.startsWith('lyricslang|')) {
      const code = data.slice('lyricslang|'.length);
      if (['auto', 'hindi', 'english'].includes(code)) {
        await setChatSetting(db, chatId, 'vc_lyrics_lang', code);
      }
    } else {
      await setChatSetting(db, chatId, 'vc_lyrics', data === 'lyrics|on' ? 'true' : 'false');
    }
    const onRow = await getSetting(db, chatId, 'vc_lyrics', null);
    const enabled = onRow ? ['1', 'true', 'on', 'yes'].includes(String(onRow)) : false;
    const lyricsLang = (await getSetting(db, chatId, 'vc_lyrics_lang', 'auto')) || 'auto';
    const text = trf('lyrics_status_panel', lang, [
      pe('MUSIC_NOTE'),
      enabled ? tr('enabled_caps', lang) : tr('disabled_caps', lang),
      escapeHtml(String(lyricsLang)),
    ]);
    const reply_markup = {
      inline_keyboard: [
        [
          pbtn(tr(enabled ? 'lyrics_on_btn' : 'lyrics_turn_on_btn', lang), 'lyrics|on', 'success', 'CHECK_CIRCLE'),
          pbtn(tr(enabled ? 'lyrics_turn_off_btn' : 'lyrics_off_btn', lang), 'lyrics|off', 'danger', 'BAN_BLOCK'),
        ],
        [pbtn(tr('CLOSE_BUTTON', lang), 'close', 'danger', 'CLOSE')],
      ],
    };
    if (api?.editMessageText) {
      await api.editMessageText({ chat_id: chatId, message_id: messageId, text, parse_mode: 'HTML', reply_markup });
    } else {
      await editMarkup(reply_markup);
    }
    await answer(tr('saved_ok', lang));
    return { ok: true, action: 'lyrics', enabled, lang: lyricsLang };
  }

  if (data === 'close' || data === 'player:close') {
    if (api?.deleteMessage) {
      await api.deleteMessage({ chat_id: chatId, message_id: messageId });
    }
    await answer();
    return { ok: true, action: 'close' };
  }

  // --- Settings Submenus (exact src/utils/inline.rs callbacks) ---
  // Every settings toggle needs admin rights in groups (`settings_change` gate).
  const SETTINGS_CHANGE = new Set([
    'AUTH', 'MODECHANGE', 'CHANNELMODECHANGE', 'PLAYTYPECHANGE', 'CLEANMODE',
    'COMMANDELMODE', 'INSTANTPLAYCHANGE', 'LOW', 'MEDIUM', 'HIGH', 'STUDIO',
    'SD_360p', 'SD_480p', 'HD_720p', 'FHD_1080p', 'QHD_2K', 'UHD_4K',
  ]);
  if ((SETTINGS_CHANGE.has(data) || data.startsWith('languages:')) && !(await canModerate())) {
    await answer(tr('settings_admin_only', lang), true);
    return { ok: false, action: data, error: 'admin_only' };
  }

  if (data === 'AQ') {
    const current = await getSetting(db, chatId, 'audio_quality', 'HIGH');
    await editMarkup(buildAudioQualityMarkup(current, lang));
    await answer();
    return { ok: true, action: 'AQ', current };
  }
  if (AUDIO_QUALITIES.has(data)) {
    await setChatSetting(db, chatId, 'audio_quality', data);
    await editMarkup(buildAudioQualityMarkup(data, lang));
    await answer(trf('audio_quality_set', lang, [data]));
    return { ok: true, action: 'set_audio_quality', value: data };
  }
  if (data === 'VQ') {
    const current = await getSetting(db, chatId, 'video_quality', 'HD_720p');
    await editMarkup(buildVideoQualityMarkup(current, lang));
    await answer();
    return { ok: true, action: 'VQ', current };
  }
  if (VIDEO_QUALITIES.has(data)) {
    await setChatSetting(db, chatId, 'video_quality', data);
    await editMarkup(buildVideoQualityMarkup(data, lang));
    await answer(trf('video_quality_set', lang, [data]));
    return { ok: true, action: 'set_video_quality', value: data };
  }
  if (data === 'AU') {
    const everyone = (await getSetting(db, chatId, 'group_auth', '0')) === '1';
    await editMarkup(buildAuthUsersMarkup(everyone, lang));
    await answer();
    return { ok: true, action: 'AU', everyone };
  }
  if (data === 'AUTH') {
    const current = (await getSetting(db, chatId, 'group_auth', '0')) === '1';
    const next = !current;
    await setChatSetting(db, chatId, 'group_auth', next ? '1' : '0');
    await editMarkup(buildAuthUsersMarkup(next, lang));
    await answer();
    return { ok: true, action: 'AUTH', everyone: next };
  }
  if (data === 'AUTHLIST') {
    const rows = db?.all
      ? await db.all("SELECT key FROM chat_settings WHERE chat_id = ? AND key LIKE 'auth_user:%'", [chatId])
      : [];
    await answer(trf('auth_users_count', lang, [rows.length]), true);
    return { ok: true, action: 'AUTHLIST', count: rows.length };
  }
  if (data === 'PM') {
    const direct = (await getSetting(db, chatId, 'playmode_direct', '1')) === '1';
    const groupAuth = (await getSetting(db, chatId, 'group_auth', '0')) === '1';
    const playtypeEveryone = (await getSetting(db, chatId, 'playtype_everyone', '1')) === '1';
    await editMarkup(buildPlaymodeUsersMarkup({ direct, groupAuth, playtypeEveryone, lang }));
    await answer();
    return { ok: true, action: 'PM' };
  }
  if (data === 'MODECHANGE' || data === 'CHANNELMODECHANGE' || data === 'PLAYTYPECHANGE') {
    const keyMap = {
      MODECHANGE: ['playmode_direct', '1'],
      CHANNELMODECHANGE: ['group_auth', '0'],
      PLAYTYPECHANGE: ['playtype_everyone', '1'],
    };
    const [key, defVal] = keyMap[data];
    const next = (await getSetting(db, chatId, key, defVal)) !== '1';
    await setChatSetting(db, chatId, key, next ? '1' : '0');
    const direct = (await getSetting(db, chatId, 'playmode_direct', '1')) === '1';
    const groupAuth = (await getSetting(db, chatId, 'group_auth', '0')) === '1';
    const playtypeEveryone = (await getSetting(db, chatId, 'playtype_everyone', '1')) === '1';
    await editMarkup(buildPlaymodeUsersMarkup({ direct, groupAuth, playtypeEveryone, lang }));
    await answer();
    return { ok: true, action: data, value: next };
  }
  if (data === 'CM') {
    const cleanmode = (await getSetting(db, chatId, 'cleanmode', '0')) === '1';
    const commanddelete = (await getSetting(db, chatId, 'commanddelete', '0')) === '1';
    await editMarkup(buildCleanmodeSettingsMarkup({ cleanmode, commanddelete, lang }));
    await answer();
    return { ok: true, action: 'CM' };
  }
  if (data === 'CLEANMODE' || data === 'COMMANDELMODE') {
    const key = data === 'CLEANMODE' ? 'cleanmode' : 'commanddelete';
    const next = (await getSetting(db, chatId, key, '0')) !== '1';
    await setChatSetting(db, chatId, key, next ? '1' : '0');
    const cleanmode = (await getSetting(db, chatId, 'cleanmode', '0')) === '1';
    const commanddelete = (await getSetting(db, chatId, 'commanddelete', '0')) === '1';
    await editMarkup(buildCleanmodeSettingsMarkup({ cleanmode, commanddelete, lang }));
    await answer();
    return { ok: true, action: data, value: next };
  }
  if (data === 'IP') {
    const enabled = (await getSetting(db, chatId, 'instant_play', '1')) === '1';
    await editMarkup(buildInstantplayMarkup(enabled, lang));
    await answer();
    return { ok: true, action: 'IP', enabled };
  }
  if (data === 'INSTANTPLAYCHANGE') {
    const next = (await getSetting(db, chatId, 'instant_play', '1')) !== '1';
    await setChatSetting(db, chatId, 'instant_play', next ? '1' : '0');
    await editMarkup(buildInstantplayMarkup(next, lang));
    await answer();
    return { ok: true, action: 'INSTANTPLAYCHANGE', enabled: next };
  }
  // "What is this?" alert buttons — mirrors the `*ANSWER` callback family.
  if (data === 'SEARCHANSWER' || data === 'AUTHANSWER' || data === 'PLAYTYPEANSWER'
    || data === 'CMANSWER' || data === 'COMMANDANSWER' || data === 'INSTANTPLAYANSWER') {
    const keyMap = {
      SEARCHANSWER: 'setting_3',
      AUTHANSWER: 'setting_4',
      PLAYTYPEANSWER: 'setting_11',
      CMANSWER: 'cleanmode_help',
      COMMANDANSWER: 'setting_14',
      INSTANTPLAYANSWER: 'instantplay_help',
    };
    await answer(tr(keyMap[data], lang), true);
    return { ok: true, action: data };
  }
  if (data.startsWith('AutoplayToggle|')) {
    // `play/mod.rs:738` — the embedded chat id is ignored and playback control
    // is required; the answer is `autoplay_enabled_alert`/`autoplay_disabled_alert`.
    const targetChatId = chatId;
    const canToggle = isPrivate || isAdmin || (await canModerate())
      || (await canControlPlaybackHere(db, targetChatId, query.from?.id, { isPrivate, isAdmin }));
    if (!canToggle) {
      await answer(tr('admin_only', lang), true);
      return { ok: false, action: 'AutoplayToggle', error: 'admin_only' };
    }
    const current = (await getSetting(db, targetChatId, 'autoplay', '1')) === '1';
    const next = !current;
    await setChatSetting(db, targetChatId, 'autoplay', next ? '1' : '0');
    await answer(tr(next ? 'autoplay_enabled_alert' : 'autoplay_disabled_alert', lang));
    const panel = db?.get
      ? await db.get('SELECT current_track_json FROM playback_sessions WHERE chat_id = ?', [targetChatId])
      : null;
    if (panel?.current_track_json) {
      await editMarkup(buildAutoplayMarkup(targetChatId, next, lang));
    } else {
      const reply_markup = buildAutoplayMarkup(targetChatId, next, lang);
      const text = trf('autoplay_panel', lang, [
        pe('SPARKLES_AI'),
        pe(next ? 'CHECK_CIRCLE' : 'BAN_BLOCK'),
        tr(next ? 'enabled_caps' : 'disabled_caps', lang),
      ]);
      if (api?.editMessageText) {
        await api.editMessageText({
          chat_id: chatId, message_id: messageId, text, parse_mode: 'HTML', reply_markup,
        });
      } else {
        await editMarkup(reply_markup);
      }
    }
    return { ok: true, action: 'AutoplayToggle', chat_id: targetChatId, enabled: next };
  }

  // --- Language selector (exact src/utils/inline.rs callbacks) ---
  if (data === 'LG' || data === 'lang_menu') {
    const current = (await getSetting(db, chatId, 'lang', 'en')) || 'en';
    await preloadLanguage(current);
    if (api?.editMessageText) {
      await api.editMessageText({
        chat_id: chatId,
        message_id: messageId,
        text: t('lang_1', current),
        parse_mode: 'HTML',
        reply_markup: buildLanguagesKeyboard(current, current),
      });
    } else {
      await editMarkup(buildLanguagesKeyboard(current, current));
    }
    await answer();
    return { ok: true, action: 'LG', current };
  }
  if (data.startsWith('languages:')) {
    const code = data.slice('languages:'.length).toLowerCase();
    const { hasLocale } = await import('../lib/i18n.js');
    if (!hasLocale(code)) {
      await answer(tr('lang_invalid', lang), true);
      return { ok: false, action: 'set_lang', error: 'lang_invalid', code };
    }
    if (code === lang) {
      await answer(tr('lang_same', lang), true);
      return { ok: true, action: 'set_lang', code, unchanged: true };
    }
    try {
      await setChatSetting(db, chatId, 'lang', code);
    } catch {
      await answer(tr('lang_save_failed', lang), true);
      return { ok: false, action: 'set_lang', error: 'lang_save_failed', code };
    }
    await preloadLanguage(code);
    await answer(tr('lang_2', code), true);
    if (api?.editMessageText) {
      await api.editMessageText({
        chat_id: chatId,
        message_id: messageId,
        text: t('lang_1', code),
        parse_mode: 'HTML',
        reply_markup: buildLanguagesKeyboard(code, code),
      });
    } else {
      await editMarkup(buildLanguagesKeyboard(code, code));
    }
    return { ok: true, action: 'set_lang', code };
  }

  // --- Stats navigation (`tools/mod.rs:1644-1810`) ---
  if (
    data === 'TopOverall' || data === 'TOPMARKUPGET' || data === 'GETSTATS'
    || data.startsWith('GetStatsNow ')
  ) {
    const counts = await statsCounts(db);
    const what = data.startsWith('GetStatsNow ')
      ? (data.slice('GetStatsNow '.length).split('|')[0] || '').trim()
      : null;

    if (what === null) {
      const text = trf('overall_stats_panel', lang, [
        pe('TOP_PODIUM'),
        pe('USERS_GROUP'), counts.chats,
        pe('USER'), counts.users,
        pe('BROADCAST_LIVE'), counts.activeVoice,
        pe('QUEUE_LIST'), counts.queuedChats,
        pe('BOT'), 0, counts.assistants,
        pe('MUSIC_NOTE'), counts.playStats,
        pe('CLOCK_DURATION'), ctx.uptimeLabel || formatUptime(ctx.uptimeSec ?? 0),
      ]);
      await editText(text, buildGetStatsMarkup());
      await answer();
      return { ok: true, action: data, stats: counts };
    }

    let body;
    if (what === 'Tracks') {
      const top = await topTracks(db, 10);
      body = top.length
        ? top.map((row, i) => trf('hot_line', lang, [i + 1, escapeHtml(row.title), row.plays])).join('\n')
        : tr('stats_tracks_no_data', lang);
    } else if (what === 'Chats') {
      body = trf('stats_chats_body', lang, [
        counts.chats, counts.activeVoice, counts.queuedChats, counts.blacklistedChats,
      ]);
    } else if (what === 'Users') {
      body = trf('stats_users_body', lang, [
        counts.users, counts.sudoers, counts.gbanned, counts.blocked,
      ]);
    } else if (what === 'Here') {
      const head = db?.get
        ? await db.get('SELECT current_track_json, autoplay FROM playback_sessions WHERE chat_id = ?', [chatId])
        : null;
      let track = null;
      try {
        track = head?.current_track_json ? JSON.parse(head.current_track_json) : null;
      } catch {
        track = null;
      }
      const queued = db?.get
        ? await db.get('SELECT COUNT(*) AS c FROM queues WHERE chat_id = ?', [chatId])
        : null;
      const playing = track?.title
        ? `${escapeHtml(String(track.title))} <code>[${escapeHtml(String(track.duration_label ?? ''))}]</code>`
        : tr('stats_nothing_playing', lang);
      const playtype = (await getSetting(db, chatId, 'playtype_everyone', '1')) === '1';
      body = trf('stats_here_body', lang, [
        chatId, playing, Number(queued?.c ?? 0),
        head ? tr('yes_word', lang) : tr('no_word', lang),
        head?.autoplay ? tr('on_word', lang) : tr('off_word', lang),
        playtype ? tr('everyone_word', lang) : tr('admins_only_word', lang),
      ]);
    } else {
      body = trf('stats_unknown_view', lang, [escapeHtml(String(what))]);
    }
    const text = trf('stats_view_title', lang, [pe('CHART_STATS'), escapeHtml(String(what)), body]);
    await editText(text, buildBackStatsButtons());
    await answer();
    return { ok: true, action: data, view: what };
  }
  if (data === 'GlobalStats') {
    // `tools/mod.rs:1644` — `gstats_11` rendered through `rich_md`.
    const template = tr('gstats_11', lang);
    const body = trf('gstats_11', lang, [`@${botUsername}`]);
    const text = `${pe('CHART_STATS')} <b>${tr('bot_statistics_title', lang)}</b>\n\n${richMd(body)}`;
    await editText(text, buildStatsButtons(Boolean(ctx.isSudo)));
    await answer();
    return { ok: true, action: 'GlobalStats' };
  }
  if (data === 'AUTHLIST') {
    await answer('Auth users list');
    return { ok: true, action: 'AUTHLIST' };
  }
  if (data.startsWith('queue_back_timer ')) {
    await answer();
    return { ok: true, action: 'queue_back_timer' };
  }

  // --- Bot host stats (sudo-only, mirrors tools/mod.rs "bot_stats_sudo") ---
  if (data === 'bot_stats_sudo') {
    if (!ctx.isSudo) {
      await answer(t('sudo_only'), true);
      return { ok: false, action: 'bot_stats_sudo', error: 'sudo_only' };
    }
    const users = db?.get ? await db.get('SELECT COUNT(*) AS c FROM users') : null;
    const chats = db?.get ? await db.get('SELECT COUNT(*) AS c FROM chats') : null;
    const jobs = db?.get ? await db.get("SELECT COUNT(*) AS c FROM jobs WHERE status = 'pending'") : null;
    const workers = db?.get ? await db.get('SELECT COUNT(*) AS c FROM runtime_registry') : null;
    const text = [
      '<b>Bot Stats</b>',
      `<blockquote>Users: <b>${Number(users?.c ?? 0)}</b>`,
      `Chats: <b>${Number(chats?.c ?? 0)}</b>`,
      `Pending jobs: <b>${Number(jobs?.c ?? 0)}</b>`,
      `Runtimes online: <b>${Number(workers?.c ?? 0)}</b></blockquote>`,
    ].join('\n');
    if (api?.editMessageText) {
      await api.editMessageText({ chat_id: chatId, message_id: messageId, text, parse_mode: 'HTML' });
    } else if (api?.sendMessage) {
      await api.sendMessage({ chat_id: chatId, text, parse_mode: 'HTML' });
    }
    await answer();
    return { ok: true, action: 'bot_stats_sudo' };
  }

  // --- Queued list + per-track delete (mirrors tools/mod.rs "GetQueued" / "qdel") ---
  if (data.startsWith('GetQueued ')) {
    // Exact `GetQueued <cplay>|<vidid>` panel: `queued_tracks_title`, one line per
    // track, `ʀᴇᴍᴏᴠᴇ #n` danger buttons for tracks 2..6, then queue_back_markup.
    const rest = data.slice('GetQueued '.length);
    const cplay = rest.split('|')[0] || 'g';
    // `db.get_cmode(chat_id)` — the linked channel saved by `/channelplay`.
    const targetChat = cplay === 'c'
      ? Number((await getSetting(db, chatId, 'linked_channel', chatId)) || chatId)
      : chatId;
    const tracks = db?.all
      ? await db.all(
        'SELECT track_id, title, duration_sec, requested_by_name AS requested_by FROM queues WHERE chat_id = ? ORDER BY position ASC LIMIT 15',
        [targetChat],
      )
      : [];
    if (!tracks.length) {
      await answer(tr('queue_2', lang), true);
      return { ok: true, action: 'GetQueued', queued: 0, cplay };
    }
    const lines = [trf('queued_tracks_title', lang, [pe('QUEUE_LIST'), tracks.length])];
    const buttons = [];
    tracks.forEach((track, idx) => {
      const marker = idx === 0 ? '▶️' : '•';
      const label = escapeHtml(String(track.title ?? 'Unknown').slice(0, 80));
      const dur = escapeHtml(fmtSecs(Number(track.duration_sec ?? 0)));
      const who = escapeHtml(String(track.requested_by ?? 'Unknown'));
      lines.push(`${marker} <b>${idx + 1}.</b> ${label} <code>[${dur}]</code> — ${who}`);
      if (idx > 0 && idx <= 5) {
        buttons.push([pbtn(
          trf('remove_btn', lang, [idx + 1]),
          `qdel ${idx}|${cplay}`,
          'danger',
          'TRASH_DELETE',
        )]);
      }
    });
    buttons.push([
      pbtn(tr('BACK_BUTTON', lang), `queue_back_timer ${cplay}`, null, 'BACK_ARROW'),
      pbtn(tr('CLOSE_BUTTON', lang), 'close', 'danger', 'CLOSE'),
    ]);
    if (api?.editMessageText) {
      await api.editMessageText({
        chat_id: chatId,
        message_id: messageId,
        text: lines.join('\n'),
        parse_mode: 'HTML',
        reply_markup: { inline_keyboard: buttons },
      });
    } else {
      await editMarkup({ inline_keyboard: buttons });
    }
    await answer();
    return { ok: true, action: 'GetQueued', queued: tracks.length, cplay };
  }

  if (data.startsWith('qdel ')) {
    // `tools/mod.rs:1866` — playback control, index 0 is never removable, then
    // the queue panel is re-rendered.
    const [idxRaw, cplayRaw] = data.slice('qdel '.length).split('|');
    const idx = Number(idxRaw);
    const cplay = cplayRaw || 'g';
    const targetChat = cplay === 'c'
      ? Number((await getSetting(db, chatId, 'linked_channel', chatId)) || chatId)
      : chatId;
    if (!(await canModerate())) {
      await answer(tr('admin_only', lang), true);
      return { ok: false, action: 'qdel', error: 'admin_only' };
    }
    const rows = db?.all
      ? await db.all(
        'SELECT id, track_id, title FROM queues WHERE chat_id = ? ORDER BY position ASC LIMIT 16',
        [targetChat],
      )
      : [];
    const victim = Number.isInteger(idx) && idx > 0 ? rows[idx] : null;
    if (victim && db?.run) {
      await db.run('DELETE FROM queues WHERE id = ?', [victim.id]);
      await answer(trf('removed_track', lang, [escapeHtml(String(victim.title ?? victim.track_id))]));
    } else {
      await answer(tr('track_not_found', lang));
    }

    const tracks = db?.all
      ? await db.all(
        'SELECT track_id, title, duration_sec, requested_by_name AS requested_by FROM queues WHERE chat_id = ? ORDER BY position ASC LIMIT 15',
        [targetChat],
      )
      : [];
    const lines = [trf('queued_tracks_title', lang, [pe('QUEUE_LIST'), tracks.length])];
    for (const [i, track] of tracks.entries()) {
      const title = escapeHtml(String(track.title ?? 'Unknown'));
      const dur = escapeHtml(fmtSecs(Number(track.duration_sec ?? 0)));
      lines.push(`• <b>${i + 1}.</b> ${title} <code>[${dur}]</code>`);
    }
    const reply_markup = {
      inline_keyboard: [[
        pbtn(tr('BACK_BUTTON', lang), `queue_back_timer ${cplay}`, null, 'BACK_ARROW'),
        pbtn(tr('CLOSE_BUTTON', lang), 'close', 'danger', 'CLOSE'),
      ]],
    };
    if (api?.editMessageText) {
      await api.editMessageText({
        chat_id: chatId, message_id: messageId, text: lines.join('\n'), parse_mode: 'HTML', reply_markup,
      });
    } else {
      await editMarkup(reply_markup);
    }
    return { ok: true, action: 'qdel', removed: victim ? victim.track_id : null, cplay };
  }

  // --- Settings info-alert buttons (exact src/utils/inline.rs callbacks) ---
  const infoAlerts = {
    SEARCHANSWER: 'Direct plays directly; Inline uses inline search results.',
    AUTHANSWER: 'Choose who can control group playback.',
    PLAYTYPEANSWER: 'Choose who can start playback in this chat.',
    CMANSWER: 'Auto-clean old bot messages.',
    COMMANDANSWER: 'Auto-delete invoked command messages.',
    INSTANTPLAYANSWER: 'Start streaming immediately with minimal delay.',
  };
  if (infoAlerts[data]) {
    await answer(infoAlerts[data], true);
    return { ok: true, action: data };
  }

  // --- Player panel: exact `rich_panels` callback IDs ---

  const enqueuePanelJob = async (type, payload = {}) => {
    const job = makeJob({
      type,
      chatId,
      idempotencyKey: `${type}:${chatId}:${query.id}`,
      payload: { ...payload, requested_by: query.from?.id ?? 0 },
    });
    if (db?.run) {
      await db.run(
        `INSERT OR IGNORE INTO jobs
         (job_id, idempotency_key, chat_id, type, payload_json, status, attempts, max_attempts, available_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          job.job_id, job.idempotency_key, job.chat_id, job.type, job.payload_json,
          job.status, job.attempts, job.max_attempts, job.available_at, job.created_at, job.updated_at,
        ],
      );
    }
    return job;
  };

  const rerenderPlayer = async (vidid, targetChatId) => {
    const session = db?.get
      ? await db.get('SELECT status, autoplay, position_sec, duration_sec FROM playback_sessions WHERE chat_id = ?', [targetChatId])
      : null;
    const markup = buildPlayerKeyboard({
      chatId: targetChatId,
      vidid,
      paused: (session?.status || 'idle') === 'paused',
      autoplay: session?.autoplay !== 0,
      positionSec: Number(session?.position_sec ?? 0),
      durationSec: Number(session?.duration_sec ?? 0),
    });
    await editMarkup(markup);
    return markup;
  };

  if (data === 'GetTimer') {
    // `admins/mod.rs:550` — `⏱ mm:ss / duration_label`, or `admin_nothing_playing`.
    const session = db?.get
      ? await db.get('SELECT position_sec, duration_sec, status, current_track_json FROM playback_sessions WHERE chat_id = ?', [chatId])
      : null;
    let track = null;
    try {
      track = session?.current_track_json ? JSON.parse(session.current_track_json) : null;
    } catch {
      track = null;
    }
    if (!session?.current_track_json) {
      await answer(tr('admin_nothing_playing', lang));
      return { ok: false, action: 'GetTimer', state: 'nothing_playing' };
    }
    const position = Number(session.position_sec ?? 0);
    const label = String(track?.duration_label ?? fmtSecs(Number(session.duration_sec ?? 0)));
    await answer(`⏱ ${fmtSecs(position)} / ${label}`);
    return { ok: true, action: 'GetTimer', position_sec: position, duration_label: label };
  }

  // `ADMIN <Action>|<chat_id>` — the transport buttons inside the panel. The
  // embedded chat id is never trusted (`admins/mod.rs:677`); the panel's chat
  // is authoritative.
  if (data.startsWith('ADMIN ')) {
    // `ADMIN <action>|<chat>` (messages sent before the page was added) or
    // `ADMIN <action>|<chat>|<page>` where `<page>` is `m` for the main player
    // or `0`..`2` for the Controls menu. The page lets the isolate re-render the
    // keyboard it was pressed on, so the ⏯ label matches the new state.
    const [, headRaw, , panelPageRaw] = `|${data}`.split('|');
    const head = data.slice('ADMIN '.length).split('|')[0] || '';
    const panelPage = panelPageRaw === 'm' ? 'm'
      : (/^[0-2]$/.test(String(panelPageRaw ?? '')) ? Number(panelPageRaw) : null);
    const targetChatId = chatId;
    const canPlay = isPrivate || isAdmin || (await canModerate())
      || (await canControlPlaybackHere(db, chatId, query.from?.id, { isPrivate, isAdmin }));
    if (!canPlay) {
      await answer(tr('admin_playback_only_alert', lang), true);
      return { ok: false, action: 'ADMIN', error: 'admin_only', head };
    }
    const who = query.from?.first_name || query.from?.username || 'admin';
    const session = db?.get
      ? await db.get('SELECT status, current_track_json, volume, position_sec, duration_sec FROM playback_sessions WHERE chat_id = ?', [chatId])
      : null;
    const setSession = async (patch) => {
      if (!db?.run) return;
      const keys = Object.keys(patch);
      await db.run(
        `INSERT INTO playback_sessions (chat_id, updated_at, ${keys.join(', ')})
         VALUES (?, ?, ${keys.map(() => '?').join(', ')})
         ON CONFLICT(chat_id) DO UPDATE SET ${keys.map((k) => `${k} = excluded.${k}`).join(', ')}, updated_at = excluded.updated_at`,
        [chatId, Date.now(), ...keys.map((k) => patch[k])],
      );
    };
    const queued = db?.get
      ? await db.get('SELECT COUNT(*) AS c FROM queues WHERE chat_id = ?', [chatId])
      : null;

    const ADMIN_ACTIONS = {
      Pp: 'runtime.toggle_pause',
      Pause: 'runtime.pause',
      Resume: 'runtime.resume',
      Skip: 'runtime.skip',
      Replay: 'runtime.replay',
      Stop: 'runtime.stop',
      Mute: 'runtime.mute',
      Unmute: 'runtime.unmute',
      Shuffle: 'runtime.shuffle',
      Loop: 'runtime.loop',
      '1': 'runtime.seekback',
      '2': 'runtime.seek',
      '3': 'runtime.seekback',
      '4': 'runtime.seek',
    };
    const SECONDS = { '1': 10, '2': 10, '3': 30, '4': 30 };
    const type = ADMIN_ACTIONS[head];
    let nextType = type;
    if (!type) {
      await answer(t('unknown_callback'), true);
      return { ok: false, action: 'ADMIN', error: 'unknown_action', head };
    }

    switch (head) {
      case 'Pp': {
        const paused = session?.status !== 'paused';
        await setSession({ status: paused ? 'paused' : 'playing' });
        await answer(trf(paused ? 'admin_paused_by' : 'admin_resumed_by', lang, [escapeHtml(who)]));
        break;
      }
      case 'Pause':
        await setSession({ status: 'paused' });
        await answer(tr('admin_paused', lang));
        break;
      case 'Resume':
        await setSession({ status: 'playing' });
        await answer(tr('admin_resumed', lang));
        break;
      case 'Replay':
        if (!session?.current_track_json) {
          await answer(tr('admin_nothing_to_replay', lang));
          return { ok: false, action: 'ADMIN', state: 'nothing_to_replay' };
        }
        // `replay_current` → back to 00:00 of the same track.
        await setSession({ status: 'playing', position_sec: 0 });
        await answer(tr('admin_replaying', lang));
        break;
      case 'Skip': {
        // `admins/mod.rs:763-790` — advance the queue; an empty tail stops it.
        const rows = db?.all
          ? await db.all('SELECT id FROM queues WHERE chat_id = ? ORDER BY position ASC', [chatId])
          : [];
        if (rows.length) await db.run('DELETE FROM queues WHERE id = ?', [rows[0].id]);
        if (rows.length > 1) {
          await setSession({ status: 'playing', position_sec: 0 });
        } else {
          if (db?.run) await db.run('DELETE FROM queues WHERE chat_id = ?', [chatId]);
          await setSession({ status: 'idle', current_track_json: null, position_sec: 0 });
          nextType = 'runtime.stop';
        }
        await answer(tr('admin_skipped', lang));
        break;
      }
      case 'Stop':
        if (db?.run) await db.run('DELETE FROM queues WHERE chat_id = ?', [chatId]);
        await setSession({ status: 'idle', current_track_json: null, position_sec: 0 });
        await answer(tr('admin_stopped', lang));
        break;
      case 'Mute':
        await setSession({ volume: 0 });
        await answer(tr('admin_muted', lang));
        break;
      case 'Unmute':
        await setSession({ volume: 100 });
        await answer(tr('admin_unmuted', lang));
        break;
      case 'Shuffle': {
        // `queue.shuffle` — the playing head stays, the tail is reordered.
        const rows = db?.all
          ? await db.all('SELECT id, position FROM queues WHERE chat_id = ? ORDER BY position ASC', [chatId])
          : [];
        const head_row = rows[0];
        const rest = rows.slice(1);
        for (let i = rest.length - 1; i > 0; i -= 1) {
          const j = Math.floor(Math.random() * (i + 1));
          [rest[i], rest[j]] = [rest[j], rest[i]];
        }
        const ordered = head_row ? [head_row, ...rest] : rest;
        for (const [position, row] of ordered.entries()) {
          if (db?.run) await db.run('UPDATE queues SET position = ? WHERE id = ?', [position, row.id]);
        }
        await answer(trf('admin_shuffled', lang, [String(ordered.length)]));
        break;
      }
      case 'Loop': {
        // Off → Queue → Single(1) → Off, exactly the `LoopMode` cycle.
        const cycles = ['Off', 'Queue', 'Single(1)'];
        const current = (await getSetting(db, chatId, 'loop_mode', 'Off')) || 'Off';
        const next = cycles[(cycles.indexOf(current) + 1) % cycles.length];
        await setChatSetting(db, chatId, 'loop_mode', next);
        await answer(trf('admin_loop_alert', lang, [next]));
        break;
      }
      case '1':
      case '2':
      case '3':
      case '4': {
        // `queue.seek` — clamped inside [0, duration] and stored, so the next
        // `/seek`, `GetTimer` or panel render reads the same position.
        const current = Number(session?.position_sec ?? 0);
        const duration = Number(session?.duration_sec ?? 0);
        const delta = (head === '1' || head === '3') ? -SECONDS[head] : SECONDS[head];
        const pos = Math.max(0, Math.min(duration || Infinity, current + delta));
        if (session?.current_track_json) await setSession({ position_sec: Math.floor(pos) });
        const key = {
          1: 'admin_seek_back_10', 2: 'admin_seek_fwd_10', 3: 'admin_seek_back_30', 4: 'admin_seek_fwd_30',
        }[head];
        await answer(trf(key, lang, [fmtSecs(pos)]));
        break;
      }
      default:
        await answer();
        break;
    }

    const job = await enqueuePanelJob(nextType, {
      action: head,
      seek_seconds: SECONDS[head] ?? null,
      target_chat_id: targetChatId,
    });

    // Upstream re-renders the panel after every action; a stale ⏯ or mute icon
    // makes the next press a guess. Only the keyboard is edited (the caption is
    // the runtime's), and only when the callback says which panel it came from.
    let refreshed = false;
    if (panelPage !== null && messageId && db?.get) {
      const after = await db.get(
        'SELECT status, current_track_json, position_sec, duration_sec FROM playback_sessions WHERE chat_id = ?',
        [targetChatId],
      );
      // Nothing playing → the player card is gone, so there is no panel to refresh.
      if (after?.current_track_json) {
        let track = null;
        try {
          track = JSON.parse(after.current_track_json);
        } catch {
          track = null;
        }
        const paused = after.status === 'paused';
        const autoplay = (await getSetting(db, targetChatId, 'autoplay', '1')) === '1';
        const vidid = String(track?.track_id ?? '0');
        const markup = {
          inline_keyboard: panelPage === 'm'
            ? mainRows({
              chatId: targetChatId,
              vidid,
              played: fmtSecs(Number(after.position_sec ?? 0)),
              duration: fmtSecs(Number(after.duration_sec ?? 0)),
              percent: after.duration_sec
                ? Math.min(100, (Number(after.position_sec ?? 0) / Number(after.duration_sec)) * 100)
                : 0,
              paused,
              autoplay,
              lang,
            })
            : menuPagesRows({ chatId: targetChatId, vidid, page: panelPage, paused, lang }),
        };
        try {
          await editMarkup(markup);
          refreshed = true;
        } catch {
          refreshed = false;
        }
      }
    }
    return {
      ok: true, action: 'ADMIN', admin_action: head, job_id: job.job_id, chat_id: targetChatId, panel_refreshed: refreshed,
    };
  }

  if (data.startsWith('VSkip|')) {
    // `admins/mod.rs:611-680` — the button counts one vote per presser against
    // `vote_skip_limit`, toasts the tally, and only advances on quorum. The
    // embedded chat id is ignored: the panel's chat is authoritative.
    const required = Math.max(1, Number(await getSetting(db, chatId, 'vote_skip_limit', 3)) || 3);
    const vote = await voteSkip(db, chatId, query.from?.id ?? 0, { required });
    if (vote.state === 'nothing_playing') {
      await answer(tr('admin_nothing_playing', lang), true);
      return { ok: false, action: 'VSkip', state: 'nothing_playing' };
    }
    if (vote.state === 'recorded') {
      await answer(trf('admin_voteskip_count', lang, [String(vote.count), String(vote.required)]));
      return { ok: true, action: 'VSkip', state: 'recorded', votes: vote.count, required: vote.required };
    }
    await answer(tr('admin_voteskip_passed', lang));
    if (vote.state === 'passed_ended') {
      const job = await enqueuePanelJob('runtime.stop', { target_chat_id: chatId });
      return {
        ok: true, action: 'VSkip', state: 'passed_ended', votes: vote.count, required: vote.required, job_id: job.job_id,
      };
    }
    const card = nowPlayingReply(vote.next, lang);
    if (api?.sendMessage) {
      await api.sendMessage({
        chat_id: chatId, text: card.text, reply_markup: card.markup, parse_mode: 'HTML',
      });
    }
    const job = await enqueuePanelJob('runtime.skip', { target_chat_id: chatId, reason: 'voteskip' });
    return {
      ok: true, action: 'VSkip', state: 'passed', votes: vote.count, required: vote.required, job_id: job.job_id,
    };
  }

  if (data.startsWith('add_playlist ')) {
    // `admins/mod.rs:619` — title comes from the current track, falling back to
    // the video id, and the alert is `admin_playlist_added|admin_playlist_already`.
    const vidid = data.slice('add_playlist '.length).trim();
    const session = db?.get
      ? await db.get('SELECT current_track_json FROM playback_sessions WHERE chat_id = ?', [chatId])
      : null;
    let track = null;
    try {
      track = session?.current_track_json ? JSON.parse(session.current_track_json) : null;
    } catch {
      track = null;
    }
    const title = String(track?.title ?? vidid);
    const res = await addToPlaylist(db, query.from?.id ?? 0, vidid, title);
    await answer(
      res.added
        ? trf('admin_playlist_added', lang, [title])
        : tr('admin_playlist_already', lang),
      !res.added,
    );
    return { ok: true, action: 'add_playlist', vidid, added: res.added };
  }

  if (data === 'plplay a' || data === 'plplay v') {
    // `playlist_keyboard` buttons — same flow as `/playplaylist` / `/vplayplaylist`.
    const uid = query.from?.id ?? 0;
    const video = data.endsWith('v');
    const list = await getPlaylist(db, uid);
    await answer(tr('playlist_loading_alert', lang));
    if (!list.length) {
      return { ok: false, action: 'plplay', state: 'empty' };
    }
    const job = await enqueuePanelJob('runtime.play_playlist', {
      tracks: list.map((item) => ({ vidid: item.vidid, title: item.title })),
      media_mode: video ? 'video' : 'audio',
      requested_by: uid,
    });
    return { ok: true, action: 'plplay', job_id: job.job_id, queued: list.length };
  }

  // `PanelMarkup <vidid>|<chat>` → 3-page controls menu, page 0.
  if (data.startsWith('PanelMarkup ')) {
    // `admins/mod.rs:573` — the embedded chat id is ignored.
    const [vidid] = data.slice('PanelMarkup '.length).split('|');
    const targetChatId = chatId;
    const session = db?.get
      ? await db.get('SELECT status FROM playback_sessions WHERE chat_id = ?', [targetChatId])
      : null;
    const markup = buildControlsMenuKeyboard({
      chatId: targetChatId,
      vidid,
      page: 0,
      paused: (session?.status || 'idle') === 'paused',
    });
    await editMarkup(markup);
    await answer();
    return { ok: true, action: 'PanelMarkup', page: 0, vidid };
  }

  // `MainMarkup <vidid>|<chat>` → back to the main player.
  if (data.startsWith('MainMarkup ')) {
    // `admins/mod.rs:585` — the embedded chat id is ignored.
    const [vidid] = data.slice('MainMarkup '.length).split('|');
    const targetChatId = chatId;
    await rerenderPlayer(vidid, targetChatId);
    await answer();
    return { ok: true, action: 'MainMarkup', vidid };
  }

  if (data.startsWith('Pages Back|') || data.startsWith('Pages Forw|')) {
    // `admins/mod.rs:596` — `(cur + 2) % 3` back, `(cur + 1) % 3` forward, and
    // the panel's chat is authoritative.
    const forward = data.startsWith('Pages Forw|');
    const [, pageRaw, vidid] = data.split('|');
    const targetChatId = chatId;
    const page = (((Number(pageRaw) || 0) + (forward ? 1 : 2)) % 3);
    const session = db?.get
      ? await db.get('SELECT status FROM playback_sessions WHERE chat_id = ?', [targetChatId])
      : null;
    const markup = buildControlsMenuKeyboard({
      chatId: targetChatId,
      vidid,
      page,
      paused: (session?.status || 'idle') === 'paused',
    });
    await editMarkup(markup);
    await answer();
    return { ok: true, action: forward ? 'Pages Forw' : 'Pages Back', page, vidid };
  }

  if (data.startsWith('GetSuggestions|')) {
    // `play/mod.rs:773` — suggestions lead to playback, so they obey playtype.
    const targetChatId = chatId;
    const everyone = (await getSetting(db, targetChatId, 'playtype_everyone', '1')) === '1';
    if (!everyone && !(await canModerate())
      && !(await canControlPlaybackHere(db, targetChatId, query.from?.id, { isPrivate, isAdmin }))) {
      await answer(tr('play_admins_only_alert', lang), true);
      return { ok: false, action: 'GetSuggestions', error: 'admin_only' };
    }
    const job = await enqueuePanelJob('runtime.suggestions', { target_chat_id: targetChatId });
    await answer(tr('suggestions_fetching', lang));
    return { ok: true, action: 'GetSuggestions', job_id: job.job_id };
  }

  if (data.startsWith('play_')) {
    // `play/mod.rs:843` — a suggestion button queues that video.
    const vidid = data.slice('play_'.length).trim();
    if (!vidid) {
      await answer(t('unknown_callback'), true);
      return { ok: false, action: 'play_', error: 'empty' };
    }
    const everyone = (await getSetting(db, chatId, 'playtype_everyone', '1')) === '1';
    if (!everyone && !(await canModerate())
      && !(await canControlPlaybackHere(db, chatId, query.from?.id, { isPrivate, isAdmin }))) {
      await answer(tr('play_admins_only_alert', lang), true);
      return { ok: false, action: 'play_', error: 'admin_only' };
    }
    await answer(tr('suggestion_queuing', lang));
    const query = vidid.startsWith('http') ? vidid : `https://www.youtube.com/watch?v=${vidid}`;
    const job = await enqueuePanelJob('runtime.play', {
      query,
      vidid,
      target_chat_id: chatId,
      requested_by: query.from?.id ?? null,
      requested_by_name: query.from?.first_name ?? null,
    });
    return { ok: true, action: 'play_suggestion', vidid, job_id: job.job_id };
  }

  // Legacy `player:*` namespace kept for older messages already in chats.
  if (data.startsWith('player:')) {
    const action = data.slice('player:'.length);
    const LEGACY = {
      pause: 'runtime.pause',
      resume: 'runtime.resume',
      skip: 'runtime.skip',
      stop: 'runtime.stop',
      replay: 'runtime.replay',
      autoplay: 'runtime.autoplay',
    };
    if (LEGACY[action]) {
      const job = await enqueuePanelJob(LEGACY[action], { legacy: true });
      await answer();
      return { ok: true, action: `player_${action}`, job_id: job.job_id };
    }
    if (action === 'close') {
      if (api?.deleteMessage) {
        await api.deleteMessage({ chat_id: chatId, message_id: messageId });
      }
      await answer();
      return { ok: true, action: 'close' };
    }
    if (action === 'queue') {
      await editMarkup({ inline_keyboard: [[{ text: 'Back', callback_data: 'close', style: 'primary' }]] });
      await answer();
      return { ok: true, action: 'player_queue' };
    }
    await answer(`Player: ${action}`);
    return { ok: true, action: `player_${action}` };
  }

  await answer(t('unknown_callback'), false);
  return { ok: true, action: 'unhandled', data };
}

/**
 * Safety net for callbacks: an unexpected throw is logged (`/errors`) and
 * answered with a short alert instead of leaving the button spinning.
 */
export default async function handleCallbackQuery(query, ctx = {}) {
  try {
    return await handleCallbackQueryImpl(query, ctx);
  } catch (error) {
    await captureError({
      api: ctx.api,
      db: ctx.db,
      error,
      source: 'callback_query',
      actor: query?.from ?? null,
      chat: query?.message?.chat ?? null,
      extra: query?.data ?? null,
    });
    try {
      await ctx.api?.answerCallbackQuery?.({
        callback_query_id: query?.id,
        text: '⚠️ Something went wrong — it is saved in /errors.',
        show_alert: true,
      });
    } catch {
      /* the log row is what matters */
    }
    return { ok: false, action: 'error', error: String(error?.message ?? error) };
  }
}
