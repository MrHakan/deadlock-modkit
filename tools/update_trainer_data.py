"""Write the item trainer's data (tools/dlmod/trainer/data.json) for an explicit client version, and
keep what the items were before it (history.json), for the trainer's comparison of an item with
its older self.

Heroes, guns, abilities and shop items with every value the trainer's simulation reads, in English
and Turkish, from the same deadlock-api catalog as update_catalog.py. Texts lose their HTML; values
become numbers in the units the game shows (metres, seconds, percent)."""

import argparse
import json
import re
from pathlib import Path
import tempfile
from urllib.request import Request, urlopen

from update_catalog import API, CATEGORIES, fetch, seasonal

ASSETS = "https://assets-bucket.deadlock-api.com/assets-api-res/"
OUTPUT = Path(__file__).resolve().parent / "dlmod" / "trainer" / "data.json"
KEEP = 10  # patches in history.json
INCH = 0.0254  # the guns' ranges are in game units, one inch each

# How a value grows, by the game's name for the stat: a stat it adds a share of, or a stat that
# multiplies it.
ADDS = {"ETechPower": "sp", "ELevelUpBoons": "boons", "EWeaponPower": "wp", "EBaseWeaponDamageIncrease": "wp",
        "EWeaponDamageScale": "wp", "EBulletDamage": "bullet", "ELightMeleeDamage": "melee", "EHeavyMeleeDamage": "heavy"}
MULTIPLIES = {"ETechDuration": "dur", "EChannelDuration": "dur", "ETechRange": "range", "ETechRadius": "radius",
              "ETechCooldown": "cd", "EItemCooldown": "icd", "EHealingOutput": "heal"}
BY_CLASS = {"scale_function_tech_damage": ("sp", None), "scale_function_healing_spirit_scale": ("sp", "heal"),
            "scale_function_healing_boon_scale": ("boons", "heal"), "scale_function_tech_duration": (None, "dur"),
            "scale_function_tech_range": (None, "range"), "scale_function_tech_range_rounded": (None, "range"),
            "scale_function_kinetic_carbine_damage": ("wp", None), "scale_function_base_weapon_damage": ("bullet", None),
            "scale_function_ability_weapon_damage": ("wp", None)}
# Properties every ability has that say nothing about it.
BORING = {"AbilityUnitTargetLimit", "AbilityPostCastDuration", "ChannelMoveSpeed", "AbilityResourceCost", "WeaponPower"}


def number(value):
    """A property's value as a number: 5, "5", "5.0m" and "5s" are all 5. None when it is not one."""
    if isinstance(value, bool) or value is None:
        return None
    if isinstance(value, (int, float)):
        result = float(value)
    else:
        match = re.fullmatch(r"\s*([+-]?\d*\.?\d+)\s*[a-zA-Z%/]*\s*", str(value))
        if not match:
            return None
        result = float(match.group(1))
    result = round(result, 4)
    return int(result) if result == int(result) else result


def text(html):
    """Plain text from a tooltip, without its pictures and tags."""
    if not html:
        return ""
    plain = re.sub(r"<svg.*?</svg>", "", html, flags=re.S)
    plain = re.sub(r"<br\s*/?>|</p>|</li>", " ", plain)
    plain = re.sub(r"<[^>]*>", "", plain).replace("&nbsp;", " ").replace("&amp;", "&")
    plain = re.sub(r"\s+", " ", plain).strip()
    return re.sub(r"\s+([.,;:])", r"\1", plain)


def marks(html):
    """The phrases a tooltip sets in bold, in their order; one it sets small starts with "~"."""
    found = re.findall(r'<span class="(highlight|inline-attribute-label|diminish)[^"]*">(.*?)</span>', re.sub(r"<svg.*?</svg>", "", html or "", flags=re.S), flags=re.S)
    return [("~" if kind == "diminish" else "") + text(words) for kind, words in found if text(words)]


def image(url):
    return url[len(ASSETS):] if (url or "").startswith(ASSETS) else ""


