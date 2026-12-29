# Item trainer

`dlmod trainer` opens a page in your browser where you can try every shop item on every hero without starting Deadlock. Pick a scenario, a hero, a level and items, tell the enemies what to do, and watch what the item does to you, to a teammate and to an enemy. The page is in English and Turkish.

![An item tried on three enemies in the trainer](images/trainer.png)

There are three ways in: `dlmod trainer`, `t` in dlmod's full-screen view, and the *Item Trainer* link in the studio (`dlmod studio`). The game does not have to run, and does not even have to be installed.

## What is on the page

- **Scenarios** (top): a still target, a group, a close and a long-range duel, a gun carry or spirit burst on you, crowd control, a melee brawler, an enemy who heals, a teammate to save, a 3 v 3 and stealth. Each is a starting point; everything in it can be changed.
- **Units** (left): add or remove enemies and teammates, and give each a hero, level (1 to 36), starting health, distance, ability upgrades and items. *What they do* has them shoot, headshot, melee, cast any of their four abilities on cooldown, use their active items, parry, dash, move and pick a target. Orders change the running fight; the rest restarts it.
- **The bar** under the arena controls the selected unit by hand: abilities `1`–`4`, active items `Z` `X` `C` `V`, light and heavy melee `Q` `E`, parry `F`, shooting `R`, dash-jump `Space`, moving `WASD`.
- **Item**: the game's own tooltip with the values as your hero has them now, your stats before and after, what the item did to you, a teammate and an enemy, and what the other team sees. For an item that imbues, pick the ability to see its numbers before and after. *Show it in the arena* sets up a fight that makes the item work.
- **Compare**: plays the scenario with and without the item and shows damage, healing, damage taken, time to kill and time alive. *Rank all items here* tries every item in the shop and sorts them.
- **Stats** lists the unit's numbers and which item, buff, level or shop bonus each comes from. **Log** lists everything that happened.
- **Seen by** (over the arena) looks through a unit's eyes. A stealthed enemy is gone, or an outline up close; a stun, silence or sleep says what the unit can no longer do and locks its buttons.

## Where the data comes from

Heroes, abilities and items, with every value, scaling and both languages, are in [`tools/dlmod/trainer/data.json`](../tools/dlmod/trainer/data.json), written from [deadlock-api](https://api.deadlock-api.com/docs) for one client build. The daily *Game update* workflow refreshes it with the HUD's catalog:

```sh
python tools/update_trainer_data.py 6965
node --test test/trainer.test.mjs
```

When Deadlock is installed, dlmod also reads the game itself: heroes appear with their own model, animations and skin, including the mods you have on, and if your game is another build than the bundled data, the base values of items and abilities come from your game. Unpacking a hero's skin takes a while the first time; the hero is grey until then. Without the game, the heroes are online copies of the shop's models, with their aiming, running and swinging posed by the page.

The page loads three.js from jsDelivr, and pictures and the online models from deadlock-api's file server. Without a connection the 3D view is missing and everything else works.

## How exact it is

The simulation runs 20 times a second. These follow the game's formulas, and the tests check them:

- Bullet damage is `(base × (1 + weapon damage)) + flat`, then falloff, bullet resist and the headshot multiplier.
- Resists multiply with each other; resist reductions are taken off at the end. Cooldown reductions, healing reductions and slows multiply.
- Fire rate bonuses add up, and slows cannot go below −50%. Heavy and light melee get half of the weapon damage bonus.
- A shop section's bonus depends on the souls spent there. Street Brawl items have no price and do not count.
- Build-up per shot is `T / (1 + T) / BuildUpPerShot`, with `T` the time between shots.

The rest is an approximation, so use the trainer to learn what items do and to compare them, not to settle a fight to the last point:

- Items and abilities follow rules written from their descriptions and values. Projectile travel, cast points and hitboxes are simplified, and movement is on a flat floor.
- An estimate is marked **Estimate** on the item's page, and a part that is not played is marked **Not fully simulated**. That is the case for Stamina Mastery, Veil Walker, Electric Slippers, Eternal Gift, Golden Goose Egg and Trophy Collector. Three abilities only count as used: Sinclair's Audience Participation, Victor's Shocking Reanimation and Vyper's Slither.
- An item newer than the rules counts with its stats alone, and says so.
- Melee takes 0.7 s (light) or 1.5 s (heavy) and reaches 3 m or 6 m. A parry lasts 0.6 s, stuns for 2.75 s and comes back after 5 s. Combat lasts 5 s after the last hit.
- The arena draws effects schematically: the item's icon, rings, beams, barriers and zones where they land. They are not the game's particle effects.

## For developers

Everything is plain JavaScript in [`tools/dlmod/trainer`](../tools/dlmod/trainer), embedded in dlmod: `engine.mjs` (the simulation), `items.mjs` and `abilities.mjs` (what each one does), `probe.mjs` (the answers on the item page), `scenarios.mjs`, `text.mjs` (both languages), `view.mjs` (the arena) and `app.mjs` (the page). To give a new item its rules, add it to `items.mjs` under its class name; the tests list items and abilities that have none.
