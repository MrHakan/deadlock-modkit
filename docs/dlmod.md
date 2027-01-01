# <img src="../tools/dlmod/trainer/icon.svg" width="36" height="36" align="top" alt=""> dlmod

`dlmod` is the program of Deadlock Modkit, which is the name its window, its pages and Windows show. It is a 12 MB program in [`tools/dlmod`](../tools/dlmod). It uses only Go's standard library and has no installer or background service. It finds Deadlock through Steam, copies mods into `game/citadel/addons` under free `pakNN_dir.vpk` names, and edits `gameinfo.gi` so the game loads that folder. It works with any VPK mod and installs `.zip`, `.rar` and `.7z` downloads. It goes online to look for its own updates when it opens, and otherwise only when you browse, download or share mods or update the HUD (and, when you use them, for the character creator and a VoiceStudio of your own), through the `curl` that comes with Windows 10 and later, which keeps dlmod half the size it would be with its own HTTPS code. `.rar` and `.7z` archives are opened with the `tar.exe` that also comes with Windows (or 7-Zip, if installed). `dlmod deps`, or the studio's Setup tab, checks for each of these and says where to get what is missing.

It also builds mods of its own: [custom characters](custom-characters.md) (models, hero select screens, cards, icons, ability models, effects, text) and custom sounds, including a hero's voice lines said in another voice.

## The mod list

Double-click dlmod to open its full-screen view of every mod, with its slot, file count, size, and conflicts or update warnings. It updates by itself when something changes outside it: a game update, a mod added by hand, or Deadlock starting.

![dlmod showing seven mods: a HUD, skins, a custom model, custom sounds, one conflict and one mod switched off](images/dlmod.png)

The selected mod, *Big Numbers HUD*, changes the same file as the Counter Intelligence HUD, so both carry a `!` and the line below explains which file. *Kill Sounds* is switched off: it waits in `game/dlmod` until you switch it on.

