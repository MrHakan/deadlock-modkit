package main

import (
	"bytes"
	"crypto/sha1"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"image"
	"image/color"
	"image/png"
	"math"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"sort"
	"strings"

	"github.com/MrHakan/deadlock-modkit/tools/dlmod/source2"
)

// A hero's skin is the textures its model's materials draw with: colour, normal map,
// roughness, ambient occlusion, glow masks. "dlmod skin <hero>" writes them as PNG pictures to
// paint in any image editor, and "dlmod skin <hero> apply" puts the edited ones back in the game
// in their own formats, so the textures are swapped and nothing else of the hero changes. Deadlock
// Playground does the same with its own painter and Valve's resource compiler; dlmod compiles
// the textures itself.

const customSkinsName = "Custom skins"

func (g Game) skinsDir() string { return filepath.Join(g.StateDir(), "skins") }

// skinManifest is skin.json, beside the pictures: which picture is which game texture, and each
// picture's checksum as written, to tell the edited ones.
type skinManifest struct {
	Hero     string        `json:"hero"`
	Model    string        `json:"model"`
	Textures []skinTexture `json:"textures"`
	Shared   []string      `json:"shared,omitempty"` // textures other models use too, left out
}

type skinTexture struct {
	File      string   `json:"file"`            // the picture: red, green and blue
	Alpha     string   `json:"alpha,omitempty"` // the alpha channel as a grey picture, when it holds something
	Game      string   `json:"game"`            // the texture in the game, .vtex_c
	Param     string   `json:"param"`           // the material parameter, g_tColor...
	Channel   string   `json:"channel"`         // color, normal, roughness, ao, selfillum...
	Materials []string `json:"materials"`
	Width     int      `json:"width"`
	Height    int      `json:"height"`
	Format    string   `json:"format"`
	Sum       string   `json:"sum"`
	AlphaSum  string   `json:"alphaSum,omitempty"`
}

// skinCommand is "dlmod skin <hero> [folder]", "dlmod skin <hero> apply [folder]" and
// "dlmod skin <hero> restore".
func skinCommand(ui prompter, store *Store, game Game, args []string) error {
	if len(args) == 0 {
		return errors.New("name a hero, for example: dlmod skin haze (then dlmod skin haze apply)")
	}
	hero, err := findHero(args[0])
	if err != nil {
		return err
	}
	action, rest := "export", args[1:]
	if len(rest) > 0 && (rest[0] == "apply" || rest[0] == "restore" || rest[0] == "export") {
		action, rest = rest[0], rest[1:]
	}
	if len(rest) > 1 {
		return errors.New("name at most one folder, for example: dlmod skin haze apply my-haze")
	}
	folder := filepath.Join(game.skinsDir(), hero)
	if len(rest) == 1 {
		folder = rest[0]
	}
	switch action {
	case "restore":
		if gameRunning() {
			return errRunning
		}
		return restoreSkin(ui, store, game, hero)
	case "apply":
		if gameRunning() {
			return errRunning
		}
		return applySkin(ui, store, game, hero, folder)
	}
	return exportSkin(ui, game, hero, folder)
}

// skinTextureFile names a texture's picture: its file name without the compiler's suffix
// (haze_body_color_psd_8e3b2f3a.vtex -> haze_body_color).
var compilerSuffix = regexp.MustCompile(`_(psd|tga|png|jpg|exr|tif)_[0-9a-f]{6,8}$`)

func skinTextureFile(texture string, taken map[string]bool) string {
	name := compilerSuffix.ReplaceAllString(strings.TrimSuffix(path.Base(texture), ".vtex"), "")
	file := name + ".png"
	for n := 2; taken[file]; n++ {
		file = fmt.Sprintf("%s_%d.png", name, n)
	}
	taken[file] = true
	return file
}

// skinChannel names what a material's texture parameter holds.
func skinChannel(param string) string {
	low := strings.ToLower(strings.TrimPrefix(param, "g_t"))
	switch {
	case strings.HasPrefix(low, "color"), strings.HasPrefix(low, "albedo"), strings.HasPrefix(low, "basecolor"):
		return "color"
	case strings.HasPrefix(low, "normal"):
		return "normal"
	case strings.HasPrefix(low, "rough"):
		return "roughness"
	case strings.HasPrefix(low, "ambientocclusion"), low == "ao":
		return "ao"
	case strings.HasPrefix(low, "selfillum"), strings.HasPrefix(low, "emissive"):
		return "selfillum"
	case strings.HasPrefix(low, "metal"):
		return "metalness"
	case strings.HasPrefix(low, "tintmask"):
		return "tintmask"
	}
	return low
}

