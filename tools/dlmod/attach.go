package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path"
	"path/filepath"
	"sort"
	"strconv"
	"strings"

	"github.com/MrHakan/deadlock-modkit/tools/dlmod/source2"
)

// Effects attached to heroes. "dlmod attach haze particles/x.vpcf head" makes an effect play on
// a hero's bone all the time, as the game's own always-on effects do (Celeste's horn, Doorman's
// keys): the hero's model gets an attachment point on the bone and lists a small wrapper effect
// that follows it and plays the chosen effect. dlmod keeps each hero's list and rebuilds one mod
// per hero from it, "Attached: <hero>", made from the model the game uses: a skin mod's, when one
// replaces the hero's model, else the game's. The hero's accessories (accessory.go) go in the same
// mod, as both change the hero's model. That mod has to load before the skin, so dlmod puts it in
// a lower slot.

// attachedEffect is one effect on a hero: the game's .vpcf, the bone ("" plays it at the hero's
// feet) and an offset in the bone's space.
type attachedEffect struct {
	Effect string     `json:"effect"`
	Bone   string     `json:"bone,omitempty"`
	Offset [3]float64 `json:"offset,omitempty"`
}

func (e attachedEffect) where() string {
	at := "at the feet"
	if e.Bone != "" {
		at = "on " + e.Bone
	}
	if e.Offset != [3]float64{} {
		at += fmt.Sprintf(" (offset %g,%g,%g)", e.Offset[0], e.Offset[1], e.Offset[2])
	}
	return at
}

func attachedModName(id string) string { return "Attached: " + heroDisplayName(id) }

// isAttachedMod is true for the hero's attached mod, under its name now or its name before
// accessories went in it too.
func isAttachedMod(name, id string) bool {
	return name == attachedModName(id) || name == "Attached effects: "+heroDisplayName(id)
}

func (s *Store) attachedFile() string {
	return filepath.Join(s.game.StateDir(), "attached-effects.json")
}

func (s *Store) loadAttached() (map[string][]attachedEffect, error) {
	all := map[string][]attachedEffect{}
	data, err := os.ReadFile(s.attachedFile())
	if errors.Is(err, os.ErrNotExist) {
		return all, nil
	}
	if err == nil {
		err = json.Unmarshal(data, &all)
	}
	if err != nil {
		return nil, fmt.Errorf("%s could not be read: %v", s.attachedFile(), err)
	}
	return all, nil
}

func (s *Store) saveAttached(all map[string][]attachedEffect) error {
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
	return os.WriteFile(s.attachedFile(), data, 0o644)
}

const attachUsage = "dlmod attach <hero> <effect> [bone] [x,y,z], dlmod attach <hero> (list), " +
	"dlmod attach <hero> remove <N|all>, dlmod attach <hero> refresh, dlmod attach find <words>"

// attachCommand is "dlmod attach".
func attachCommand(p prompter, store *Store, args []string) error {
	if len(args) == 0 {
		return errors.New("usage: " + attachUsage)
	}
	files, err := openGameFiles(store.game)
	if err != nil {
		return err
	}
	if args[0] == "find" {
		return findEffects(p, files, args[1:])
	}
	id, err := findHero(args[0])
	if err != nil {
		return err
	}
	all, err := store.loadAttached()
	if err != nil {
		return err
	}
	list := all[id]
	if len(args) == 1 {
		return showAttached(p, store, files, id, list)
	}
	switch args[1] {
	case "remove":
		if len(args) != 3 {
			return errors.New("say which: dlmod attach " + args[0] + " remove 2, or remove all")
		}
		if args[2] == "all" {
			list = nil
		} else {
			n, err := strconv.Atoi(args[2])
			if err != nil || n < 1 || n > len(list) {
				return fmt.Errorf("%s has %s; remove 1 to %d", heroDisplayName(id),
					plural(len(list), "%d attached effect", "%d attached effects"), len(list))
			}
			list = append(list[:n-1:n-1], list[n:]...)
		}
	case "refresh":
		if worn, err := store.loadAccessories(); err != nil {
			return err
		} else if len(list) == 0 && len(worn[id]) == 0 {
			return fmt.Errorf("%s has no attached effects or accessories", heroDisplayName(id))
		}
	default:
		effect, err := findEffect(files, store, args[1])
		if err != nil {
			return err
		}
		added := attachedEffect{Effect: effect}
		if len(args) > 2 {
			model, _, _, err := store.heroModelInUse(files, id)
			if err != nil {
				return err
			}
			if added.Bone, err = matchBone(model, args[2]); err != nil {
				return err
			}
		}
		if len(args) > 3 {
			if added.Offset, err = parseOffset(args[3]); err != nil {
				return err
			}
		}
		if len(args) > 4 {
			return errors.New("too many words; usage: " + attachUsage)
		}
		list = append(list, added)
	}
	if err := store.buildAttached(p, files, id, list); err != nil {
		return err
	}
	all[id] = list
	return store.saveAttached(all)
}