def scaling(function):
    """[share, stat, multipliers] of a value's scale function, or None when it does not grow."""
    if not function:
        return None
    adds, multiplies = BY_CLASS.get(function.get("class_name"), (None, None))
    stats = [function.get("specific_stat_scale_type"), *(function.get("scaling_stats") or [])]
    multipliers = [multiplies] if multiplies else []
    for stat in stats:
        if stat in ADDS:
            adds = ADDS[stat]
        elif stat in MULTIPLIES and MULTIPLIES[stat] not in multipliers:
            multipliers.append(MULTIPLIES[stat])
    share = number(function.get("stat_scale"))
    if not share:
        # An upgrade can add a share later (EAddToScale), so the stat stays known.
        share = 0
    if not adds and not multipliers:
        return None
    return [share, adds, multipliers]


class Labels:
    """The properties' names, each once: [English, Turkish, prefix, postfix]."""

    def __init__(self):
        self.rows, self.index = [], {}

    def add(self, english, turkish):
        label = text(english.get("label"))
        if not label:
            return None
        prefix = "+" if "sign" in (english.get("prefix") or "") else text(english.get("prefix"))
        row = (label, text(turkish.get("label")) or label, prefix, text(english.get("postfix")))
        if row not in self.index:
            self.index[row] = len(self.rows)
            self.rows.append(list(row))
        return self.index[row]


def properties(english, turkish, labels, upgraded=()):
    """The properties in use: {name: {v, s, t, c, l}}. Zero ones stay only when an upgrade changes them."""
    out = {}
    for name, prop in english.items():
        if name in BORING:
            continue
        value = number(prop.get("value"))
        if value is None:
            value = 0
        unused = value == 0 or (value == -1 and number(prop.get("disable_value")) in (-1, -2)) or (
            value == -1 and name == "AbilityCooldownBetweenCharge")
        if unused and name not in upgraded:
            continue
        entry = {"v": 0 if unused else value}
        grows = scaling(prop.get("scale_function"))
        if grows:
            entry["s"] = grows
        kind = prop.get("provided_property_type")
        if kind and kind != "MODIFIER_VALUE_INVALID":
            entry["t"] = kind.removeprefix("MODIFIER_VALUE_")
        if prop.get("usage_flags"):
            entry["c"] = 1  # only in some situation, not from owning it
        label = labels.add(prop, turkish.get(name) or {})
        if label is not None:
            entry["l"] = label
        out[name] = entry
    return out


def item(english, turkish, labels):
    sections = []
    for index, section in enumerate(english.get("tooltip_sections") or []):
        other = (turkish.get("tooltip_sections") or [])[index:index + 1]
        for at, block in enumerate(section.get("section_attributes") or []):
            translated = ((other[0].get("section_attributes") or [])[at:at + 1] if other else []) or [{}]
            names = [name for key in ("elevated_properties", "important_properties", "properties")
                     for name in block.get(key) or []]
            said = text(block.get("loc_string"))
            # The values the tooltip puts in boxes; a state, like Stunned, is its two names and has no value.
            states = {state["name"]: [state["localized_name"]] for state in block.get("important_properties_with_icon") or []}
            for state in translated[0].get("important_properties_with_icon") or []:
                if state["name"] in states:
                    states[state["name"]].append(state["localized_name"])
            boxes = [states.get(name, name) for name in block.get("important_properties") or []]
            bold = [marks(row.get("loc_string")) for row in (block, translated[0])]
            sections.append([section.get("section_type") or "passive", said,
                             text(translated[0].get("loc_string")) or said,
                             list(dict.fromkeys(name for name in names if name not in states)),
                             *([boxes, bold] if boxes or any(bold) else [])])
    known = properties(english["properties"], turkish["properties"], labels)
    innate = {name for kind, _, _, names, *_ in sections if kind == "innate" for name in names}
    for name in innate & known.keys():
        known[name]["i"] = 1  # listed as a plain stat of the item
    row = {"id": english["id"], "cls": english["class_name"], "name": [english["name"], turkish["name"]],
           "cost": english["cost"], "tier": english.get("item_tier") or 0, "slot": english["item_slot_type"],
           "act": english.get("activation") or "passive", "img": image(english.get("shop_image_webp") or english.get("image_webp")),
           "props": known, "text": sections}
    if english.get("imbue"):
        row["imbue"] = english["imbue"]
    if english.get("component_items"):
        row["from"] = english["component_items"]
    return row


