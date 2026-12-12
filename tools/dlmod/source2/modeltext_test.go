package source2

import (
	"strings"
	"testing"
)

func testAttachment(name string, bones ...string) *Value {
	var names, rotations, offsets, weights, roots []*Value
	for i := 0; i < 3; i++ {
		bone := ""
		if i < len(bones) {
			bone = bones[i]
		}
		names = append(names, NewString(bone))
		rotations = append(rotations, NewArray(NewFloat32(0), NewFloat32(0), NewFloat32(0), NewFloat32(1)))
		offsets = append(offsets, NewArray(NewFloat32(1), NewFloat32(2), NewFloat32(3)))
		weights = append(weights, NewFloat32(1))
		roots = append(roots, NewBool(false))
	}
	return NewObject().Set("key", NewString(name)).Set("value", NewObject().
		Set("m_name", NewString(name)).
		Set("m_influenceNames", NewArray(names...)).
		Set("m_vInfluenceRotations", NewArray(rotations...)).
		Set("m_vInfluenceOffsets", NewArray(offsets...)).
		Set("m_influenceWeights", NewArray(weights...)).
		Set("m_bInfluenceRootTransform", NewArray(roots...)).
		Set("m_nInfluences", NewInt32(int32(len(bones)))).
		Set("m_bIgnoreRotation", NewBool(true)))
}

func testHeroModel(t *testing.T, text string, refs []string, bones []string, attachments ...*Value) []byte {
	t.Helper()
	var names []*Value
	for _, bone := range bones {
		names = append(names, NewString(bone))
	}
	data, err := WriteKV3(NewObject().
		Set("m_modelInfo", NewObject().Set("m_keyValueText", NewString(text))).
		Set("m_modelSkeleton", NewObject().Set("m_boneName", NewArray(names...))), FormatGeneric)
	if err != nil {
		t.Fatal(err)
	}
	mesh, err := WriteKV3(NewObject().Set("m_attachments", NewArray(attachments...)), FormatGeneric)
	if err != nil {
		t.Fatal(err)
	}
	var references []Reference
	for _, ref := range refs {
		references = append(references, Reference{ResourceID(ref), ref})
	}
	return (&Resource{Version: 0, Blocks: []Block{{"RERL", WriteReferences(references)}, {"DATA", data}, {"MDAT", mesh}}}).Encode()
}

const oldHeroText = "<!-- kv3 encoding:text:version{e21c7f3c-8a33-41c5-9977-a76d3a32aa0d} format:generic:version{7412167c-06e9-4698-aff2-e63eb59037e7} -->\n{\n" +
	"\tCitadelCameraSettings_t = \n\t{\n\t\tm_flHeight = 70.0\n\t}\n}\n"

const gameHeroText = "<!-- kv3 encoding:text:version{e21c7f3c-8a33-41c5-9977-a76d3a32aa0d} format:generic:version{7412167c-06e9-4698-aff2-e63eb59037e7} -->\n{\n" +
	"\tCitadelCameraSettings_t = \n\t{\n\t\tm_flHeight = 80.0\n\t}\n" +
	"\tCitadelUnitStatusSettings_t = \n\t{\n\t\tm_vHealthBarOffset = [ 0.0, 0.0, 90.0 ]\n\t\tm_name = \"say } and ] inside\"\n\t}\n" +
	"\tTaggedSoundSettings_t = \n\t[\n\t\t{\n\t\t\tsound = resource:\"soundevents/hero_haze.vsndevts\"\n\t\t},\n\t]\n" +
	"\tm_bCloth = true\n" +
	"}\n"

