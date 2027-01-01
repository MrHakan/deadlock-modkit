import contextlib
import io
import json
from pathlib import Path
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
from update_trainer_data import ASSETS, KEEP, assemble, card, differences, marks, number, remember, text, write, write_history  # noqa: E402

PICTURE = ASSETS + "images/x.webp"


def upgrade(**more):
    row = {
        "id": 1, "class_name": "upgrade_sample", "name": "Sample", "type": "upgrade", "shopable": True, "cost": 800,
        "item_tier": 1, "item_slot_type": "weapon", "activation": "passive", "shop_image_webp": PICTURE,
        "properties": {
            "BonusFireRate": {"value": "9", "label": "Fire Rate", "prefix": "{s:sign}", "postfix": "%", "provided_property_type": "MODIFIER_VALUE_FIRE_RATE"},
            "Damage": {"value": "12m", "label": "Damage", "usage_flags": ["x"], "scale_function": {"class_name": "scale_function_tech_damage", "stat_scale": 0.5}},
            "Nothing": {"value": "0", "label": "Nothing"}, "WeaponPower": {"value": 3},
        },
        "tooltip_sections": [
            {"section_type": "innate", "section_attributes": [{"properties": ["BonusFireRate"]}]},
            {"section_type": "passive", "section_attributes": [{"loc_string": "Deals <span>12</span> damage .", "elevated_properties": ["Damage"]}]},
            {"section_type": "active", "section_attributes": [{"important_properties": ["StatusEffectStun", "Damage"],
                                                               "important_properties_with_icon": [{"name": "StatusEffectStun", "localized_name": "Stun"}]}]},
        ],
    }
    return {**row, **more}


def catalog(language):
    ability = {"type": "ability", "properties": {"AbilityCooldown": {"value": "20"}, "Extra": {"value": "0"}}, "image_webp": PICTURE,
               "upgrades": [{"property_upgrades": [{"name": "Extra", "bonus": "5"}, {"name": "Extra", "bonus": 0.2, "upgrade_type": "EAddToScale"}]}],
               "behaviours": ["CITADEL_ABILITY_BEHAVIOR_NO_TARGET"], "description": {"desc": "Does it."},
               "tooltip_details": {"info_sections": [{"loc_string": f'{language} <span class="highlight">text</span>', "basic_properties": ["Extra"], "properties_block": [
                   {"loc_string": "On Hit:", "properties": [{"important_property": "StatusEffectStun", "status_effect_name": f"{language} stun", "status_effect_value": "Extra", "show_property_value": True},
                                                            {"important_property": "AbilityCooldown"}]}, {}]}]}}
    abilities = [{**ability, "id": 10 + n, "class_name": f"ability_{n}", "name": f"{language} {n}"} for n in range(1, 5)]
    gun = {"id": 20, "class_name": "gun", "name": "Gun", "type": "weapon", "weapon_info": {"bullet_damage": 5, "bullet_radius": 3, "can_zoom": True, "zoom_fov": 35, "damage_falloff_start_range": 1000,
                                                                                     "spins_up": True, "max_spin_cycle_time": 0.084, "spin_increase_rate": 0.5, "spin_decay_rate": 0.25}}
    items = [upgrade(name=f"{language} item"), upgrade(id=2, shopable=False), upgrade(id=3, disabled=True), gun, *abilities]
    hero = {
        "id": 1, "class_name": "hero_sample", "name": f"{language} hero", "starting_stats": {"max_health": {"value": 700}},
        "items": {"weapon_primary": "gun", **{f"signature{n}": f"ability_{n}" for n in range(1, 5)}},
        "standard_level_up_upgrades": {"MODIFIER_VALUE_TECH_POWER": 1.1}, "images": {"icon_hero_card_webp": PICTURE, "name_image": PICTURE}, "tags": [f"{language} tag"],
        "models": {"hero_select": ASSETS + "models/x.glb"},
        "level_info": {"1": {"required_gold": 0}, "2": {"required_gold": 400, "use_standard_upgrade": True, "bonus_currencies": ["EAbilityPoints"]}},
        "cost_bonuses": {slot: [{"gold_threshold": 800, "bonus": 7}] for slot in ("weapon", "vitality", "spirit")},
    }
    broken = {**hero, "id": 2, "name": "No kit", "items": {"weapon_primary": "gun"}}
    return items, [hero, broken]


