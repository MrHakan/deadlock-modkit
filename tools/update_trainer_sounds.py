"""Write the item trainer's sounds (tools/dlmod/trainer/sounds.json) for an explicit client version.

Which of the game's sound files each gun, melee, ability and item plays, and how loud, from the
game's own files as SteamTracking publishes them: heroes.vdata and abilities.vdata name the sound
events, soundevents/*.vsndevts their files. What goes on for a while (a beam, a buff, a zone) has a
sound of its own, and what each hero says is found by the names of the files. No audio is kept here:
the trainer plays the files from the installed game or from deadlock-api's online copies."""

import argparse
from concurrent.futures import ThreadPoolExecutor
import json
import os
from pathlib import Path
import re
import tempfile
from urllib.request import urlopen

GAME = "https://raw.githubusercontent.com/SteamTracking/GameTracking-Deadlock/master/game/citadel/"
TRAINER = Path(__file__).resolve().parent / "dlmod" / "trainer"
OUTPUT = TRAINER / "sounds.json"
FILES = 4  # of an event's variations, enough not to repeat

TOKEN = re.compile(r'<!--.*?-->|//[^\n]*|"""\n(.*?)\n"""|"((?:[^"\\]|\\.)*)"|([{}\[\],=])|([^\s{}\[\],="]+)', re.S)


class Reference(str):
    """A string with a flag before it, such as soundevent:"Haze.Wpn.Fire.Main"."""
    kind = ""


def parse(source):
    """A KV3 text file's root object."""
    tokens = []
    for match in TOKEN.finditer(source):
        long, short, mark, word = match.groups()
        if mark:
            tokens.append((mark, None))
        elif word is not None:
            tokens.append(("word", word))
        elif long is not None or short is not None:
            tokens.append(("text", long if long is not None else short))
    at = 0

    def value():
        nonlocal at
        kind, said = tokens[at]
        at += 1
        if kind == "{":
            out = {}
            while tokens[at][0] != "}":
                key = tokens[at][1]
                if tokens[at + 1][0] != "=":
                    raise ValueError(f"no value for {key}")
                at += 2
                out[key] = value()
            at += 1
            return out
        if kind == "[":
            out = []
            while tokens[at][0] != "]":
                if tokens[at][0] == ",":
                    at += 1
                else:
                    out.append(value())
            at += 1
            return out
        if kind == "text":
            return said
        if kind != "word":
            raise ValueError(f"unexpected {kind}")
        if said.endswith(":"):
            inner = value()
            if isinstance(inner, str):
                inner = Reference(inner)
                inner.kind = said[:-1]
            return inner
        if said in ("true", "false"):
            return said == "true"
        try:
            return float(said)
        except ValueError:
            return said

    return value()


def fetch(name):
    with urlopen(GAME + name, timeout=60) as response:
        return response.read().decode("utf-8", "replace")


def spoken(node, path=""):
    """Every sound event a piece of the game's data names, with the fields that lead to it."""
    if isinstance(node, Reference):
        if node.kind == "soundevent" and node:
            yield path, str(node)
    elif isinstance(node, dict):
        for key, inner in node.items():
            yield from spoken(inner, f"{path}/{key}")
    elif isinstance(node, list):
        for inner in node:
            yield from spoken(inner, path)


class Events:
    def __init__(self, scripts, exists):
        self.all, self.exists, self.used = {}, exists, {}
        for script in scripts:
            self.all.update({k: v for k, v in script.items() if isinstance(v, dict)})

    def chain(self, name):
        """The event and those it builds on, the nearest first."""
        waiting, seen = [name], set()
        while waiting:
            name = waiting.pop(0)
            if name in self.all and name not in seen:
                seen.add(name)
                yield self.all[name]
                base = self.all[name].get("base")
                waiting += [b for b in (base if isinstance(base, list) else [base]) if isinstance(b, str)]

    def files(self, name):
        """The files of an event, its own or those of the event it builds on."""
        for event in self.chain(name):
            for key in ("vsnd_files", *sorted(k for k in event if k.endswith("vsnd_files") and "tail" not in k)):
                listed = event.get(key)
                listed = [listed] if isinstance(listed, str) else listed or []
                found = [f for f in listed if isinstance(f, str) and "null" not in f and "silence" not in f.lower() and self.exists(f)]
                if found:
                    return [f.lower().removeprefix("sounds/").removesuffix(".vsnd") for f in found[:FILES]]
        return []

    def use(self, name):
        """The event's name if it can be heard; it then goes into the page's data."""
        if name not in self.used:
            files = self.files(name)
            if not files:
                return ""
            volume, pitch = (next((e[k] for e in self.chain(name) if isinstance(e.get(k), float)), usual) for k, usual in (("volume", 0), ("pitch", 1)))
            self.used[name] = [round(min(max(volume, -20), 10), 1), files, *([pitch] if pitch != 1 else [])]
        return name


