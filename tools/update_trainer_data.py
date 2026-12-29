"""Write the item trainer's data (tools/dlmod/trainer/data.json) for an explicit client version.

Heroes, guns, abilities and shop items with every value the trainer's simulation reads, in English
and Turkish, from the same deadlock-api catalog as update_catalog.py. Texts lose their HTML; values
become numbers in the units the game shows (metres, seconds, percent)."""

import argparse
import json
import re
from pathlib import Path
import tempfile

from update_catalog import CATEGORIES, fetch, seasonal

ASSETS = "https://assets-bucket.deadlock-api.com/assets-api-res/"
OUTPUT = Path(__file__).resolve().parent / "dlmod" / "trainer" / "data.json"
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
            sections.append([section.get("section_type") or "passive", said,
                             text(translated[0].get("loc_string")) or said, list(dict.fromkeys(names))])
    known = properties(english["properties"], turkish["properties"], labels)
    innate = {name for kind, _, _, names in sections if kind == "innate" for name in names}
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


def ability(english, turkish, labels):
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
    return {"cls": english["class_name"], "name": [english["name"], turkish["name"]],
            "text": [text(described.get("desc")), text(translated.get("desc")) or text(described.get("desc"))],
            "tiers": [[text(described.get(f"t{n}_desc")), text(translated.get(f"t{n}_desc"))] for n in (1, 2, 3)],
            "img": image(english.get("image_webp")),
            "is": sorted(behaviours & {"channelled", "projectile", "movement", "flying", "can_heal_players", "no_target"}),
            "props": properties(english["properties"], turkish["properties"], labels, upgraded), "up": upgrades}


def gun(weapon):
    info = weapon.get("weapon_info") or {}

    def metres(name):
        return round((info.get(name) or 0) * INCH, 1)
    return {"name": weapon["name"], "damage": info.get("bullet_damage") or 0, "bullets": info.get("bullets") or 1,
            "burst": info.get("burst_shot_count") or 1, "cycle": round(info.get("cycle_time") or 0.2, 4),
            "burstCycle": round(info.get("intra_burst_cycle_time") or 0, 4), "clip": info.get("clip_size") or 1,
            "reload": round(info.get("reload_duration") or 2, 3), "singleReload": bool(info.get("reload_single_bullets")),
            "crit": info.get("crit_bonus_start") or 1.65,
            "falloff": [metres("damage_falloff_start_range"), metres("damage_falloff_end_range"),
                        info.get("damage_falloff_end_scale") or 0.1],
            "speed": metres("bullet_speed")}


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
    abilities = {}
    for row in roster:
        for name in row["abilities"]:
            english = by_class[name]
            abilities[name] = ability(english, turkish.get(english["id"], english), labels)
    if not shop_items or not roster:
        raise ValueError("deadlock-api returned no items or no heroes")
    bonuses = heroes[0][0]["cost_bonuses"]
    return {"clientVersion": version, "assets": ASSETS, "labels": labels.rows, "levels": levels(heroes[0]),
            "investment": {slot: [[row["gold_threshold"], number(row["bonus"])] for row in bonuses[slot]] for slot in CATEGORIES},
            "items": shop_items, "heroes": roster, "abilities": abilities}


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
        write(args.output, assemble(args.client_version, items, heroes))
    except (ValueError, OSError, KeyError, TypeError) as error:
        parser.exit(1, f"Trainer data update failed: {type(error).__name__}: {error}\n")


if __name__ == "__main__":
    main()
