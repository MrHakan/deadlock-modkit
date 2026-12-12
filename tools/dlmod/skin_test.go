package main

import (
	"bytes"
	"encoding/json"
	"image"
	"image/color"
	"image/png"
	"math"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/MrHakan/deadlock-modkit/tools/dlmod/source2"
)

const (
	skinModel   = "models/heroes_staging/haze/haze.vmdl"
	skinBody    = "models/heroes_staging/haze/materials/haze_body.vmat"
	skinGun     = "models/heroes_staging/haze/materials/haze_gun.vmat"
	skinColor   = "models/heroes_staging/haze/materials/haze_body_color_psd_8e3b2f3a.vtex"
	skinDefault = "materials/default/default_color.vtex"
)

// skinGame is a game with Haze's model drawing her body with a texture of her own, green with
// a mask in alpha (opaque on the left, a quarter on the right), and her gun with the default
// texture every model can use.
func skinGame(t *testing.T) (fakeGame, *Store) {
	t.Helper()
	body := image.NewNRGBA(image.Rect(0, 0, 16, 16))
	for i := 0; i < 256; i++ {
		a := uint8(255)
		if i%16 >= 8 {
			a = 64
		}
		body.SetNRGBA(i%16, i/16, color.NRGBA{40, 160, 60, a})
	}
	bodyTex, err := source2.CompileTexture(body, 16, [4]float32{1, 1, 1, 1})
	if err != nil {
		t.Fatal(err)
	}
	grey, err := source2.CompileTexture(source2.SolidImage([4]float32{0.5, 0.5, 0.5, 1}), 16, [4]float32{1, 1, 1, 1})
	if err != nil {
		t.Fatal(err)
	}
	refs := []source2.Reference{{ID: source2.ResourceID(skinBody), Name: skinBody}, {ID: source2.ResourceID(skinGun), Name: skinGun}}
	model := (&source2.Resource{Version: 1, Blocks: []source2.Block{{Type: "RERL", Data: source2.WriteReferences(refs)}}}).Encode()
	game := newFakeGame(t)
	game.write("game/citadel/pak01_dir.vpk", source2.WriteVPK(map[string][]byte{
		skinModel + "_c":   model,
		skinBody + "_c":    makeTestMaterial(t, skinBody, skinColor, [4]float32{}),
		skinGun + "_c":     makeTestMaterial(t, skinGun, skinDefault, [4]float32{}),
		skinColor + "_c":   bodyTex,
		skinDefault + "_c": grey,
	}))
	store, err := openStore(game.Game)
	if err != nil {
		t.Fatal(err)
	}
	return game, store
}

func readPNG(t *testing.T, file string) image.Image {
	t.Helper()
	data, err := os.ReadFile(file)
	if err != nil {
		t.Fatal(err)
	}
	img, err := png.Decode(bytes.NewReader(data))
	if err != nil {
		t.Fatal(err)
	}
	return img
}

