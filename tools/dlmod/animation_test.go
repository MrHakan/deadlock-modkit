package main

import (
	"bytes"
	"math"
	"strings"
	"testing"

	"github.com/MrHakan/deadlock-modkit/tools/dlmod/source2"
)

// Changed clips build into one mod per hero, each from the clip the game uses: another mod's
// copy when one replaces it, with the animations mod moved before it.
func TestAnimations(t *testing.T) {
	game := newFakeGame(t)
	const folder = "models/sample/clips/"
	game.setGameFiles("6864", map[string][]byte{
		"models/heroes_staging/haze/haze.vmdl_c": source2.SampleHero(),
		"models/sample/sample.vnmskel_c":         source2.SampleSkeleton(),
		folder + "idle.vnmclip_c":                source2.SampleClip(false),
		folder + "melee_hit.vnmclip_c":           source2.SampleClip(false),
		folder + "flinch_head.vnmclip_c":         source2.SampleClip(true),
	})
	store, _ := openStore(game.Game)
	// Another mod's slower idle, which the changes should start from.
	slower, err := source2.EditClip(source2.SampleClip(false), nil, source2.ClipEdit{Speed: 0.5})
	if err != nil {
		t.Fatal(err)
	}
	redux := game.write("downloads/redux.vpk", source2.WriteVPK(map[string][]byte{folder + "idle.vnmclip_c": slower}))
	if err := store.install(quietUI(""), redux, "Idle Redux"); err != nil {
		t.Fatal(err)
	}
	var log bytes.Buffer
	ui := quietUI("")
	ui.out = &log
	run := func(args ...string) error { return animationCommand(ui, store, args) }

	if err := run("haze"); err != nil || !strings.Contains(log.String(), "melee_hit") {
		t.Fatalf("listing: %v\n%s", err, log.String())
	}
	if err := run("haze", "melee", "speed", "1.5x"); err != nil {
		t.Fatal(err)
	}
	if err := run("haze", "idle", "turn", "SPINE", "0,0,90"); err != nil {
		t.Fatal(err)
	}
	if err := run("haze", "idle", "turn", "spin", "0,0,90"); err == nil || !strings.Contains(err.Error(), "spine") {
		t.Errorf("an unknown bone suggests the near ones: %v", err)
	}
	if err := run("haze", "flinch", "turn", "spine", "10,0,0"); err == nil || !strings.Contains(err.Error(), "added over") {
		t.Errorf("an additive clip's bones turned: %v", err)
	}
	if err := run("haze", "idle", "speed", "50"); err == nil {
		t.Error("a speed of 50 was taken")
	}
	mod := game.installed(t, animationModName("haze"))
	clipOf := func(index *source2.VPKIndex, name string) *source2.Clip {
		raw, err := index.Read(folder + name + ".vnmclip_c")
		if err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		clip, err := source2.LoadClip(raw)
		if err != nil {
			t.Fatal(err)
		}
		return clip
	}
	if d := clipOf(mod, "melee_hit").Duration; math.Abs(d-1/1.5) > 1e-6 {
		t.Errorf("melee_hit lasts %v s, want %v", d, 1/1.5)
	}
	idle := clipOf(mod, "idle")
	if math.Abs(idle.Duration-2) > 1e-6 {
		t.Errorf("idle lasts %v s; it was not made from Idle Redux's, which lasts 2", idle.Duration)
	}
	skeleton, _ := source2.LoadAnimSkeleton(source2.SampleSkeleton())
	pose, _ := idle.Frame(0)
	if hand := skeleton.ModelSpace(pose)[3]; math.Abs(hand[3]-45) > 0.1 || math.Abs(hand[7]) > 0.1 {
		t.Errorf("the hand is at %v,%v, not turned a quarter about the spine to 45,0", hand[3], hand[7])
	}
	entries, _ := store.entries()
	slot := map[string]int{}
	for _, e := range entries {
		slot[e.Name()] = e.Slot
	}
	if slot[animationModName("haze")] >= slot["Idle Redux"] {
		t.Errorf("the animations mod is in slot %d, after Idle Redux in %d", slot[animationModName("haze")], slot["Idle Redux"])
	}

	// Turning back to nothing leaves only the melee change.
	if err := run("haze", "idle", "turn", "spine", "0,0,0"); err != nil {
		t.Fatal(err)
	}
	mod = game.installed(t, animationModName("haze"))
	if _, err := mod.Read(folder + "idle.vnmclip_c"); err == nil {
		t.Error("idle is still in the mod after its only change was undone")
	}
	all, _ := store.loadAnimations()
	if len(all["haze"]) != 1 || all["haze"]["melee_hit"].Speed != 1.5 {
		t.Errorf("kept changes: %v", all)
	}
	log.Reset()
	if err := run("haze"); err != nil || !strings.Contains(log.String(), "melee_hit: speed 1.5") {
		t.Errorf("listing the changes: %v\n%s", err, log.String())
	}
	if err := run("haze", "reset"); err != nil {
		t.Fatal(err)
	}
	for _, e := range mustEntries(t, store) {
		if e.Name() == animationModName("haze") {
			t.Error("the animations mod is still installed after reset")
		}
	}
	if all, _ := store.loadAnimations(); len(all) != 0 {
		t.Errorf("changes left after reset: %v", all)
	}
}

func mustEntries(t *testing.T, store *Store) []*Entry {
	t.Helper()
	entries, err := store.entries()
	if err != nil {
		t.Fatal(err)
	}
	return entries
}
