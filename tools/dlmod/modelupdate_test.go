package main

import (
	"bytes"
	"strings"
	"testing"

	"github.com/MrHakan/deadlock-modkit/tools/dlmod/source2"
)

// heroModel is a compiled hero model with settings text and a skeleton.
func heroModel(t *testing.T, text string, bones ...string) []byte {
	t.Helper()
	var names []*source2.Value
	for _, bone := range bones {
		names = append(names, source2.NewString(bone))
	}
	data, err := source2.WriteKV3(source2.NewObject().
		Set("m_modelInfo", source2.NewObject().Set("m_keyValueText", source2.NewString(text))).
		Set("m_modelSkeleton", source2.NewObject().Set("m_boneName", source2.NewArray(names...))), source2.FormatGeneric)
	if err != nil {
		t.Fatal(err)
	}
	return (&source2.Resource{Blocks: []source2.Block{{Type: "RERL", Data: source2.WriteReferences(nil)}, {Type: "DATA", Data: data}}}).Encode()
}

func TestUpgradeGivesOlderHeroModelsWhatTheGameAdded(t *testing.T) {
	game := newFakeGame(t)
	const path = "models/heroes_staging/haze/haze.vmdl_c"
	game.setGameFiles("6901", map[string][]byte{
		path: heroModel(t, "{\n\tCitadelCameraSettings_t = \n\t{\n\t\tm_flHeight = 80.0\n\t}\n"+
			"\tCitadelUnitStatusSettings_t = \n\t{\n\t\tm_vHealthBarOffset = [ 0.0, 0.0, 90.0 ]\n\t}\n}\n", "root"),
	})
	store, _ := openStore(game.Game)
	file := game.write("downloads/haze.vpk", source2.WriteVPK(map[string][]byte{
		path:                    heroModel(t, "{\n\tCitadelCameraSettings_t = \n\t{\n\t\tm_flHeight = 70.0\n\t}\n}\n", "root"),
		"materials/hat.vmat_c": []byte("hat"),
	}))
	if err := store.install(quietUI(""), file, "Haze skin"); err != nil {
		t.Fatal(err)
	}
	var log bytes.Buffer
	ui := quietUI("")
	ui.out = &log
	if err := checkCommand(ui, store); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(log.String(), "Update: pak01 'Haze skin' works and can be updated:") ||
		!strings.Contains(log.String(), "haze.vmdl_c (health bar position); dlmod upgrade adds it") {
		t.Fatalf("check: %s", log.String())
	}
	log.Reset()
	if err := upgradeCommand(ui, store, []string{"all"}); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(log.String(), "Brought 'Haze skin' up to date (haze.vmdl_c: health bar position).") {
		t.Fatalf("upgrade: %s", log.String())
	}
	store, _ = openStore(game.Game)
	entries, _ := store.entries()
	if len(entries) != 2 || entries[0].Name() != "Haze skin (updated model)" || entries[0].Slot != 1 ||
		entries[1].Name() != "Haze skin (before model update)" || entries[1].Enabled() {
		t.Fatalf("versions %q %q", entries[0].Name(), entries[1].Name())
	}
	data, err := game.installed(t, "Haze skin (updated model)").Read(path)
	if err != nil {
		t.Fatal(err)
	}
	resource, _ := source2.DecodeResource(data)
	root, _, _ := source2.ReadKV3(resource.Block("DATA"))
	if text := source2.ModelText(root); !strings.Contains(text, "m_flHeight = 70.0") || !strings.Contains(text, "m_vHealthBarOffset") {
		t.Fatalf("text %s", text)
	}
	log.Reset()
	if err := upgradeCommand(ui, store, []string{"all"}); err != nil || !strings.Contains(log.String(), "No hero model lacks") {
		t.Fatalf("again: %v %s", err, log.String())
	}
}