# The fields that hold what is heard when something is cast and when it lands, best first.
CAST = ["CastSound", "CastDelaySound", "ChannelSound", "LaserStartSound", "BeamStartSound", "LaunchGroundSound", "SlashStart", "DashStart",
        "SummonGravestoneSound", "sStartSound", "StartSound", "ShootSound"]
HIT = ["HitConfirmationSound", "HitConfirmSound", "HitHeroSound", "HitTargetSound", "HitEnemySound", "LaserHitSound", "SkullHitSound", "HitSound",
       "ProcSound", "StunSound", "ExplodeSound", "ExplosionSound", "DetonateSound", "ImpactSound", "BulletImpactSound", "TriggeredSound", "ExpireSound"]
SHARED = re.compile(r"^(Default|Player|Damage|LastHit|Ability\.BulletEvade|StatusEffects)\b")


def choose(refs, fields, events, own=""):
    """The best event among refs: by its field, those named like the ability's other sounds first."""
    ranked = []
    for path, name in refs:
        field = path.rsplit("/", 1)[-1]
        rank = next((i for i, f in enumerate(fields) if field.endswith(f)), None)
        foreign = own and name.startswith("Mods.")
        if rank is None or foreign or SHARED.match(name) or name.endswith((".Lp", ".Select")) or name not in events.all:
            continue
        ranked.append((bool(own) and name.split(".")[0] != own, rank, path.count("/"), name))
    for *_, name in sorted(ranked):
        if events.use(name):
            return name
    return ""


# What goes on for a while: the fields that hold its sound, and by the name of the modifier that
# plays it, whom it is heard on. What a projectile sounds like on its way is left out.
LASTING = re.compile(r"Loop|TickTockSound$|TimerSound$")
NOT_LASTING = re.compile(r"Selected|Projectile|BulletLoop|LoopStart|LoopEnd|LOOP|Proj|Grapple|PointClosest|KeyLoop|TickTockFast|Slide|Sliding|CastDelay|Charging|Ready|m_LoopingSound$")
GROUND = re.compile(r"Aura|AOE|Area|Ground|Center|Dome|Wall|GraveStone|SpilledBlood|Turret|DoorLoop|Planted")
HARM = re.compile(r"Debuff|DeBuff|Target|Enemy|Victim|Sleep|Immobilize|Glitch|Petrify|Bleed|Dot|Burn|Venom|Hex|Fear|Stun|Silence|Disarm|Buildup|Stolen|Reduction|Blasted|Chain|Lasso|Gaze|Staring|Affliction|Inaccuracy|m_Tether|FireModifier|BombAttached|StaticCharge|Killable|Daze|Delay|Hotel|Explosion")
ENDS = ("LaserEndSound", "BeamStopSound", "ChannelEndSound")


def lasting(refs, events, own="", other=()):
    """What is heard for as long as an ability or item goes on: while casting it, on those it helps or
    harms and on the ground it covers, and what ends it. other is what is heard of it anyway."""
    found = {}
    for at, (path, name) in enumerate(refs):
        *inside, field = path.split("/")
        if field.endswith(ENDS) and name not in other:
            found.setdefault("end", []).append((at, name))
        if not LASTING.search(field) or NOT_LASTING.search(path) or ".Proj" in name or name in other:
            continue
        modifier = next((m for m in reversed(inside) if m.endswith(("Modifier", "Target")) or m.startswith("m_Modifier") or m.endswith("ByAura") and "Debuff" in m), "")
        if modifier:
            part = "debuff" if HARM.search(modifier) and not re.search("Aura|Center", modifier) else "zone" if GROUND.search(modifier) else "buff"
        else:
            part = "zone" if GROUND.search(field) else "debuff" if "TickTock" in field else "buff" if re.search("Ball|Fly|Float|InAir", field) else "channel"
        # Real loops first, then a modifier's main sound, then the nearest.
        found.setdefault(part, []).append((bool(own) and name.split(".")[0] != own, not re.search("lp|loop", name, re.I), field != "m_sAmbientLoopingSound", len(inside), at, name))
    return {part: name for part, names in found.items() if (name := next((n for *_, n in sorted(names) if events.use(n)), ""))}


