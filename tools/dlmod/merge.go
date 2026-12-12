package main

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"

	"github.com/MrHakan/deadlock-modkit/tools/dlmod/source2"
)

// Merging packs several mods into one, for example a hero's model mod and its sound mod, so they
// take one slot and switch on and off together. Where mods share a file, the merged mod keeps the
// copy the game uses now: the one in the lowest pak number. The originals are switched off, not
// deleted, and splitting the merged mod switches it off and the originals back on.

// maxMerged keeps a merged mod under the 4 GB a VPK's offsets can address.
const maxMerged = 3 << 30

type mergePlan struct {
	order  []*Entry            // the mods, the one that wins shared files first
	owner  map[string]*Entry   // each file and the mod whose copy is kept
	shared map[string][]string // file -> names of the mods whose copies are dropped
	size   int64
}

func planMerge(entries []*Entry) (*mergePlan, error) {
	if len(entries) < 2 {
		return nil, errors.New("name at least two mods to merge")
	}
	order := append([]*Entry(nil), entries...)
	sort.SliceStable(order, func(i, j int) bool { return order[i].Slot < order[j].Slot })
	plan := &mergePlan{order: order, owner: map[string]*Entry{}, shared: map[string][]string{}}
	seen := map[*Entry]bool{}
	for _, entry := range order {
		if seen[entry] {
			return nil, fmt.Errorf("'%s' is named twice", entry.Name())
		}
		seen[entry] = true
		if entry.Err != nil {
			return nil, fmt.Errorf("'%s' cannot be read: %v", entry.Name(), entry.Err)
		}
		for _, path := range entry.Paths {
			if first, ok := plan.owner[path]; ok {
				if first != entry {
					plan.shared[path] = append(plan.shared[path], entry.Name())
				}
				continue
			}
			plan.owner[path] = entry
		}
		plan.size += entry.Size
	}
	if plan.size > maxMerged {
		return nil, fmt.Errorf("together these mods are %s; a merged mod must stay under %s", formatSize(plan.size), formatSize(maxMerged))
	}
	return plan, nil
}

// build reads each kept file from its mod and packs them into one VPK.
func (plan *mergePlan) build() ([]byte, error) {
	files := map[string][]byte{}
	indexes := map[*Entry]*source2.VPKIndex{}
	names := map[*Entry]map[string]string{} // the lowercase path dlmod lists -> the name in the VPK
	for _, entry := range plan.order {
		index, err := source2.OpenVPK(entry.Files[0])
		if err != nil {
			return nil, fmt.Errorf("'%s': %v", entry.Name(), err)
		}
		indexes[entry], names[entry] = index, map[string]string{}
		for name := range index.Files {
			names[entry][strings.ToLower(name)] = name
		}
	}
	for path, entry := range plan.owner {
		name, ok := names[entry][strings.ToLower(path)]
		if !ok {
			return nil, fmt.Errorf("'%s' lists %s but it cannot be read", entry.Name(), path)
		}
		data, err := indexes[entry].Read(name)
		if err != nil {
			return nil, fmt.Errorf("'%s': %v", entry.Name(), err)
		}
		files[name] = data
	}
	return source2.WriteVPK(files), nil
}

func mergeCommand(p prompter, store *Store, args []string, name string) error {
	entries, err := store.entries()
	if err != nil {
		return err
	}
	var chosen []*Entry
	for _, arg := range args {
		entry, err := resolve(entries, arg)
		if err != nil {
			return err
		}
		chosen = append(chosen, entry)
	}
	return store.merge(p, chosen, name)
}

