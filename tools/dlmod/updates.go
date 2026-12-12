package main

import (
	"errors"
	"fmt"
	"os"
	"sort"
	"strings"
	"time"
)

// New files on GameBanana. A mod downloaded through dlmod remembers its GameBanana number and the
// file it came from. "dlmod updates" asks for each such mod's files and marks the mod when a file
// was uploaded after the installed one. A new file can be an update or an optional extra, so
// nothing is installed by itself: "dlmod updates <mod>" shows the file and its description and
// installs it as a new version in the same slot, keeping the current files as a switched-off
// previous version.

// modUpdate is an installed mod and the files uploaded after the one installed, newest first.
type modUpdate struct {
	entry *Entry
	files []RemoteFile
}

// newerFiles keeps the files uploaded after the installed one.
func newerFiles(mod *Mod, files []RemoteFile) []RemoteFile {
	since, err := time.Parse(time.RFC3339, mod.RemoteDate)
	if err != nil {
		if since, err = time.Parse(time.RFC3339, mod.Installed); err != nil {
			return nil
		}
	}
	var newer []RemoteFile
	for _, file := range files {
		if added := file.added(); !added.IsZero() && added.After(since) && file.Name != mod.RemoteFile {
			newer = append(newer, file)
		}
	}
	sort.SliceStable(newer, func(i, j int) bool { return newer[i].added().After(newer[j].added()) })
	return newer
}

// adoptRemote finds the GameBanana number of mods downloaded before dlmod kept it: a mod whose
// name is a catalog mod's (as dlmod names downloads) and whose source file is one of that mod's
// files. It asks for files only when the name matches, so it costs a request per such mod.
func (s *Store) adoptRemote(entries []*Entry, catalog []RemoteMod, list func(string) ([]RemoteFile, error)) int {
	byName := map[string][]RemoteMod{}
	for _, mod := range catalog {
		byName[strings.ToLower(remoteModName(mod))] = append(byName[strings.ToLower(remoteModName(mod))], mod)
	}
	adopted := 0
	for _, entry := range entries {
		mod := entry.Mod
		if mod == nil || mod.RemoteID != "" || mod.Source == "" {
			continue
		}
		for _, candidate := range byName[strings.ToLower(mod.Name)] {
			files, err := list(candidate.ID)
			if err != nil {
				continue
			}
			for _, file := range files {
				if strings.EqualFold(strings.TrimSpace(unsafeName.ReplaceAllString(file.Name, "_")), mod.Source) ||
					strings.EqualFold(file.Name, mod.Source) {
					mod.RemoteID, mod.RemoteFile, mod.RemoteDate = candidate.ID, file.Name, file.Added
					adopted++
					break
				}
			}
			if mod.RemoteID != "" {
				break
			}
		}
	}
	return adopted
}

// checkUpdates asks for the files of every mod downloaded from GameBanana and records which have
// new files. Mods that share a GameBanana number (variants of one download) are asked about once.
func (s *Store) checkUpdates(entries []*Entry, list func(string) ([]RemoteFile, error)) ([]modUpdate, []error) {
	var found []modUpdate
	var problems []error
	listed := map[string][]RemoteFile{}
	for _, entry := range entries {
		mod := entry.Mod
		if mod == nil || mod.RemoteID == "" {
			continue
		}
		files, seen := listed[mod.RemoteID]
		if !seen {
			var err error
			if files, err = list(mod.RemoteID); err != nil {
				problems = append(problems, fmt.Errorf("%s: %v", mod.Name, err))
				continue
			}
			listed[mod.RemoteID] = files
		}
		newer := newerFiles(mod, files)
		mod.NewFile = ""
		if len(newer) > 0 {
			mod.NewFile = newer[0].Name
			found = append(found, modUpdate{entry, newer})
		}
	}
	return found, problems
}

func updatesCommand(p prompter, store *Store, args []string) error {
	entries, err := store.entries()
	if err != nil {
		return err
	}
	if len(args) == 0 {
		return reportUpdates(p, store, entries)
	}
	entry, err := resolve(entries, strings.Join(args, " "))
	if err != nil {
		return err
	}
	return store.updateFromRemote(p, entry, modFiles)
}