// heroSkin finds a hero's model and the textures of its materials: the hero's own, and those
// other models use too (left out: changing them would change those too).
func heroSkin(index *source2.VPKIndex, hero string) (model string, textures map[string]*skinTexture, shared []string, err error) {
	model, err = heroModelPath(index, hero)
	if err != nil {
		return "", nil, nil, err
	}
	data, err := index.Read(model + "_c")
	if err != nil {
		return "", nil, nil, err
	}
	materials, err := source2.ModelMaterials(data)
	if err != nil {
		return "", nil, nil, fmt.Errorf("%s: %v", model, err)
	}
	own := func(p string) bool {
		low := strings.ToLower(p)
		dir := path.Dir(model)
		return strings.HasPrefix(low, strings.ToLower(dir)+"/") || strings.Contains(low, "/"+strings.ToLower(path.Base(dir))+"/") ||
			strings.Contains(path.Base(low), hero)
	}
	textures = map[string]*skinTexture{}
	sharedSet := map[string]bool{}
	sort.Strings(materials)
	for _, mat := range materials {
		data, err := index.Read(mat + "_c")
		if err != nil {
			continue
		}
		_, params, err := source2.MaterialTextureParams(data)
		if err != nil {
			continue
		}
		names := make([]string, 0, len(params))
		for name := range params {
			names = append(names, name)
		}
		sort.Strings(names)
		for _, name := range names {
			tex := params[name]
			if _, ok := index.Files[tex+"_c"]; !ok {
				continue
			}
			if !own(tex) {
				sharedSet[tex] = true
				continue
			}
			t := textures[tex]
			if t == nil {
				t = &skinTexture{Game: tex + "_c", Param: name, Channel: skinChannel(name)}
				textures[tex] = t
			}
			if len(t.Materials) == 0 || t.Materials[len(t.Materials)-1] != mat {
				t.Materials = append(t.Materials, mat)
			}
		}
	}
	for tex := range sharedSet {
		shared = append(shared, tex+"_c")
	}
	sort.Strings(shared)
	if len(textures) == 0 {
		return model, nil, shared, fmt.Errorf("found no textures of %s's own in %s", heroDisplayName(hero), model)
	}
	return model, textures, shared, nil
}

// openSkinVPK indexes what a skin needs from the game's archive: models, materials and textures.
func openSkinVPK(game Game) (*source2.VPKIndex, error) {
	index, err := source2.OpenVPKFiltered(filepath.Join(game.Citadel(), "pak01_dir.vpk"), func(name string) bool {
		return strings.HasSuffix(name, ".vmdl_c") || strings.HasSuffix(name, ".vmat_c") || strings.HasSuffix(name, ".vtex_c")
	})
	if err != nil {
		return nil, fmt.Errorf("the game's files could not be read: %v", err)
	}
	return index, nil
}

func exportSkin(ui prompter, game Game, hero, folder string) error {
	index, err := openSkinVPK(game)
	if err != nil {
		return err
	}
	return exportSkinWith(ui, game, index, hero, folder)
}

