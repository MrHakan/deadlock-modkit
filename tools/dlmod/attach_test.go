package main

import (
	"bytes"
	"strings"
	"testing"

	"github.com/MrHakan/deadlock-modkit/tools/dlmod/source2"
)

// modelWithAttachment is a hero model with bones and one attachment point of the game's layout.
func modelWithAttachment(t *testing.T, bones ...string) []byte {
	t.Helper()
	var names []*source2.Value
	for _, bone := range bones {
		names = append(names, source2.NewString(bone))
	}
	data, err := source2.WriteKV3(source2.NewObject().
		Set("m_modelInfo", source2.NewObject().Set("m_keyValueText", source2.NewString("{\n\tm_bCloth = true\n}\n"))).
		Set("m_modelSkeleton", source2.NewObject().Set("m_boneName", source2.NewArray(names...))), source2.FormatGeneric)
	if err != nil {
		t.Fatal(err)
	}
	three := func(make func() *source2.Value) *source2.Value {
		return source2.NewArray(make(), make(), make())
	}
	attachment := source2.NewObject().Set("key", source2.NewString("hat")).Set("value", source2.NewObject().
		Set("m_name", source2.NewString("hat")).
		Set("m_influenceNames", source2.NewArray(source2.NewString(bones[0]), source2.NewString(""), source2.NewString(""))).
		Set("m_vInfluenceRotations", three(func() *source2.Value {
			return source2.NewArray(source2.NewFloat32(0), source2.NewFloat32(0), source2.NewFloat32(0), source2.NewFloat32(1))
		})).
		Set("m_vInfluenceOffsets", three(func() *source2.Value {
			return source2.NewArray(source2.NewFloat32(0), source2.NewFloat32(0), source2.NewFloat32(0))
		})).
		Set("m_influenceWeights", three(func() *source2.Value { return source2.NewFloat32(1) })).
		Set("m_bInfluenceRootTransform", three(func() *source2.Value { return source2.NewBool(false) })).
		Set("m_nInfluences", source2.NewInt32(1)).
		Set("m_bIgnoreRotation", source2.NewBool(false)))
	mesh, err := source2.WriteKV3(source2.NewObject().Set("m_attachments", source2.NewArray(attachment)), source2.FormatGeneric)
	if err != nil {
		t.Fatal(err)
	}
	return (&source2.Resource{Blocks: []source2.Block{
		{Type: "RERL", Data: source2.WriteReferences(nil)}, {Type: "DATA", Data: data}, {Type: "MDAT", Data: mesh}}}).Encode()
}

func wrapperTemplate(t *testing.T) []byte {
	t.Helper()
	driver := func(attachment string, point int32) *source2.Value {
		d := source2.NewObject().Set("m_entityName", source2.NewString("self"))
		if attachment != "" {
			d.Set("m_iControlPoint", source2.NewInt32(point)).Set("m_attachmentName", source2.NewString(attachment))
		}
		return d
	}
	data, err := source2.WriteKV3(source2.NewObject().
		Set("m_controlPointConfigurations", source2.NewArray(source2.NewObject().
			Set("m_name", source2.NewString("preview")).Set("m_drivers", source2.NewArray(driver("", 0), driver("keys", 3))))).
		Set("m_PreEmissionOperators", source2.NewArray(source2.NewObject().
			Set("_class", source2.NewString("C_OP_SetSingleControlPointPosition")).
			Set("m_nCP1", source2.NewInt32(3)).
			Set("m_vecCP1Pos", source2.NewObject().Set("m_vLiteralValue",
				source2.NewArray(source2.NewFloat32(4), source2.NewFloat32(5), source2.NewFloat32(6)))))).
		Set("m_Children", source2.NewArray(source2.NewObject().Set("m_ChildRef", source2.NewString("particles/abilities/doorman/doorman_keys.vpcf")))),
		source2.FormatGeneric)
	if err != nil {
		t.Fatal(err)
	}
	return (&source2.Resource{Blocks: []source2.Block{{Type: "RERL", Data: source2.WriteReferences(nil)}, {Type: "DATA", Data: data}}}).Encode()
}

