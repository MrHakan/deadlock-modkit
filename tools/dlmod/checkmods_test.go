package main

import (
	"bytes"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/MrHakan/deadlock-modkit/tools/dlmod/source2"
)

// testModel is a compiled model with a skeleton of the named bones that loads refs.
func testModel(t *testing.T, refs []string, bones ...string) []byte {
	t.Helper()
	names := make([]*source2.Value, len(bones))
	for i, bone := range bones {
		names[i] = source2.NewString(bone)
	}
	data, err := source2.WriteKV3(source2.NewObject().Set("m_modelSkeleton",
		source2.NewObject().Set("m_boneName", source2.NewArray(names...))), [16]byte{})
	if err != nil {
		t.Fatal(err)
	}
	var references []source2.Reference
	for _, ref := range refs {
		references = append(references, source2.Reference{ID: source2.ResourceID(ref), Name: ref})
	}
	resource := &source2.Resource{Blocks: []source2.Block{{Type: "RERL", Data: source2.WriteReferences(references)},
		{Type: "DATA", Data: data}}}
	return resource.Encode()
}

func (g fakeGame) setGameFiles(build string, files map[string][]byte) {
	g.write("game/citadel/pak01_dir.vpk", source2.WriteVPK(files))
	// A new modification time, as a real update gives, even within one clock tick.
	later := time.Now().Add(time.Duration(len(build)) * time.Hour)
	os.Chtimes(filepath.Join(g.Citadel(), "pak01_dir.vpk"), later, later)
	g.write("game/citadel/steam.inf", []byte("ClientVersion="+build+"\n"))
}

func TestCheckFindsOldFilesAndRepairLeavesThemOut(t *testing.T) {
	game := newFakeGame(t)
	gameModel := testModel(t, []string{"materials/haze.vmat"}, "root", "spine", "head")
	game.setGameFiles("6864", map[string][]byte{
		"panorama/layout/hud.vxml_c":             []byte("hud 1"),
		"materials/haze_color.vtex_c":            []byte("texture 1"),
		"materials/haze.vmat_c":                  []byte("material"),
		"models/heroes_staging/haze/haze.vmdl_c": gameModel,
	})
	store, _ := openStore(game.Game)
	modFile := game.write("downloads/haze.vpk", source2.WriteVPK(map[string][]byte{
		"panorama/layout/hud.vxml_c":  []byte("modded hud"),
		"materials/haze_color.vtex_c": []byte("modded texture"),
		"materials/extra.vtex_c":      []byte("new texture"),
		// The model loads a material the game has, one the mod adds and one nobody has.
		"models/heroes_staging/haze/haze.vmdl_c": testModel(t,
			[]string{"materials/haze.vmat", "materials/extra.vtex", "materials/ghost.vmat", "models/source.fbx"}, "root", "spine"),
	}))
	if err := store.install(quietUI(""), modFile, "Haze skin"); err != nil {
		t.Fatal(err)
	}
	entries, _ := store.entries()
	if _, ok := store.loadBaseline(entries[0].Mod); !ok {
		t.Fatal("installing notes the game's files")
	}
	results, err := store.checkMods(entries)
	if err != nil || len(results) != 1 || len(results[0].stale) != 0 || results[0].replaced != 3 {
		t.Fatalf("before the update: %+v %v", results, err)
	}
	if !strings.Contains(strings.Join(results[0].missing, ","), "materials/ghost.vmat_c") || len(results[0].missing) != 1 ||
		len(results[0].bones) != 1 || !strings.Contains(results[0].bones[0], "head") {
		t.Fatalf("contents: missing %v bones %v", results[0].missing, results[0].bones)
	}

	// The update changes the HUD and the texture.
	game.setGameFiles("6901", map[string][]byte{
		"panorama/layout/hud.vxml_c":             []byte("hud 2, longer"),
		"materials/haze_color.vtex_c":            []byte("texture 2, longer"),
		"materials/haze.vmat_c":                  []byte("material"),
		"materials/ghost.vmat_c":                 []byte("the update added it"),
		"models/heroes_staging/haze/haze.vmdl_c": gameModel,
	})
	var log bytes.Buffer
	ui := quietUI("")
	ui.out = &log
	if err := checkCommand(ui, store); err != nil {
		t.Fatal(err)
	}
	for _, want := range []string{"Warning: pak01 'Haze skin' needs its author:",
		"older copies of panorama/layout/hud.vxml_c, which the game changed since; old ones can stop it",
		"older copies of materials/haze_color.vtex_c, which the game changed since; they still load",
		"a model without bones the game's animations move: haze.vmdl_c (head)",
		"Checked 1 mod against build 6901: 1 needs its author.", "dlmod fix"} {
		if !strings.Contains(log.String(), want) {
			t.Fatalf("missing %q in\n%s", want, log.String())
		}
	}
	if strings.Contains(log.String(), "ghost") {
		t.Fatalf("the update added the missing material: %s", log.String())
	}

	log.Reset()
	if err := fixCommand(ui, store, []string{"all"}); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(log.String(), "Repaired 'Haze skin': left out panorama/layout/hud.vxml_c. The original is kept, switched off, as 'Haze skin (before repair)'.") {
		t.Fatalf("repair: %s", log.String())
	}
	store, _ = openStore(game.Game)
	entries, _ = store.entries()
	if len(entries) != 2 || entries[0].Name() != "Haze skin (repaired)" || entries[0].Slot != 1 || !entries[0].Enabled() ||
		len(entries[0].Paths) != 3 || entries[1].Enabled() {
		t.Fatalf("after repair: %+v %+v", entries[0], entries[1])
	}
	results, _ = store.checkMods(entries)
	if len(results) != 1 || len(results[0].drop) != 0 || len(results[0].stale) != 1 || results[0].verdict != healthAuthor {
		t.Fatalf("after repair the texture is still old and the bone still missing: %+v", results[0])
	}
	if err := fixCommand(quietUI(""), store, []string{"repaired"}); err == nil {
		t.Fatal("nothing left to repair")
	}
}

func TestCheckCannotTellForModsFromEarlierBuilds(t *testing.T) {
	game := newFakeGame(t)
	game.setGameFiles("6901", map[string][]byte{"panorama/layout/hud.vxml_c": []byte("hud")})
	store, _ := openStore(game.Game)
	file := game.write("downloads/hud.vpk", source2.WriteVPK(map[string][]byte{"panorama/layout/hud.vxml_c": []byte("old")}))
	if err := store.install(quietUI(""), file, "Old HUD"); err != nil {
		t.Fatal(err)
	}
	entries, _ := store.entries()
	// Installed on an earlier build by an older dlmod: no baseline.
	os.Remove(store.baselineFile(entries[0].Mod))
	entries[0].Mod.GameVersion = 6800
	store.save()
	results, err := store.checkMods(entries)
	if err != nil || !results[0].unknown || results[0].verdict != healthLook {
		t.Fatalf("%+v %v", results[0], err)
	}
	if reasons := strings.Join(results[0].reasons(), " "); !strings.Contains(reasons, "installed on build 6800") {
		t.Fatal(reasons)
	}
	if _, err := os.Stat(store.baselineFile(entries[0].Mod)); err == nil {
		t.Fatal("a baseline must not be guessed from a later build")
	}
}