func (s *Store) merge(p prompter, chosen []*Entry, name string) error {
	plan, err := planMerge(chosen)
	if err != nil {
		return err
	}
	if name == "" {
		names := make([]string, len(plan.order))
		for i, entry := range plan.order {
			names[i] = entry.Name()
		}
		name = "Merged: " + strings.Join(names, " + ")
	}
	paths := make([]string, 0, len(plan.shared))
	for path := range plan.shared {
		paths = append(paths, path)
	}
	if len(paths) > 0 {
		p.say("Warning: %s in more than one of these mods; the merged mod keeps the copy from '%s', "+
			"as the game does now (lower pak numbers win).", describePaths(paths)+map[bool]string{true: " is", false: " are"}[len(paths) == 1],
			plan.owner[paths[0]].Name())
	}
	data, err := plan.build()
	if err != nil {
		return err
	}
	if err := os.MkdirAll(s.game.StateDir(), 0o755); err != nil {
		return err
	}
	staging, err := os.MkdirTemp(s.game.StateDir(), "merge-")
	if err != nil {
		return err
	}
	defer os.RemoveAll(staging)
	file := filepath.Join(staging, "merged.vpk")
	if err := os.WriteFile(file, data, 0o644); err != nil {
		return err
	}

	slot := plan.order[0].Slot
	var ids []int
	for _, entry := range plan.order {
		if entry.Enabled() {
			if err := s.disable(entry); err != nil {
				return err
			}
		}
		ids = append(ids, entry.Mod.ID) // disable gives a mod added by hand a record
	}
	before := map[int]bool{}
	for _, mod := range s.manifest.Mods {
		before[mod.ID] = true
	}
	if err := s.install(p, file, name); err != nil {
		return err
	}
	entries, err := s.entries()
	if err != nil {
		return err
	}
	for _, entry := range entries {
		if entry.Mod == nil || before[entry.Mod.ID] {
			continue
		}
		entry.Mod.MergedFrom = ids
		entry.Mod.Source = ""
		if err := s.save(); err != nil {
			return err
		}
		if entry.Slot != slot && entry.Enabled() {
			if _, err := s.moveMod(entry, slot); err != nil {
				return err
			}
		}
		p.say("Merged %s into '%s' (pak%02d). The originals are switched off; dlmod split brings them back.",
			plural(len(ids), "%d mod", "%d mods"), name, entry.Slot)
		return nil
	}
	return errors.New("the merged mod was not installed")
}

func splitCommand(p prompter, store *Store, args []string) error {
	if len(args) != 1 {
		return errors.New("name the merged mod, for example: dlmod split 3")
	}
	entries, err := store.entries()
	if err != nil {
		return err
	}
	entry, err := resolve(entries, args[0])
	if err != nil {
		return err
	}
	return store.split(p, entry)
}

// split switches a merged mod off and the mods it was made from back on, the earliest in the
// merged mod's slot.
func (s *Store) split(p prompter, merged *Entry) error {
	if merged.Mod == nil || len(merged.Mod.MergedFrom) == 0 {
		return fmt.Errorf("'%s' is not a merged mod", merged.Name())
	}
	name, slot := merged.Name(), merged.Slot
	if merged.Enabled() {
		if err := s.disable(merged); err != nil {
			return err
		}
	}
	entries, err := s.entries()
	if err != nil {
		return err
	}
	byID := map[int]*Entry{}
	for _, entry := range entries {
		if entry.Mod != nil {
			byID[entry.Mod.ID] = entry
		}
	}
	var originals []*Entry
	missing := 0
	for _, id := range merged.Mod.MergedFrom {
		if entry := byID[id]; entry != nil {
			originals = append(originals, entry)
		} else {
			missing++
		}
	}
	sort.SliceStable(originals, func(i, j int) bool { return originals[i].Mod.Slot < originals[j].Mod.Slot })
	for i, entry := range originals {
		if entry.Enabled() {
			continue
		}
		if i == 0 && entry.Mod.Slot != slot { // the first takes the merged mod's place in the order
			used, err := s.slots()
			if err != nil {
				return err
			}
			if len(used[slot]) == 0 {
				entry.Mod.Slot = slot
			}
		}
		if err := s.enable(entry); err != nil {
			return err
		}
	}
	p.say("Split '%s': it is switched off and %s back on.", name, plural(len(originals), "%d mod is", "%d mods are"))
	if missing > 0 {
		p.say("Warning: %s it was made from %s removed since.", plural(missing, "%d mod", "%d mods"),
			map[bool]string{true: "was", false: "were"}[missing == 1])
	}
	return nil
}