func TestRestoringModelSettingsAddsWhatTheGameAddedOnly(t *testing.T) {
	if got := TextBlock(gameHeroText, "CitadelUnitStatusSettings_t"); !strings.HasSuffix(got, "inside\"\n\t}") {
		t.Fatalf("blocks end at their own closing brace, not one inside a string: %q", got)
	}
	if got := TextBlock(gameHeroText, "m_bCloth"); got != "\tm_bCloth = true" {
		t.Fatalf("a plain value: %q", got)
	}
	bones := []string{"root", "spine", "head"}
	mod := testHeroModel(t, oldHeroText, []string{"materials/skin.vmat"}, bones[:2], testAttachment("weapon", "spine"))
	game := testHeroModel(t, gameHeroText, nil, bones,
		testAttachment("weapon", "spine"), testAttachment("chest_fx", "spine"), testAttachment("eyes", "head"))

	gaps, err := CompareModels(mod, game)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Join(gaps.Settings, ",") != "CitadelUnitStatusSettings_t,TaggedSoundSettings_t" ||
		strings.Join(gaps.Attachments, ",") != "chest_fx" || strings.Join(gaps.Skipped, ",") != "eyes" {
		t.Fatalf("gaps %+v", gaps)
	}
	updated, _, err := RestoreModelSettings(mod, game)
	if err != nil {
		t.Fatal(err)
	}
	m, err := openModel(updated)
	if err != nil {
		t.Fatal(err)
	}
	text := ModelText(m.data)
	if !strings.Contains(text, "m_flHeight = 70.0") || strings.Contains(text, "80.0") || strings.Contains(text, "m_bCloth") ||
		!strings.Contains(text, "m_vHealthBarOffset") || !strings.HasSuffix(text, "\t]\n}\n") {
		t.Fatalf("text:\n%s", text)
	}
	if _, ok := m.attachments()["chest_fx"]; !ok || len(m.attachments()) != 2 {
		t.Fatalf("attachments %v", m.attachments())
	}
	var refs []string
	for _, ref := range m.references() {
		refs = append(refs, ref.Name)
	}
	if strings.Join(refs, ",") != "materials/skin.vmat,soundevents/hero_haze.vsndevts" {
		t.Fatalf("references %v", refs)
	}
	if gaps, _ := CompareModels(updated, game); gaps.Any() {
		t.Fatalf("still lacks %+v", gaps)
	}
	if again, _, _ := RestoreModelSettings(updated, game); string(again) != string(updated) {
		t.Fatal("an up-to-date model is returned as it is")
	}
}

func TestAddingEffectsToAModel(t *testing.T) {
	text := oldHeroText
	model := testHeroModel(t, text, nil, []string{"root", "head"}, testAttachment("weapon", "root"))
	out, err := AddModelEffects(model, []EffectAttachment{{Name: "dlmod_fx_1", Bone: "head", Offset: [3]float64{0, 0, 5}}},
		[]string{"particles/dlmod/haze/added_1.vpcf"})
	if err != nil {
		t.Fatal(err)
	}
	listed, err := ModelEffects(out)
	if err != nil || strings.Join(listed, ",") != "particles/dlmod/haze/added_1.vpcf" {
		t.Fatalf("listed %v %v", listed, err)
	}
	// A second effect joins the list; listing the first again changes nothing.
	out, err = AddModelEffects(out, nil, []string{"particles/dlmod/haze/added_1.vpcf", "particles/dlmod/haze/added_2.vpcf"})
	if err != nil {
		t.Fatal(err)
	}
	listed, _ = ModelEffects(out)
	if strings.Join(listed, ",") != "particles/dlmod/haze/added_1.vpcf,particles/dlmod/haze/added_2.vpcf" {
		t.Fatalf("listed %v", listed)
	}
	m, _ := openModel(out)
	fx := m.attachments()["dlmod_fx_1"]
	value := fx.Get("value")
	if fx == nil || value.Get("m_influenceNames").Items[0].S != "head" || value.Get("m_influenceNames").Items[1].S != "" ||
		value.Get("m_vInfluenceOffsets").Items[0].Items[2].F != 5 || value.Get("m_vInfluenceOffsets").Items[1].Items[0].F != 0 ||
		value.Get("m_influenceWeights").Items[1].F != 0 || intOf(value.Get("m_nInfluences")) != 1 ||
		value.Get("m_nInfluences").Kind != Int32 || value.Get("m_bIgnoreRotation").B {
		t.Fatalf("attachment %+v", value)
	}
	if len(m.references()) != 2 {
		t.Fatalf("the listed effects are loaded with the model: %v", m.references())
	}
	if _, err := AddModelEffects(model, []EffectAttachment{{Name: "x", Bone: "tail"}}, nil); err == nil {
		t.Fatal("a bone the model lacks")
	}
}

