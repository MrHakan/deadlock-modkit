package main

import (
	"errors"
	"fmt"
	"path/filepath"
	"strconv"
	"strings"
)

// Load order. The game mounts citadel/addons as one search path and reads pak01_dir.vpk first,
// so when two mods change the same file, the copy in the lower pak number is the one the game
// uses. dlmod shows that number as the mod's slot; moving a mod renames its files, nothing is
// copied.

// winner names the mod whose copy of the shared files the game uses.
func (c Conflict) winner() *Entry {
	if c.B != nil && c.B.Slot < c.A.Slot {
		return c.B
	}
	return c.A
}

func (c Conflict) loser() *Entry {
	if c.winner() == c.A {
		return c.B
	}
	return c.A
}

// moveMod puts a switched-on mod at slot. When another switched-on mod is there, the two swap.
func (s *Store) moveMod(entry *Entry, slot int) (*Entry, error) {
	if slot < 1 || slot > maxSlot {
		return nil, fmt.Errorf("slots go from 1 to %d", maxSlot)
	}
	if !entry.Enabled() {
		return nil, fmt.Errorf("'%s' is off; switch it on before moving it", entry.Name())
	}
	if entry.Slot == slot {
		return nil, nil
	}
	used, err := s.slots()
	if err != nil {
		return nil, err
	}
	var other *Entry
	if files := used[slot]; len(files) > 0 {
		other = &Entry{Slot: slot, Files: files}
		for _, mod := range s.manifest.Mods {
			if mod.Enabled && mod.Slot == slot {
				other.Mod = mod
			}
		}
	}
	from := entry.Slot
	// Out of the way first, so a swap never has two mods under one name.
	parked, err := renameSlot(s.game.Addons(), entry.Files, "dlmod-moving")
	if err != nil {
		return nil, err
	}
	if other != nil {
		moved, err := renameSlot(s.game.Addons(), other.Files, fmt.Sprintf("pak%02d", from))
		if err != nil {
			renameSlot(s.game.Addons(), parked, fmt.Sprintf("pak%02d", from))
			return nil, err
		}
		other.Slot, other.Files = from, moved
		if other.Mod != nil {
			other.Mod.Slot = from
		}
	}
	placed, err := renameSlot(s.game.Addons(), parked, fmt.Sprintf("pak%02d", slot))
	if err != nil {
		return nil, err
	}
	entry.Slot, entry.Files = slot, placed
	if entry.Mod != nil {
		entry.Mod.Slot = slot
	}
	return other, s.save()
}

// renameSlot renames a mod's files (pakNN_dir.vpk, pakNN_000.vpk...) to prefix_dir.vpk and so on.
func renameSlot(folder string, files []string, prefix string) ([]string, error) {
	var renamed []string
	for _, file := range files {
		base := filepath.Base(file)
		part := ""
		if match := addonFile.FindStringSubmatch(base); match != nil {
			part = strings.ToLower(match[2])
		} else if i := strings.LastIndex(base, "_"); i >= 0 && strings.HasSuffix(strings.ToLower(base), ".vpk") {
			part = strings.ToLower(strings.TrimSuffix(base[i+1:], filepath.Ext(base)))
		} else {
			return renamed, fmt.Errorf("%s is not a mod file", base)
		}
		target := filepath.Join(folder, fmt.Sprintf("%s_%s.vpk", prefix, part))
		if err := moveFile(file, target); err != nil {
			return renamed, err
		}
		renamed = append(renamed, target)
	}
	return renamed, nil
}

// neighbour finds the switched-on mod just before (delta -1) or after (delta +1) entry in the
// load order.
func neighbour(entries []*Entry, entry *Entry, delta int) *Entry {
	var best *Entry
	for _, other := range entries {
		if other == entry || !other.Enabled() {
			continue
		}
		if delta < 0 && other.Slot < entry.Slot && (best == nil || other.Slot > best.Slot) {
			best = other
		}
		if delta > 0 && other.Slot > entry.Slot && (best == nil || other.Slot < best.Slot) {
			best = other
		}
	}
	return best
}

// targetSlot reads where a mod should go: a number, pakNN, or earlier/later (one place in the
// load order) and first/last.
func targetSlot(entries []*Entry, entry *Entry, text string) (int, error) {
	text = strings.ToLower(strings.TrimSpace(text))
	switch text {
	case "earlier", "up", "before":
		if other := neighbour(entries, entry, -1); other != nil {
			return other.Slot, nil
		}
		return 0, fmt.Errorf("'%s' already loads first", entry.Name())
	case "later", "down", "after":
		if other := neighbour(entries, entry, 1); other != nil {
			return other.Slot, nil
		}
		return 0, fmt.Errorf("'%s' already loads last", entry.Name())
	case "first":
		return 1, nil
	case "last":
		used := map[int]bool{}
		for _, other := range entries {
			if other.Enabled() && other != entry {
				used[other.Slot] = true
			}
		}
		for slot := maxSlot; slot >= 1; slot-- {
			if !used[slot] {
				return slot, nil
			}
		}
		return 0, errors.New("every slot is in use")
	}
	slot, err := strconv.Atoi(strings.TrimPrefix(text, "pak"))
	if err != nil {
		return 0, fmt.Errorf("%q is not a slot; use a number from 1 to %d, earlier, later, first or last", text, maxSlot)
	}
	return slot, nil
}

func moveCommand(p prompter, store *Store, args []string) error {
	if len(args) != 2 {
		return errors.New("name a mod and where it goes, for example: dlmod move 3 1, dlmod move haze earlier")
	}
	entries, err := store.entries()
	if err != nil {
		return err
	}
	entry, err := resolve(entries, args[0])
	if err != nil {
		return err
	}
	slot, err := targetSlot(entries, entry, args[1])
	if err != nil {
		return err
	}
	return moveAndReport(p, store, entry, slot)
}

func moveAndReport(p prompter, store *Store, entry *Entry, slot int) error {
	name := entry.Name()
	other, err := store.moveMod(entry, slot)
	if err != nil {
		return err
	}
	if other != nil {
		p.say("'%s' now loads as pak%02d; '%s' moved to pak%02d.", name, slot, other.Name(), other.Slot)
	} else {
		p.say("'%s' now loads as pak%02d.", name, slot)
	}
	return nil
}