def states(catalogs):
    """What the game calls a state such as Stunned in a box, by the box's name: {name: [English, Turkish]}."""
    out = {"StatusEffectSleep": ["Sleep", "Uyku"]}  # the one that only ever shows its picture
    for at, rows in enumerate(catalogs):
        for row in rows:
            for section in (row.get("tooltip_details") or {}).get("info_sections") or []:
                for block in section.get("properties_block") or []:
                    for box in block.get("properties") or []:
                        if box.get("status_effect_name"):
                            out.setdefault(box["important_property"], [""] * len(catalogs))[at] = box["status_effect_name"]
            for section in row.get("tooltip_sections") or []:
                for block in section.get("section_attributes") or []:
                    for box in block.get("important_properties_with_icon") or []:
                        out.setdefault(box["name"], [""] * len(catalogs))[at] = box["localized_name"]
    return {name: [words[0], words[1] or words[0]] for name, words in out.items() if words[0]}


def card(english, turkish, named):
    """An ability's card in the game: [[English, Turkish, bold, [[English, Turkish, boxes]], values, needs], ...].

    A box is a property, or [English, Turkish, property or ""] for a state and how long it lasts. What a section
    needs is a property that an upgrade has to bring first; most need none."""
    sections, other = [], (turkish.get("tooltip_details") or {}).get("info_sections") or []
    for index, section in enumerate((english.get("tooltip_details") or {}).get("info_sections") or []):
        same, blocks = other[index] if index < len(other) else {}, []
        for at, block in enumerate(section.get("properties_block") or []):
            heads = (same.get("properties_block") or [])[at:at + 1] or [{}]
            boxes = []
            for box in block.get("properties") or []:
                name = box.get("important_property")
                if name in named:
                    boxes.append([*named[name], box.get("status_effect_value") if box.get("show_property_value") else ""])
                elif name:
                    boxes.append(name)
            if boxes:
                blocks.append([text(block.get("loc_string")), text(heads[0].get("loc_string")) or text(block.get("loc_string")), boxes])
        said = text(section.get("loc_string"))
        row = [said, text(same.get("loc_string")) or said, [marks(part.get("loc_string")) for part in (section, same)],
               blocks, section.get("basic_properties") or []]
        if section.get("property_upgrade_required"):
            row.append(section["property_upgrade_required"])
        sections.append(row)
    if sections:
        return sections
    said = (english.get("description") or {}).get("desc"), (turkish.get("description") or {}).get("desc")
    return [[text(said[0]), text(said[1]) or text(said[0]), [marks(part) for part in said], [], []]]


def ability(english, turkish, labels, named):
    upgrades = []
    for tier in english.get("upgrades") or []:
        changes = []
        for change in tier.get("property_upgrades") or []:
            bonus = number(change.get("bonus"))
            if bonus is None:
                continue
            row = [change["name"], bonus]
            if change.get("upgrade_type") == "EAddToScale":
                row.append("scale")
            changes.append(row)
        upgrades.append(changes)
    upgraded = {change[0] for tier in upgrades for change in tier}
    described, translated = english.get("description") or {}, turkish.get("description") or {}
    behaviours = {b.removeprefix("CITADEL_ABILITY_BEHAVIOR_").lower() for b in english.get("behaviours") or []}
    return {"id": english["id"], "cls": english["class_name"], "name": [english["name"], turkish["name"]],
            "text": card(english, turkish, named),
            "tiers": [[text(described.get(f"t{n}_desc")), text(translated.get(f"t{n}_desc"))] for n in (1, 2, 3)],
            "img": image(english.get("image_webp")),
            "is": sorted(behaviours & {"channelled", "projectile", "movement", "flying", "can_heal_players", "no_target"}),
            "props": properties(english["properties"], turkish["properties"], labels, upgraded), "up": upgrades}


def gun(weapon):
    info = weapon.get("weapon_info") or {}

    def metres(name):
        return round((info.get(name) or 0) * INCH, 1)
    # A gun that spins up: its cycle time at full speed, and how much of the way it gains and loses a second.
    spin = {"spin": [round(info["max_spin_cycle_time"], 4), info["spin_increase_rate"], info["spin_decay_rate"]]
            } if info.get("spins_up") and info.get("max_spin_cycle_time") else {}
    return {"name": weapon["name"], "damage": info.get("bullet_damage") or 0, "bullets": info.get("bullets") or 1,
            "burst": info.get("burst_shot_count") or 1, "cycle": round(info.get("cycle_time") or 0.2, 4),
            "burstCycle": round(info.get("intra_burst_cycle_time") or 0, 4), "clip": info.get("clip_size") or 1,
            "reload": round(info.get("reload_duration") or 2, 3), "singleReload": bool(info.get("reload_single_bullets")),
            "crit": info.get("crit_bonus_start") or 1.65,
            "falloff": [metres("damage_falloff_start_range"), metres("damage_falloff_end_range"),
                        info.get("damage_falloff_end_scale") or 0.1],
            "speed": metres("bullet_speed"), "radius": round((info.get("bullet_radius") or 0) * INCH, 2),
            "zoom": info.get("can_zoom") and info.get("zoom_fov") or 0} | spin