// exportSkinWith writes a hero's skin pictures from an index of the game's models, materials and
// textures.
func exportSkinWith(ui prompter, game Game, index *source2.VPKIndex, hero, folder string) error {
	model, textures, shared, err := heroSkin(index, hero)
	if err != nil {
		return err
	}
	previous, _ := loadSkinManifest(folder)
	edited := map[string]bool{} // pictures the player changed since they were written: kept
	if previous != nil && previous.Hero == hero {
		for _, t := range previous.Textures {
			if changed, _ := skinEdited(folder, t); changed {
				edited[t.Game] = true
			}
		}
	}
	if err := os.MkdirAll(folder, 0o755); err != nil {
		return err
	}
	keys := make([]string, 0, len(textures))
	for tex := range textures {
		keys = append(keys, tex)
	}
	sort.Strings(keys)
	manifest := &skinManifest{Hero: hero, Model: model, Shared: shared}
	taken := map[string]bool{}
	var kept, failed []string
	tiny := 0
	for _, tex := range keys {
		t := textures[tex]
		data, err := index.Read(t.Game)
		if err != nil {
			failed = append(failed, fmt.Sprintf("%s (%v)", t.Game, err))
			continue
		}
		img, info, err := source2.DecodeTexture(data)
		if err != nil {
			failed = append(failed, fmt.Sprintf("%s (%v)", t.Game, err))
			continue
		}
		if info.Width <= 4 && info.Height <= 4 {
			tiny++ // made from a value in the material: nothing to paint
			continue
		}
		t.Width, t.Height, t.Format = info.Width, info.Height, source2.TextureFormatName(info.Format)
		t.File = skinTextureFile(tex, taken)
		if edited[t.Game] {
			for _, p := range previous.Textures {
				if p.Game == t.Game {
					*t = p
				}
			}
			taken[t.File] = true
			manifest.Textures = append(manifest.Textures, *t)
			kept = append(kept, t.File)
			continue
		}
		if err := writeGamePicture(folder, t, img); err != nil {
			return err
		}
		manifest.Textures = append(manifest.Textures, *t)
	}
	if len(manifest.Textures) == 0 {
		return fmt.Errorf("none of %s's textures could be read: %s", heroDisplayName(hero), strings.Join(failed, "; "))
	}
	if err := saveSkinManifest(folder, manifest); err != nil {
		return err
	}
	for _, t := range manifest.Textures {
		alpha := ""
		if t.Alpha != "" {
			alpha = " + " + t.Alpha
		}
		ui.say("  %-10s %s%s (%dx%d %s)", t.Channel, t.File, alpha, t.Width, t.Height, t.Format)
	}
	for _, f := range failed {
		ui.say("Could not read %s", f)
	}
	if len(kept) > 0 {
		ui.say("Kept your edits to %s.", strings.Join(kept, ", "))
	}
	if len(shared) > 0 {
		ui.say("Left out %d textures other models use too.", len(shared))
	}
	if tiny > 0 {
		ui.say("Left out %d textures of 4x4 pixels or less, which the materials' values were made into.", tiny)
	}
	ui.say("Wrote %s's skin, %d textures, to %s", heroDisplayName(hero), len(manifest.Textures), folder)
	ui.say("Paint over the pictures (keep their names and sizes), then: dlmod skin %s apply%s", hero, folderArg(game, hero, folder))
	return nil
}

// writeGamePicture writes the pictures of a texture as the game has it (img, decoded), and notes
// their names and checksums in t.
func writeGamePicture(folder string, t *skinTexture, img image.Image) error {
	colour, alpha := splitSkinPicture(img, t.Channel == "normal" && t.Format == "BC5")
	var err error
	if t.Sum, err = writePNG(filepath.Join(folder, t.File), colour); err != nil {
		return err
	}
	t.Alpha, t.AlphaSum = "", ""
	if alpha != nil {
		t.Alpha = strings.TrimSuffix(t.File, ".png") + "." + skinAlphaName(t.Param) + ".png"
		if t.AlphaSum, err = writePNG(filepath.Join(folder, t.Alpha), alpha); err != nil {
			return err
		}
	}
	return nil
}

// folderArg is the folder to name in a hint, when it is not the usual one.
func folderArg(game Game, hero, folder string) string {
	if filepath.Clean(folder) == filepath.Join(game.skinsDir(), hero) {
		return ""
	}
	return " " + folder
}

// skinAlphaName names what a texture's alpha channel holds, for its grey picture: what the
// material parameter says it packs after the colour (g_tNormalRoughness: roughness), or "alpha".
func skinAlphaName(param string) string {
	low := strings.ToLower(strings.TrimPrefix(param, "g_t"))
	for _, pair := range []string{"normal", "color"} {
		if rest := strings.TrimPrefix(low, pair); rest != low && rest != "" {
			return rest
		}
	}
	return "alpha"
}