// dlmod skin writes Haze's own texture as an opaque picture and its mask as a grey one, leaves
// out the default texture, and puts nothing in the game until a picture changes. A repainted
// picture goes in as the same texture, with the mask kept; writing the pictures again keeps the
// player's edits; restore takes the skin out.
func TestSkinExportApplyRestore(t *testing.T) {
	game, store := skinGame(t)
	var out bytes.Buffer
	ui := &UI{out: &out}
	if err := skinCommand(ui, store, game.Game, []string{"haze"}); err != nil {
		t.Fatalf("export: %v\n%s", err, out.String())
	}
	folder := filepath.Join(game.skinsDir(), "haze")
	manifest, err := loadSkinManifest(folder)
	if err != nil {
		t.Fatal(err)
	}
	if len(manifest.Textures) != 1 || manifest.Model != skinModel || len(manifest.Shared) != 1 || manifest.Shared[0] != skinDefault+"_c" {
		t.Fatalf("manifest %+v", manifest)
	}
	tex := manifest.Textures[0]
	if tex.File != "haze_body_color.png" || tex.Alpha != "haze_body_color.alpha.png" || tex.Channel != "color" || tex.Game != skinColor+"_c" || tex.Format != "DXT5" {
		t.Fatalf("texture %+v", tex)
	}
	picture := readPNG(t, filepath.Join(folder, tex.File))
	if c := color.NRGBAModel.Convert(picture.At(12, 3)).(color.NRGBA); c.A != 255 || c.G < 140 {
		t.Fatalf("the picture should be opaque green, got %v", c)
	}
	mask := readPNG(t, filepath.Join(folder, tex.Alpha))
	if l, r := color.GrayModel.Convert(mask.At(2, 2)).(color.Gray).Y, color.GrayModel.Convert(mask.At(12, 2)).(color.Gray).Y; l < 250 || math.Abs(float64(r)-64) > 6 {
		t.Fatalf("mask left %d right %d, want 255 and 64", l, r)
	}

	// Nothing painted yet: nothing to install.
	if err := skinCommand(ui, store, game.Game, []string{"haze", "apply"}); err != nil {
		t.Fatalf("apply: %v\n%s", err, out.String())
	}
	if game.hasMod(t, customSkinsName) {
		t.Fatal("an unchanged skin should not install a mod")
	}

	// Paint the body red: it goes in as Haze's texture, the mask from the grey picture.
	red := image.NewNRGBA(image.Rect(0, 0, 16, 16))
	for i := 0; i < 256; i++ {
		red.SetNRGBA(i%16, i/16, color.NRGBA{210, 30, 40, 255})
	}
	var buf bytes.Buffer
	png.Encode(&buf, red)
	os.WriteFile(filepath.Join(folder, tex.File), buf.Bytes(), 0o644)
	out.Reset()
	if err := skinCommand(ui, store, game.Game, []string{"haze", "apply"}); err != nil {
		t.Fatalf("apply: %v\n%s", err, out.String())
	}
	if !strings.Contains(out.String(), "1 textures changed") {
		t.Fatalf("output:\n%s", out.String())
	}
	index := game.installed(t, customSkinsName)
	if len(index.Files) != 1 {
		t.Fatalf("the mod holds %d files, want 1", len(index.Files))
	}
	data, err := index.Read(skinColor + "_c")
	if err != nil {
		t.Fatal(err)
	}
	img, info, err := source2.DecodeTexture(data)
	if err != nil {
		t.Fatal(err)
	}
	if info.Width != 16 || info.Height != 16 || source2.TextureFormatName(info.Format) != "DXT5" {
		t.Fatalf("installed texture %+v", info)
	}
	if l, r := img.At(2, 5).(color.NRGBA), img.At(13, 5).(color.NRGBA); l.R < 190 || l.A < 250 || r.R < 190 || math.Abs(float64(r.A)-64) > 8 {
		t.Fatalf("installed pixels %v and %v, want red with the mask (255, 64)", l, r)
	}

	// Writing the pictures again keeps the painted one.
	out.Reset()
	if err := skinCommand(ui, store, game.Game, []string{"haze"}); err != nil {
		t.Fatalf("export again: %v", err)
	}
	if !strings.Contains(out.String(), "Kept your edits to haze_body_color.png") {
		t.Fatalf("output:\n%s", out.String())
	}
	if c := color.NRGBAModel.Convert(readPNG(t, filepath.Join(folder, tex.File)).At(4, 4)).(color.NRGBA); c.R != 210 {
		t.Fatalf("the painted picture was overwritten: %v", c)
	}
	data, _ = os.ReadFile(filepath.Join(folder, "skin.json"))
	var again skinManifest
	json.Unmarshal(data, &again)
	if again.Textures[0].Sum != tex.Sum {
		t.Fatal("the kept picture should keep the checksum it was written with, so it still counts as edited")
	}

	if err := skinCommand(ui, store, game.Game, []string{"haze", "restore"}); err != nil {
		t.Fatal(err)
	}
	if game.hasMod(t, customSkinsName) {
		t.Fatal("restore should take the skin out")
	}
}

// A normal map's picture gets its blue back from red and green.
func TestSplitSkinPictureNormal(t *testing.T) {
	img := image.NewNRGBA(image.Rect(0, 0, 1, 1))
	img.SetNRGBA(0, 0, color.NRGBA{128, 128, 0, 255}) // pointing straight out
	colour, alpha := splitSkinPicture(img, true)
	if c := colour.NRGBAAt(0, 0); c.B != 255 || alpha != nil {
		t.Fatalf("normal %v, alpha %v", c, alpha)
	}
}

func TestSkinNames(t *testing.T) {
	taken := map[string]bool{}
	for _, c := range []struct{ in, want string }{
		{"models/heroes_staging/haze/materials/haze_body_color_psd_8e3b2f3a.vtex", "haze_body_color.png"},
		{"models/heroes_staging/haze/materials/other/haze_body_color_tga_00ff00aa.vtex", "haze_body_color_2.png"},
		{"models/heroes_staging/haze/materials/haze_normal.vtex", "haze_normal.png"},
		{"models/heroes_staging/haze/materials/t_10290_equip_02_d_png_4da482f.vtex", "t_10290_equip_02_d.png"},
	} {
		if got := skinTextureFile(c.in, taken); got != c.want {
			t.Errorf("%s -> %s, want %s", c.in, got, c.want)
		}
	}
	for param, want := range map[string]string{"g_tColor": "color", "g_tNormal": "normal", "g_tRoughness": "roughness",
		"g_tAmbientOcclusion": "ao", "g_tSelfIllumMask": "selfillum", "g_tMetalness": "metalness", "g_tTintMaskRimLightMask": "tintmask"} {
		if got := skinChannel(param); got != want {
			t.Errorf("%s -> %s, want %s", param, got, want)
		}
	}
	for param, want := range map[string]string{"g_tColor": "alpha", "g_tNormalRoughness": "roughness", "g_tNormal": "alpha", "g_tColorTranslucency": "translucency"} {
		if got := skinAlphaName(param); got != want {
			t.Errorf("alpha of %s -> %s, want %s", param, got, want)
		}
	}
}
