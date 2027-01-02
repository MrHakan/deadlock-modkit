# README for AI agents

Read this before you change the repository. People should read [README.md](README.md).

## Facts

- Project: Deadlock Modkit, a modkit for Deadlock (Valve, Source 2). The program, its command and its files are called `dlmod`; "Deadlock Modkit" is only the display name (`appName` in `tools/dlmod/selfupdate.go`).
- Data targets client build **6969** (`clientVersion` in `src/catalog.json`).
- Languages: Go (module says 1.21, CI uses 1.24, standard library only), Panorama JavaScript, browser ES modules, Python 3.9+ (standard library only), Node 22 for tests.
- Default branch: `main`. Every push to it and every pull request runs `.github/workflows/ci.yml`.

## Parts

| Part | Code | Ships as | Guide |
| --- | --- | --- | --- |
| Mod manager (terminal UI and commands) | `tools/dlmod/*.go` | `dlmod-windows-amd64.exe`, `dlmod-linux-amd64` | `docs/dlmod.md` |
| Hero studio (`dlmod studio`) | `tools/dlmod/studio*.go`, `studio.html`, `creator*.go` | in dlmod | `docs/custom-characters.md` |
| Item trainer (`dlmod trainer`) | `tools/dlmod/trainer.go`, `tools/dlmod/trainer/` | in dlmod | `docs/trainer.md` |
| Source 2 file formats | `tools/dlmod/source2/` | in dlmod | comments in the code |
| Counter Intelligence HUD | `src/` except `olde*.js`, `tools/build.py` | `deadlock-counter-intelligence-<build>-hud-en.zip` and `…-hud-tr.zip` | `docs/counter-intelligence.md` |
| Olde chat | `src/olde.js`, `src/olde_chat.js`, `tools/build_olde_chat.py` | `deadlock-olde-chat-<build>.zip` | `docs/olde-chat.md` |
| Meshy workspaces, one per hero | `meshy/<hero>/` | in the repository | `meshy/README.md` |

## Where to change what