// splitSkinPicture turns a texture into the pictures a player paints: colour without alpha, and
// the alpha channel as a grey picture when it holds anything (a mask, in a colour texture). A
// two-channel normal map gets its blue back, so it looks like the normal maps image editors know.
func splitSkinPicture(img image.Image, normal bool) (*image.NRGBA, *image.Gray) {
	b := img.Bounds()
	colour := image.NewNRGBA(image.Rect(0, 0, b.Dx(), b.Dy()))
	alpha := image.NewGray(colour.Rect)
	hasAlpha := false
	for y := 0; y < b.Dy(); y++ {
		for x := 0; x < b.Dx(); x++ {
			c := color.NRGBAModel.Convert(img.At(b.Min.X+x, b.Min.Y+y)).(color.NRGBA)
			if normal {
				nx, ny := float64(c.R)/127.5-1, float64(c.G)/127.5-1
				c.B = uint8(math.Round((math.Sqrt(math.Max(0, 1-nx*nx-ny*ny)) + 1) * 127.5))
			}
			if c.A != 255 && !normal {
				hasAlpha = true
			}
			alpha.Pix[y*alpha.Stride+x] = c.A
			c.A = 255
			colour.SetNRGBA(x, y, c)
		}
	}
	if !hasAlpha {
		return colour, nil
	}
	return colour, alpha
}

// writePNG writes a picture and returns its checksum.
func writePNG(file string, img image.Image) (string, error) {
	var buf bytes.Buffer
	if err := png.Encode(&buf, img); err != nil {
		return "", err
	}
	if err := os.WriteFile(file, buf.Bytes(), 0o644); err != nil {
		return "", err
	}
	return checksum(buf.Bytes()), nil
}

func checksum(data []byte) string {
	sum := sha1.Sum(data)
	return hex.EncodeToString(sum[:])
}

func loadSkinManifest(folder string) (*skinManifest, error) {
	data, err := os.ReadFile(filepath.Join(folder, "skin.json"))
	if err != nil {
		return nil, err
	}
	var m skinManifest
	if err := json.Unmarshal(data, &m); err != nil {
		return nil, fmt.Errorf("%s could not be read: %v", filepath.Join(folder, "skin.json"), err)
	}
	return &m, nil
}

func saveSkinManifest(folder string, m *skinManifest) error {
	data, err := json.MarshalIndent(m, "", "  ")
	if err != nil {
		return err
	}
	return os.WriteFile(filepath.Join(folder, "skin.json"), data, 0o644)
}

// skinEdited says whether a texture's pictures changed since dlmod wrote them.
func skinEdited(folder string, t skinTexture) (bool, error) {
	data, err := os.ReadFile(filepath.Join(folder, t.File))
	if err != nil {
		return false, err
	}
	if checksum(data) != t.Sum {
		return true, nil
	}
	if t.Alpha == "" {
		return false, nil
	}
	data, err = os.ReadFile(filepath.Join(folder, t.Alpha))
	if err != nil {
		return false, err
	}
	return checksum(data) != t.AlphaSum, nil
}

// skinPicture puts a texture's edited pictures back together: colour from the picture, alpha
// from the alpha picture, or else from the game's texture, so a mask in the alpha channel
// survives editors that drop it.
func skinPicture(folder string, t skinTexture, original image.Image) (image.Image, error) {
	data, err := os.ReadFile(filepath.Join(folder, t.File))
	if err != nil {
		return nil, err
	}
	img, err := source2.DecodeImage(data)
	if err != nil {
		return nil, fmt.Errorf("%s: %v (save it as PNG)", t.File, err)
	}
	alpha, fromOriginal := original, true
	if t.Alpha != "" {
		if data, err := os.ReadFile(filepath.Join(folder, t.Alpha)); err == nil {
			if a, err := source2.DecodeImage(data); err == nil {
				alpha, fromOriginal = a, false
			}
		}
	}
	b := img.Bounds()
	ab := alpha.Bounds()
	out := image.NewNRGBA(image.Rect(0, 0, b.Dx(), b.Dy()))
	for y := 0; y < b.Dy(); y++ {
		for x := 0; x < b.Dx(); x++ {
			c := color.NRGBAModel.Convert(img.At(b.Min.X+x, b.Min.Y+y)).(color.NRGBA)
			ax, ay := ab.Min.X+x*ab.Dx()/b.Dx(), ab.Min.Y+y*ab.Dy()/b.Dy()
			if fromOriginal {
				c.A = color.NRGBAModel.Convert(alpha.At(ax, ay)).(color.NRGBA).A
			} else {
				c.A = color.GrayModel.Convert(alpha.At(ax, ay)).(color.Gray).Y
			}
			out.SetNRGBA(x, y, c)
		}
	}
	return out, nil
}

