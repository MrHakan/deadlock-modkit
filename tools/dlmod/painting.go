package main

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"github.com/MrHakan/deadlock-modkit/tools/dlmod/source2"
)

// Paintings in the game's maps that can show the player's own picture. Each is measured: the
// colour texture of its material, the span of that texture its canvas shows and the canvas's
// real shape. The measurements are S2ModKit's (github.com/Ainzak/Source-2-Mod-Kit-for-DeadLock,
// catalogues/pictures.json, MIT licence); dlmod repaints the texture only and leaves the material
// as it is.
type painting struct {
	id, name, place string
	texture         string
	uv              [4]float64 // u0, v0, u1, v1
	canvas          [2]float64 // width, height
}

var paintings = []painting{{
	id:      "hideout-portrait",
	name:    "The Patron's portrait",
	place:   "in the Hideout, above the fireplace",
	texture: "models/hideout/materials/hideout_portrait_large_color_psd_bc05d6c1.vtex_c",
	uv:      [4]float64{0, 0, 1.03125, 1},
	canvas:  [2]float64{117.8, 175.9},
}}

const customPaintingsName = "Custom paintings"

func loadPaintingProject(game Game) (*replacementProject, error) {
	return loadReplacements(filepath.Join(game.StateDir(), "paintings"), customPaintingsName)
}

func findPainting(text string) (painting, bool) {
	for _, p := range paintings {
		if strings.EqualFold(p.id, text) || strings.HasPrefix(p.id, strings.ToLower(text)+"-") {
			return p, true
		}
	}
	return painting{}, false
}

// paintingCommand is "dlmod painting [painting] <picture|restore>"; alone it lists the paintings.
func paintingCommand(p prompter, store *Store, args []string) error {
	project, err := loadPaintingProject(store.game)
	if err != nil {
		return err
	}
	if len(args) == 0 {
		for _, target := range paintings {
			shows := "the game's picture"
			if chosen, ok := project.Replaced[target.texture]; ok {
				shows = chosen.Source
			}
			p.say("%s: %s, %s (shows %s)", target.id, target.name, target.place, shows)
		}
		p.say("Put a picture on one: dlmod painting <picture.png>, or dlmod painting <painting> <picture.png>; restore: dlmod painting restore")
		return nil
	}
	target := paintings[0]
	if found, ok := findPainting(args[0]); ok && len(args) > 1 {
		target, args = found, args[1:]
	} else if len(args) > 1 {
		return fmt.Errorf("there is no painting %q; dlmod painting lists them", args[0])
	}
	if len(args) != 1 {
		return errors.New("name one picture: dlmod painting portrait.png")
	}
	if args[0] == "restore" {
		count, err := project.restore([]string{target.texture})
		if err != nil {
			return err
		}
		if count == 0 {
			p.say("%s already shows the game's picture.", target.name)
			return nil
		}
		p.say("%s shows the game's picture again.", target.name)
		return store.installReplacements(p, project)
	}
	data, err := os.ReadFile(args[0])
	if err != nil {
		return err
	}
	picture, err := source2.DecodeImage(data)
	if err != nil {
		return fmt.Errorf("%s: %v (use a PNG or JPEG)", args[0], err)
	}
	files, err := openGameFiles(store.game)
	if err != nil {
		return err
	}
	original, err := files.read(target.texture)
	if err != nil {
		return fmt.Errorf("the game no longer has the painting's texture (%s); the game may have changed it", target.texture)
	}
	compiled, err := source2.PaintCanvas(original, picture, target.uv, target.canvas[0]/target.canvas[1])
	if err != nil {
		return err
	}
	if err := project.add(target.texture, filepath.Base(args[0]), compiled); err != nil {
		return err
	}
	b := picture.Bounds()
	shape := "tall"
	if target.canvas[0] > target.canvas[1] {
		shape = "wide"
	}
	p.say("%s now shows %s (%dx%d, cropped around its middle to the %s canvas, %.0f:%.0f).", target.name,
		filepath.Base(args[0]), b.Dx(), b.Dy(), shape, target.canvas[0], target.canvas[1])
	if err := store.installReplacements(p, project); err != nil {
		return err
	}
	return ensurePatched(p, store.game)
}