func showAttached(p prompter, store *Store, files *gameFiles, id string, list []attachedEffect) error {
	model, _, from, err := store.heroModelInUse(files, id)
	if err != nil {
		return err
	}
	if len(list) == 0 {
		p.say("%s has no attached effects.", heroDisplayName(id))
	}
	for i, effect := range list {
		p.say("%d. %s %s", i+1, effect.Effect, effect.where())
	}
	bones, err := source2.ModelBones(model)
	if err != nil {
		return err
	}
	p.say("Bones of %s's model (%s): %s", heroDisplayName(id), from, strings.Join(bones, ", "))
	p.say("Add one: dlmod attach %s <effect> [bone] [x,y,z]; find effects: dlmod attach find <words>", id)
	return nil
}

// heroModelInUse returns the hero's model as the game will load it, without dlmod's own
// attached effects: the copy of the switched-on mod in the lowest slot that has one, else the
// game's. It also returns that mod (nil for the game's) and where the model came from.
func (s *Store) heroModelInUse(files *gameFiles, id string) ([]byte, *Entry, string, error) {
	modelPath, err := heroModelPath(files.citadel, id)
	if err != nil {
		return nil, nil, "", err
	}
	name := modelPath + "_c"
	entries, err := s.entries()
	if err != nil {
		return nil, nil, "", err
	}
	sort.SliceStable(entries, func(a, b int) bool { return entries[a].Slot < entries[b].Slot })
	for _, entry := range entries {
		if !entry.Enabled() || entry.Err != nil || isAttachedMod(entry.Name(), id) || len(entry.Files) == 0 {
			continue
		}
		for _, file := range entry.Paths {
			if file != name {
				continue
			}
			index, err := source2.OpenVPK(entry.Files[0])
			if err != nil {
				return nil, nil, "", err
			}
			data, err := index.Read(name)
			if err != nil {
				return nil, nil, "", err
			}
			return data, entry, fmt.Sprintf("from '%s'", entry.Name()), nil
		}
	}
	data, err := files.read(name)
	if err != nil {
		return nil, nil, "", err
	}
	return data, nil, "the game's", nil
}

// buildAttached installs the hero's accessories and attached effects as one mod, in place of the
// last version, or removes that mod when the hero has neither.
func (s *Store) buildAttached(p prompter, files *gameFiles, id string, list []attachedEffect) error {
	model, source, from, err := s.heroModelInUse(files, id)
	if err != nil {
		return err
	}
	modelPath, _ := heroModelPath(files.citadel, id)
	out := map[string][]byte{}
	worn, err := s.loadAccessories()
	if err != nil {
		return err
	}
	if len(worn[id]) > 0 {
		items, err := s.accessoryItems(id, worn[id])
		if err != nil {
			return err
		}
		result, err := source2.AddAccessories(model, modelPath, items)
		if err != nil {
			return fmt.Errorf("%s's model (%s): %v", heroDisplayName(id), from, err)
		}
		for name, data := range result.Files {
			out[name] = data
		}
		for _, note := range result.Notes {
			p.say("  %s", note)
		}
		model = out[modelPath+"_c"]
	}
	if len(list) > 0 {
		template, err := files.read(source2.EffectTemplate + "_c")
		if err != nil {
			return fmt.Errorf("the game's effect %s, which attached effects are made from, is missing: %v", source2.EffectTemplate, err)
		}
		var attachments []source2.EffectAttachment
		var effects []string
		for i, effect := range list {
			attachment := ""
			if effect.Bone != "" {
				attachment = fmt.Sprintf("dlmod_fx_%d", i+1)
				attachments = append(attachments, source2.EffectAttachment{Name: attachment, Bone: effect.Bone, Offset: effect.Offset})
			}
			wrapper, err := source2.EffectWrapper(template, effect.Effect, attachment)
			if err != nil {
				return fmt.Errorf("%s: %v", effect.Effect, err)
			}
			wrapperPath := fmt.Sprintf("particles/dlmod/%s/attached_%d.vpcf", id, i+1)
			out[wrapperPath+"_c"] = wrapper
			effects = append(effects, wrapperPath)
		}
		edited, err := source2.AddModelEffects(model, attachments, effects)
		if err != nil {
			return fmt.Errorf("%s's model (%s): %v", heroDisplayName(id), from, err)
		}
		out[modelPath+"_c"] = edited
	}
	entries, err := s.entries()
	if err != nil {
		return err
	}
	removed := ""
	for _, entry := range entries {
		if entry.Mod != nil && isAttachedMod(entry.Mod.Name, id) {
			if err := s.remove(entry); err != nil {
				return err
			}
			removed = entry.Mod.Name
		}
	}
	if len(out) == 0 {
		if removed != "" {
			p.say("%s has nothing attached any more; '%s' is removed.", heroDisplayName(id), removed)
		}
		return nil
	}
	folder := filepath.Join(s.game.StateDir(), "attached")
	if err := os.MkdirAll(folder, 0o755); err != nil {
		return err
	}
	vpk := filepath.Join(folder, "pak01_dir.vpk")
	if err := os.WriteFile(vpk, source2.WriteVPK(out), 0o644); err != nil {
		return err
	}
	defer os.Remove(vpk)
	if err := s.install(quietPrompter{p}, vpk, attachedModName(id)); err != nil {
		return err
	}
	for i, a := range worn[id] {
		p.say("Accessory %d. %s %s", i+1, a.Name, a.where())
	}
	for i, effect := range list {
		p.say("%d. %s %s", i+1, effect.Effect, effect.where())
	}
	p.say("'%s' is made from %s model.", attachedModName(id), from)
	if source == nil {
		return nil
	}
	// The skin's model would win over ours from a lower slot.
	entries, err = s.entries()
	if err != nil {
		return err
	}
	for _, entry := range entries {
		if entry.Enabled() && entry.Name() == attachedModName(id) && entry.Slot > source.Slot {
			if err := moveAndReport(p, s, entry, source.Slot); err != nil {
				return err
			}
		}
	}
	p.say("After changing or removing '%s', run dlmod attach %s refresh.", source.Name(), id)
	return nil
}

