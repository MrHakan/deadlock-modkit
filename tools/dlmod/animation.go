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

// Animation tuning: "dlmod animation haze melee_hit speed 1.3" plays Haze's melee swing 1.3
// times as fast, and "dlmod animation haze idle turn head 0,0,20" turns her head 20° in her
// idle. dlmod keeps the changes and builds every changed clip of a hero, from the clip the game
// uses, into the "Animations: <hero>" mod. Only how the hero looks changes: the game decides
// when a swing hits.

const animationUsage = "dlmod animation <hero> (list), dlmod animation <hero> <clip> speed <x>, " +
	"dlmod animation <hero> <clip> turn <bone> <x,y,z>, dlmod animation <hero> [<clip>] reset, " +
	"dlmod animation <hero> refresh"

// clipChange is what is changed in one clip.
type clipChange struct {
	Speed float64     `json:"speed,omitempty"`
	Turns []boneTurns `json:"turns,omitempty"`
}

type boneTurns struct {
	Bone    string     `json:"bone"`
	Degrees [3]float64 `json:"degrees"`
}

func (c clipChange) String() string {
	var parts []string
	if c.Speed > 0 && c.Speed != 1 {
		parts = append(parts, fmt.Sprintf("speed %g", c.Speed))
	}
	for _, t := range c.Turns {
		parts = append(parts, fmt.Sprintf("%s turned %g,%g,%g", t.Bone, t.Degrees[0], t.Degrees[1], t.Degrees[2]))
	}
	return strings.Join(parts, ", ")
}

func (c clipChange) empty() bool { return (c.Speed == 0 || c.Speed == 1) && len(c.Turns) == 0 }

func (c clipChange) edit() source2.ClipEdit {
	e := source2.ClipEdit{Speed: c.Speed}
	for _, t := range c.Turns {
		e.Turns = append(e.Turns, source2.BoneTurn{Bone: t.Bone, Degrees: t.Degrees})
	}
	return e
}

func animationModName(id string) string { return "Animations: " + heroDisplayName(id) }

func (s *Store) animationsFile() string {
	return filepath.Join(s.game.StateDir(), "animations.json")
}

// loadAnimations reads the changes: hero, then clip name.
func (s *Store) loadAnimations() (map[string]map[string]clipChange, error) {
	all := map[string]map[string]clipChange{}
	data, err := os.ReadFile(s.animationsFile())
	if errors.Is(err, os.ErrNotExist) {
		return all, nil
	}
	if err == nil {
		err = json.Unmarshal(data, &all)
	}
	if err != nil {
		return nil, fmt.Errorf("%s: %v", s.animationsFile(), err)
	}
	return all, nil
}

