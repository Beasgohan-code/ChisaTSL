/**
 * Exact English UI texts from the upstream `strings/langs/en.yml`.
 *
 * Premium custom emoji are kept as `<tg-emoji emoji-id="…">` tags so the
 * rendering matches the original bot 1:1; `stripPremiumEmoji()` converts
 * them back to plain Unicode when premium emoji are disabled.
 */

export const EN_UPSTREAM_TEXT = Object.freeze({
  help_1: `<blockquote><tg-emoji emoji-id="6066788180596629769">🖊</tg-emoji> <b>ᴄʜᴏᴏsᴇ ᴛʜᴇ ᴄᴀᴛᴇɢᴏʀʏ ғᴏʀ ᴡʜɪᴄʜ ʏᴏᴜ ᴡᴀɴɴᴀ ɢᴇᴛ ʜᴇʟᴘ.</b>

<tg-emoji emoji-id="6066869149320096120">👇</tg-emoji> ᴀʟʟ ᴄᴏᴍᴍᴀɴᴅs ᴄᴀɴ ʙᴇ ᴜsᴇᴅ ᴡɪᴛʜ : <code>/</code></blockquote>`,
  help_2: `<tg-emoji emoji-id="6066788180596629769">🖊</tg-emoji> ᴄʟɪᴄᴋ ᴏɴ ᴛʜᴇ ʙᴜᴛᴛᴏɴ ʙᴇʟᴏᴡ ᴛᴏ ɢᴇᴛ ᴍʏ ʜᴇʟᴘ ᴍᴇɴᴜ ɪɴ ʏᴏᴜʀ ᴘᴍ.`,
  help_menu_title: `ʜᴇʟᴘ ᴍᴇɴᴜ`,
  lang_1: `🌐 <b>Choose your language</b>

Select the bot language for this chat from the buttons below.`,
  lang_2: `✅ Language changed successfully!`,
  lang_invalid: `🚫 That language is not available.`,
  ping_check_title: `ᴘɪɴɢ ᴄʜᴇᴄᴋ`,
  queue_1: `⏳ » Please wait...`,
  queue_2: `🚫 Queued List is empty. No tracks found.`,
  setting_1: `⚙️ **Music Bot Settings**

🖇**Group:** {0}
🔖**Group ID:** \`{1}\`

💡**Choose the function buttons from below which you want to edit or change.**`,
  setting_10: `⁉️ What is This?

1) Group: Plays music in the group where the command is given.

2) Channel: Plays music in the channel you want. Set channel id via /channelplay.`,
  setting_11: `⁉️ What is This?

1) Everyone: Anyone present in this group can play music here.

2) Admin Only: Only admins can play the music in this group.`,
  setting_12: `❌ You've no channel id defined for channel mode. Please define with /channelplay.`,
  setting_13: `Can't change play mode in active group call. Please stop the voice chat first with /stop.`,
  setting_14: `⁉️ What is This?

When activated, Bot will delete its executed commands (/play, /pause, /shuffle, /stop etc) immediately.

Bot will be requiring delete messages admin right for this to work properly.`,
  setting_3: `⁉️ What is This?

1) Direct: Plays search queries directly. Use -v to play videos in direct mode.

2) Inline: Returns Inline Markup Buttons for choosing between video & audio.`,
  setting_4: `⁉️ What is This?

👥 Everyone: Anyone can use admin commands(skip, pause, resume etc) present in this group.

🙍 Admin Only: Only admins and authorized users can use admin commands.`,
  setting_5: `No Authorized Users Found

You can allow any non-admin to use my admin commands by /auth and delete by using /unauth.`,
  setting_9: `⁉️ What is This?

When activated, Bot will delete its message after {0} to make your chat clean and clear.`,
  start_1: `<tg-emoji emoji-id="6066656509784237873">✨</tg-emoji> <b>ʜᴇʏ! ɪ’ᴍ {0}</b> <tg-emoji emoji-id="6068908631720468739">✅</tg-emoji>

<blockquote><tg-emoji emoji-id="6066698115132434387">🎤</tg-emoji> ᴘʟᴀʏ ᴀᴜᴅɪᴏ &amp; <tg-emoji emoji-id="6066909517717709517">🎬</tg-emoji> ᴠɪᴅᴇᴏ ɪɴ ᴠᴏɪᴄᴇ ᴄʜᴀᴛ

<tg-emoji emoji-id="6069034461377341161">🛡️</tg-emoji> ɢʀᴏᴜᴘ ᴍᴀɴᴀɢᴇᴍᴇɴᴛ — ᴀɴᴛɪ-sᴘᴀᴍ, ʟᴏᴄᴋs &amp; ᴡᴀʀɴs

<tg-emoji emoji-id="6066500426377732551">🎶</tg-emoji> ʏᴏᴜʀ ᴘʟᴀʏʟɪsᴛs, ᴀᴜᴛᴏᴘʟᴀʏ &amp; ᴍᴏʀᴇ

🌸 ᴡᴇʟᴄᴏᴍᴇ ɴᴇᴡ ᴍᴇᴍʙᴇʀs &amp; sᴇᴛ ʏᴏᴜʀ ᴀғᴋ sᴛᴀᴛᴜs

<tg-emoji emoji-id="6069025987406864231">⚡</tg-emoji> ʏᴏᴜᴛᴜʙᴇ · sᴘᴏᴛɪғʏ · sᴏᴜɴᴅᴄʟᴏᴜᴅ · ᴊɪᴏsᴀᴀᴠɴ</blockquote>

<tg-emoji emoji-id="6066869149320096120">⬇️</tg-emoji> ᴛᴀᴘ <b>ᴄᴏᴍᴍᴀɴᴅs</b> ʙᴇʟᴏᴡ ᴛᴏ ᴇxᴘʟᴏʀᴇ ᴍᴜsɪᴄ &amp; ᴍᴀɴᴀɢᴇᴍᴇɴᴛ.`,
  start_7: `<blockquote><tg-emoji emoji-id="6066465456754009142">🤖</tg-emoji> <b>ɪ'ᴍ ᴀʟɪᴠᴇ &amp; ʀᴇᴀᴅʏ!</b> <tg-emoji emoji-id="6066426591594946706">✔️</tg-emoji>

<tg-emoji emoji-id="6066884624087262867">🕘</tg-emoji> <b>ᴜᴘᴛɪᴍᴇ :</b> {0}</blockquote>`,
  welcome_headline: `🎵 Your group. Your soundtrack.`,
});

/** Convert `**bold**` markdown to Telegram HTML (upstream uses media captions). */
export function markdownToHtml(text) {
  return String(text).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/`(.+?)`/g, '<code>$1</code>');
}

/** Replace premium custom-emoji tags with their Unicode fallback. */
export function stripPremiumEmoji(text) {
  return String(text).replace(/<tg-emoji[^>]*>(.*?)<\/tg-emoji>/g, '$1');
}