def hero(english, turkish, by_class):
    stats = {name: number(stat.get("value")) for name, stat in (english.get("starting_stats") or {}).items()}
    images = english.get("images") or {}
    kit = english["items"]
    abilities = [kit.get(f"signature{n}") for n in (1, 2, 3, 4)]
    if any(name not in by_class for name in [kit.get("weapon_primary"), *abilities]):
        print(f"Warning: {english['name']} has no gun or no four abilities in the catalog; the trainer leaves the hero out")
        return None
    return {"id": english["id"], "cls": english["class_name"], "name": [english["name"], turkish["name"]],
            "stats": {name: value for name, value in stats.items() if value},
            "perBoon": {name.removeprefix("MODIFIER_VALUE_"): number(value)
                        for name, value in (english.get("standard_level_up_upgrades") or {}).items() if value},
            "scaling": {name: [number(row.get("scale")), row.get("scaling_stat")]
                        for name, row in (english.get("scaling_stats") or {}).items()},
            "gun": gun(by_class[kit["weapon_primary"]]), "abilities": abilities,
            "color": (english.get("colors") or {}).get("ui") or [200, 200, 200],
            "tags": [list(pair) for pair in zip(english.get("tags") or [], turkish.get("tags") or english.get("tags") or [])],
            "tall": image(images.get("top_bar_vertical_image_webp")), "logo": image(images.get("name_image")),
            "back": image(images.get("background_image_webp")),
            "card": image(images.get("icon_hero_card_webp")), "icon": image(images.get("icon_image_small_webp")),
            "model": image((english.get("models") or {}).get("hero_select"))}


def levels(heroes):
    """[souls, boons, ability points] of each level; every hero levels the same way."""
    info = heroes[0].get("level_info") or {}
    rows, boons, points = [], 0, 0
    for level in sorted(info, key=int):
        boons += bool(info[level].get("use_standard_upgrade"))
        points += "EAbilityPoints" in (info[level].get("bonus_currencies") or [])
        rows.append([info[level].get("required_gold") or 0, boons, points])
    return rows


def assemble(version, items, heroes):
    """items and heroes: (English rows, Turkish rows) as deadlock-api returns them."""
    turkish = {row["id"]: row for row in items[1]}
    by_class = {row["class_name"]: row for row in items[0]}
    labels = Labels()

    def shop(row):
        return (row["type"] == "upgrade" and row.get("shopable") is True and row.get("disabled") is not True
                and not seasonal(row) and row.get("item_slot_type") in CATEGORIES and row["id"] in turkish)
    shop_items = [item(row, turkish[row["id"]], labels) for row in items[0] if shop(row)]
    shop_items.sort(key=lambda row: (CATEGORIES.index(row["slot"]), row["cost"], row["name"][0]))
    turkish_heroes = {row["id"]: row for row in heroes[1]}
    roster = [hero(row, turkish_heroes[row["id"]], by_class) for row in heroes[0]]
    roster = sorted(filter(None, roster), key=lambda row: row["name"][0])
    abilities, named = {}, states(items)
    for row in roster:
        for name in row["abilities"]:
            english = by_class[name]
            abilities[name] = ability(english, turkish.get(english["id"], english), labels, named)
    if not shop_items or not roster:
        raise ValueError("deadlock-api returned no items or no heroes")
    bonuses = heroes[0][0]["cost_bonuses"]
    return {"clientVersion": version, "assets": ASSETS, "labels": labels.rows, "levels": levels(heroes[0]),
            "investment": {slot: [[row["gold_threshold"], number(row["bonus"])] for row in bonuses[slot]] for slot in CATEGORIES},
            "items": shop_items, "heroes": roster, "abilities": abilities}


