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
} from '../lib/ui.js';
import { setChatSetting } from '../lib/moderation.js';
import {
  buildGroupStartPanel,
  buildPrivateHelpPanel,
  buildSupportGroupMarkup,
} from '../lib/ui.js';
import { parseHelpCallback, helpKeyboardRows, helpBodyWithExtras } from '../lib/help.js';
import { t } from '../lib/i18n.js';

const AUDIO_QUALITIES = new Set(['LOW', 'MEDIUM', 'HIGH', 'STUDIO']);
const VIDEO_QUALITIES = new Set(['SD_360p', 'SD_480p', 'HD_720p', 'FHD_1080p', 'QHD_2K', 'UHD_4K']);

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
export default async function handleCallbackQuery(query, ctx = {}) {
  if (!query?.data) return { ok: true, ignored: true };

  const data = query.data;
  const chatId = query.message?.chat?.id;
  const messageId = query.message?.message_id;
  const api = ctx.api;
  const db = ctx.db;
  const botUsername = ctx.botUsername || 'ChisaBot';

  const editMarkup = async (reply_markup) => {
    if (api?.editMessageReplyMarkup) {
      await api.editMessageReplyMarkup({ chat_id: chatId, message_id: messageId, reply_markup });
    }
  };
  const answer = async (text, show_alert = false) => {
    if (api?.answerCallbackQuery) {
      await api.answerCallbackQuery({ callback_query_id: query.id, ...(text ? { text, show_alert } : {}) });
    }
  };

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
    await editMarkup(buildSettingMarkup());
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
    await editMarkup(buildSettingMarkup());
    await answer();
    return { ok: true, action: 'settingsback_helper' };
  }
  if (data === 'close' || data === 'player:close') {
    if (api?.deleteMessage) {
      await api.deleteMessage({ chat_id: chatId, message_id: messageId });
    }
    await answer();
    return { ok: true, action: 'close' };
  }

  // --- Settings Submenus (exact src/utils/inline.rs callbacks) ---
  if (data === 'AQ') {
    const current = await getSetting(db, chatId, 'audio_quality', 'HIGH');
    await editMarkup(buildAudioQualityMarkup(current));
    await answer();
    return { ok: true, action: 'AQ', current };
  }
  if (AUDIO_QUALITIES.has(data)) {
    await setChatSetting(db, chatId, 'audio_quality', data);
    await editMarkup(buildAudioQualityMarkup(data));
    await answer(`Audio quality: ${data}`);
    return { ok: true, action: 'set_audio_quality', value: data };
  }
  if (data === 'VQ') {
    const current = await getSetting(db, chatId, 'video_quality', 'HD_720p');
    await editMarkup(buildVideoQualityMarkup(current));
    await answer();
    return { ok: true, action: 'VQ', current };
  }
  if (VIDEO_QUALITIES.has(data)) {
    await setChatSetting(db, chatId, 'video_quality', data);
    await editMarkup(buildVideoQualityMarkup(data));
    await answer(`Video quality: ${data}`);
    return { ok: true, action: 'set_video_quality', value: data };
  }
  if (data === 'AU') {
    const everyone = (await getSetting(db, chatId, 'playtype_everyone', '1')) === '1';
    await editMarkup(buildAuthUsersMarkup(everyone));
    await answer();
    return { ok: true, action: 'AU', everyone };
  }
  if (data === 'AUTH') {
    const current = (await getSetting(db, chatId, 'playtype_everyone', '1')) === '1';
    const next = !current;
    await setChatSetting(db, chatId, 'playtype_everyone', next ? '1' : '0');
    await editMarkup(buildAuthUsersMarkup(next));
    await answer(next ? 'Auth: Everyone' : 'Auth: Admins Only');
    return { ok: true, action: 'AUTH', everyone: next };
  }
  if (data === 'PM') {
    const direct = (await getSetting(db, chatId, 'playmode_direct', '1')) === '1';
    const groupAuth = (await getSetting(db, chatId, 'group_auth', '0')) === '1';
    const playtypeEveryone = (await getSetting(db, chatId, 'playtype_everyone', '1')) === '1';
    await editMarkup(buildPlaymodeUsersMarkup({ direct, groupAuth, playtypeEveryone }));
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
    await editMarkup(buildPlaymodeUsersMarkup({ direct, groupAuth, playtypeEveryone }));
    await answer();
    return { ok: true, action: data, value: next };
  }
  if (data === 'CM') {
    const cleanmode = (await getSetting(db, chatId, 'cleanmode', '0')) === '1';
    const commanddelete = (await getSetting(db, chatId, 'commanddelete', '0')) === '1';
    await editMarkup(buildCleanmodeSettingsMarkup({ cleanmode, commanddelete }));
    await answer();
    return { ok: true, action: 'CM' };
  }
  if (data === 'CLEANMODE' || data === 'COMMANDELMODE') {
    const key = data === 'CLEANMODE' ? 'cleanmode' : 'commanddelete';
    const next = (await getSetting(db, chatId, key, '0')) !== '1';
    await setChatSetting(db, chatId, key, next ? '1' : '0');
    const cleanmode = (await getSetting(db, chatId, 'cleanmode', '0')) === '1';
    const commanddelete = (await getSetting(db, chatId, 'commanddelete', '0')) === '1';
    await editMarkup(buildCleanmodeSettingsMarkup({ cleanmode, commanddelete }));
    await answer();
    return { ok: true, action: data, value: next };
  }
  if (data === 'IP') {
    const enabled = (await getSetting(db, chatId, 'instant_play', '1')) === '1';
    await editMarkup(buildInstantplayMarkup(enabled));
    await answer();
    return { ok: true, action: 'IP', enabled };
  }
  if (data === 'INSTANTPLAYCHANGE') {
    const next = (await getSetting(db, chatId, 'instant_play', '1')) !== '1';
    await setChatSetting(db, chatId, 'instant_play', next ? '1' : '0');
    await editMarkup(buildInstantplayMarkup(next));
    await answer(next ? 'Instant Play: Enabled' : 'Instant Play: Disabled');
    return { ok: true, action: 'INSTANTPLAYCHANGE', enabled: next };
  }
  if (data.startsWith('AutoplayToggle|')) {
    const targetChatId = Number(data.slice('AutoplayToggle|'.length));
    const current = (await getSetting(db, targetChatId, 'autoplay', '1')) === '1';
    const next = !current;
    await setChatSetting(db, targetChatId, 'autoplay', next ? '1' : '0');
    await answer(next ? 'Autoplay enabled' : 'Autoplay disabled');
    return { ok: true, action: 'AutoplayToggle', chat_id: targetChatId, enabled: next };
  }

  // --- Language selector (exact src/utils/inline.rs callbacks) ---
  if (data === 'LG' || data === 'lang_menu') {
    const current = await getSetting(db, chatId, 'lang', 'en');
    await editMarkup(buildLanguagesKeyboard(current));
    await answer();
    return { ok: true, action: 'LG', current };
  }
  if (data.startsWith('languages:')) {
    const code = data.slice('languages:'.length);
    await setChatSetting(db, chatId, 'lang', code);
    await editMarkup(buildLanguagesKeyboard(code));
    await answer(`Language: ${code}`);
    return { ok: true, action: 'set_lang', code };
  }

  // --- Stats navigation ---
  if (data === 'TopOverall') {
    await editMarkup(buildGetStatsMarkup());
    await answer();
    return { ok: true, action: 'TopOverall' };
  }
  if (data === 'GlobalStats') {
    await editMarkup(buildStatsButtons(Boolean(ctx.isSudo)));
    await answer();
    return { ok: true, action: 'GlobalStats' };
  }
  if (data === 'TOPMARKUPGET' || data.startsWith('GetStatsNow ')) {
    await editMarkup(buildBackStatsButtons());
    await answer();
    return { ok: true, action: data };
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
    const [cplay, vidid] = data.slice('GetQueued '.length).split('|');
    const tracks = db?.all
      ? await db.all('SELECT track_id, title, duration_sec, requested_by_name AS requested_by FROM queues WHERE chat_id = ? ORDER BY position ASC LIMIT 15', [chatId])
      : [];
    if (!tracks.length) {
      await answer(t('queue_empty'), true);
      return { ok: true, action: 'GetQueued', queued: 0 };
    }
    const lines = [`<b>Queued Tracks</b> — ${tracks.length}`];
    tracks.forEach((track, idx) => {
      const marker = idx === 0 ? '▶️' : '•';
      lines.push(`${marker} <b>${idx + 1}.</b> ${track.title} <code>[${track.duration_sec ?? 0}s]</code> — ${track.requested_by ?? 'Unknown'}`);
    });
    const buttons = tracks.slice(1, 6).map((track, idx) => ([{
      text: `Remove ${idx + 2}`,
      callback_data: `qdel ${idx + 1}|${cplay}`,
      style: 'danger',
    }]));
    buttons.push([{ text: 'Back', callback_data: `queue_back_timer ${cplay}`, style: 'primary' }]);
    if (api?.editMessageText) {
      await api.editMessageText({
        chat_id: chatId,
        message_id: messageId,
        text: lines.join('\n'),
        parse_mode: 'HTML',
        reply_markup: { inline_keyboard: buttons },
      });
    }
    await answer();
    return { ok: true, action: 'GetQueued', queued: tracks.length, vidid };
  }

  if (data.startsWith('qdel ')) {
    const [idxRaw, cplay] = data.slice('qdel '.length).split('|');
    const idx = Number(idxRaw);
    const rows = db?.all
      ? await db.all('SELECT track_id FROM queues WHERE chat_id = ? ORDER BY position ASC LIMIT 16', [chatId])
      : [];
    const victim = rows[idx];
    if (!victim) {
      await answer(t('queue_empty'), true);
      return { ok: false, action: 'qdel', error: 'not_found' };
    }
    if (db?.run) {
      await db.run('DELETE FROM queues WHERE chat_id = ? AND track_id = ?', [chatId, victim.track_id]);
    }
    await answer(t('track_removed'));
    return { ok: true, action: 'qdel', removed: victim.track_id, cplay };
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

  // --- Player controls ---
  if (data.startsWith('player:')) {
    const action = data.slice('player:'.length);
    await answer(`Player: ${action}`);
    return { ok: true, action: `player_${action}` };
  }

  await answer(t('unknown_callback'), false);
  return { ok: true, action: 'unhandled', data };
}
