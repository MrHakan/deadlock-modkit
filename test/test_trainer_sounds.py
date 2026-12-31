import contextlib
import io
from pathlib import Path
import sys
import unittest
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import update_trainer_sounds as sounds  # noqa: E402

SCRIPT = """<!-- kv3 encoding:text -->
{
	// a gun
	Sample.Wpn.Fire = { base = "Base.Weapon" volume = 3.5 vsnd_files = [ "sounds/weapons/Sample_01.vsnd", "sounds/gone.vsnd", ] }
	Sample.Silent = { vsnd_files = "sounds/common/null.vsnd" }
	Sample.Melee = { base = [ "Hero.Default.Melee" ] volume = -40.0 }
	Hero.Default.Melee = { track_1.track_vsnd_files = "sounds/melee.vsnd" base = "Sample.Melee" }
	Player.Shared = { vsnd_files = "sounds/shared.vsnd" }
	Sample.A1.Cast = { vsnd_files = "sounds/cast.vsnd" }
	Sample.A1.Hit = { vsnd_files = "sounds/hit.vsnd" }
	Other.Hit = { vsnd_files = "sounds/other.vsnd" }
}
"""
FILES = {"sounds/weapons/sample_01.vsnd", "sounds/melee.vsnd", "sounds/shared.vsnd", "sounds/cast.vsnd", "sounds/hit.vsnd", "sounds/other.vsnd"}


class TrainerSounds(unittest.TestCase):
    def setUp(self):
        self.events = sounds.Events([sounds.parse(SCRIPT)], lambda f: f.lower() in FILES)

    def test_text_values(self):
        value = sounds.parse('{ a = soundevent:"X.Y" b = [ 1, -2.5, true ] c = """\nlong "text"\n""" d = { "e f" = resource_name:"p" } }')
        self.assertEqual((value["a"], value["a"].kind), ("X.Y", "soundevent"))
        self.assertEqual(value["b"], [1, -2.5, True])
        self.assertEqual((value["c"], value["d"]["e f"].kind), ('long "text"', "resource_name"))

    def test_files_that_exist_with_their_volume(self):
        self.assertEqual(self.events.use("Sample.Wpn.Fire"), "Sample.Wpn.Fire")
        self.assertEqual(self.events.used["Sample.Wpn.Fire"], [3.5, ["weapons/sample_01"]])
        self.assertEqual(self.events.use("Sample.Silent"), "")
        # Its files come from the event it builds on, which here builds on it again.
        self.assertEqual(self.events.use("Sample.Melee"), "Sample.Melee")
        self.assertEqual(self.events.used["Sample.Melee"], [-20, ["melee"]])

    def test_an_abilitys_own_sounds(self):
        ability = sounds.parse("""{ m_strCastSound = soundevent:"Sample.A1.Cast" m_strAG2CastAction = "ability_one" m_Mod = { m_strHitSound = soundevent:"Other.Hit"
            m_strHitConfirmationSound = soundevent:"Player.Shared" m_strExplodeSound = soundevent:"Sample.A1.Hit" m_strLoopingSound = soundevent:"Other.Hit" } }""")
        refs = list(sounds.spoken(ability))
        self.assertEqual(sounds.choose(refs, sounds.CAST, self.events, "Sample"), "Sample.A1.Cast")
        self.assertEqual(sounds.choose(refs, sounds.HIT, self.events, "Sample"), "Sample.A1.Hit")
        self.assertEqual(sounds.actions(ability), ["ability_one"])

    def test_another_build_changes_nothing(self):
        with mock.patch.object(sounds, "fetch", return_value="ClientVersion=7"), mock.patch.object(sounds, "write") as write, \
                mock.patch.object(sys, "argv", ["x", "6"]), contextlib.redirect_stderr(io.StringIO()) as said, self.assertRaises(SystemExit) as stop:
            sounds.main()
        self.assertEqual(stop.exception.code, 1)
        self.assertIn("has build 7, not 6", said.getvalue())
        write.assert_not_called()


if __name__ == "__main__":
    unittest.main()
