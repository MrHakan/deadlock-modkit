package main

import (
	"bytes"
	"strings"
	"testing"

	"github.com/MrHakan/deadlock-modkit/tools/dlmod/source2"
)

func TestMergeKeepsTheWinningCopiesAndSplitRestores(t *testing.T) {
	game := newFakeGame(t)
	store, _ := openStore(game.Game)
	install := func(name string, files map[string][]byte) {
		file := game.write("downloads/"+name+".vpk", source2.WriteVPK(files))
		if err := store.install(quietUI(""), file, name); err != nil {
			t.Fatal(err)
		}
	}
	install("filler", map[string][]byte{"sounds/other.vsnd_c": []byte("x")})
	install("haze model", map[string][]byte{
		"models/heroes_staging/haze/haze.vmdl_c": []byte("model"),
		"materials/haze_body.vtex_c":             []byte("model's body"),
	})
	install("haze voice", map[string][]byte{
		"sounds/vo/haze/hello.vsnd_c": []byte("hello"),
		"materials/haze_body.vtex_c":  []byte("voice mod's body"),
	})
	// Free the first slot: the merged mod takes the place of the earliest mod it was made from.
	entries, _ := store.entries()
	store.remove(entries[0])

	var log bytes.Buffer
	ui := quietUI("")
	ui.out = &log
	if err := mergeCommand(ui, store, []string{"haze voice", "haze model"}, "Haze"); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(log.String(), "materials/haze_body.vtex_c is in more than one of these mods; the merged mod keeps the copy from 'haze model'") {
		t.Fatalf("shared files are named: %s", log.String())
	}
	store, _ = openStore(game.Game)
	entries, _ = store.entries()
	var on []string
	for _, entry := range entries {
		if entry.Enabled() {
			on = append(on, entry.Name())
		}
	}
	if strings.Join(on, ",") != "Haze" || entries[0].Slot != 2 || len(entries[0].Mod.MergedFrom) != 2 {
		t.Fatalf("after merging: %v pak%02d %+v", on, entries[0].Slot, entries[0].Mod)
	}
	merged := game.installed(t, "Haze")
	for name, want := range map[string]string{
		"models/heroes_staging/haze/haze.vmdl_c": "model",
		"materials/haze_body.vtex_c":             "model's body",
		"sounds/vo/haze/hello.vsnd_c":            "hello",
	} {
		if data, err := merged.Read(name); err != nil || string(data) != want {
			t.Fatalf("%s: %q %v", name, data, err)
		}
	}
	if len(merged.Files) != 3 {
		t.Fatalf("merged files %d", len(merged.Files))
	}

	log.Reset()
	if err := splitCommand(ui, store, []string{"Haze"}); err != nil {
		t.Fatal(err)
	}
	store, _ = openStore(game.Game)
	entries, _ = store.entries()
	on = on[:0]
	for _, entry := range entries {
		if entry.Enabled() {
			on = append(on, entry.Name()+"@"+string(rune('0'+entry.Slot)))
		}
	}
	if strings.Join(on, ",") != "haze model@2,haze voice@3" {
		t.Fatalf("after splitting: %v (%s)", on, log.String())
	}
	if err := splitCommand(ui, store, []string{"haze model"}); err == nil {
		t.Fatal("only merged mods split")
	}
	if err := mergeCommand(ui, store, []string{"haze model"}, ""); err == nil {
		t.Fatal("one mod is not a merge")
	}
}