// quietPrompter passes questions on but keeps an install's conflict lines to itself: the
// attached-effects mod changes the hero's model on purpose.
type quietPrompter struct{ prompter }

func (q quietPrompter) say(format string, a ...any) {
	if strings.HasPrefix(format, "Conflict:") {
		return
	}
	q.prompter.say(format, a...)
}

func matchBone(model []byte, want string) (string, error) {
	bones, err := source2.ModelBones(model)
	if err != nil {
		return "", err
	}
	if want == "feet" || want == "origin" || want == "-" {
		return "", nil
	}
	var close []string
	for _, bone := range bones {
		if strings.EqualFold(bone, want) {
			return bone, nil
		}
		if strings.Contains(strings.ToLower(bone), strings.ToLower(want)) {
			close = append(close, bone)
		}
	}
	if len(close) == 1 {
		return close[0], nil
	}
	if len(close) > 1 {
		return "", fmt.Errorf("%q could be %s", want, strings.Join(close, ", "))
	}
	return "", fmt.Errorf("the model has no bone %q; its bones: %s (or feet)", want, strings.Join(bones, ", "))
}

func parseOffset(text string) ([3]float64, error) {
	var offset [3]float64
	parts := strings.Split(text, ",")
	if len(parts) != 3 {
		return offset, fmt.Errorf("%s is not an offset like 0,0,10", text)
	}
	for i, part := range parts {
		n, err := strconv.ParseFloat(strings.TrimSpace(part), 64)
		if err != nil {
			return offset, fmt.Errorf("%s is not an offset like 0,0,10", text)
		}
		offset[i] = n
	}
	return offset, nil
}

// findEffect turns what the user typed into an effect the game or a switched-on mod has: a
// path (with or without _c), or a file name the game has once.
func findEffect(files *gameFiles, store *Store, text string) (string, error) {
	name := strings.TrimSuffix(strings.ToLower(strings.TrimSpace(text)), "_c")
	if !strings.HasSuffix(name, ".vpcf") {
		name += ".vpcf"
	}
	if strings.Contains(name, "/") {
		if _, ok := files.crc[name+"_c"]; ok {
			return name, nil
		}
		entries, err := store.entries()
		if err != nil {
			return "", err
		}
		for _, entry := range entries {
			if entry.Enabled() {
				for _, file := range entry.Paths {
					if file == name+"_c" {
						return name, nil
					}
				}
			}
		}
		return "", fmt.Errorf("neither the game nor a switched-on mod has %s; dlmod attach find <words> searches", name)
	}
	var found []string
	for file := range files.crc {
		if path.Base(file) == name+"_c" {
			found = append(found, strings.TrimSuffix(file, "_c"))
		}
	}
	sort.Strings(found)
	switch len(found) {
	case 0:
		return "", fmt.Errorf("the game has no effect called %s; dlmod attach find <words> searches", name)
	case 1:
		return found[0], nil
	}
	return "", fmt.Errorf("%s could be %s", name, strings.Join(found, ", "))
}

// findEffects lists the game's effects whose path has every word.
func findEffects(p prompter, files *gameFiles, words []string) error {
	if len(words) == 0 {
		return errors.New("say what to look for: dlmod attach find fire, dlmod attach find haze smoke")
	}
	var found []string
	for file := range files.crc {
		if !strings.HasSuffix(file, ".vpcf_c") || !strings.HasPrefix(file, "particles/") {
			continue
		}
		match := true
		for _, word := range words {
			if !strings.Contains(file, strings.ToLower(word)) {
				match = false
				break
			}
		}
		if match {
			found = append(found, strings.TrimSuffix(file, "_c"))
		}
	}
	sort.Strings(found)
	if len(found) == 0 {
		p.say("No effect of the game has %s in its name.", strings.Join(words, " and "))
		return nil
	}
	const shown = 40
	for i, file := range found {
		if i == shown {
			p.say("... and %d more; add a word to narrow it down.", len(found)-shown)
			break
		}
		p.say("  %s", file)
	}
	return nil
}