# What heroes say, by the names of the files in sounds/vo/<hero>: <hero>_<what>_<number>.
LINES = [*(f"{what}_power{n}" for what in ("use", "desperation", "upgrade") for n in (1, 2, 3, 4)), "select", "kill_anyhero", "melee_kill",
         "killstreak_start", "killstreak_mid", "killstreak_high", "parry"]
GRUNTS = ["pain_small", "pain_big", "pain_death", "pain_low_health_warning", "effort_melee_small", "effort_melee_big", "effort_dash"]
ITEM_LINES = {"metal_skin": "metal_skin", "phantom_strike": "phantom_strike", "colossus": "colossus", "unstoppable": "unstoppable",
              "ability_refresher": "ability_refresher", "cloaking_device_active": "shadow_weave", "surging_power": "vampiric_burst",
              "ability_power_shard": "echo_shard", "rupture": "decay", "glitch": "curse", "cold_front": "ice_blast", "arctic_blast": "ice_blast",
              "target_stun": "knockdown"}


def voices(heroes, names):
    """Each hero's lines: how many there are when they are numbered from 01, else their files."""
    folders, out = {}, {}
    for name in names:
        if name.startswith("sounds/vo/") and name.endswith(".vsnd_c"):
            _, _, folder, file = name.removesuffix(".vsnd_c").split("/", 3)
            folders.setdefault(folder, []).append(file)
    ids = [h["cls"].removeprefix("hero_") for h in heroes]
    topics = {*LINES, *GRUNTS, *(f"use_{line}" for line in ITEM_LINES.values()), *(f"kill_{h}" for h in ids)}
    for hero in ids:
        said = {}
        for file in sorted(folders.get(hero, [])):
            # Sinclair has two voices, his own and his assistant's.
            match = re.fullmatch(rf"(?:emote/)?{hero}_(?:henry_|savannah_|hs_)?(\w+?)_(\d+)", file)
            if match and match[1] in topics and file.startswith("emote/") == (match[1] in GRUNTS):
                said.setdefault(match[1], []).append(file)
        out[f"hero_{hero}"] = {topic: len(files) if files == [f"{'emote/' if topic in GRUNTS else ''}{hero}_{topic}_{n + 1:02}" for n in range(len(files))] else files
                               for topic, files in sorted(said.items())}
    return out


def actions(node):
    """What the game's animation graph calls an ability's stages: words that lead to its clips."""
    out = []
    if isinstance(node, dict):
        for key, inner in node.items():
            if isinstance(inner, str):
                if inner and (re.fullmatch(r"m_strAG2\w*Action", key) or key == "m_strCastAnimSequenceName"):
                    out.append(str(inner))
            else:
                out += actions(inner)
    elif isinstance(node, list):
        for inner in node:
            out += actions(inner)
    return list(dict.fromkeys(out))