// heroSkinPaths lists the game paths a hero's skin replaces in the Custom skins mod: their
// sources start with the hero's name.
func heroSkinPaths(project *replacementProject, hero string) []string {
	var paths []string
	for gamePath, r := range project.Replaced {
		if strings.HasPrefix(r.Source, hero+"/") {
			paths = append(paths, gamePath)
		}
	}
	sort.Strings(paths)
	return paths
}

func applySkin(ui prompter, store *Store, game Game, hero, folder string) error {
	manifest, err := loadSkinManifest(folder)
	if errors.Is(err, os.ErrNotExist) {
		return fmt.Errorf("%s has no skin.json; write the pictures first: dlmod skin %s%s", folder, hero, folderArg(game, hero, folder))
	}
	if err != nil {
		return err
	}
	if manifest.Hero != hero {
		return fmt.Errorf("%s holds %s's skin, not %s's", folder, heroDisplayName(manifest.Hero), heroDisplayName(hero))
	}
	project, err := loadReplacements(game.skinsDir(), customSkinsName)
	if err != nil {
		return err
	}
	if _, err := project.restore(heroSkinPaths(project, hero)); err != nil {
		return err
	}
	var index *source2.VPKIndex
	var changed []string
	for _, t := range manifest.Textures {
		edited, err := skinEdited(folder, t)
		if err != nil {
			return fmt.Errorf("%s: %v", t.File, err)
		}
		if !edited {
			continue
		}
		if index == nil {
			if index, err = openSkinVPK(game); err != nil {
				return err
			}
		}
		original, err := index.Read(t.Game)
		if err != nil {
			return fmt.Errorf("the game has no %s any more: %v", t.Game, err)
		}
		before, info, err := source2.DecodeTexture(original)
		if err != nil {
			return fmt.Errorf("%s: %v", t.Game, err)
		}
		picture, err := skinPicture(folder, t, before)
		if err != nil {
			return err
		}
		compiled, err := source2.RepaintTexture(original, picture)
		if err != nil {
			return fmt.Errorf("%s: %v", t.File, err)
		}
		if err := project.put(t.Game, hero+"/"+t.File, compiled); err != nil {
			return err
		}
		pb := picture.Bounds()
		fitted := ""
		if pb.Dx() != info.Width || pb.Dy() != info.Height {
			fitted = fmt.Sprintf(", scaled from %dx%d", pb.Dx(), pb.Dy())
		}
		ui.say("  %-10s %s -> %s (%dx%d %s%s)", t.Channel, t.File, path.Base(t.Game), info.Width, info.Height, t.Format, fitted)
		changed = append(changed, t.Game)
	}
	if err := project.save(); err != nil {
		return err
	}
	if len(changed) == 0 {
		ui.say("No picture in %s changed since dlmod wrote it, so %s keeps the game's skin.", folder, heroDisplayName(hero))
	} else {
		ui.say("%s's skin: %d textures changed.", heroDisplayName(hero), len(changed))
		warnSkinConflicts(ui, store, append(changed, manifest.Model+"_c"))
	}
	if err := store.installReplacements(ui, project); err != nil {
		return err
	}
	return ensurePatched(ui, game)
}

// warnSkinConflicts names the switched-on mods that change the same textures or the hero's
// model: the one later in the load order wins.
func warnSkinConflicts(ui prompter, store *Store, paths []string) {
	entries, err := store.entries()
	if err != nil {
		return
	}
	want := map[string]bool{}
	for _, p := range paths {
		want[strings.ToLower(p)] = true
	}
	for _, entry := range entries {
		if !entry.Enabled() || (entry.Mod != nil && entry.Mod.Name == customSkinsName) {
			continue
		}
		for _, p := range entry.Paths {
			if want[strings.ToLower(p)] {
				ui.say("'%s' also changes %s; dlmod list shows which one wins (dlmod move changes it).", entry.Name(), p)
				break
			}
		}
	}
}

func restoreSkin(ui prompter, store *Store, game Game, hero string) error {
	project, err := loadReplacements(game.skinsDir(), customSkinsName)
	if err != nil {
		return err
	}
	count, err := project.restore(heroSkinPaths(project, hero))
	if err != nil {
		return err
	}
	if count == 0 {
		ui.say("%s has the game's skin already.", heroDisplayName(hero))
		return nil
	}
	ui.say("%s has the game's skin again (%d textures).", heroDisplayName(hero), count)
	if err := store.installReplacements(ui, project); err != nil {
		return err
	}
	return ensurePatched(ui, game)
}
