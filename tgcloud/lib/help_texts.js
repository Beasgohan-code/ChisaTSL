/**
 * Help system texts — ported verbatim from the upstream sources
 * (`strings/langs/en.yml` `help_*` keys and `strings/helpers/en.yml`).
 *
 * `{0}`, `{1}`… placeholders are filled with the alias groups listed in
 * `HELP_PLACEHOLDERS`, exactly like `format_music_helper` in
 * `src/plugins/tools/mod.rs`.
 */

export const HELP_TEXTS = Object.freeze({
  help_1: `<blockquote><tg-emoji emoji-id="6066788180596629769">🖊</tg-emoji> <b>ᴄʜᴏᴏsᴇ ᴛʜᴇ ᴄᴀᴛᴇɢᴏʀʏ ғᴏʀ ᴡʜɪᴄʜ ʏᴏᴜ ᴡᴀɴɴᴀ ɢᴇᴛ ʜᴇʟᴘ.</b>

<tg-emoji emoji-id="6066869149320096120">👇</tg-emoji> ᴀʟʟ ᴄᴏᴍᴍᴀɴᴅs ᴄᴀɴ ʙᴇ ᴜsᴇᴅ ᴡɪᴛʜ : <code>/</code></blockquote>`,
  help_2: `<tg-emoji emoji-id="6066788180596629769">🖊</tg-emoji> ᴄʟɪᴄᴋ ᴏɴ ᴛʜᴇ ʙᴜᴛᴛᴏɴ ʙᴇʟᴏᴡ ᴛᴏ ɢᴇᴛ ᴍʏ ʜᴇʟᴘ ᴍᴇɴᴜ ɪɴ ʏᴏᴜʀ ᴘᴍ.`,
  help_cat_active: `ᴀᴄᴛɪᴠᴇ`,
  help_cat_admin: `ᴀᴅᴍɪɴ`,
  help_cat_admins: `ᴀᴅᴍɪɴs`,
  help_cat_afk: `ᴀғᴋ`,
  help_cat_auth: `ᴀᴜᴛʜ`,
  help_cat_b_list: `ʙ-ʟɪsᴛ`,
  help_cat_bans: `ʙᴀɴs`,
  help_cat_blist: `ʙʟɪsᴛ`,
  help_cat_bot: `ʙᴏᴛ`,
  help_cat_dev: `ᴅᴇᴠ`,
  help_cat_g_cast: `ɢ-ᴄᴀsᴛ`,
  help_cat_locks: `ʟᴏᴄᴋs`,
  help_cat_mute: `ᴍᴜᴛᴇ`,
  help_cat_notes: `ɴᴏᴛᴇs`,
  help_cat_p_list: `ᴘ-ʟɪsᴛ`,
  help_cat_play: `ᴘʟᴀʏ`,
  help_cat_purge: `ᴘᴜʀɢᴇ`,
  help_cat_secure: `sᴇᴄᴜʀᴇ`,
  help_cat_tools: `ᴛᴏᴏʟs`,
  help_cat_warns: `ᴡᴀʀɴs`,
  help_cat_welcome: `ᴡᴇʟᴄᴏᴍᴇ`,
  help_extra_admin: `
<b>✧ /voteskip</b> - Vote to skip the current track (admins skip instantly).`,
  help_extra_bot: `
<b>★ /start</b> - Start the bot / welcome panel.

<b>★ /help</b> - This help menu.

<b>★ /ping /alive</b> - Bot latency, uptime and system status.

<b>★ /settings /setting</b> - Chat settings panel (quality, cleanmode, instant play…).

<b>★ /lang /language</b> - Change bot language for this chat.

<b>★ /privacy</b> - Privacy & support links.

<b>★ /hot /topplayed</b> - Most played tracks (when play stats exist).

<b>★ /lyricsstatus /lyricson /lyricsoff /lyricslang</b> - Synced VC lyrics panel settings.`,
  help_extra_dev: `
<b>/reload /admincache</b> - Reload bot caches (admin/sudo).
<b>/set_video_limit</b> [minutes] · <b>/videomode</b> [on|off] - Video limits (sudo).`,
  help_menu_title: `ʜᴇʟᴘ ᴍᴇɴᴜ`,
  help_mgmt_admins: `<b>ᴀᴅᴍɪɴ &amp; ɢʀᴏᴜᴘ ᴍᴀɴᴀɢᴇᴍᴇɴᴛ</b>

<b>• ᴘʀᴏᴍᴏᴛᴇ / ᴅᴇᴍᴏᴛᴇ</b>
<code>/promote</code>, <code>/fullpromote</code>, <code>/lowpromote</code> — Promote a user
<code>/demote</code> — Demote an admin
<code>/title</code> / <code>/settitle</code> — Set admin custom title

<b>• ɢʀᴏᴜᴘ ɪɴғᴏ &amp; ᴘɪɴs</b>
<code>/admins</code> / <code>/staff</code> — List group admins
<code>/bots</code> — List bots in the group
<code>/pin</code> [loud] — Pin replied message
<code>/unpin</code> [all] — Unpin message(s)
<code>/pinned</code> — Get current pinned message
<code>/invitelink</code> — Generate/fetch group invite link

<b>• ᴄʜᴀᴛ sᴇᴛᴛɪɴɢs</b>
<code>/setgtitle</code> &lt;title&gt; — Change group title
<code>/setdesc</code> &lt;text&gt; — Change group description
<code>/setgpic</code> — Reply to photo to set group photo
<code>/delgpic</code> — Remove group photo
<code>/setsticker</code> — Reply to sticker to set group sticker set`,
  help_mgmt_afk: `🌙 <b>AFK — Away From Keyboard</b>

/afk [reason] or .afk [reason] — mark yourself AFK.
/brb [reason] or brb [reason] — quick Be Right Back.
off [reason] — AFK without a prefix.

Reply to a photo, video, GIF, sticker, audio, voice or document with /afk to attach it. Protected media is excluded; attachments are reused only in the same chat.

Replies and mentions show your duration and optional reason. Notifications and attached copies are deleted after 3 minutes, best-effort while running. Send a normal message to come back online. AFK status/media and cleanup timers reset on restart.`,
  help_mgmt_bans: `<b>ʙᴀɴs &amp; ᴋɪᴄᴋs</b>

<code>/ban</code> &lt;user&gt; [reason] — Permanently ban a user
<code>/sban</code> &lt;user&gt; — Silently ban a user (deletes command)
<code>/tban</code> &lt;user&gt; &lt;time&gt; [reason] — Temporarily ban (e.g. <code>2h</code>, <code>3d</code>)
<code>/unban</code> &lt;user&gt; — Unban a user
<code>/kick</code> &lt;user&gt; [reason] — Kick a user (can rejoin)
<code>/kickme</code> — Kick yourself from the group

<b>• ʀᴇᴍᴏᴛᴇ ᴍᴏᴅᴇʀᴀᴛɪᴏɴ (sᴜᴅᴏ)</b>
<code>/rban</code>, <code>/runban</code>, <code>/rkick</code>, <code>/rmute</code>, <code>/runmute</code> &lt;chat_id&gt; &lt;user&gt;`,
  help_mgmt_blacklists: `<b>ᴡᴏʀᴅ &amp; sᴛɪᴄᴋᴇʀ ʙʟᴀᴄᴋʟɪsᴛs</b>

<b>• ᴡᴏʀᴅ ʙʟᴀᴄᴋʟɪsᴛ</b>
<code>/blacklist</code> — List blacklisted words
<code>/addblacklist</code> &lt;word1&gt; [word2...] — Add words to blacklist
<code>/unblacklist</code> &lt;word1&gt; [word2...] — Remove words from blacklist
<code>/blacklistmode</code> &lt;delete|mute|kick|ban&gt; — Set punishment

<b>• sᴛɪᴄᴋᴇʀ ʙʟᴀᴄᴋʟɪsᴛ</b>
<code>/blsticker</code> — List blacklisted sticker packs
<code>/addblsticker</code> — Reply to a sticker to blacklist its pack
<code>/unblsticker</code> / <code>/rmblsticker</code> — Remove replied sticker pack
<code>/blstickermode</code> &lt;delete|mute|kick|ban&gt; — Set punishment`,
  help_mgmt_group_tools: `<b>ɢʀᴏᴜᴘ ᴛᴏᴏʟs &amp; ᴜᴛɪʟɪᴛɪᴇs</b>

<b>• ᴀᴘᴘʀᴏᴠᴀʟ &amp; ʀᴇᴘᴏʀᴛs</b>
<code>/approve</code>, <code>/unapprove</code>, <code>/approved</code>, <code>/unapproveall</code> — Exempt trusted users from locks/filters
<code>/report</code> or <code>@admin</code> — Report a message to group admins
<code>/reports</code> &lt;on|off&gt; — Toggle reporting

<b>• ᴛᴀɢ ᴀʟʟ</b>
<code>/tagall</code> / <code>/all</code> &lt;msg&gt; — Mention group members in batches
<code>/canceltag</code> / <code>/tagoff</code> — Stop an active mention session

<b>• ʟᴏɢs, ᴄᴏɴɴᴇᴄᴛ, ʙᴀᴄᴋᴜᴘ &amp; ɪɴғᴏ</b>
<code>/setlog</code> &lt;channel_id&gt;, <code>/unsetlog</code>, <code>/logchannel</code> — Moderation log channel
<code>/connect</code> &lt;chat_id&gt;, <code>/disconnect</code>, <code>/connection</code> — Manage group from PM
<code>/export</code> / <code>/import</code> — Backup or restore group settings JSON
<code>/id</code>, <code>/info</code> [user] — Get user/chat ID &amp; profile info

<code>/tagstatus</code> — Show active tagging progress.`,
  help_mgmt_guardian: `<b>Guardian — media and edit defender</b>

/setdelay 5m — set both timers.
/editdelay 5m — edits only; media timer off.
/mediadelay 5m — media only; edit timer off.
Use off instead of a duration to disable timers. Range: 1 minute–6 hours.
/guard on or /guard off — enable/disable; off by default.
/permit and /unpermit — reply to a user.
/permitlist — permitted user IDs.
Dot prefixes work too.

Only bot owner, chat owner, or admins with BOTH Ban users + Add admins rights may configure Guardian. Bot needs Delete messages rights. Setting changes cancel previous pending jobs. Permits apply only to Guardian, not other moderation rules. Timers start when the update is observed; edits do not extend an existing deadline. Network failures and crashes can prevent deletion.`,
  help_mgmt_locks: `<b>ʟᴏᴄᴋs &amp; ɴɪɢʜᴛᴍᴏᴅᴇ</b>

<code>/lock</code> &lt;type&gt; — Lock a message/media type
<code>/unlock</code> &lt;type&gt; — Unlock a type
<code>/locks</code> — Show active locks in this group
<code>/locktypes</code> — List all supported lock types
<code>/nightmode</code> — Lock group messaging (night mode ON)
<code>/rmnight</code> — Restore group messaging (night mode OFF)

Multiple types are supported: <code>/lock url photo</code>. Duplicates are ignored. Success is reported only after the database confirms the save. /locks shows this process’s last-confirmed state.`,
  help_mgmt_muting: `<b>ᴜsᴇʀ ᴍᴜᴛɪɴɢ</b>

<code>/mute</code> &lt;user&gt; [reason] — Mute a user in group chat
<code>/tmute</code> / <code>/tempmute</code> &lt;user&gt; &lt;time&gt; [reason] — Temporarily mute (e.g. <code>30m</code>, <code>2h</code>, <code>1d</code>)
<code>/unmute</code> &lt;user&gt; — Unmute a muted user

<i>ɴᴏᴛᴇ: <code>/mute</code> &amp; <code>/unmute</code> ᴡɪᴛʜᴏᴜᴛ ʀᴇᴘʟʏ/ᴜsᴇʀ ᴄᴏɴᴛʀᴏʟ ᴠᴏɪᴄᴇ ᴄʜᴀᴛ ᴀᴜᴅɪᴏ.</i>

/mute 30m or /mute 2h — temporary mute when replying; durations 1m–365d.`,
  help_mgmt_notes_filters: `<b>ɴᴏᴛᴇs, ғɪʟᴛᴇʀs &amp; ʀᴜʟᴇs</b>

<b>• ɴᴏᴛᴇs</b>
<code>/save</code> &lt;name&gt; &lt;text / reply&gt; — Save a note
<code>/get</code> &lt;name&gt; or <code>#name</code> — Fetch a saved note
<code>/notes</code> / <code>/saved</code> — List all group notes
<code>/clear</code> &lt;name&gt; — Delete a note
<code>/removeallnotes</code> — Clear all notes

<b>• ғɪʟᴛᴇʀs</b>
<code>/filter</code> &lt;keyword&gt; &lt;reply&gt; — Auto-reply to a keyword
<code>/filters</code> — List active filters
<code>/stopfilter</code> / <code>/delfilter</code> &lt;keyword&gt; — Remove a filter
<code>/removeallfilters</code> — Clear all filters

<b>• ʀᴜʟᴇs</b>
<code>/rules</code> — View group rules
<code>/setrules</code> &lt;text&gt; — Set group rules
<code>/clearrules</code> — Remove group rules

/unfilter removes one filter; /unfilterall opens a requester-bound, 2-minute confirmation. Reply-saved filters copy their source message in this chat (keep the original). Only URL keyboards are accepted; callback actions are rejected.`,
  help_mgmt_purge: `<b>ᴘᴜʀɢᴇ &amp; ᴀᴜᴛᴏ-ᴅᴇʟᴇᴛᴇ</b>

<code>/del</code> — Delete the replied message
<code>/purge</code> — Delete all messages from replied message to current

<b>• ᴀᴜᴛᴏ-ᴅᴇʟᴇᴛᴇ ᴍᴇᴅɪᴀ</b>
<code>/mediadelete</code> &lt;on|off&gt; — Auto-delete media in group
<code>/setmediadelay</code> &lt;seconds&gt; — Set delay (5–3600s, default 60s)
<code>/mediastatus</code> — Check media auto-delete settings

<b>• ᴀᴜᴛᴏ-ᴅᴇʟᴇᴛᴇ ᴍᴇssᴀɢᴇs</b>
<code>/msgdelete</code> &lt;on|off&gt; — Auto-delete all non-admin messages
<code>/setmsgdelay</code> &lt;seconds&gt; — Set delay (5–3600s, default 60s)
<code>/msgstatus</code> — Check message auto-delete settings

Reply with /purge [count]. Up to 1000 message IDs, no silent truncation. /del requires a reply. Fresh delete rights are required. Telegram does not report an exact deleted count.`,
  help_mgmt_security: `<b>ɢʀᴏᴜᴘ sᴇᴄᴜʀɪᴛʏ &amp; ᴘʀᴏᴛᴇᴄᴛɪᴏɴ</b>

<b>• ᴀɴᴛɪ-ғʟᴏᴏᴅ</b>
<code>/setflood</code> &lt;count|off&gt; — Max consecutive messages (e.g. <code>5</code>)
<code>/setfloodmode</code> &lt;mute|kick|ban&gt; — Punishment for flooders
<code>/flood</code> — View current flood settings

<b>• ʙɪᴏ-ʟɪɴᴋ, ᴀɴᴛɪ-ᴇᴅɪᴛ &amp; ᴄʟᴇᴀɴᴇʀ</b>
<code>/biolink</code> &lt;on|off&gt; — Block users with links in bio
<code>/biofree</code>, <code>/biounfree</code>, <code>/biofreelist</code> — Exempt users from bio-link check
<code>/antiedit</code> &lt;on|off&gt; — Auto-delete edited messages by non-admins
<code>/cleanblue</code> &lt;on|off&gt; — Delete bot <code>/commands</code> after use
<code>/ignoreblue</code>, <code>/unignoreblue</code>, <code>/listblue</code> — Ignore commands from cleaner

<b>• ᴀɴᴛɪ-ᴀʙᴜsᴇ, ɴsғᴡ &amp; ʟᴏᴄᴋᴅᴏᴡɴ</b>
<code>/abuse</code> &lt;on|off&gt; — Auto-delete abusive words
<code>/nsfw</code> &lt;on|off&gt; — Toggle NSFW keyword/media guard
<code>/autodemote</code> &lt;on|off&gt; — Toggle auto-demote protection
<code>/lockdown</code> &lt;on|off&gt; — Emergency chat lockdown (owner/sudo)
<i>ᴛʀɪɢɢᴇʀs:</i> <code>banall</code> (trap) &amp; <code>gcfree</code> (lift lockdown)

Antiflood: /setflood 7 — consecutive messages; /setflood off or no — disable both detectors. /setfloodtimer 10 30s — timed window (or off). /floodmode ban|mute|kick|delete; /floodmode tban|tmute 3d. /setfloodmode remains an alias. /clearflood yes|no — clear tracked flood messages. /flood — admin settings. New setups default to delete; temporary actions require 1m–365d.

/raid on|off — join-request shield: declines new unapproved requests only. Direct joins and current members are unaffected.`,
  help_mgmt_warns: `<b>ᴡᴀʀɴɪɴɢs</b>

<code>/warn</code> &lt;user&gt; [reason] — Issue a warning to a user
<code>/dwarn</code> &lt;user&gt; [reason] — Delete replied message &amp; warn user
<code>/warns</code> [user] — View active warnings of a user
<code>/resetwarn</code> / <code>/resetwarns</code> &lt;user&gt; — Reset all warnings
<code>/warnlimit</code> &lt;num&gt; — Set max warns before punishment (default: 3)
<code>/strongwarn</code> &lt;ban|kick|mute&gt; — Set punishment when limit is reached

/unwarn — remove the latest warning (reply or user ID).`,
  help_mgmt_welcome: `<b>ᴡᴇʟᴄᴏᴍᴇ, ɢᴏᴏᴅʙʏᴇ &amp; ᴊᴏɪɴ ʀᴇǫᴜᴇsᴛs</b>

<code>/welcome</code> &lt;on|off&gt; — Toggle welcome messages
<code>/goodbye</code> &lt;on|off&gt; — Toggle goodbye messages
<code>/setwelcome</code> &lt;text&gt; — Custom welcome (vars: <code>{first}</code>, <code>{mention}</code>, <code>{chatname}</code>, <code>{id}</code>)
<code>/setgoodbye</code> &lt;text&gt; — Custom goodbye text
<code>/resetwelcome</code> / <code>/resetgoodbye</code> — Reset to default
<code>/cleanwelcome</code> &lt;on|off&gt; — Delete previous welcome message
<code>/cleanservice</code> &lt;on|off&gt; — Delete join/leave service messages
<code>/welcomemute</code> &lt;on|off&gt; — Mute new members until they tap Verify
<code>/joinrequest</code> &lt;on|off&gt; — Send Approve/Dismiss buttons for join requests

/welcome shows status and a text preview. /cleangoodbye on|off cleans the previous goodbye. /botperms shows current bot rights. Fillings: {first} {last} {fullname} {username} {mention} {id} {chatname} {count} {chatid} {botuser}.`,
  help_next_btn: `ɴᴇxᴛ`,
  help_play_body: `<b>c stands for channel play</b>

<b>✧ {0}</b> - Play your query / live link in voice chat. <code>/vplay</code> = video, <code>/playforce</code> = force-play (stops current track instantly).

<b>✧ {1}</b> - Playmode panel: Direct/Inline search, Everyone/Admins-only playtype, non-admin mode.

<b>✧ {2}</b> - Connect a channel to this group and play in the channel voice chat (<code>/cplay</code> etc.).

<b>✧ {3}</b> - Stream a direct / m3u8 URL.

<b>✧ /autoplay /cautoplay</b> [on|off] - Auto-queue similar songs when the queue ends.

<b>✧ /instantplay /streammode</b> [on|off] - Instant play: stream directly without download wait.

<b>✧ /radio /cradio /streamstation</b> [station] - Play a live radio station (<code>/radio</code> lists stations).`,
  help_plist_body: `<b>{0}</b> - Check your whole playlist on the bot server

<b>{1}</b> [number|video-id|all] - Delete a song (or all) from your saved playlist

<b>/playplaylist</b> - Start playing your saved playlist in <b>audio</b>

<b>/vplayplaylist</b> - Start playing your saved playlist in <b>video</b>`,
  help_prev_btn: `ᴘʀᴇᴠ`,
});