def assemble(version, data, heroes, abilities, events, listing):
    sources, guns = {}, {}
    for cls in [*data["abilities"], *(item["cls"] for item in data["items"])]:
        node = abilities.get(cls)
        if not isinstance(node, dict):
            continue
        refs = list(spoken(node))
        names = [n.split(".")[0] for _, n in refs if not SHARED.match(n) and not n.startswith("Mods.")]
        own = "" if cls.startswith("upgrade_") or not names else max(sorted(set(names)), key=names.count)
        cast, hit = choose(refs, CAST, events, own), choose(refs, HIT, events, own)
        row = {"cast": cast, "hit": hit if hit != cast else "", "acts": actions(node) if cls in data["abilities"] else [],
               "line": f"use_{ITEM_LINES[cls[8:]]}" if cls.startswith("upgrade_") and cls[8:] in ITEM_LINES else "", "lasts": lasting(refs, events, own, (cast, hit))}
        if any(row.values()):
            sources[cls] = {k: v for k, v in row.items() if v}
    for hero in data["heroes"]:
        slots = heroes[hero["cls"]]["m_mapBoundAbilities"]
        weapon, melee = (abilities.get(slots.get(slot)) or {} for slot in ("ESlot_Weapon_Primary", "ESlot_Weapon_Melee"))
        gun = weapon.get("m_mapWeaponInfos", {}).get("primary", {})
        light, heavy = (melee.get("m_mapAttacks", {}).get(k, {}) for k in ("EAttackType_Light", "EAttackType_Heavy"))
        prefix = str(gun.get("m_strShootSound", "")).split(".")[0]
        swing = next((n for n in (f"{prefix}.Melee.Swing", "Hero.Default.Melee.Swing") if events.use(n)), "")
        charged = next((n for n in (f"{prefix}.Melee.Swing.Charged", "Hero.Default.Melee.Charged") if events.use(n)), swing)
        row = {"shot": gun.get("m_strShootSound"), "reload": gun.get("m_strReloadSound"), "lightHit": light.get("m_strHitHeroSound"),
               "heavyHit": heavy.get("m_strHitHeroSound")}
        if not events.use(row["reload"] or ""):  # shells go in one by one
            row["reload"] = next((n for n in sorted(events.all) if n.startswith(f"{prefix}.Wpn.Reload") and events.use(n)), "")
        # A beam's shots are silent files: it is heard when it starts instead.
        beam = "" if events.use(row["shot"] or "") else choose(list(spoken(weapon)), ["BeamStartSound", "StartSound"], events)
        if beam:
            row.update(shot=beam, beam=beam)
        # What a beam or a fast gun sounds like for as long as it fires, and when it stops.
        said = {path.rsplit("/", 1)[-1]: name for path, name in spoken(weapon)}
        row["loop"] = next((said[k] for k in ("m_strBeamLoopSound1", "m_strFiringLoopSound") if k in said), "")
        if prefix == "Necro":
            row["loop"] = next((n for p, n in spoken(weapon) if "TetheredModifier" in p and n.endswith(".Lp")), "")
        row["stop"] = said.get("m_strBeamStopSound", "") if row["loop"] else ""
        guns[hero["cls"]] = {k: v for k, v in {**{k: events.use(v) if v else "" for k, v in row.items()}, "light": swing, "heavy": charged}.items() if v}
    page = {"hit": "Player.Bullet.Impact.Hero", "crit": "Damage.Send.Crit", "kill": "Damage.Send.Lethal", "dash": "Player.Dash.Ground",
            "parryup": "Player.Melee.Parry.Shared", "parry": "Player.Melee.Parry.Success.Shared", "barrier": "Player.Barrier.Activate",
            "heal": "Player.Heal.Burst.Small"}
    page = {k: v for k, v in page.items() if events.use(v)}
    silent = [h for h, row in guns.items() if "shot" not in row]
    if silent or len(sources) < 200 or len(page) < 6:
        raise ValueError(f"too little to hear: {len(sources)} sources, {len(page)} of the page's own, no shots of {silent}")
    speech = voices(data["heroes"], listing)
    mute = [h for h, said in speech.items() if len(said) < 10]
    if mute or sum("lasts" in row for row in sources.values()) < 100:
        raise ValueError(f"too little to hear: {sum('lasts' in row for row in sources.values())} lasting sounds, no voice of {mute}")
    return {"clientVersion": version, "events": dict(sorted(events.used.items())), "sources": sources, "guns": guns, "page": page, "voices": speech}


def write(output, result):
    descriptor, name = tempfile.mkstemp(dir=output.parent, suffix=".tmp")
    try:
        with os.fdopen(descriptor, "w", encoding="utf-8", newline="\n") as file:
            json.dump(result, file, ensure_ascii=False, separators=(",", ":"))
            file.write("\n")
        os.replace(name, output)
    except BaseException:
        Path(name).unlink(missing_ok=True)
        raise


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("client_version", type=int)
    parser.add_argument("--output", type=Path, default=OUTPUT)
    args = parser.parse_args()
    try:
        live = re.search(r"ClientVersion=(\d+)", fetch("steam.inf"))
        if not live or int(live.group(1)) != args.client_version:
            raise ValueError(f"SteamTracking has build {live and live.group(1)}, not {args.client_version}")
        data = json.loads((TRAINER / "data.json").read_text(encoding="utf-8"))
        names = {line.split(" ", 1)[0] for line in fetch("pak01_dir.txt").splitlines()}
        scripts = sorted(n[:-2] for n in names if n.startswith("soundevents/") and n.endswith(".vsndevts_c") and "_vo" not in n and "/vo/" not in n)
        with ThreadPoolExecutor(8) as pool:
            sounds = pool.map(lambda n: parse(fetch("pak01_dir/" + n)), scripts)
            heroes, abilities = pool.map(lambda n: parse(fetch(f"pak01_dir/scripts/{n}.vdata")), ("heroes", "abilities"))
            events = Events(sounds, lambda f: f.lower() + "_c" in names)
        write(args.output, assemble(args.client_version, data, heroes, abilities, events, names))
    except (ValueError, OSError, KeyError, TypeError, IndexError) as error:
        parser.exit(1, f"Trainer sounds update failed: {type(error).__name__}: {error}\n")


if __name__ == "__main__":
    main()
