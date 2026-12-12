package main

import (
	"bytes"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/MrHakan/deadlock-modkit/tools/dlmod/source2"
)

const testHat = `v -0.1 0 -0.1
v 0.1 0 -0.1
v 0.1 0 0.1
v -0.1 0 0.1
v 0 0.2 0
usemtl felt
f 1 2 5
f 2 3 5
f 3 4 5
f 4 1 5
`

// Accessories and attached effects build into one mod from the model in use; taking them all
// off removes it, and the mod from before accessories is replaced.
func TestAccessories(t *testing.T) {
	game := newFakeGame(t)
	const model = "models/heroes_staging/haze/haze.vmdl_c"
	hero := source2.SampleHero()
	game.setGameFiles("6864", map[string][]byte{
		model:                         hero,
		source2.EffectTemplate + "_c": wrapperTemplate(t),
		"particles/abilities/haze/haze_smoke.vpcf_c": []byte("smoke"),
	})
	store, _ := openStore(game.Game)
	old := game.write("downloads/old.vpk", source2.WriteVPK(map[string][]byte{"particles/dlmod/haze/attached_1.vpcf_c": []byte("old")}))
	if err := store.install(quietUI(""), old, "Attached effects: Haze"); err != nil {
		t.Fatal(err)
	}
	hat := filepath.Join(t.TempDir(), "Top Hat.obj")
	if err := os.WriteFile(hat, []byte(testHat), 0o644); err != nil {
		t.Fatal(err)
	}
	var log bytes.Buffer
	ui := quietUI("")
	ui.out = &log
	if err := accessoryCommand(ui, store, []string{"haze", hat, "tail"}, options{}); err == nil || !strings.Contains(err.Error(), "head") {
		t.Fatalf("an unknown bone lists the model's: %v", err)
	}
	if err := accessoryCommand(ui, store, []string{"haze", "notes.txt"}, options{}); err == nil || !strings.Contains(err.Error(), "not a model file") {
		t.Fatalf("err = %v", err)
	}
	if err := accessoryCommand(ui, store, []string{"haze", hat, "head", "0,0,2"}, options{scale: 1.5}); err != nil {
		t.Fatal(err)
	}
	if err := accessoryCommand(ui, store, []string{"haze", hat}, options{}); err != nil {
		t.Fatal(err)
	}
	if err := attachCommand(ui, store, []string{"haze", "haze_smoke"}); err != nil {
		t.Fatal(err)
	}
	installed := func() map[string][]byte {
		t.Helper()
		entries, _ := store.entries()
		var found map[string][]byte
		for _, entry := range entries {
			if strings.HasPrefix(entry.Name(), "Attached") {
				if found != nil || entry.Name() != "Attached: Haze" {
					t.Fatalf("installed: %s", entry.Name())
				}
				files, err := readModFiles(entry, nil)
				if err != nil {
					t.Fatal(err)
				}
				found = files
			}
		}
		return found
	}
	files := installed()
	if files == nil {
		t.Fatalf("no mod; log:\n%s", log.String())
	}
	for _, name := range []string{"models/dlmod/haze/accessories/top_hat_felt.vmat_c", "models/dlmod/haze/accessories/top_hat_2_felt.vmat_c", "particles/dlmod/haze/attached_1.vpcf_c"} {
		if files[name] == nil {
			t.Fatalf("no %s among %v", name, keys(files))
		}
	}
	if effects, err := source2.ModelEffects(files[model]); err != nil || len(effects) != 1 {
		t.Fatalf("effects %v %v", effects, err)
	}
	vertices := func(raw []byte) int {
		m, err := source2.LoadModel(raw)
		if err != nil {
			t.Fatal(err)
		}
		n := 0
		for _, mesh := range m.Meshes {
			n += mesh.VertexBuffers[0].Count
		}
		return n
	}
	if got, want := vertices(files[model]), vertices(hero)+10; got != want {
		t.Fatalf("%d vertices, want %d", got, want)
	}
	if !strings.Contains(log.String(), "Accessory 1. Top Hat (on head, moved 0,0,2, scale 1.5)") || !strings.Contains(log.String(), "Accessory 2. Top Hat 2 (following the body)") {
		t.Fatalf("log: %s", log.String())
	}
	worn, _ := store.loadAccessories()
	if len(worn["haze"]) != 2 || worn["haze"][0].File != "Top_Hat.obj" {
		t.Fatalf("worn: %+v", worn)
	}
	// Taking the accessories off keeps the effect; taking that off too removes the mod.
	if err := accessoryCommand(ui, store, []string{"haze", "remove", "all"}, options{}); err != nil {
		t.Fatal(err)
	}
	files = installed()
	if files == nil || files["models/dlmod/haze/accessories/top_hat_felt.vmat_c"] != nil || vertices(files[model]) != vertices(hero) {
		t.Fatalf("after removing the accessories: %v", keys(files))
	}
	if _, err := os.Stat(filepath.Join(store.accessoryFolder("haze"), "Top_Hat.obj")); !os.IsNotExist(err) {
		t.Fatalf("the copy stays: %v", err)
	}
	if err := attachCommand(ui, store, []string{"haze", "remove", "all"}); err != nil {
		t.Fatal(err)
	}
	if files := installed(); files != nil {
		t.Fatalf("still installed: %v", keys(files))
	}
}