func testWrapperTemplate(t *testing.T) []byte {
	t.Helper()
	driver := func(attachment string, point int32) *Value {
		d := NewObject().Set("m_entityName", NewString("self"))
		if attachment != "" {
			d.Set("m_iControlPoint", NewInt32(point)).Set("m_attachmentName", NewString(attachment))
		}
		return d
	}
	root := NewObject().
		Set("m_controlPointConfigurations", NewArray(
			NewObject().Set("m_name", NewString("other")).Set("m_drivers", NewArray()),
			NewObject().Set("m_name", NewString("preview")).Set("m_drivers", NewArray(driver("", 0), driver("keys", 3))))).
		Set("m_PreEmissionOperators", NewArray(NewObject().
			Set("_class", NewString("C_OP_SetSingleControlPointPosition")).
			Set("m_nCP1", NewInt32(3)).
			Set("m_vecCP1Pos", NewObject().Set("m_vLiteralValue", NewArray(NewFloat32(4), NewFloat32(5), NewFloat32(6)))))).
		Set("m_Children", NewArray(NewObject().Set("m_ChildRef", NewString("particles/abilities/doorman/doorman_keys.vpcf"))))
	data, err := WriteKV3(root, FormatGeneric)
	if err != nil {
		t.Fatal(err)
	}
	refs := WriteReferences([]Reference{{ResourceID("particles/abilities/doorman/doorman_keys.vpcf"), "particles/abilities/doorman/doorman_keys.vpcf"}})
	return (&Resource{Blocks: []Block{{"RERL", refs}, {"DATA", data}}}).Encode()
}

func TestEffectWrapperPlaysTheChildAtTheAttachment(t *testing.T) {
	template := testWrapperTemplate(t)
	out, err := EffectWrapper(template, "particles/abilities/haze/haze_smoke.vpcf", "dlmod_fx_1")
	if err != nil {
		t.Fatal(err)
	}
	r, _ := DecodeResource(out)
	root, _, _ := ReadKV3(r.Block("DATA"))
	configs := root.Get("m_controlPointConfigurations").Items
	if len(configs) != 1 || configs[0].Get("m_name").S != "preview" {
		t.Fatalf("configurations %v", configs)
	}
	drivers := configs[0].Get("m_drivers").Items
	if len(drivers) != 2 || drivers[0].Get("m_iControlPoint") != nil || drivers[0].Get("m_attachmentName").S != "dlmod_fx_1" ||
		intOf(drivers[1].Get("m_iControlPoint")) != 1 || drivers[1].Get("m_attachmentName").S != "dlmod_fx_1" {
		t.Fatalf("drivers %+v", drivers)
	}
	operation := root.Get("m_PreEmissionOperators").Items[0]
	if intOf(operation.Get("m_nCP1")) != 0 || operation.Get("m_vecCP1Pos").Get("m_vLiteralValue").Items[2].F != 0 {
		t.Fatalf("operator %+v", operation)
	}
	if root.Get("m_Children").Items[0].Get("m_ChildRef").S != "particles/abilities/haze/haze_smoke.vpcf" {
		t.Fatal("child")
	}
	refs, _ := ReadReferences(r.Block("RERL"))
	if len(refs) != 1 || refs[0].Name != "particles/abilities/haze/haze_smoke.vpcf" {
		t.Fatalf("refs %v", refs)
	}
	// At the hero's feet: the origin driver alone, no operator.
	out, err = EffectWrapper(template, "particles/x.vpcf", "")
	if err != nil {
		t.Fatal(err)
	}
	r, _ = DecodeResource(out)
	root, _, _ = ReadKV3(r.Block("DATA"))
	if drivers := root.Get("m_controlPointConfigurations").Items[0].Get("m_drivers").Items; len(drivers) != 1 ||
		drivers[0].Get("m_attachmentName") != nil || len(root.Get("m_PreEmissionOperators").Items) != 0 {
		t.Fatal("feet")
	}
}