class TrainerDataTest(unittest.TestCase):
    def setUp(self):
        english, turkish = catalog("English"), catalog("Turkish")
        with contextlib.redirect_stdout(io.StringIO()):  # it warns about the hero without abilities
            self.data = assemble(7000, (english[0], turkish[0]), (english[1], turkish[1]))

    def test_values_and_texts(self):
        self.assertEqual([number(v) for v in ("13m", "-20", 0.5, "1.5s", "fast", None, True)], [13, -20, 0.5, 1.5, None, None, None])
        self.assertEqual(text("<b>Up</b> to&nbsp;5 .<br>Then"), "Up to 5. Then")
        self.assertEqual(marks('A <span class="highlight"><svg>x</svg>Slow</span><br><span class="diminish">Not on bosses .</span>'), ["Slow", "~Not on bosses."])

    def test_items(self):
        self.assertEqual([i["cls"] for i in self.data["items"]], ["upgrade_sample"])  # what cannot be bought stays out
        item = self.data["items"][0]
        self.assertEqual(item["name"], ["English item", "Turkish item"])
        self.assertEqual(item["img"], "images/x.webp")
        self.assertEqual(set(item["props"]), {"BonusFireRate", "Damage"})
        self.assertEqual(item["props"]["BonusFireRate"] | {"l": 0}, {"v": 9, "t": "FIRE_RATE", "l": 0, "i": 1})
        self.assertEqual(item["props"]["Damage"]["s"], [0.5, "sp", []])
        self.assertEqual(item["props"]["Damage"]["c"], 1)
        self.assertEqual(item["text"][1], ["passive", "Deals 12 damage.", "Deals 12 damage.", ["Damage"]])
        self.assertEqual(item["text"][2], ["active", "", "", ["Damage"], [["Stun", "Stun"], "Damage"], [[], []]])

    def test_heroes(self):
        self.assertEqual([h["name"][0] for h in self.data["heroes"]], ["English hero"])  # one without abilities stays out
        hero = self.data["heroes"][0]
        self.assertEqual((hero["gun"]["damage"], hero["gun"]["falloff"][0], hero["model"]), (5, 25.4, "models/x.glb"))
        self.assertEqual(hero["gun"]["spin"], [0.084, 0.5, 0.25])
        self.assertEqual((hero["gun"]["radius"], hero["gun"]["zoom"]), (0.08, 35))
        self.assertEqual((hero["tags"], hero["logo"]), ([["English tag", "Turkish tag"]], hero["card"]))
        self.assertEqual(hero["perBoon"], {"TECH_POWER": 1.1})
        self.assertEqual(self.data["levels"], [[0, 0, 0], [400, 1, 1]])
        ability = self.data["abilities"]["ability_1"]
        self.assertEqual(ability["up"], [[["Extra", 5], ["Extra", 0.2, "scale"]]])
        self.assertEqual(ability["props"]["Extra"]["v"], 0)  # kept: an upgrade changes it
        self.assertEqual(ability["text"], [["English text", "Turkish text", [["text"], ["text"]], [
            ["On Hit:", "On Hit:", [["English stun", "Turkish stun", "Extra"], "AbilityCooldown"]]], ["Extra"]]])
        self.assertEqual(card({"description": {"desc": "Just this."}}, {}, {}), [["Just this.", "Just this.", [[], []], [], []]])

    def test_write(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "data.json"
            write(path, self.data)
            self.assertEqual(json.loads(path.read_text(encoding="utf-8")), self.data)

    def test_history(self):
        def data(build, props, cost=800, cls="a"):
            return {"clientVersion": build, "labels": [["Old", "Eski", "", ""], ["Cooldown", "Dolum", "", "s"]], "items": [{"cls": cls, "cost": cost, "props": props}]}
        was = {"Cooldown": {"v": 30, "l": 1, "i": 1}, "Gone": {"v": 2, "l": 0}, "Pitch": {"v": 1}, "Same": {"v": 4, "l": 0}}
        now = {"Cooldown": {"v": 40, "l": 1}, "New": {"v": 1, "l": 1}, "Pitch": {"v": 2}, "Same": {"v": 4, "l": 1, "i": 1}}
        old, new = data(1, was), data(2, now, cost=900)
        changed = {"a": {"cost": 800, "props": {"Cooldown": {"v": 30}, "Gone": {"v": 2, "l": ["Old", "Eski", "", ""]}, "New": None}}}
        self.assertEqual(differences(old, new), changed)  # not the pitch, nor the tooltip's changes around the same value
        self.assertEqual(differences(old, data(2, now, cls="b")), {})  # a new item has no past
        history = remember({"patches": [{"build": 1, "date": "", "items": {}}] * KEEP}, old, new, "2026-12-19")
        self.assertEqual((len(history["patches"]), history["patches"][0]), (KEEP, {"build": 2, "date": "2026-12-19", "items": changed}))
        empty = {"patches": []}
        self.assertEqual([remember(empty, new, old, ""), remember(empty, old, {**old, "clientVersion": 2}, "")], [empty, empty])
        with tempfile.TemporaryDirectory() as folder:
            for value in (history, empty):
                write_history(Path(folder) / "history.json", value)
                self.assertEqual(json.loads((Path(folder) / "history.json").read_text(encoding="utf-8")), value)

    def test_bundled_data_is_for_the_catalog_build_or_older(self):
        root = Path(__file__).resolve().parents[1]
        trainer = json.loads((root / "tools/dlmod/trainer/data.json").read_text(encoding="utf-8"))
        catalog_build = json.loads((root / "src/catalog.json").read_text(encoding="utf-8"))["clientVersion"]
        self.assertLessEqual(trainer["clientVersion"], catalog_build)


if __name__ == "__main__":
    unittest.main()