def differences(old, new):
    """What the items of the old data had that the new data's do not: {class: {cost, props}}, with the
    old values alone. None stands for a property the old item did not have. A change no tooltip names
    (a sound's pitch) or a new tooltip over the same values is none."""
    before, out = {row["cls"]: row for row in old["items"]}, {}
    for row in new["items"]:
        was = before.get(row["cls"])
        if not was:
            continue
        props = {}
        for name in [*was["props"], *(name for name in row["props"] if name not in was["props"])]:
            a, b = was["props"].get(name), row["props"].get(name)
            if "l" not in (a or b) or (a and b and all(a.get(key) == b.get(key) for key in "vst")):
                continue
            if a and b:
                props[name] = {key: a[key] for key in "vst" if key in a}
            else:  # its label may be gone from the new data too, so it comes along
                props[name] = a and {**a, "l": old["labels"][a["l"]]}
        entry = {**({"cost": was["cost"]} if was["cost"] != row["cost"] else {}), **({"props": props} if props else {})}
        if entry:
            out[row["cls"]] = entry
    return out


def remember(history, old, new, date):
    """history with the step from old to new put first: {"patches": [{build, date, items}]}, newest first."""
    changed = differences(old, new) if old["clientVersion"] < new["clientVersion"] else {}
    step = [{"build": new["clientVersion"], "date": date, "items": changed}] if changed else []
    return {"patches": (step + history["patches"])[:KEEP]}


def released(version):
    """The day a build came out, as 2026-12-19; empty when it cannot be told, for the page to say the build."""
    request = Request(f"{API}/steam-info?client_version={version}", headers={"User-Agent": "deadlock-counter-intelligence"})
    try:
        with urlopen(request, timeout=30) as response:
            return json.load(response)["version_datetime"][:10]
    except (OSError, ValueError, KeyError, TypeError) as error:
        print(f"Warning: no date for build {version}: {error}")
        return ""


def write_history(path, history):
    """One item a line, like the data."""
    def dump(value):
        return json.dumps(value, ensure_ascii=False, separators=(",", ":"))
    patches = [f'{{"build":{p["build"]},"date":{dump(p["date"])},"items":{{\n'
               + ",\n".join(f"{dump(k)}:{dump(v)}" for k, v in p["items"].items()) + "\n}}" for p in history["patches"]]
    path.write_text('{"patches":[' + ",\n".join(patches) + "]}\n", encoding="utf-8")


def write(path, data):
    """One row a line, so that a game update's diff shows which heroes and items changed."""
    def dump(value):
        return json.dumps(value, ensure_ascii=False, separators=(",", ":"))
    parts = []
    for key, value in data.items():
        if key in ("items", "heroes"):
            parts.append(f"{dump(key)}:[\n" + ",\n".join(map(dump, value)) + "\n]")
        elif key == "abilities":
            parts.append(f"{dump(key)}:{{\n" + ",\n".join(f"{dump(k)}:{dump(v)}" for k, v in value.items()) + "\n}")
        else:
            parts.append(f"{dump(key)}:{dump(value)}")
    with tempfile.TemporaryDirectory(dir=path.parent) as folder:
        pending = Path(folder) / "data.json"
        pending.write_text("{" + ",\n".join(parts) + "}\n", encoding="utf-8")
        pending.replace(path)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("client_version", type=int)
    parser.add_argument("--output", type=Path, default=OUTPUT)
    args = parser.parse_args()
    try:
        items = [fetch("items", args.client_version, language) for language in ("english", "turkish")]
        heroes = [fetch("heroes", args.client_version, language, only_active="true") for language in ("english", "turkish")]
        data = assemble(args.client_version, items, heroes)
        past = args.output.with_name("history.json")
        history = json.loads(past.read_text(encoding="utf-8")) if past.exists() else {"patches": []}
        if args.output.exists():
            old = json.loads(args.output.read_text(encoding="utf-8"))
            if old["clientVersion"] < args.client_version and differences(old, data):
                history = remember(history, old, data, released(args.client_version))
        write(args.output, data)
        write_history(past, history)
    except (ValueError, OSError, KeyError, TypeError) as error:
        parser.exit(1, f"Trainer data update failed: {type(error).__name__}: {error}\n")


if __name__ == "__main__":
    main()
