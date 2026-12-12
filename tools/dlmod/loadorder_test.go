package main

import (
	"bytes"
	"reflect"
	"strings"
	"testing"
)

func TestMovingModsChangesWhichCopyWins(t *testing.T) {
	game := newFakeGame(t)
	// A mod added by hand in pak01, two dlmod mods after it; all three change hud.vxml_c.
	game.write("game/citadel/addons/pak01_dir.vpk", buildVPK(2, "panorama/layout/hud.vxml_c"))
	store, _ := openStore(game.Game)
	for _, name := range []string{"blue", "red"} {
		file := game.write("downloads/"+name+".vpk", buildVPK(2, "panorama/layout/hud.vxml_c", "panorama/"+name+".vtex_c"))
		if err := store.install(quietUI(""), file, name); err != nil {
			t.Fatal(err)
		}
	}
	entries, _ := store.entries()
	all := conflicts(entries)
	if len(all) != 3 || all[0].winner().Slot != 1 || all[2].winner().Name() != "blue" {
		t.Fatalf("conflicts %+v", all)
	}

	// red goes first: it swaps with the hand-made mod in pak01.
	var log bytes.Buffer
	ui := quietUI("")
	ui.out = &log
	if err := moveCommand(ui, store, []string{"red", "first"}); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(log.String(), "'red' now loads as pak01; 'pak03 (added outside dlmod)' moved to pak03.") {
		t.Fatalf("message: %s", log.String())
	}
	store, _ = openStore(game.Game)
	entries, _ = store.entries()
	var order []string
	for _, entry := range entries {
		order = append(order, entry.Name())
	}
	if want := []string{"red", "blue", "pak03 (added outside dlmod)"}; !reflect.DeepEqual(order, want) {
		t.Fatalf("order %q", order)
	}
	if got := game.addons(); !reflect.DeepEqual(got, []string{"pak01_dir.vpk", "pak02_dir.vpk", "pak03_dir.vpk"}) {
		t.Fatalf("addons %v", got)
	}
	if paths := entries[0].Paths; len(paths) != 2 {
		t.Fatalf("red's files were not moved with it: %v", paths)
	}

	// blue one place later swaps with the hand-made mod; a free slot just renames.
	if err := moveCommand(quietUI(""), store, []string{"blue", "later"}); err != nil {
		t.Fatal(err)
	}
	if err := moveCommand(quietUI(""), store, []string{"red", "7"}); err != nil {
		t.Fatal(err)
	}
	store, _ = openStore(game.Game)
	entries, _ = store.entries()
	order = order[:0]
	for _, entry := range entries {
		order = append(order, entry.Name()+"@"+string(rune('0'+entry.Slot)))
	}
	if want := []string{"pak02 (added outside dlmod)@2", "blue@3", "red@7"}; !reflect.DeepEqual(order, want) {
		t.Fatalf("order %q", order)
	}
	if err := moveCommand(quietUI(""), store, []string{"red", "later"}); err == nil {
		t.Fatal("the last mod cannot load later")
	}
	if err := moveCommand(quietUI(""), store, []string{"red", "100"}); err == nil {
		t.Fatal("slot 100 does not exist")
	}
	// A switched-off mod keeps its place until it is switched on.
	entries, _ = store.entries()
	red, _ := resolve(entries, "red")
	if err := store.disable(red); err != nil {
		t.Fatal(err)
	}
	store, _ = openStore(game.Game)
	entries, _ = store.entries()
	red, err := resolve(entries, "red")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := store.moveMod(red, 1); err == nil {
		t.Fatal("moving a switched-off mod")
	}
}