func (s *Store) saveAnimations(all map[string]map[string]clipChange) error {
	for id, clips := range all {
		if len(clips) == 0 {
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
	return os.WriteFile(s.animationsFile(), data, 0o644)
}

// heroClipSet is where a hero's clips and skeleton are in the game.
type heroClipSet struct {
	skeleton string // path, without _c
	folder   string
	clips    []string
}

func findHeroClips(files *gameFiles, id string) (*heroClipSet, error) {
	skeleton, err := heroSkeleton(files.citadel, id)
	if err != nil {
		return nil, err
	}
	folder := heroClipFolder(files.citadel, skeleton)
	if folder == "" {
		return nil, fmt.Errorf("the game has no animation clips for %s", heroDisplayName(id))
	}
	return &heroClipSet{skeleton, folder, heroClips(files.citadel, folder)}, nil
}

// match finds a clip by its name, or by words in it when only one clip has them all.
func (h *heroClipSet) match(text string) (string, error) {
	text = strings.TrimSuffix(strings.ToLower(path.Base(text)), ".vnmclip_c")
	text = strings.TrimSuffix(text, ".vnmclip")
	if containsString(h.clips, text) {
		return text, nil
	}
	words := strings.FieldsFunc(text, func(r rune) bool { return r == '_' || r == ' ' || r == '-' })
	var found []string
	for _, clip := range h.clips {
		all := len(words) > 0
		for _, w := range words {
			if !strings.Contains(clip, w) {
				all = false
			}
		}
		if all {
			found = append(found, clip)
		}
	}
	switch {
	case len(found) == 1:
		return found[0], nil
	case len(found) == 0:
		return "", fmt.Errorf("the hero has no clip called %s; dlmod animation <hero> lists them", text)
	case len(found) > 12:
		return "", fmt.Errorf("%d clips have %q in their name; say more of it", len(found), text)
	}
	return "", fmt.Errorf("%s could be %s", text, strings.Join(found, ", "))
}

// fileInUse returns a file as the game will load it, leaving out the mods skip names: the copy
// of the switched-on mod in the lowest slot that has one, else the game's. It also returns that
// mod (nil for the game's).
func (s *Store) fileInUse(files *gameFiles, name string, skip func(string) bool) ([]byte, *Entry, error) {
	entries, err := s.entries()
	if err != nil {
		return nil, nil, err
	}
	sort.SliceStable(entries, func(a, b int) bool { return entries[a].Slot < entries[b].Slot })
	for _, entry := range entries {
		if !entry.Enabled() || entry.Err != nil || skip(entry.Name()) || len(entry.Files) == 0 {
			continue
		}
		for _, file := range entry.Paths {
			if file != name {
				continue
			}
			index, err := source2.OpenVPK(entry.Files[0])
			if err != nil {
				return nil, nil, err
			}
			data, err := index.Read(name)
			if err != nil {
				return nil, nil, err
			}
			return data, entry, nil
		}
	}
	data, err := files.read(name)
	return data, nil, err
}

func animationCommand(p prompter, store *Store, args []string) error {
	if len(args) == 0 {
		return errors.New("usage: " + animationUsage)
	}
	id, err := findHero(args[0])
	if err != nil {
		return err
	}
	files, err := openGameFiles(store.game)
	if err != nil {
		return err
	}
	set, err := findHeroClips(files, id)
	if err != nil {
		return err
	}
	all, err := store.loadAnimations()
	if err != nil {
		return err
	}
	changes := all[id]
	if changes == nil {
		changes = map[string]clipChange{}
	}
	args = args[1:]
	switch {
	case len(args) == 0:
		return showAnimations(p, set, id, changes)
	case len(args) == 1 && args[0] == "refresh":
		if len(changes) == 0 {
			return fmt.Errorf("%s has no changed animations", heroDisplayName(id))
		}
	case len(args) == 1 && args[0] == "reset":
		changes = map[string]clipChange{}
	default:
		clip, err := set.match(args[0])
		if err != nil {
			return err
		}
		change := changes[clip]
		if len(args) < 2 {
			return errors.New("say what to change: speed <x>, turn <bone> <x,y,z>, or reset; usage: " + animationUsage)
		}
		switch args[1] {
		case "reset":
			if len(args) != 2 {
				return errors.New("usage: " + animationUsage)
			}
			change = clipChange{}
		case "speed":
			if len(args) != 3 {
				return fmt.Errorf("say how fast: dlmod animation %s %s speed 1.5 (or 0.8 for slower)", args[0], clip)
			}
			speed, err := strconv.ParseFloat(strings.TrimSuffix(args[2], "x"), 64)
			if err != nil || speed < 0.1 || speed > 10 {
				return fmt.Errorf("the speed is how many times as fast, from 0.1 to 10, not %s", args[2])
			}
			change.Speed = speed
		case "turn":
			if len(args) != 4 {
				return fmt.Errorf("say the bone and the degrees: dlmod animation %s %s turn head 0,0,20", args[0], clip)
			}
			raw, err := files.read(set.skeleton + "_c")
			if err != nil {
				return err
			}
			skeleton, err := source2.LoadAnimSkeleton(raw)
			if err != nil {
				return err
			}
			bone, err := matchListed(skeleton.Bones, args[2], "bone")
			if err != nil {
				return err
			}
			degrees, err := parseOffset(args[3])
			if err != nil {
				return err
			}
			kept := change.Turns[:0:0]
			for _, t := range change.Turns {
				if t.Bone != bone {
					kept = append(kept, t)
				}
			}
			if degrees != [3]float64{} {
				kept = append(kept, boneTurns{bone, degrees})
			}
			change.Turns = kept
		default:
			return fmt.Errorf("%s is not a change; say speed, turn or reset", args[1])
		}
		if change.empty() {
			delete(changes, clip)
		} else {
			changes[clip] = change
		}
	}
	return store.setAnimations(p, files, set, id, changes)
}

// setAnimations makes changes the hero's changed clips: it builds them into the Animations mod,
// then keeps them.
func (s *Store) setAnimations(p prompter, files *gameFiles, set *heroClipSet, id string, changes map[string]clipChange) error {
	if err := s.buildAnimations(p, files, set, id, changes); err != nil {
		return err
	}
	all, err := s.loadAnimations()
	if err != nil {
		return err
	}
	all[id] = changes
	return s.saveAnimations(all)
}

// matchListed finds a name in a list, by itself or without regard to case.
func matchListed(names []string, text, what string) (string, error) {
	var found []string
	for _, n := range names {
		if n == text {
			return n, nil
		}
		if strings.EqualFold(n, text) {
			found = append(found, n)
		}
	}
	if len(found) == 1 {
		return found[0], nil
	}
	var near []string
	for _, n := range names {
		if strings.Contains(strings.ToLower(n), strings.ToLower(text)) {
			near = append(near, n)
		}
	}
	if len(near) > 0 && len(near) <= 12 {
		return "", fmt.Errorf("there is no %s %s; did you mean %s?", what, text, strings.Join(near, ", "))
	}
	return "", fmt.Errorf("there is no %s %s", what, text)
}

func showAnimations(p prompter, set *heroClipSet, id string, changes map[string]clipChange) error {
	p.say("%s has %s, in %s:", heroDisplayName(id), plural(len(set.clips), "%d clip", "%d clips"), set.folder)
	const perLine = 4
	for i := 0; i < len(set.clips); i += perLine {
		p.say("  %s", strings.Join(set.clips[i:min(i+perLine, len(set.clips))], "  "))
	}
	if len(changes) == 0 {
		p.say("None is changed. dlmod animation %s <clip> speed 1.3 plays one 1.3 times as fast.", id)
		return nil
	}
	p.say("Changed, in '%s':", animationModName(id))
	for _, name := range sortedKeys(changes) {
		p.say("  %s: %s", name, changes[name])
	}
	return nil
}

func sortedKeys[V any](m map[string]V) []string {
	keys := make([]string, 0, len(m))
	for k := range m {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	return keys
}

// buildAnimations installs the hero's changed clips as one mod, in place of the last version, or
// removes that mod when nothing is changed. Each clip is changed from the copy the game uses, so
// another mod's animation keeps its own moves.
func (s *Store) buildAnimations(p prompter, files *gameFiles, set *heroClipSet, id string, changes map[string]clipChange) error {
	skip := func(name string) bool { return name == animationModName(id) }
	var skeleton *source2.AnimSkeleton
	out := map[string][]byte{}
	lowest := (*Entry)(nil)
	for _, name := range sortedKeys(changes) {
		change := changes[name]
		if len(change.Turns) > 0 && skeleton == nil {
			raw, err := files.read(set.skeleton + "_c")
			if err != nil {
				return err
			}
			if skeleton, err = source2.LoadAnimSkeleton(raw); err != nil {
				return err
			}
		}
		file := set.folder + name + ".vnmclip_c"
		// An additive clip's whole copy, if it has one, plays at the same speed.
		names := []string{file}
		if change.Speed != 0 {
			copyName := set.folder + name + ".vnmclip+non_additive.vnmclip_c"
			if _, err := files.read(copyName); err == nil {
				names = append(names, copyName)
			}
		}
		for _, n := range names {
			raw, source, err := s.fileInUse(files, n, skip)
			if err != nil {
				return fmt.Errorf("%s: %v", name, err)
			}
			edited, err := source2.EditClip(raw, skeleton, change.edit())
			if err != nil {
				return fmt.Errorf("%s: %v", name, err)
			}
			out[n] = edited
			if source != nil && (lowest == nil || source.Slot < lowest.Slot) {
				lowest = source
			}
		}
	}
	entries, err := s.entries()
	if err != nil {
		return err
	}
	removed := ""
	for _, entry := range entries {
		if entry.Mod != nil && entry.Mod.Name == animationModName(id) {
			if err := s.remove(entry); err != nil {
				return err
			}
			removed = entry.Mod.Name
		}
	}
	if len(out) == 0 {
		if removed != "" {
			p.say("%s's animations are the game's again; '%s' is removed.", heroDisplayName(id), removed)
		}
		return nil
	}
	folder := filepath.Join(s.game.StateDir(), "animations")
	if err := os.MkdirAll(folder, 0o755); err != nil {
		return err
	}
	vpk := filepath.Join(folder, "pak01_dir.vpk")
	if err := os.WriteFile(vpk, source2.WriteVPK(out), 0o644); err != nil {
		return err
	}
	defer os.Remove(vpk)
	if err := s.install(quietPrompter{p}, vpk, animationModName(id)); err != nil {
		return err
	}
	for _, name := range sortedKeys(changes) {
		p.say("%s: %s", name, changes[name])
	}
	p.say("'%s' is installed. Only how %s looks changes; the game still decides when a swing hits.", animationModName(id), heroDisplayName(id))
	if lowest == nil {
		return nil
	}
	// The other mod's clip would win over ours from a lower slot.
	entries, err = s.entries()
	if err != nil {
		return err
	}
	for _, entry := range entries {
		if entry.Enabled() && entry.Name() == animationModName(id) && entry.Slot > lowest.Slot {
			if err := moveAndReport(p, s, entry, lowest.Slot); err != nil {
				return err
			}
		}
	}
	p.say("Changed from '%s'. After changing or removing it, run dlmod animation %s refresh.", lowest.Name(), id)
	return nil
}
