# Item trainer

`dlmod trainer` opens a page in your browser where you can try every shop item on every hero without starting Deadlock. Pick a scenario, a hero, a level and items, tell the enemies what to do, and watch what the item does to you, to a teammate and to an enemy. The page is in English and Turkish.

![Tesla Bullets tried on three enemies in the trainer](images/trainer.png)

On the web it is at **[mrhakan.github.io/deadlock-modkit](https://mrhakan.github.io/deadlock-modkit/)**, with nothing to install. In dlmod there are three ways in: `dlmod trainer`, `t` in dlmod's full-screen view, and the *Item Trainer* link in the studio (`dlmod studio`). The game does not have to run, and does not even have to be installed.

## What is on the page

The arena fills the window, in the color of the shop section the item is from. Over it are only the item, what you carry, your abilities and a row of buttons; everything else opens in one drawer on the right, one thing at a time. Buttons are pictures: point at one, reach it with `Tab` or rest a finger on it to read its name.

- **The item** (left): its name, the game's text, and four sides of it: what it does to *you*, to a *teammate*, to an *enemy*, and *what they see*. A side with nothing to tell is grey. *What they see* moves the camera behind an enemy: a stealthed hero is gone, or an outline up close, and a stun, silence or sleep says what that enemy can no longer do. An item that imbues shows your four abilities, with the numbers before and after. *Details* has the game's full tooltip with your hero's values, your stats before and after, and what the item builds from and into.
- **The shop** (`B`): laid out like the game's, one page for each section. Left click buys an item into the next free slot, right click sells it. There are 12 slots, and 4 active items at most; when they are full, click the one to replace. An item built from others takes their slot and costs the difference, and what went into it cannot be bought again. Souls do not limit you: the shop shows what you have spent next to what your level has earned. It sells to enemies and teammates too, from their page.
- **Pointing at an item**, in the shop or where you carry it, opens the game's card with your hero's values. Beside it is *What it really does*: your numbers before and after, the damage of each ability before and after, what it does to an enemy, a teammate and you, and the same fight played with and without it. On a touch screen a tap in the shop opens the card, with buttons to buy and sell.
- **What you carry** (bottom left): your items, where the game has them, and above them the souls invested in weapon, spirit and vitality with the bonus each gives. Point at one to read what the next step brings. Click an item to show it, click an active one again or press `Z` `X` `C` `V` to use it, and right click to sell it.
- **Your abilities** (bottom): point at one for the game's card, its three upgrades and what the next one changes. Left click buys an upgrade, right click takes it back, `1`–`4` use the ability. The number beside them is the ability points that your level has left; going below zero is allowed.
- **Keys**: hold `Space` to shoot. From then on you shoot by hand, and `R` lets the hero shoot by itself again. Light and heavy melee are `Q` `E`, parry `F`, dash-jump `Shift`, moving `WASD`, pause `P` and sound `M`.
- **Changing hero** (`H`, or the arrows over your picture): the game's own roster. Point at a card to see the hero, with their name, tags and abilities, and click it to switch. Type a name, in English or Turkish, to find one, or walk with the arrow keys and press `Enter`; `Esc` leaves. The fight waits while it is open. Enemies and teammates are changed the same way, from their page. On a touch screen the first tap shows a hero and the next one takes them. Your items, level and upgrades stay.
- **Moving**: `WASD` goes the way the camera looks, and the camera comes along. `Shift` dashes the way you are going, or towards your target when you stand still. You are slower while you shoot, as in the game, so Fleetfoot shows what it is for, and you sprint when you do not shoot and nobody has hurt you for 3 seconds. Without the trigger held you look where you run. The small crosses on the floor stay where they are, and the arena ends 70 m from its middle.
- **A character**: click one in the arena, or your own picture at the bottom. Set level (1 to 36), distance, items and ability upgrades. *What you do* has a picture for everything a hero can do: with *Keep doing* a click turns it on or off, with *Once* it happens one time. *Fine-tune* has starting health, headshots, accuracy, movement and target.
- **Scene** (top): a still target, a group, a close and a long-range duel, a gun carry or spirit burst on you, crowd control, a melee brawler, an enemy who heals, a teammate to save, a 3 v 3 and stealth. Add or remove enemies and teammates here. Once you pick a scene or change an enemy, choosing items leaves the scene alone; *Let the item pick the scene* turns that back on.
- **Old against new**: *Changed* in the shop lists the items of the last patches. Choose one, or click *Compare with before the … patch* under an item's name, and the arena splits: on the left the item as it was, on the right as it is today, in the same fight with the same camera and keys. The card lists what changed and the numbers that differ most over a fight long enough for the item's cooldown to come round twice. If the item may pick its scene, it takes the one where the difference shows best. An item with more than one change has a button for each patch. Only the item is old: heroes, abilities and other items stay as they are today. `Esc` ends it.
- **Share** (top): copies a link that opens the same build and scene for anybody, on the web and without dlmod: heroes, levels, items, imbues, upgrades, who stands where and what everybody does. The fight itself starts over. The build is in the link and is not stored anywhere. If you open somebody's link and have a build of your own, yours is kept: *Back to my build* returns to it.
- **Buying order** (*Builds*, top): which of your items to buy first. Choose what you want to be strong in: damage and toughness together, the gun, one of your abilities, or toughness. The chart shows how strong you are at every number of souls, in the best order and in the order you carry the items now; point at it, or use the arrow keys, to read any point. Below it is the order itself, with the price of each purchase, the souls spent by then and what it adds at that moment. Parts that build into an item you have are on the list when buying them early pays off. What does nothing for the goal comes last.
- **More** (top): *Compare* plays the scene with and without the item, with the damage of each ability, and can try every item in the shop and sort them. Choose one of your abilities there to see which items raise its damage most, by one use or used whenever it is ready. *Stats* lists every number and which item, buff, level or shop bonus it comes from. *Log* lists what happened. Speed, volume, language and the list of keys are here too.

## Where the data comes from

Heroes, abilities and items, with every value, scaling and both languages, are in [`tools/dlmod/trainer/data.json`](../tools/dlmod/trainer/data.json), written from [deadlock-api](https://api.deadlock-api.com/docs) for one client build. The daily *Game update* workflow refreshes it with the HUD's catalog:

```sh
python tools/update_trainer_data.py 6965
python tools/update_trainer_sounds.py 6965
node --test test/trainer.test.mjs
```

[`history.json`](../tools/dlmod/trainer/history.json) holds what the items' values were before each of the last ten patches that changed any. `update_trainer_data.py` adds to it on its own: it compares the data it replaces with the new data, so nothing needs to be fetched again. Sound values and rewritten tooltips do not count. An installed game that is newer than the bundled data adds one more step, from the bundled values to the game's.

When Deadlock is installed, dlmod also reads the game itself: heroes appear with their own model, animations and skin, and make their own sounds, including the mods you have on, and if your game is another build than the bundled data, the base values of items and abilities come from your game. Unpacking a hero's skin takes a while the first time; the hero is grey until then. Without the game, the heroes are online copies of the shop's models, with their aiming, running and swinging posed by the page, and the sounds are online copies of the game's.

Heroes stand, run in eight directions, shoot, reload, melee, parry and cast with the game's clips. The clips have other names for every hero and change with the game, so [`moves.mjs`](../tools/dlmod/trainer/moves.mjs) looks them up by name; an ability without a clip of its own gets the hero's throw. When a hero has no clip to stand in, or it cannot be read, the online copy takes the hero's place and *More* says why. The game simulates cloth, which clips do not hold: here a coat goes along with the parts of the body nearest to it.

[`sounds.json`](../tools/dlmod/trainer/sounds.json) says which of the game's sound files each gun, melee, ability and item plays and how loud. It comes from the game's scripts as [SteamTracking](https://github.com/SteamTracking/GameTracking-Deadlock) publishes them, and holds no audio. Browsers keep a page silent until you click it or press a key. Voice lines and looping sounds are left out.
The page loads three.js and its two fonts from jsDelivr, and pictures, online models and online sounds from deadlock-api's file server. Without a connection the 3D view is missing and everything else works.

## On the web

The [*Trainer on the web*](../.github/workflows/pages.yml) workflow publishes this same folder on GitHub Pages when it changes on `main`, and the *Game update* workflow starts it after new data. It needs *Settings > Pages > Source: GitHub Actions* once. The page on the web cannot read your game, so heroes are the online copies, without the game's animations and your mods; the rules and the numbers are the same.

[`share.mjs`](../tools/dlmod/trainer/share.mjs) writes and reads the links. They name heroes and items by class name, so they outlive game updates; an item that is gone is left out and the page says so. What a field means must not change, because old links stay around: add new ones at the end.

## How exact it is

The simulation runs 20 times a second. These follow the game's formulas, and the tests check them:

- Bullet damage is `(base × (1 + weapon damage)) + flat`, then falloff, bullet resist and the headshot multiplier.
- Resists multiply with each other; resist reductions are taken off at the end. Cooldown reductions, healing reductions and slows multiply.
- Fire rate bonuses add up, and slows cannot go below −50%. Heavy and light melee get half of the weapon damage bonus.
- A shop section's bonus depends on the souls spent there. Street Brawl items have no price and do not count.
- Build-up per shot is `T / (1 + T) / BuildUpPerShot`, with `T` the time between shots.

The rest is an approximation, so use the trainer to learn what items do and to compare them, not to settle a fight to the last point:

- An ability's damage is what one use does to a single enemy without armor, with everything it sets off, such as Mystic Burst. Abilities that work through the gun, such as Fixation, are measured over 10 seconds of shooting instead. What an active item does by itself does not count, nor do extra charges or a second cast from Echo Shard.
- The buying order takes what you have spent as all you have earned, so your level and ability points grow along with it, and the points go to the chosen ability first and then to the cheapest upgrades of your build. It looks for the order that keeps the items' gain highest over all the souls on the way, where doubling your strength early counts as much as doubling it late. It tries many orders, not every one, so another can be a little better. Gun damage and toughness are measured against a still enemy without armor, who never dies; toughness is how much damage, half bullet and half spirit and more every second, it takes to kill you while you shoot back.
- An item built from others uses up every part below it, also the parts of its parts. The game's files do not say whether those count.
- Items and abilities follow rules written from their descriptions and values. Projectile travel, cast points and hitboxes are simplified, and movement is on a flat floor.
- The hero you move by hand has the game's move and sprint speed, acceleration and dash distance, 70% of the move speed while shooting, and sprints at most 2.5 m/s faster at once and 0.6 m/s more each second ([Walking/Sprinting](https://deadlock.wiki/Walking/Sprinting), [Dash Speed](https://deadlock.wiki/Dash_Speed)). How quickly they stop, how far the keys steer them in the air and how high a dash-jump goes are estimates. Sliding, a plain jump and air dashes are not there. Heroes who move by themselves walk at their move speed, without sprint or the slow for shooting.
- An older item is played by today's rules with its old values. When a patch changed what an item does, and not only how much, the card says that the old one may miss that part.
- An estimate is marked **Estimate** in the item's details, and a part that is not played is marked **Not fully simulated**. That is the case for Stamina Mastery, Veil Walker, Electric Slippers, Eternal Gift, Golden Goose Egg and Trophy Collector. Three abilities only count as used: Sinclair's Audience Participation, Victor's Shocking Reanimation and Vyper's Slither.
- An item newer than the rules counts with its stats alone, and says so.
- Melee takes 0.7 s (light) or 1.5 s (heavy) and reaches 3 m or 6 m. A parry lasts 0.6 s, stuns for 2.75 s and comes back after 5 s. Combat lasts 5 s after the last hit.
- The arena draws effects schematically: the item's icon, rings, beams, barriers and zones where they land. They are not the game's particle effects.

## For developers

Everything is plain JavaScript in [`tools/dlmod/trainer`](../tools/dlmod/trainer), embedded in dlmod: `engine.mjs` (the simulation), `items.mjs` and `abilities.mjs` (what each one does), `probe.mjs` (what the item card says, and the comparisons), `shop.mjs` (slots, prices, investments), `goals.mjs` (what a build is worth), `order.mjs` and `order-worker.mjs` (the buying order), `roster.mjs` (finding a hero), `patches.mjs` (items before each patch), `scenarios.mjs`, `share.mjs` (builds as links), `text.mjs` (both languages), `view.mjs` (the arena), `moves.mjs` (which clip shows what), `motion.mjs` (moving by hand), `sound.mjs` (what is heard), `icons.mjs` and `tips.mjs` (pictures and their names, after [words-to-icons](https://github.com/MrHakan/words-to-icons)) and `app.mjs` (the page). The shop, the cards and the roster follow the game's own layouts, as [SteamTracking](https://github.com/SteamTracking/GameTracking-Deadlock) publishes them, with its pictures from deadlock-api. To give a new item its rules, add it to `items.mjs` under its class name; the tests list items and abilities that have none.