| Key | Action |
| --- | --- |
| `↑` `↓` (or `j` `k`) | Select a mod |
| `Space` or `Enter` | Switch the selected mod on or off. It keeps its place in the list. |
| Drag a file into the window | Install it straight away. `i` lets you type a path instead. |
| `b` | Browse mods online and install them (see below) |
| `s` | Listen to the game's sounds and replace them with your own (see below) |
| `[` `]` | Move the selected mod earlier or later in the load order (it swaps places with its neighbour) |
| `g` | Look on GameBanana for files uploaded after the ones you installed; `G` installs the selected mod's new file |
| `c` | Check the mods against the installed game build, then offer to repair them and update older hero models |
| `d` | Delete the selected mod, after a confirmation |
| `f` | Profiles: switch to a saved set of mods, save the mods that are on now, or delete a profile. [Sharing mods](#sharing-mods-with-a-friend) is here too. |
| `v` | Update dlmod itself (see [Updating dlmod](#updating-dlmod)) |
| `u` | Download the Counter Intelligence HUD for your game build and replace the old one (asks first) |
| `r` | Repair `gameinfo.gi` after a game update |
| `x` | Undo dlmod's `gameinfo.gi` change; mods stay installed but stop loading |
| `p` | Start Deadlock through Steam |
| `?` | Help |
| `q` or `Esc` | Quit |

Deadlock updates and Steam's *Verify integrity of game files* replace `gameinfo.gi`, which turns all mods off. The screen then shows **MODS OFF**: press `r`, or start the game with `dlmod play`, which repairs first. Consoles older than Windows 10 get a numbered menu instead, which `-plain` also selects.

## Browsing mods online

`b` opens the catalog Deadlock Mod Manager uses: about 12,000 mods mirrored from GameBanana by [deadlockmods.app](https://deadlockmods.app), each with its hero and category. dlmod downloads the list once (about 15 MB) and keeps it for six hours; `R` downloads it again. It opens on skins, most downloaded first. `←` `→` pick a hero, `c` cycles the category, `/` searches names and authors, and `n` shows NSFW mods, which are hidden otherwise. `Enter` downloads the selected mod, checks its published MD5, and installs it like a dropped file, asking which file when a mod has several (often with or without voice lines). The mod's files come from deadlockmods.app, or from GameBanana's own API when the mirror has none.

![dlmod's online browser listing the most downloaded Haze skins, with the selected skin's picture drawn in sixel](images/dlmod-browse.png)

The selected mod's preview is drawn in the terminal. dlmod draws pictures itself, with no extra library:

| Preview mode (`m`) | Where it works |
| --- | --- |
| blocks | Any terminal with 24-bit colour: Windows Terminal, the Windows 10+ console, macOS and Linux terminals. Each character shows two pixels with `▀`, so pictures are coarse. |
| sixel | Full resolution in Windows Terminal 1.22 or later, WezTerm, foot, mlterm and xterm (`-ti vt340`). Each picture gets its own 256-colour palette (median cut) with Floyd–Steinberg dithering, and is drawn at the pane's exact pixel size, which dlmod asks the terminal for. |
| kitty | Full resolution in kitty, Ghostty and WezTerm. |

dlmod starts with kitty in kitty and Ghostty and sixel in WezTerm and foot. Elsewhere it starts with blocks and asks the terminal which graphics it draws (its device attributes). Windows Terminal 1.22 and later answer that they draw sixel, and previews switch to full resolution on their own. `v` (or `Space`) shows a big preview that fills the screen, which makes block pictures much sharper; a smaller terminal font gives more cells and sharper blocks too. Set `DLMOD_IMAGES=sixel` (or `blocks`, `kitty`, `off`) to choose a mode. Previews are cached in `game/dlmod/catalog/previews`.

![dlmod's big preview (v) of the same skin in sixel](images/dlmod-preview.png)

## Sharing mods with a friend

Press `f` and pick **Share the mods that are on now**. dlmod makes one line of text that starts with `DLMOD` and copies it. Send it to a friend. They paste it into their dlmod window, see which mods it has and how much there is to download, and get the same mods in the same load order.

- The code holds no mod files. It names the exact file of each mod on GameBanana, and dlmod downloads it from there, also when the author has archived it for a newer one. It is short enough for one Discord message.
- The Counter Intelligence HUD and Olde chat come from this project's releases, in the version for your friend's game build.
- Mods that did not come from GameBanana through dlmod cannot be downloaded: your own skins and sounds, or files you dropped on the window. Your friend sees their names. If you send the file, they install it and use the code again, which then finds it. If such a mod is on GameBanana, install it once from there (`b` or `dlmod get`), and it is in your next code.
- Your friend's own mods stay. The ones not in the code are switched off, and a profile called *Before …* switches back to them.
- A merged mod is shared as the mods it was made from.

`dlmod share` and `dlmod get <code>` do the same from a command line.

## Replacing sounds

`s` lists every sound in the game (about 95,000), grouped by hero: voice lines in `sounds/vo/<hero>` and ability sounds in `sounds/abilities/<hero>`. `←` `→` pick a hero and `/` searches by name. `Enter` plays the game's sound in your default player. To replace the selected sound, drop a `.wav` (8- or 16-bit PCM, mono or stereo) or `.mp3` file onto the window, or press `r` and type its path. `p` plays your version and `x` restores the original.

![The sounds screen filtered to Haze and "kill", with two voice lines replaced by a dropped .wav file](images/dlmod-sounds.png)

dlmod compiles the file into the game's sound format itself, with no Valve tools, Blender or Source 2 Viewer. The format follows [ValveResourceFormat](https://github.com/ValveResourceFormat/ValveResourceFormat): an empty `DATA` block, a `CTRL` block describing the audio in binary KeyValues3, and the audio after it. Compiling the MP3 inside one of Valve's own sounds reproduces every field Valve's compiler wrote. All replacements go into one mod, *Custom sounds*, which dlmod rebuilds and reinstalls after every change. The list of replaced sounds is kept in `game/dlmod/sounds`.

### Voice lines in another voice

The studio's Sounds tab (`dlmod studio`) can have [VoiceStudio](https://github.com/debpalash/voicestudio) say a hero's voice lines in a voice you made there. VoiceStudio is a separate, open-source speech app that runs on your computer. dlmod talks to its ElevenLabs-style API, at `http://127.0.0.1:3900/elevenlabs` unless you change it.

1. Start VoiceStudio and add a voice: a recording of your own voice, or of one you may use.
2. In the studio, pick the hero, open Sounds, press **Connect** under *AI voice lines* and pick the voice.
3. Press **Say all of the hero's lines**, or search the list and press **Say the shown lines**. *At once* sets how many lines VoiceStudio says at the same time: 1 says them one by one, and more is faster when the computer running VoiceStudio has room for it. It can be changed, paused or stopped while the lines are being said.

Each line says the game's subtitle for it, without stage directions such as `<sigh>`. *Subtitles* picks the language (the game has 29). Haze has about 1,870 lines, pings included. Click a line's text to change what is said, and the line is said again. Lines said before are left out unless *Say lines made before again* is ticked, so a stopped run carries on where it stopped.

The lines are kept in `game/dlmod/voices/<hero>/<voice>/`, one file per game sound. With *Install when done* ticked, a finished run compiles them into the *Custom sounds* mod. **Install made lines** does the same at any time, and *Restore all of this hero's sounds* puts the game's own back.

If VoiceStudio stops answering, the run pauses and keeps the line, and **Resume** carries on. Five failed lines in a row pause it too. A VoiceStudio on another computer is reached over HTTPS only, with its API key, which dlmod keeps in `game/dlmod/voices/key`. VoiceStudio marks what it makes with its AI watermark.

## Load order, new versions and game updates

**Which mod wins.** When two mods change the same file, the game uses the copy in the lower pak number. The mod list says which mod wins each conflict. `dlmod move <mod> <slot|earlier|later|first|last>` (or `[` `]` in the list) changes the order; a mod already in the slot swaps places with it.

**New files on GameBanana.** dlmod remembers which GameBanana page and file each downloaded mod came from. `dlmod updates` (or `g`) looks for files uploaded after them and marks those mods with `↑`. For mods downloaded before dlmod kept this, it finds the page by the mod's name and the file's name. `dlmod updates <mod>` shows the new file's description, installs it in the old one's slot and keeps the old one switched off as *(previous version)*.

**After a game update.** At install, dlmod notes the game's checksum of every file a mod replaces. `dlmod check` (or `c`, which dlmod suggests after an update) compares them with the new build and sorts the mods into *works*, *worth a look*, *can be repaired* and *needs its author*. It reports:

- interface, data and sound event files the game changed since the mod was made (these break most often);
- models and materials that load files neither the game nor another mod has;
- hero models that use bones the hero's skeleton no longer has;
- hero models that lack what the game added to its own: cameras, the health bar's position, animation sounds, the hero select scene, damage numbers, attachment points.

`dlmod fix <mod|all>` makes a copy without the changed interface, data and sound event files. `dlmod upgrade <mod|all>` gives older hero models what the game added and changes nothing the mod already has. Both keep the original switched off, so it can be switched back on. Mods installed before dlmod noted checksums cannot be checked for changed files; dlmod says so.

**Merging.** `dlmod merge <mod> <mod> [...] [-name NAME]` packs mods into one, which helps with the game's limit of 99 slots. Where they share a file, the copy of the mod that won keeps winning. The originals are switched off, and `dlmod split <mod>` switches them back on in place of the merged mod.

## Effects on bones and pictures on paintings

`dlmod attach <hero> <effect> [bone] [x,y,z]` plays any of the game's effects on a hero all the time, the way Celeste's horn or Doorman's keys glow. The effect follows the bone in every animation; with no bone it plays at the hero's feet, and the offset moves it in the bone's space. For example:

```
dlmod attach find smoke
dlmod attach haze particles/abilities/haze/haze_smoke.vpcf head 0,0,8
```

`dlmod attach <hero>` lists the hero's attached effects and the model's bones, `remove <N|all>` takes them off, and `refresh` makes them again. Run `refresh` after you change the hero's skin: the effects are added to the model the game uses, which is a skin's model when a skin replaces it. They install as the mod *Attached: <hero>*, which dlmod places before that skin. The hero's accessories go in the same mod.

### Accessories

`dlmod accessory <hero> <file> [bone] [x,y,z]` puts a `.glb`, `.gltf` or `.obj` model on a hero, such as a hat, a cape or a backpack, on top of the hero's own model. The hero keeps every part, animation and hitbox. For example:

```
dlmod accessory haze tophat.glb head 0,0,9
dlmod accessory haze backpack.glb
```

With a bone, the file's origin goes on the bone and the whole accessory follows only that bone, without bending: right for hats, masks and things held in a hand. The offset moves it in game units (Z is up; 1 metre is about 39 units). A head bone sits inside the head, so a hat needs an offset upwards. Without a bone, the accessory stays where it is in the file, which should be in the hero's own space: feet on the floor at the origin, facing forward. Each point then follows the part of the hero's body nearest to it, so a cape or a belt bends with the body. `-scale`, `-yaw` and `-zup` work as they do for `dlmod model`. Files are in metres, as glTF and Blender use.

The studio's **Accessories** tab does the same in the browser. Drop a file on the hero, pick the bone, and move, size and turn the accessory with sliders while the hero plays one of their clips, wearing it as the game will; **Put it on** installs it. **Move** and **Take off** change the ones already worn, those put on with the command included. The tab shows the hero with the model and skin the game uses, accessories placed the same way as the command places them.

`dlmod accessory <hero>` lists the accessories and the model's bones, and `remove <N|all>` takes them off. dlmod keeps a copy of each file in `game/dlmod/accessories/<hero>`. Each part of a file gets its own material, made from its colour or picture. This follows [Deadlock Playground](https://github.com/juliancz-a/deadlock-playground)'s accessories, whose usual mode is also fixed to one bone. It is tested on Haze's model, but not yet in a running game.

`dlmod painting <picture>` puts a picture on the Patron's portrait above the Hideout's fireplace. The picture is cropped around its middle to the canvas's shape, which is tall, about 2:3. `dlmod painting restore` puts the game's portrait back, and `dlmod painting` lists the paintings. They install as *Custom paintings*.

Both follow the research of [S2ModKit](https://github.com/Ainzak/Source-2-Mod-Kit-for-DeadLock) (MIT licence), which also measured the portrait. They are tested on files built like the game's, but not yet in the game itself.

## Hero skins

The studio's **Skin** tab paints a hero's textures in the browser. Pick a texture, then paint on the flat picture or straight on the hero in 3D: the brush, the eraser (which paints the game's picture back), a colour picker, and hue, saturation and brightness, for every colour or only for colours near one you pick. **Save to the game** compiles the texture and installs it in *Custom skins*, and **Restore** on a texture puts the game's back. The tab uses the same pictures as the commands below, so you can switch between the studio and your own image editor.

`dlmod skin <hero>` writes the textures a hero's model draws with as PNG pictures you can paint in any image editor: the colour, normal map, roughness, ambient occlusion and glow masks. They go to `game/dlmod/skins/<hero>`, or to a folder you name (`dlmod skin haze my-haze`). A texture whose alpha channel holds something gets a second, grey picture for it, so the colour picture stays opaque and easy to paint: `haze_body_color.alpha.png` for a mask in a colour texture, `haze_body_normal.roughness.png` for the roughness a normal map carries. A normal map gets its blue channel back, so it looks like the normal maps image editors know. `skin.json` beside them says which picture is which texture.

Paint over the pictures, keep their names and save them as PNG, then close the game and run `dlmod skin <hero> apply` (with the folder, if you named one). dlmod puts only the pictures you changed back in the game, each in the format, size and number of mip levels the game's texture has, and the alpha channel from the grey picture, or from the game's texture when there is none. A picture of another size is scaled to the texture's. The textures install as *Custom skins*, which holds the skins of every hero you painted. `dlmod skin <hero> restore` puts back the game's skin. Running `dlmod skin <hero>` again writes fresh pictures but keeps the ones you changed.

Textures other models use too, such as the game's default textures, are left out, since changing them would change those models as well. So are textures of 4x4 pixels or less: the compiler makes them from a single value in the material, and there is nothing to paint. If another mod changes the same textures or replaces the hero's model, dlmod says so: the mod later in the load order wins.

The idea comes from [Deadlock Playground](https://github.com/juliancz-a/deadlock-playground) (MIT licence), which paints skins on the 3D model and compiles them with Valve's tools. dlmod compiles them itself: it reads the textures the game stores with LZ4- or Zstandard-compressed mip levels, and writes BC7, BC4 and BC5 textures as BC7, BC4 and BC5. It was checked against a hero skin compiled with Valve's tools (every texture painted with itself comes back in the same format, size and mip levels, at 38 to 55 dB), but not yet in a running game. The compressed mip levels are only tested on files built like the game's.

## Hero animations

`dlmod animation <hero>` lists a hero's animation clips. `dlmod animation <hero> <clip> speed <x>` plays a clip x times as fast, from 0.1 to 10: `speed 1.3` for a quicker swing, `speed 0.8` for a slower idle. A clip can be named by a few words of its name when only one clip has them all, such as `dlmod animation haze shop idle`. `dlmod animation <hero> <clip> turn <bone> <x,y,z>` turns a bone through all of a clip by those degrees, about the model's X, Y and Z axes in that order (Z is up), around the bone's own joint: `turn head 0,0,20` to look aside. For a bone name it does not know, dlmod lists the bones with names close to it. What hangs from the bone turns with it, and a hand or foot that turns takes its IK target with it, so the game's IK does not pull it back. Turning the same bone again replaces the last turn; `0,0,0` takes it off.

The studio's **Animation** tab lists the clips, plays the one you pick on the hero and changes it as you move the speed slider or turn a bone. **Save** installs the change, **Game's** sets a clip back as the game has it and **Reset all** puts back every clip of the hero. The tab and the command change the same clips, so either picks up where the other left off.

Every changed clip of a hero goes into one mod, *Animations: <hero>*. `dlmod animation <hero> <clip> reset` undoes a clip's changes and `dlmod animation <hero> reset` all of them. Each clip is changed from the copy the game uses: when another mod replaces the clip, dlmod starts from that mod's and moves *Animations* before it in the load order. After changing or removing that mod, run `dlmod animation <hero> refresh`.

A clip's events, such as its sounds and effects, and its sync marks are placed in fractions of the clip, so they keep their place at another speed. The clip's root motion keeps its path. Only how the hero looks changes: the game, not the animation, decides when a swing hits or a dash ends. Clips added over other clips (additive clips) can change speed but not turn bones.

This follows [Deadlock Playground](https://github.com/juliancz-a/deadlock-playground)'s animation editor, which writes clips in the game's compressed layout itself. dlmod reads and writes the same layout. Every clip of an animation mod compiled with Valve's tools comes back from dlmod with the same pose data, bit for bit. It has not yet been tried in a running game.

## Updating dlmod

The version is in the first line of the window, in the studio, under *More* in the item trainer, in the `.exe`'s properties and in `dlmod version`.

Each time it opens, dlmod asks GitHub in the background whether a newer release is out. If so, the window shows **NEW VERSION**, and the studio and the trainer show a notice. Nothing is replaced until you say so: press `v` in the window, **Update** on a page, or run `dlmod selfupdate`. dlmod then downloads the new program, checks it against the SHA-256 GitHub publishes, starts it once to see that it works, and puts it in the old one's place under the same file name. If any of that fails, the program you have stays. `v` starts the new version by itself; after an update from a page or a command, close dlmod and open it again.

On Windows a file named like `dlmod-windows-amd64.exe.old1` can stay next to the program until dlmod is opened again, since Windows does not delete a program that is running. dlmod must be in a folder you may write to, so not in *Program Files*.

Offline, the check is silent. `DLMOD_NO_UPDATE_CHECK=1` in the environment turns it off. Test builds are told only about releases that come after them, and a dlmod you built yourself does not look at all.

## Commands

| Command | What it does |
| --- | --- |
| `dlmod <file.zip, .rar, .7z or .vpk>` | Install mods, including multi-part sets (`pakNN_000.vpk`). If a newer version changes the same files, dlmod offers to replace the old one in its slot. |
| `dlmod list` | Show mods, conflicts between them, and whether the game loads mods. |
| `dlmod off <mod>` / `dlmod on <mod>` | Move a mod out of `addons` without deleting it, and back. |
| `dlmod remove <mod>` | Delete a mod. |
| `dlmod move <mod> <slot, earlier, later, first or last>` | Change the load order. When mods change the same file, the lower pak number wins. |
| `dlmod updates` / `dlmod updates <mod>` | Look for new files on GameBanana / install a mod's new file and keep the old one switched off. |
| `dlmod check` / `dlmod fix <mod or all>` / `dlmod upgrade <mod or all>` | After a game update: check the mods, repair them, and give older hero models what the game added. |
| `dlmod merge <mod> <mod> [...]` / `dlmod split <mod>` | Pack mods into one, and back. |
| `dlmod attach <hero> <effect> [bone] [x,y,z]` / `dlmod attach find <words>` | Play an effect on a hero's bone all the time, and search the game's effects. |
| `dlmod accessory <hero> <file> [bone] [x,y,z]` / `dlmod accessory <hero> remove <N\|all>` | Put a model on a hero: a hat, a cape, a backpack. |
| `dlmod animation <hero> <clip> speed <x>` / `turn <bone> <x,y,z>` / `reset` | Play a hero's animation faster or slower, or turn a bone through it. |
| `dlmod painting <picture or restore>` | Put a picture on the Hideout's portrait. |
| `dlmod patch` / `dlmod unpatch` | Add or remove dlmod's `gameinfo.gi` lines. `unpatch` restores Valve's file exactly. |
| `dlmod play` | Patch if needed, then start Deadlock through Steam. |
| `dlmod play <hero>` | The same, straight into the Hero Sandbox as that hero, to check a character (Steam asks before it uses the launch options). |
| `dlmod selfupdate` | Update dlmod itself. |
| `dlmod version` | Show the version. |
| `dlmod update` | Download the Counter Intelligence HUD built for the installed game build from the project's [GitHub releases](https://github.com/MrHakan/deadlock-modkit/releases), check it against the SHA-256 GitHub publishes for it (or a `.sha256` file next to it; a file with neither is refused), and install it in place of the old version, in the same language (English or Turkish). |
| `dlmod deps` | Check what dlmod uses besides itself: the game, Steam, curl, tar and 7-Zip for archives, a Meshy key for the character creator and VoiceStudio for voice lines. Each says what it is for, whether it was found (and which version) and, when missing, where to get it. |
| `dlmod search <words> [-hero H] [-category C]` | Search the online catalog, for example `dlmod search -hero wraith` or `dlmod search catgirl`. |
| `dlmod get <id or GameBanana address>` | Download and install a mod, for example `dlmod get https://gamebanana.com/mods/634614`. |
| `dlmod profile save <name>` / `use <name>` / `delete <name>` | Remember which mods are on, switch on exactly that set later (everything else is switched off, not deleted), or forget a profile. `dlmod profile` lists them. |
| `dlmod share [profile]` / `dlmod get <code>` | Make a [code](#sharing-mods-with-a-friend) of the mods that are on, or of a profile's, and install the mods of a friend's code. |
| `dlmod extract <path> [folder]` | Copy files out of the game's archive, for example `dlmod extract models/heroes_staging/haze`. |
| `dlmod studio`, or drop a model on dlmod | Open the model studio to put a `.glb`, `.gltf` or `.obj` model on a hero, and to paint skins, wear accessories and change animations. |
| `dlmod trainer` | Open the [item trainer](trainer.md): try items on any hero in your browser, without the game. |
| `dlmod model <hero> <file>` | Put a model on a hero without the studio. |
| `dlmod select <hero> [bg=… name=… logo=… tags=… colors=… scene=hide]` | Set the hero select screen for a replacement character. |
| `dlmod image <game image> <picture>` / `dlmod icons <hero> [n=picture]` | Replace cards, portraits and ability icons. |
| `dlmod prop <game model> <file>` / `dlmod paint <hero> [#main,#accent,#glow]` / `dlmod effects <hero> <#colour>` | Replace an ability model, recolour ability effects (with up to three colours of your own, or the cobalt palette). |
| `dlmod skin <hero> [folder]` / `dlmod skin <hero> apply [folder]` / `dlmod skin <hero> restore` | Write a hero's skin textures as pictures to paint, put the painted ones in the game, and put back the game's skin. |
| `dlmod text KEY=VALUE` | Change a line of the English hero text. |
| `dlmod meshy <hero or all> [folder] [concept=…]` / `dlmod apply <folder or pack>` | Write per-hero Meshy prompts for a full replacement character, and install what was generated, or a character pack. |
| `dlmod pack <hero or folder> [file]` / `dlmod unpack <file.dlmodchar>` | Pack a character into one `.dlmodchar` file to keep or share, and make a pack the hero's character in the creator. |

The character commands are explained in [Custom characters](custom-characters.md).

`<mod>` is a number from `dlmod list`, a slot such as `pak03`, or part of the mod's name. dlmod finds the game through Steam's library folders. If it cannot, pass `-game "D:\SteamLibrary\steamapps\common\Deadlock"`. It keeps its list of mods, switched-off mods, and a copy of the previous `gameinfo.gi` in `game/dlmod`, which the game never reads.

The full-screen view needs about 5–8 MB of memory. While it waits it checks four file timestamps (and whether the game is running) once a second, and redraws only when something changed. Key presses take under a millisecond to show. On Windows, dlmod reads Steam's location from the registry and checks for the game through the system API, without starting other programs. Listing 40 mods, two of them with 6,000 files each, takes about 5 ms.

Windows SmartScreen may warn about the program because it is not signed. Choose **More info → Run anyway**, or build it yourself with `go build` in `tools/dlmod`.