export const HELP_HELPERS = Object.freeze({
  "Active": `<b>✧ {0}</b> - Check active voice chats on the bot.

<b>✧ {1}</b> - Check active voice and video calls on the bot.

<b>✧ {2}</b> - Check active video calls on the bot.

<b>✧ {3}</b> - Check bot stats.`,
  "Admin": `<b>c stands for channel play</b>

<b>✧ {0}</b> - Pause the playing music.
<b>✧ {1}</b> - Resume the paused music.
<b>✧ {2}</b> - Mute the playing music.
<b>✧ {3}</b> - Unmute the muted music.
<b>✧ {4}</b> - Skip the current playing music.
<b>✧ {5}</b> - Stop the playing music.
<b>✧ {6}</b> - Randomly shuffle the queued playlist/songs.
<b>✧ {7}</b> - Forward seek the music.
<b>✧ {8}</b> - Backward seek the music to your duration.
<b>✧ {9}</b> - Reboot bot for your chat.

<b>✧ {4}</b> [Number (Example: 3)] - Skip music to a specific number. Example: <b>/skip 3</b> will skip to the third queued music and will ignore 1 and 2 in the queue.

<b>✧ {10}</b> [Enable/Disable] or [Number between 1-10] - When activated, the bot will loop the current music 1-10 times in voice chat. Default loop value is 10 times.`,
  "Auth": `<b>Auth Users can use Admin commands without admin rights in your chat.</b>

<b>✧ {0}</b> [Username] - Add a user to AUTH LIST of the Group.

<b>✧ {1}</b> [Username] - Remove a user from AUTH LIST of the group.

<b>✧ {2}</b> - Check AUTH LIST of the Group.`,
  "Bot": `<b>★ {0}</b> - Get Top 10 Tracks Global Stats, Top 10 Users of Bot, Top 10 Chats on Bot, Top 10 Played in a chat, etc.

<b>★ {1}</b> - Check Sudo users of the bot.

<b>★ {2} [Music Name]</b> - Search lyrics for the particular music on the web.

<b>★ {3} [Track Name] or [YT Link]</b> - Download any track from YouTube in MP3 or MP4 formats.

<b>★ {4}</b> - Check the queue list of music.

<u><b>⚡️Private Bot:</b></u>
    
<b>✧ {5} [CHAT_ID]</b> - Allow a chat to use your bot.

<b>✧ {6} [CHAT_ID]</b> - Disallow a chat from using your bot.

<b>✧ {7}</b> - Check all allowed chats of your bot.`,
  "Dev": `<b>Assistant controls (configured owners):</b>
<code>/assistants [page]</code> and <code>/assistant INDEX</code> in private; <code>/assistantcheck [INDEX]</code> in the current group. <code>/assistanthelp</code> for details. Read-only, no playback changes.

<b><u>Add and remove sudoers:</u></b>

<b>{0} [Username or reply to a user] - Add sudo in your bot</b>
<b>{1} [Username or userid or reply to a user] - Remove from bot sudoers</b>
<b>{2} - Get a list of all sudoers</b>

<b><u>Heroku:</u></b>

<b>{3}</b> - Dyno usage
<b>{4} [Var Name]</b> - Get a config var from vars
<b>{5} [Var Name]</b> - Delete a var from vars
<b>{6} [Var Name] [Value]</b> - Add or update a var. Separate var and its value with a space

<b><u>Bot command:</u></b>

<b>{7}</b> - Restart the bot (SUDOERS only)
<b>{8}</b> - Update the bot
<b>{9}</b> - Check server speeds
<b>{10} [enable / disable]</b> - Toggle bot maintenance mode
<b>{11} [enable / disable]</b> - Toggle bot logging of searched queries to log group
<b>{12} [Number of lines]</b> - Get logs from server
<b>{13} [enable / disable]</b> - Automatically end the stream after 30s if no one is listening to songs

<b><u>Diagnostics:</u></b>

<b>/errors [page]</b> - Runtime error log with paging, details and clear (owner/sudo)
<b>/errors channel [chat_id]</b> - Point the error alerts at another chat
<b>/env</b> - Show the effective config values and where each one comes from (owner/sudo)`,
  "Play": `<b>✧ {0}</b> - Bot will start playing your given query on voice chat or stream live links on voice chats.

<b>✧ {1}</b> - Force Play stops the current playing track on voice chat and starts playing the searched track instantly without disturbing/clearing the queue.

<b>✧ {2}</b> - Connect channel to a group and stream music on channel's voice chat from your group.

<b>✧ {3}</b> - Stream a URL that you believe is direct or m3u8 that can't be played by /play.`,
});

