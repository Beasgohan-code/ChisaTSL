# ChisaTSL — Command Inventory (255 canonical commands / 328 aliases)

_References to `src/...` and `strings/...` point at the upstream `Beasgohan-code/Multi-MusicBot` repository at commit `b12a894`._

Generated from `strings/cmds/en.yml` plus every `match cmd` arm in the Multi-MusicBot Rust sources.
Verify with `npm test` (`tests/command_parity.test.mjs`) and
`node scripts/audit_replies.mjs` (510 dispatches, 0 silent). The `Handler` column
means a wired dispatcher entry; the reply text for each command is rendered by
`tgcloud/lib/replies.js` from the upstream string keys.

## Command prefixes

`parse_command_full` (`src/core/bot/mod.rs:28`) accepts any of `/`, `.`, `!`, `%`,
`,`, `@`, `#`. Every prefix routes the same canonical command, so `!skip 2`,
`#skip 2`, `,play faded`, `%playforce faded` and `@play faded` all work; `@all`
and `@admins` are captured earlier as the tag-all and report triggers, and a
mention like `#Song_Queued` (the bot's own log card) is not a command. This repo
keeps one documented restriction on top of upstream: the `.` prefix only admits
the side-effect-free family in `DOT_PREFIX_ALLOWED` (`afk`, `brb`, `filters`,
`notes`, `get`, …), so `.play` stays `null` (`tests/serverless.test.mjs`).

## admin

| Command | Aliases | Scope | Handler |
|---|---|---|---|
| `/addblacklist` | — | admin | ✅ |
| `/addblsticker` | — | admin | ✅ |
| `/admintag` | — | admin | ✅ |
| `/antiedit` | — | admin | ✅ |
| `/approval` | — | public | ✅ |
| `/approve` | — | admin | ✅ |
| `/approved` | — | public | ✅ |
| `/auth` | `resetauth` | admin | ✅ |
| `/authusers` | — | admin | ✅ |
| `/ban` | — | admin | ✅ |
| `/biofree` | — | admin | ✅ |
| `/biofreelist` | — | public | ✅ |
| `/biolink` | — | admin | ✅ |
| `/biounfree` | — | admin | ✅ |
| `/blacklist` | — | public | ✅ |
| `/blacklistmode` | — | admin | ✅ |
| `/blsticker` | — | public | ✅ |
| `/blstickermode` | — | admin | ✅ |
| `/canceltag` | — | admin | ✅ |
| `/cleanblue` | — | admin | ✅ |
| `/clearflood` | — | admin | ✅ |
| `/del` | — | admin | ✅ |
| `/demote` | — | admin | ✅ |
| `/disable` | — | admin | ✅ |
| `/disabled` | — | admin | ✅ |
| `/dwarn` | — | admin | ✅ |
| `/enable` | — | admin | ✅ |
| `/flood` | — | admin | ✅ |
| `/floodmode` | `setfloodmode` | admin | ✅ |
| `/fullpromote` | — | admin | ✅ |
| `/ignoreblue` | — | admin | ✅ |
| `/kick` | — | admin | ✅ |
| `/listblue` | — | public | ✅ |
| `/lock` | — | admin | ✅ |
| `/lockdown` | — | sudo | ✅ |
| `/locks` | — | public | ✅ |
| `/locktypes` | — | public | ✅ |
| `/logchannel` | — | public | ✅ |
| `/lowpromote` | — | admin | ✅ |
| `/mediadelete` | — | admin | ✅ |
| `/mediastatus` | — | public | ✅ |
| `/mentionall` | — | admin | ✅ |
| `/msgdelete` | — | admin | ✅ |
| `/msgstatus` | — | public | ✅ |
| `/mute` | — | admin | ✅ |
| `/nightmode` | — | admin | ✅ |
| `/nsfw` | — | admin | ✅ |
| `/nsfwfree` | — | admin | ✅ |
| `/nsfwlist` | — | public | ✅ |
| `/nsfwunfree` | — | admin | ✅ |
| `/pin` | — | admin | ✅ |
| `/promote` | — | admin | ✅ |
| `/purge` | — | admin | ✅ |
| `/resetwarns` | `resetwarn` | admin | ✅ |
| `/rmblsticker` | — | admin | ✅ |
| `/rmnight` | — | admin | ✅ |
| `/sban` | — | admin | ✅ |
| `/setautodemote` | `autodemote` | admin | ✅ |
| `/setflood` | — | admin | ✅ |
| `/setfloodtimer` | — | admin | ✅ |
| `/setlog` | — | admin | ✅ |
| `/setmediadelay` | — | admin | ✅ |
| `/setmsgdelay` | — | admin | ✅ |
| `/settag` | — | admin | ✅ |
| `/strongwarn` | — | admin | ✅ |
| `/tagall` | `all` | admin | ✅ |
| `/tagoff` | — | admin | ✅ |
| `/tagstatus` | — | admin | ✅ |
| `/tban` | — | admin | ✅ |
| `/tempmute` | — | admin | ✅ |
| `/tmute` | — | admin | ✅ |
| `/unapprove` | — | admin | ✅ |
| `/unapproveall` | — | admin | ✅ |
| `/unauth` | — | admin | ✅ |
| `/unban` | — | admin | ✅ |
| `/unblacklist` | — | admin | ✅ |
| `/unignoreblue` | — | admin | ✅ |
| `/unlock` | — | admin | ✅ |
| `/unmute` | — | admin | ✅ |
| `/unpin` | — | admin | ✅ |
| `/unsetlog` | — | admin | ✅ |
| `/unwarn` | — | admin | ✅ |
| `/vcmute` | `cmute` | admin | ✅ |
| `/vcunmute` | `cunmute` | admin | ✅ |
| `/warn` | — | admin | ✅ |
| `/warnlimit` | — | admin | ✅ |
| `/warns` | — | public | ✅ |

## core

| Command | Aliases | Scope | Handler |
|---|---|---|---|
| `/botperms` | — | admin | ✅ |
| `/gstats` | — | public | ✅ |
| `/help` | — | public | ✅ |
| `/lang` | `langs`, `language` | public | ✅ |
| `/ping` | `aalive`, `alive` | public | ✅ |
| `/privacy` | — | public | ✅ |
| `/settings` | `setting` | public | ✅ |
| `/sh` | — | sudo | ✅ |
| `/start` | — | public | ✅ |
| `/stats` | — | public | ✅ |

## filters

| Command | Aliases | Scope | Handler |
|---|---|---|---|
| `/filter` | — | admin | ✅ |
| `/filters` | — | public | ✅ |
| `/stopfilter` | — | admin | ✅ |
| `/unfilter` | `delfilter` | admin | ✅ |
| `/unfilterall` | `removeallfilters` | admin | ✅ |

## greetings

| Command | Aliases | Scope | Handler |
|---|---|---|---|
| `/cleangoodbye` | — | admin | ✅ |
| `/cleanservice` | — | admin | ✅ |
| `/cleanwelcome` | — | admin | ✅ |
| `/clearrules` | — | admin | ✅ |
| `/goodbye` | — | admin | ✅ |
| `/resetgoodbye` | — | admin | ✅ |
| `/resetwelcome` | — | admin | ✅ |
| `/rules` | — | public | ✅ |
| `/setgoodbye` | — | admin | ✅ |
| `/setrules` | — | admin | ✅ |
| `/setwelcome` | — | admin | ✅ |
| `/welcome` | — | admin | ✅ |
| `/welcomemute` | — | admin | ✅ |

## guardian

| Command | Aliases | Scope | Handler |
|---|---|---|---|
| `/editdelay` | — | admin | ✅ |
| `/guard` | — | admin | ✅ |
| `/joinrequest` | — | admin | ✅ |
| `/mediadelay` | — | admin | ✅ |
| `/permit` | — | admin | ✅ |
| `/permitlist` | — | admin | ✅ |
| `/raid` | — | admin | ✅ |
| `/setdelay` | — | admin | ✅ |
| `/unpermit` | — | admin | ✅ |

## media

| Command | Aliases | Scope | Handler |
|---|---|---|---|
| `/getsticker` | — | public | ✅ |
| `/getvideo` | — | public | ✅ |
| `/quote` | `q` | public | ✅ |
| `/quote_custom` | `qt` | public | ✅ |
| `/quotly` | — | public | ✅ |
| `/setsticker` | — | admin | ✅ |
| `/stickerid` | — | public | ✅ |
| `/stickerinfo` | `stinfo` | public | ✅ |
| `/stickers` | — | public | ✅ |

## notes

| Command | Aliases | Scope | Handler |
|---|---|---|---|
| `/export` | — | admin | ✅ |
| `/import` | — | admin | ✅ |
| `/note_clear` | `clear`, `removeallnotes` | admin | ✅ |
| `/note_get` | `get` | admin | ✅ |
| `/notes` | — | public | ✅ |
| `/save` | — | admin | ✅ |
| `/saved` | — | public | ✅ |

## play

| Command | Aliases | Scope | Handler |
|---|---|---|---|
| `/ai` | — | admin | ✅ |
| `/channelplay` | — | public | ✅ |
| `/chatbot` | `aichat` | admin | ✅ |
| `/cplay` | `cvplay` | public | ✅ |
| `/cplayforce` | `cvplayforce` | public | ✅ |
| `/cstream` | — | public | ✅ |
| `/cstreamforce` | — | public | ✅ |
| `/dj` | `aidj` | public | ✅ |
| `/djauto` | — | admin | ✅ |
| `/hot` | `topplayed` | public | ✅ |
| `/identify` | `songname` | public | ✅ |
| `/instantplay` | `streammode` | public | ✅ |
| `/loop` | `cloop` | public | ✅ |
| `/lyrics` | `lyricsstatus` | public | ✅ |
| `/lyrics_lang` | `lyricslang`, `lyricslanguage` | public | ✅ |
| `/lyrics_off` | `lyricsdisable`, `lyricsoff` | public | ✅ |
| `/lyrics_on` | `lyricsenable`, `lyricson` | public | ✅ |
| `/lyrics_text` | `lyricsfind`, `lyricsget` | public | ✅ |
| `/pause` | `cpause` | public | ✅ |
| `/persona` | — | public | ✅ |
| `/play` | `vplay` | public | ✅ |
| `/playforce` | `vplayforce` | public | ✅ |
| `/playmode` | — | public | ✅ |
| `/queue` | `cplayer`, `cplaying`, `cqueue`, `player`, `playing` | public | ✅ |
| `/radio` | `cradio`, `radioplayforce`, `streamstation` | public | ✅ |
| `/resume` | `cresume` | public | ✅ |
| `/seek` | `cseek` | public | ✅ |
| `/seekback` | `cseekback` | public | ✅ |
| `/set_video_limit` | — | admin | ✅ |
| `/shuffle` | `cshuffle` | public | ✅ |
| `/skip` | `cskip` | public | ✅ |
| `/song` | `video` | public | ✅ |
| `/stop` | `cend`, `cstop`, `end` | public | ✅ |
| `/stream` | — | public | ✅ |
| `/streamforce` | — | public | ✅ |
| `/videomode` | — | admin | ✅ |
| `/voteskip` | — | public | ✅ |

## playlists

| Command | Aliases | Scope | Handler |
|---|---|---|---|
| `/addplaylist` | — | public | ✅ |
| `/delplaylist` | `deleteplaylist` | public | ✅ |
| `/playlist` | — | public | ✅ |
| `/playplaylist` | `vplayplaylist` | public | ✅ |

## sudo

| Command | Aliases | Scope | Handler |
|---|---|---|---|
| `/ac` | — | sudo | ✅ |
| `/activevc` | `activevoice` | sudo | ✅ |
| `/activevideo` | `activevd` | sudo | ✅ |
| `/addsudo` | — | sudo | ✅ |
| `/assistant` | — | public | ✅ |
| `/assistantcheck` | — | public | ✅ |
| `/assistanthelp` | — | public | ✅ |
| `/assistants` | — | public | ✅ |
| `/authorize` | — | sudo | ✅ |
| `/authorized` | — | sudo | ✅ |
| `/autoend` | — | sudo | ✅ |
| `/errors` | `err`, `errorlogs` | sudo | ✅ |
| `/env` | `envs` | sudo | ✅ |
| `/blacklistchat` | — | sudo | ✅ |
| `/blacklistedchat` | — | sudo | ✅ |
| `/block` | — | sudo | ✅ |
| `/blockedusers` | — | sudo | ✅ |
| `/broadcast` | `gcast` | sudo | ✅ |
| `/del_var` | `delvar` | sudo | ✅ |
| `/delsudo` | — | sudo | ✅ |
| `/gban` | — | sudo | ✅ |
| `/gbanned` | `gbannedusers` | sudo | ✅ |
| `/get_log` | `get_logs`, `getlog`, `getlogs`, `log`, `logs` | admin | ✅ |
| `/get_var` | `getvar` | sudo | ✅ |
| `/globalactions` | — | sudo | ✅ |
| `/globalstatus` | — | sudo | ✅ |
| `/gmute` | — | sudo | ✅ |
| `/gmuted` | — | sudo | ✅ |
| `/logger` | — | sudo | ✅ |
| `/maintenance` | — | sudo | ✅ |
| `/rban` | — | sudo | ✅ |
| `/reboot` | — | sudo | ✅ |
| `/restart` | — | sudo | ✅ |
| `/rkick` | — | sudo | ✅ |
| `/rmute` | — | sudo | ✅ |
| `/runban` | — | sudo | ✅ |
| `/runmute` | — | sudo | ✅ |
| `/set_var` | `setvar` | sudo | ✅ |
| `/speedtest` | `spt` | sudo | ✅ |
| `/sudolist` | — | sudo | ✅ |
| `/unauthorize` | — | sudo | ✅ |
| `/unblock` | — | sudo | ✅ |
| `/ungban` | — | sudo | ✅ |
| `/ungbanall` | — | sudo | ✅ |
| `/ungmute` | — | sudo | ✅ |
| `/ungmuteall` | — | sudo | ✅ |
| `/update` | `gitpull`, `up` | sudo | ✅ |
| `/usage` | — | sudo | ✅ |
| `/whitelistchat` | — | sudo | ✅ |

## tools

| Command | Aliases | Scope | Handler |
|---|---|---|---|
| `/abuse` | — | admin | ✅ |
| `/abusestats` | — | public | ✅ |
| `/admincache` | `reload` | admin | ✅ |
| `/admins` | — | public | ✅ |
| `/afk` | `brb` | public | ✅ |
| `/bots` | — | public | ✅ |
| `/connect` | — | public | ✅ |
| `/connection` | — | public | ✅ |
| `/delgpic` | — | admin | ✅ |
| `/disconnect` | — | public | ✅ |
| `/id` | — | public | ✅ |
| `/info` | — | public | ✅ |
| `/invitelink` | — | admin | ✅ |
| `/kickme` | — | public | ✅ |
| `/off` | — | admin | ✅ |
| `/on` | — | admin | ✅ |
| `/pinned` | — | public | ✅ |
| `/report` | — | public | ✅ |
| `/reports` | — | admin | ✅ |
| `/setdescription` | `setdesc` | admin | ✅ |
| `/setgpic` | — | admin | ✅ |
| `/setgtitle` | `settitle` | admin | ✅ |
| `/staff` | — | public | ✅ |
| `/title` | — | admin | ✅ |
| `/unblsticker` | — | admin | ✅ |

**Totals:** 255 canonical commands, 328 aliases, 254 handlers wired.