| Task | Files |
| --- | --- |
| Command line, help text | `tools/dlmod/main.go` |
| Terminal UI, keys | `tools/dlmod/tui.go`; online browser: `browse.go`, `catalog.go`, `preview.go` |
| Install, switch, remove mods | `mods.go`, `archive.go`, `vpk.go`, `loadorder.go`, `merge.go`, `profiles.go` |
| Codes that share mods with a friend | `share.go` |
| `gameinfo.gi` patch | `gameinfo.go` |
| Checks and repairs after a game update | `checkmods.go`, `modelupdate.go` |
| Self-update, HUD update | `selfupdate.go`, `update.go` |
| Put a model on a hero, rigging | `models.go`, `source2/importer.go`, `pose.go`, `replace.go`, `rigtune.go`, `skeletonmatch.go` |
| Skins, textures | `skin.go`, `source2/bcn.go`, `bcenc.go`, `texture.go` |
| Animations | `animation.go`, `source2/anim.go`, `clipwrite.go` |
| Sounds, voice lines | `sounds.go`, `voicestudio.go`, `studio_voices.go`, `source2/sound.go` |
| Meshy character creator | `creator*.go`, `meshy_client.go`, `workspace*.go` (off with build tag `nomeshy`) |
| Trainer rules | `trainer/engine.mjs`; items: `items.mjs`; hero abilities: `abilities.mjs`; scenes: `scenarios.mjs`; shop rules and investments: `shop.mjs`; items before a patch: `patches.mjs`; what a set is worth: `goals.mjs`; the search for the best set: `best.mjs`; two builds against each other: `duel.mjs`; what beats a build, and enemies who buy it: `counters.mjs` |
| Trainer links (*Share*), trainer on the web | `trainer/share.mjs`; `.github/workflows/pages.yml` |
| Trainer heroes on the web | `trainer/hero.mjs` (materials, bones, weapons in hands, clips); free clips: `clips.json`; the player's own game's clips as a file: `pack.mjs` |
| Trainer page | `trainer/app.mjs`, `view.mjs`, `control.mjs` (controlling the hero with the mouse), `motion.mjs` (running, jumping, dashing), `sound.mjs`, `roster.mjs` (hero select), `icons.mjs`, `tips.mjs`, `trainer.css`; its own text, English and Turkish: `text.mjs` |
| HUD suggestions | `src/engine.js` (logic, no Panorama), `src/observer.js` (reads the game's panels), `src/hud.js` (draws) |
| Counter picks | `src/counters.json` (edited by hand) |
| HUD text, English and Turkish | `src/text.json`; English item tags are in `src/counters.json` |
| Chat rewrite rules | `src/olde.js` |

Paths without a folder are in `tools/dlmod/`.

## Generated files: do not edit by hand

| File | Written by |
| --- | --- |
| `src/catalog.json` | `tools/update_catalog.py <build>` |
| `src/stats.json`, `docs/counter-data.md` | `tools/update_counter_stats.py` |
| `src/patches.json` | `tools/patch_notes.py` |
| `tools/dlmod/trainer/data.json`, `history.json` (items before each patch) | `tools/update_trainer_data.py <build>` |
| `tools/dlmod/trainer/sounds.json` | `tools/update_trainer_sounds.py <build>` |
| `tools/dlmod/trainer/clips.json` (free animations, CC0) | `tools/update_trainer_clips.py`, needs numpy; no game update changes it |
| `tools/dlmod/hero_abilities.go` | `go run ./internal/genabilities <build>` in `tools/dlmod` |
| `tools/dlmod/trainer/icon.svg`, `rsrc_windows_amd64.syso` | `go run ./winres` in `tools/dlmod` |
| `meshy/` except `assets/` | `dlmod meshy all meshy` (needs the installed game) |

## Commands

Test (from the repository root):

```sh
node --test test/intelligence.test.js test/olde.test.js test/trainer.test.mjs
python -m unittest discover -s test -v
cd tools/dlmod && gofmt -l . && go vet ./... && GOOS=windows go vet ./... && go vet -tags nomeshy ./... && go test ./...
```

`gofmt -l .` must print nothing; CI fails otherwise.

Build:

```sh
cd tools/dlmod && go build                                        # dlmod
python tools/build.py --hud-xml hud.xml --output dist/hud.zip     # HUD
python tools/build_olde_chat.py --chat-xml chat.xml --output dist/chat.zip
```

`hud.xml` and `chat.xml` are the game's own layouts, from `https://raw.githubusercontent.com/SteamTracking/GameTracking-Deadlock/master/game/citadel/pak01_dir/panorama/layout/`.

Refresh the data for a new game build:

```sh
python tools/update_catalog.py 6969
python tools/update_counter_stats.py          # 90 API requests, a few minutes; --cache DIR keeps the answers
python tools/patch_notes.py                   # downloads about 17 MB; --notes-only skips that
python tools/update_trainer_data.py 6969
python tools/update_trainer_sounds.py 6969
```

Run without the game or a browser window:

```sh
DLMOD_NO_BROWSER=1 DLMOD_NO_UPDATE_CHECK=1 dlmod trainer          # prints the address; needs no game
DLMOD_NO_BROWSER=1 dlmod -game <Deadlock folder> studio           # needs game/citadel/pak01_dir.vpk
```

## Rules the code depends on

- dlmod uses Go's standard library only. HTTPS goes through the system's `curl`; `.rar` and `.7z` go through `tar` or 7-Zip. Do not add modules.
- Release files must keep the names `dlmod-windows-amd64.exe` and `dlmod-linux-amd64`. Installed copies look for exactly these to update themselves; under another name they silently find nothing.
- Mods load from `game/citadel/addons/pakNN_dir.vpk`, NN from 01 to 99. When two mods change a file, the lower number wins.
- dlmod keeps its state, and mods that are switched off, in `game/dlmod`, which the game does not read.
- Game updates and Steam's *Verify integrity* replace `gameinfo.gi` and turn mods off until it is patched again (`r`, `dlmod patch`, `dlmod play`).
- The HUD replaces `panorama/layout/hud.vxml_c` and Olde chat replaces `panorama/layout/chat.vxml_c`. Each is built from one game build's layout. A HUD from an older build can stop the game from starting.
- HUD panels must not take keyboard focus (`acceptsfocus="false"`), or the player can lose movement keys. The game's quick-buy event is undocumented; a button that used it froze players and was removed in v0.3.5.
- In Olde chat, if anything fails the message must still go out as typed.
- The studio and the trainer listen on 127.0.0.1 only. API calls need the token from the address.

## Releases

1. Add `release-notes/vX.Y.Z.md`. Line 1 is the title (`# vX.Y.Z · …`), line 2 is empty, the rest is the text.
2. Run the *Release* workflow with that version, or push the tag. It tests, builds and publishes.

It stops when the live game build is not `clientVersion`. Every release shows a notice in installed copies.

`game-update.yml` runs daily. On a new game build it refreshes the data, tests, commits to `main` and releases the next patch version by itself. It also rewrites the build numbers **in this file** with `sed`, so keep these forms: `client build **N**`, `update_catalog.py N`, `update_trainer_data.py N`, `update_trainer_sounds.py N`.

## Traps

- Tests do not start Deadlock. A green run does not show that something works in the game. Say so in release notes, as earlier ones do.
- A green *Game update* run can mean nothing was updated: when deadlock-api does not have the new build yet, it ends with a warning only.
- The game renames animation clips between builds without an error, and names differ between heroes. Look clips up as `trainer/moves.mjs` does; do not hard-code one name.
- deadlock-api marks free event items as shopable with a price. `seasonal()` in `tools/update_catalog.py` leaves them out.
- `src/counters.json` also drives the "enemy bought an item against you" alerts, so removing a pick removes an alert.
- Internal hero names differ from the shown ones (`hero_atlas` is Abrams, `hero_gigawatt` is Seven). See `tools/dlmod/heroes.go`.

- A push made by a workflow starts no other workflow, so `game-update.yml` starts `release.yml` and `pages.yml` itself.
- The game's animation files belong to Valve: never commit them or put them on the web page. `trainer/pack.mjs` has players bring their own.
- Trainer links (`trainer/share.mjs`) are kept by people: add fields at the end, never change what one means.

## Documentation style

- `README.md` is for players: short sentences, pictures, no internals. Put details in `docs/`, and facts for agents here.
- Pictures are in `docs/images/`. Take new ones from the running program.