// reportUpdates checks every downloaded mod and lists the ones with new files.
func reportUpdates(p prompter, store *Store, entries []*Entry) error {
	if catalog, _, err := loadCatalog(store.game, false); err == nil {
		if adopted := store.adoptRemote(entries, catalog, modFiles); adopted > 0 {
			p.say("Found the GameBanana pages of %s installed before dlmod kept track of them.", plural(adopted, "%d mod", "%d mods"))
		}
	}
	tracked := 0
	for _, entry := range entries {
		if entry.Mod != nil && entry.Mod.RemoteID != "" {
			tracked++
		}
	}
	if tracked == 0 {
		store.save()
		p.say("No installed mod came from GameBanana through dlmod (dlmod get, or b in the full-screen view), " +
			"so there is nothing to check.")
		return nil
	}
	found, problems := store.checkUpdates(entries, modFiles)
	if err := store.save(); err != nil {
		return err
	}
	for _, problem := range problems {
		p.say("Warning: %v", problem)
	}
	if len(found) == 0 {
		p.say("No new files: the %s from GameBanana %s up to date.", plural(tracked, "%d mod", "%d mods"),
			map[bool]string{true: "is", false: "are"}[tracked == 1])
		return nil
	}
	for _, update := range found {
		newest := update.files[0]
		p.say("New file for '%s': %s, uploaded %s%s.", update.entry.Name(), newest.Name,
			newest.added().Local().Format("2 Jan 2006"), plural(len(update.files)-1, " (and %d more)", " (and %d more)"))
		if text := strings.TrimSpace(newest.Description); text != "" {
			p.say("  %s", truncate(strings.Join(strings.Fields(text), " "), 200))
		}
	}
	p.say("A new file can be an update or an optional extra. Install one with: dlmod updates <mod>")
	return nil
}

// updateFromRemote installs a new file of a downloaded mod as its new version: the current files
// stay as a switched-off previous version, and the new one takes the mod's slot.
func (s *Store) updateFromRemote(p prompter, entry *Entry, list func(string) ([]RemoteFile, error)) error {
	mod := entry.Mod
	if mod == nil || mod.RemoteID == "" {
		return fmt.Errorf("'%s' was not downloaded from GameBanana through dlmod; run dlmod updates first, "+
			"which finds older downloads too", entry.Name())
	}
	files, err := list(mod.RemoteID)
	if err != nil {
		return err
	}
	newer := newerFiles(mod, files)
	if len(newer) == 0 {
		mod.NewFile = ""
		s.save()
		p.say("'%s' has no new file on GameBanana.", entry.Name())
		return nil
	}
	file := newer[0]
	if len(newer) > 1 {
		labels := make([]string, len(newer))
		for i, candidate := range newer {
			labels[i] = fmt.Sprintf("%s (%s, %s)", candidate.Name, formatSize(candidate.Size),
				candidate.added().Local().Format("2 Jan 2006"))
		}
		index, all, ok := p.choose(fmt.Sprintf("'%s' has %d new files. Install which one?", entry.Name(), len(newer)), labels)
		if !ok {
			return errors.New("nothing installed")
		}
		if !all {
			file = newer[index]
		}
	}
	question := fmt.Sprintf("Install %s (%s) as the new version of '%s'? The current files stay as a switched-off "+
		"previous version.", file.Name, formatSize(file.Size), entry.Name())
	if text := strings.TrimSpace(file.Description); text != "" {
		question = fmt.Sprintf("%s says: %s\n%s", file.Name, truncate(strings.Join(strings.Fields(text), " "), 300), question)
	}
	if !p.confirm(question, true) {
		return errors.New("nothing installed")
	}
	saved, err := downloadMod(s.game, file, p)
	if err != nil {
		return err
	}
	defer os.Remove(saved)

	name, slot, wasOn := mod.Name, entry.Slot, entry.Enabled()
	if wasOn {
		if err := s.disable(entry); err != nil {
			return err
		}
	}
	// The previous version is no longer checked: the new one carries the GameBanana page on.
	remoteID := mod.RemoteID
	mod.Name, mod.NewFile, mod.RemoteID = previousName(name), "", ""
	if err := s.save(); err != nil {
		return err
	}
	before := map[int]bool{}
	for _, known := range s.manifest.Mods {
		before[known.ID] = true
	}
	s.origin = &remoteOrigin{remoteID, file.Name, file.Added}
	err = s.install(p, saved, name)
	s.origin = nil
	if err != nil {
		return err
	}
	// The new version goes where the old one loaded, so the load order stays as it was.
	if !wasOn {
		return nil
	}
	entries, err := s.entries()
	if err != nil {
		return err
	}
	for _, installed := range entries {
		if installed.Mod != nil && !before[installed.Mod.ID] && installed.Enabled() && installed.Slot != slot {
			if _, err := s.moveMod(installed, slot); err != nil {
				return err
			}
			p.say("'%s' loads as pak%02d, where the previous version was.", name, slot)
			break
		}
	}
	return nil
}

// previousName marks the switched-off old version of an updated mod.
func previousName(name string) string {
	if strings.HasSuffix(name, " (previous version)") {
		return name
	}
	return name + " (previous version)"
}