/** Placeholder → command-group substitution, mirroring the Rust formatter. */
export const HELP_PLACEHOLDERS = Object.freeze({
  "Active": ['ACTIVEVC_COMMAND', 'ACTIVEVIDEO_COMMAND', 'AC_COMMAND', 'STATS_COMMAND'],
  "Admin": ['PAUSE_COMMAND', 'RESUME_COMMAND', 'MUTE_COMMAND', 'UNMUTE_COMMAND', 'SKIP_COMMAND', 'STOP_COMMAND', 'SHUFFLE_COMMAND', 'SEEK_COMMAND', 'SEEK_BACK_COMMAND', 'REBOOT_COMMAND', 'LOOP_COMMAND'],
  "Auth": ['AUTH_COMMAND', 'UNAUTH_COMMAND', 'AUTHUSERS_COMMAND'],
  "B-list": ['BLACKLISTCHAT_COMMAND', 'WHITELISTCHAT_COMMAND', 'BLACKLISTEDCHAT_COMMAND', 'BLOCK_COMMAND', 'UNBLOCK_COMMAND', 'BLOCKED_COMMAND', 'GBAN_COMMAND', 'UNGBAN_COMMAND', 'GBANNED_COMMAND'],
  "Bot": ['GSTATS_COMMAND', 'SUDOUSERS_COMMAND', 'LYRICS_COMMAND', 'SONG_COMMAND', 'QUEUE_COMMAND', 'AUTHORIZE_COMMAND', 'UNAUTHORIZE_COMMAND', 'AUTHORIZED_COMMAND'],
  "Dev": ['ADDSUDO_COMMAND', 'DELSUDO_COMMAND', 'SUDOUSERS_COMMAND', 'USAGE_COMMAND', 'GETVAR_COMMAND', 'DELVAR_COMMAND', 'SETVAR_COMMAND', 'RESTART_COMMAND', 'UPDATE_COMMAND', 'SPEEDTEST_COMMAND', 'MAINTENANCE_COMMAND', 'LOGGER_COMMAND', 'GETLOG_COMMAND', 'AUTOEND_COMMAND'],
  "G-cast": ['BROADCAST_COMMAND'],
});

/** Bodies built from `help_play_body` / `help_plist_body` templates. */
export const HELP_SPECIAL_BODIES = Object.freeze({
  'Play': { template: 'help_play_body', groups: ['PLAY_COMMAND', 'PLAYMODE_COMMAND', 'CHANNELPLAY_COMMAND', 'STREAM_COMMAND'] },
  'P-List': { template: 'help_plist_body', groups: ['PLAYLIST_COMMAND', 'DELETE_PLAYLIST_COMMAND'] },
});

/** Extra trailing sections appended by category. */
export const HELP_EXTRAS = Object.freeze({
  Admin: 'help_extra_admin',
  Bot: 'help_extra_bot',
  Dev: 'help_extra_dev',
});

