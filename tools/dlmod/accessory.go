package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"strings"

	"github.com/MrHakan/deadlock-modkit/tools/dlmod/source2"
)

// Accessories: models a hero wears on top of their own, such as a hat, a cape or a backpack.
// "dlmod accessory haze hat.glb head" puts the file's origin on Haze's head bone, where it
// follows the head; without a bone the file is placed as it is in the hero's space and each part
// of it follows the hero's body nearest to it. dlmod keeps a copy of each file and builds the
// accessories into the hero's model in the "Attached: <hero>" mod, with the attached effects.

const accessoryUsage = "dlmod accessory <hero> <file> [bone] [x,y,z] [-scale 1] [-yaw 0] [-zup], " +
	"dlmod accessory <hero> (list), dlmod accessory <hero> remove <N|all>"

// wornAccessory is one accessory: its file, kept in the hero's accessories folder, and where it
// goes.
type wornAccessory struct {
	Name   string     `json:"name"`
	File   string     `json:"file"`
	Bone   string     `json:"bone,omitempty"`
	Offset [3]float64 `json:"offset,omitempty"`
	Scale  float64    `json:"scale,omitempty"`
	Yaw    float64    `json:"yaw,omitempty"`
	ZUp    bool       `json:"zup,omitempty"`
}

func (a wornAccessory) where() string {
	var parts []string
	if a.Bone != "" {
		parts = append(parts, "on "+a.Bone)
	} else {
		parts = append(parts, "following the body")
	}
	if a.Offset != [3]float64{} {
		parts = append(parts, fmt.Sprintf("moved %g,%g,%g", a.Offset[0], a.Offset[1], a.Offset[2]))
	}
	if a.Scale > 0 && a.Scale != 1 {
		parts = append(parts, fmt.Sprintf("scale %g", a.Scale))
	}
	if a.Yaw != 0 {
		parts = append(parts, fmt.Sprintf("turned %g°", a.Yaw))
	}
	if a.ZUp {
		parts = append(parts, "Z up")
	}
	return "(" + strings.Join(parts, ", ") + ")"
}

func (s *Store) accessoryFolder(id string) string {
	return filepath.Join(s.game.StateDir(), "accessories", id)
}

func (s *Store) accessoriesFile() string {
	return filepath.Join(s.game.StateDir(), "accessories.json")
}

func (s *Store) loadAccessories() (map[string][]wornAccessory, error) {
	all := map[string][]wornAccessory{}
	data, err := os.ReadFile(s.accessoriesFile())
	if errors.Is(err, os.ErrNotExist) {
		return all, nil
	}
	if err == nil {
		err = json.Unmarshal(data, &all)
	}
	if err != nil {
		return nil, fmt.Errorf("%s: %v", s.accessoriesFile(), err)
	}
	return all, nil
}

func (s *Store) saveAccessories(all map[string][]wornAccessory) error {
	for id, list := range all {
		if len(list) == 0 {
			delete(all, id)
		}
	}
	data, err := json.MarshalIndent(all, "", "  ")
	if err != nil {
		return err
	}
	if err := os.MkdirAll(s.game.StateDir(), 0o755); err != nil {
		return err
	}
	return os.WriteFile(s.accessoriesFile(), data, 0o644)
}

// accessoryItems loads the hero's accessory files.
func (s *Store) accessoryItems(id string, list []wornAccessory) ([]source2.Accessory, error) {
	var items []source2.Accessory
	for _, a := range list {
		mesh, err := source2.LoadMeshFile(filepath.Join(s.accessoryFolder(id), a.File))
		if err != nil {
			return nil, fmt.Errorf("accessory %s: %v", a.Name, err)
		}
		items = append(items, source2.Accessory{Name: a.Name, Mesh: mesh, ZUp: a.ZUp, Scale: a.Scale, Yaw: a.Yaw, Bone: a.Bone, Offset: a.Offset})
	}
	return items, nil
}

