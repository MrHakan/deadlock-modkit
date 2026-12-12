# Olde chat

A chat mod that rewrites what you type in the manner of a Victorian gentleman. Type as usual and press Enter; the message goes out in olde English.

| You type | The lobby reads |
| --- | --- |
| Revive me | Restore me to life |
| Get my card | Retrieve my fallen token |
| He's camping | The coward doth hide |
| Nice shot | A most splendid strike |
| I missed | Alas, my shot hath failed |
| Let's rotate | Let us relocate |
| I'm dead | My life hath departed |
| I'm healing | I shall mend my wounds |
| He's low | His strength doth wane |
| Get loot | Gather thy spoils |
| Kill the bastard | Send the knave unto the grave |
| gg wp | 'Twas a fine contest, and nobly fought |
| u r a noob | Thou art a green squire |
| dont push mid, its not safe | Do not advance mid, 'tis not safe |
| haze is low, kill her | Haze's strength doth wane, send the knave unto the grave |
| my ult is ready, lets fight | Mine ultimate sorcery is ready, let us do battle |
| watch out, haze is missing | Beware, haze hath vanished |
| sorry mb | I beg thy pardon, the fault is mine |

- **Start a message with `!`** to send it exactly as typed: `!gg` sends `gg`.
- Messages in capitals stay in capitals, and the chat's 1,024-character limit holds.
- It understands English. Other languages go out as typed, apart from English words in them.
- Only your own messages change. The game sends the rewritten text, so everyone sees it, with or without the mod.

## Install

Close Deadlock first.

**With dlmod.** Drag `deadlock-olde-chat-<build>.zip` from [GitHub Releases](https://github.com/MrHakan/deadlock-modkit/releases) onto dlmod, and start Deadlock. Switch it off again in `dlmod list`.

**By hand.** Set up `gameinfo.gi` and the `addons` folder as in [the HUD's install steps](../README.md#install-the-counter-intelligence-hud), then extract `pak01_dir.vpk` from the ZIP into `game\citadel\addons`. If `pak01_dir.vpk` is already there (the HUD uses that name too), rename this one to a free number such as `pak02_dir.vpk`.

It works together with the Counter Intelligence HUD: the HUD replaces the HUD layout, this mod replaces only the chat box layout (`panorama/layout/chat.vxml_c`). It does not work together with another mod that changes the chat box.

## How it works

Deadlock's chat box is a Panorama layout, `panorama/layout/chat.xml`. Its text entry sends a message by raising the game's `CitadelChatInputSubmitted` event when Enter is pressed. The mod keeps the layout as it is and changes that one handler: Enter now runs `DLModOldeChat.submit()`, which rewrites the text in the box with [`src/olde.js`](../src/olde.js) and then raises the same event, so the game sends the message the usual way. If the script did not load, the handler raises the event straight away, and if the rewrite fails, the message goes out as typed. Chat never stops working because of the mod.

The rewrite is a list of rules, not a translation service: nothing leaves your computer, it is instant, and the same message always comes out the same. In order, it:

1. spells out chat shorthand (`u`, `r`, `pls`, `dont`, `its not`);
2. replaces whole phrases, longest first, the table above among them (`gg`, `omw`, `nice shot`, `kill him`). Interjections such as greetings, thanks and apologies get a comma between them and the words around them: `hi guys glhf` becomes *Good morrow, good fellows, good fortune and merriment to all*;
3. turns contractions and verbs old (`it's` to `'tis`, `I'll` to `I shall`, `does` to `doth`, `has` to `hath`);
4. picks *thou* or *thee* for *you* (`are you` to `art thou`, `you can` to `thou canst`, `behind you` to `behind thee`) and *thy* or *thine* for *your*;
5. writes *mine* and *thine* before a vowel, and capitals at the start of each sentence.

Text one rule wrote is not rewritten again by a later rule of the same step. To add a phrase, add a line to `PHRASES` in `src/olde.js` and a case to [`test/olde.test.js`](../test/olde.test.js).

## Build

The mod is built from the stock chat layout of the current game build, which [SteamTracking/GameTracking-Deadlock](https://github.com/SteamTracking/GameTracking-Deadlock) keeps decompiled:

```sh
curl -fsSL https://raw.githubusercontent.com/SteamTracking/GameTracking-Deadlock/master/game/citadel/pak01_dir/panorama/layout/chat.xml -o stock-chat.xml
python tools/build_olde_chat.py --chat-xml stock-chat.xml
node --test test/olde.test.js
```

The build refuses a chat layout whose text entry no longer sends messages with `CitadelChatInputSubmitted`, so a game update that changes how chat works fails the build instead of shipping a broken chat box. CI builds it against the live layout on every change, and each release ships `deadlock-olde-chat-<build>.zip`.

The mod is experimental and not yet tested in the game.