func TestAttachedEffectsFollowTheSkinTheGameUses(t *testing.T) {
	game := newFakeGame(t)
	const model = "models/heroes_staging/haze/haze.vmdl_c"
	game.setGameFiles("6864", map[string][]byte{
		model:                         modelWithAttachment(t, "root", "spine", "head"),
		source2.EffectTemplate + "_c": wrapperTemplate(t),
		"particles/abilities/haze/haze_smoke.vpcf_c": []byte("smoke"),
		"particles/abilities/haze/haze_fire.vpcf_c":  []byte("fire"),
	})
	store, _ := openStore(game.Game)
	skin := game.write("downloads/skin.vpk", source2.WriteVPK(map[string][]byte{
		model:                  modelWithAttachment(t, "root", "skin_head"),
		"materials/hat.vmat_c": []byte("hat"),
	}))
	if err := store.install(quietUI(""), skin, "Haze skin"); err != nil {
		t.Fatal(err)
	}
	var log bytes.Buffer
	ui := quietUI("")
	ui.out = &log
	if err := attachCommand(ui, store, []string{"haze", "particles/abilities/haze/haze_smoke.vpcf", "spine"}); err == nil ||
		!strings.Contains(err.Error(), "skin_head") {
		t.Fatalf("bones come from the skin's model, which has no spine: %v", err)
	}
	if err := attachCommand(ui, store, []string{"haze", "haze_smoke", "skin", "0,0,5"}); err != nil {
		t.Fatal(err)
	}
	if err := attachCommand(ui, store, []string{"haze", "haze_fire"}); err != nil {
		t.Fatal(err)
	}
	entries, _ := store.entries()
	var ours, theirs *Entry
	for _, entry := range entries {
		switch entry.Name() {
		case "Attached effects: Haze":
			ours = entry
		case "Haze skin":
			theirs = entry
		}
	}
	if ours == nil || theirs == nil || ours.Slot >= theirs.Slot {
		t.Fatalf("the attached effects must load before the skin: %v %v\n%s", ours, theirs, log.String())
	}
	files, err := readModFiles(ours, nil)
	if err != nil {
		t.Fatal(err)
	}
	if len(files) != 3 || files["particles/dlmod/haze/attached_1.vpcf_c"] == nil || files["particles/dlmod/haze/attached_2.vpcf_c"] == nil {
		t.Fatalf("files: %v", keys(files))
	}
	effects, err := source2.ModelEffects(files[model])
	if err != nil || strings.Join(effects, " ") != "particles/dlmod/haze/attached_1.vpcf particles/dlmod/haze/attached_2.vpcf" {
		t.Fatalf("listed effects %v %v", effects, err)
	}
	bones, _ := source2.ModelBones(files[model])
	if strings.Join(bones, " ") != "root skin_head" {
		t.Fatalf("made from the skin's model: %v", bones)
	}
	if !strings.Contains(log.String(), "1. particles/abilities/haze/haze_smoke.vpcf on skin_head (offset 0,0,5)") ||
		!strings.Contains(log.String(), "2. particles/abilities/haze/haze_fire.vpcf at the feet") {
		t.Fatalf("log: %s", log.String())
	}
	// A second build replaces the first, and taking all off removes the mod.
	if err := attachCommand(ui, store, []string{"haze", "remove", "1"}); err != nil {
		t.Fatal(err)
	}
	all, _ := store.loadAttached()
	if len(all["haze"]) != 1 || all["haze"][0].Effect != "particles/abilities/haze/haze_fire.vpcf" {
		t.Fatalf("kept %v", all)
	}
	if err := attachCommand(ui, store, []string{"haze", "remove", "all"}); err != nil {
		t.Fatal(err)
	}
	entries, _ = store.entries()
	for _, entry := range entries {
		if strings.HasPrefix(entry.Name(), "Attached effects") {
			t.Fatalf("still installed: %s", entry.Name())
		}
	}
	log.Reset()
	if err := attachCommand(ui, store, []string{"find", "haze"}); err != nil || !strings.Contains(log.String(), "haze_fire.vpcf") {
		t.Fatalf("find: %v %s", err, log.String())
	}
}

func keys(m map[string][]byte) []string {
	var out []string
	for k := range m {
		out = append(out, k)
	}
	return out
}