// addAccessoryFile copies a model file into the hero's accessories folder, under a name no other
// accessory has, and returns that name and the accessory's.
func (s *Store) addAccessoryFile(id, file string, list []wornAccessory) (string, string, error) {
	data, err := os.ReadFile(file)
	if err != nil {
		return "", "", err
	}
	base := strings.TrimSuffix(filepath.Base(file), filepath.Ext(file))
	name := base
	taken := func(n string) bool {
		for _, a := range list {
			if strings.EqualFold(a.Name, n) {
				return true
			}
		}
		return false
	}
	for k := 2; taken(name); k++ {
		name = fmt.Sprintf("%s %d", base, k)
	}
	folder := s.accessoryFolder(id)
	if err := os.MkdirAll(folder, 0o755); err != nil {
		return "", "", err
	}
	stored := strings.ReplaceAll(name, " ", "_") + strings.ToLower(filepath.Ext(file))
	if err := os.WriteFile(filepath.Join(folder, stored), data, 0o644); err != nil {
		return "", "", err
	}
	// A .gltf names its buffers and pictures beside it: copy those too.
	if strings.EqualFold(filepath.Ext(file), ".gltf") {
		var doc struct {
			Buffers []struct{ URI string } `json:"buffers"`
			Images  []struct{ URI string } `json:"images"`
		}
		if json.Unmarshal(data, &doc) == nil {
			var uris []string
			for _, b := range doc.Buffers {
				uris = append(uris, b.URI)
			}
			for _, i := range doc.Images {
				uris = append(uris, i.URI)
			}
			for _, uri := range uris {
				if uri == "" || strings.HasPrefix(uri, "data:") || strings.Contains(uri, "..") {
					continue
				}
				side, err := os.ReadFile(filepath.Join(filepath.Dir(file), filepath.FromSlash(uri)))
				if err != nil {
					return "", "", err
				}
				target := filepath.Join(folder, filepath.FromSlash(uri))
				if err := os.MkdirAll(filepath.Dir(target), 0o755); err != nil {
					return "", "", err
				}
				if err := os.WriteFile(target, side, 0o644); err != nil {
					return "", "", err
				}
			}
		}
	}
	return stored, name, nil
}

// accessoryCommand is "dlmod accessory".
func accessoryCommand(p prompter, store *Store, args []string, opts options) error {
	if len(args) == 0 {
		return errors.New("usage: " + accessoryUsage)
	}
	files, err := openGameFiles(store.game)
	if err != nil {
		return err
	}
	id, err := findHero(args[0])
	if err != nil {
		return err
	}
	worn, err := store.loadAccessories()
	if err != nil {
		return err
	}
	list := worn[id]
	if len(args) == 1 {
		return showAccessories(p, store, files, id, list)
	}
	var added *wornAccessory
	switch args[1] {
	case "remove":
		if len(args) != 3 {
			return errors.New("say which: dlmod accessory " + args[0] + " remove 2, or remove all")
		}
		var gone []wornAccessory
		if args[2] == "all" {
			gone, list = list, nil
		} else {
			n, err := strconv.Atoi(args[2])
			if err != nil || n < 1 || n > len(list) {
				return fmt.Errorf("%s has %s; remove 1 to %d", heroDisplayName(id),
					plural(len(list), "%d accessory", "%d accessories"), len(list))
			}
			gone = []wornAccessory{list[n-1]}
			list = append(list[:n-1:n-1], list[n:]...)
		}
		defer func() {
			for _, a := range gone {
				os.Remove(filepath.Join(store.accessoryFolder(id), a.File))
			}
		}()
	default:
		if !isModelFile(args[1]) {
			return fmt.Errorf("%s is not a model file (.glb, .gltf or .obj); usage: %s", args[1], accessoryUsage)
		}
		a := wornAccessory{Scale: opts.scale, Yaw: opts.yaw, ZUp: opts.zup}
		if len(args) > 2 {
			model, _, _, err := store.heroModelInUse(files, id)
			if err != nil {
				return err
			}
			if a.Bone, err = matchBone(model, args[2]); err != nil {
				return err
			}
		}
		if len(args) > 3 {
			if a.Offset, err = parseOffset(args[3]); err != nil {
				return err
			}
		}
		if len(args) > 4 {
			return errors.New("too many words; usage: " + accessoryUsage)
		}
		if _, err := source2.LoadMeshFile(args[1]); err != nil {
			return err
		}
		if a.File, a.Name, err = store.addAccessoryFile(id, args[1], list); err != nil {
			return err
		}
		added = &a
		list = append(list, a)
	}
	worn[id] = list
	if err := store.saveAccessories(worn); err != nil {
		return err
	}
	attached, err := store.loadAttached()
	if err == nil {
		err = store.buildAttached(p, files, id, attached[id])
	}
	if err != nil && added != nil {
		// Leave the hero as they were: the new accessory goes again.
		worn[id] = list[:len(list)-1]
		os.Remove(filepath.Join(store.accessoryFolder(id), added.File))
		if saveErr := store.saveAccessories(worn); saveErr != nil {
			return fmt.Errorf("%v (and the list could not be put back: %v)", err, saveErr)
		}
	}
	return err
}

func showAccessories(p prompter, store *Store, files *gameFiles, id string, list []wornAccessory) error {
	model, _, from, err := store.heroModelInUse(files, id)
	if err != nil {
		return err
	}
	if len(list) == 0 {
		p.say("%s wears no accessories.", heroDisplayName(id))
	}
	for i, a := range list {
		p.say("%d. %s %s", i+1, a.Name, a.where())
	}
	bones, err := source2.ModelBones(model)
	if err != nil {
		return err
	}
	p.say("Bones of %s's model (%s): %s", heroDisplayName(id), from, strings.Join(bones, ", "))
	p.say("Add one: dlmod accessory %s <file.glb|.gltf|.obj> [bone] [x,y,z] [-scale 1] [-yaw 0] [-zup]", id)
	return nil
}
