package main

import (
	"errors"
	"fmt"
	"path"
	"strings"

	"github.com/MrHakan/deadlock-modkit/tools/dlmod/source2"
)

// Older hero models. Game updates add settings to the heroes' models: cameras, the health bar's
// position, sounds tied to animations, the hero select scene, damage numbers and attachment
// points for new effects. A model mod made before such an update still works but lacks them.
// "dlmod upgrade" copies what the game's model of the same path has and the mod's lacks, and
// changes nothing the mod has; the original stays as a switched-off version.

func isHeroModel(name string) bool {
	name = strings.ToLower(name)
	return strings.HasPrefix(name, "models/heroes") && strings.HasSuffix(name, ".vmdl_c")
}

// heroModelGaps compares a mod's hero model with the game's model of the same path.
func heroModelGaps(data []byte, files *gameFiles, name string) (source2.ModelGaps, bool) {
	if !isHeroModel(name) {
		return source2.ModelGaps{}, false
	}
	if _, ok := files.crc[name]; !ok {
		return source2.ModelGaps{}, false
	}
	gameData, err := files.read(name)
	if err != nil {
		return source2.ModelGaps{}, false
	}
	gaps, err := source2.CompareModels(data, gameData)
	return gaps, err == nil && gaps.Any()
}

func describeGaps(gaps source2.ModelGaps) string {
	var parts []string
	names := map[string]string{
		"CitadelCameraSettings_t": "cameras", "AttachmentCameraData": "attachment cameras",
		"CitadelUnitStatusSettings_t": "health bar position", "TaggedSoundSettings_t": "animation sounds",
		"CitadelModelSceneData_t": "hero select scene", "CitadelModelDamageNumberSettings_t": "damage numbers",
	}
	for _, key := range gaps.Settings {
		parts = append(parts, names[key])
	}
	if len(gaps.Attachments) > 0 {
		parts = append(parts, plural(len(gaps.Attachments), "%d attachment point", "%d attachment points"))
	}
	return strings.Join(parts, ", ")
}

func upgradeCommand(p prompter, store *Store, args []string) error {
	if len(args) != 1 {
		return errors.New("name the mod to bring up to date, or all: dlmod upgrade 3, dlmod upgrade all")
	}
	entries, err := store.entries()
	if err != nil {
		return err
	}
	var chosen []*Entry
	if strings.EqualFold(args[0], "all") {
		for _, entry := range entries {
			if entry.Enabled() && entry.Err == nil {
				for _, file := range entry.Paths {
					if isHeroModel(file) {
						chosen = append(chosen, entry)
						break
					}
				}
			}
		}
	} else {
		entry, err := resolve(entries, args[0])
		if err != nil {
			return err
		}
		if !entry.Enabled() {
			return fmt.Errorf("'%s' is off; switch it on first", entry.Name())
		}
		chosen = []*Entry{entry}
	}
	updated := 0
	for _, entry := range chosen {
		done, err := store.upgradeModels(p, entry)
		if err != nil {
			return fmt.Errorf("'%s': %v", entry.Name(), err)
		}
		if done {
			updated++
		}
	}
	if updated == 0 {
		p.say("No hero model lacks anything the game's models have.")
	}
	return nil
}

// upgradeModels installs a copy of the mod whose hero models have what the game's gained.
func (s *Store) upgradeModels(p prompter, entry *Entry) (bool, error) {
	files, err := openGameFiles(s.game)
	if err != nil {
		return false, err
	}
	contents, err := readModFiles(entry, nil)
	if err != nil {
		return false, err
	}
	var changes []string
	for name, data := range contents {
		lower := strings.ToLower(name)
		if _, ok := heroModelGaps(data, files, lower); !ok {
			continue
		}
		gameData, err := files.read(lower)
		if err != nil {
			return false, err
		}
		updated, gaps, err := source2.RestoreModelSettings(data, gameData)
		if err != nil {
			return false, fmt.Errorf("%s: %v", path.Base(name), err)
		}
		if after, err := source2.CompareModels(updated, gameData); err != nil || after.Any() {
			return false, fmt.Errorf("%s still lacks what the game's model has after the update; nothing was changed", path.Base(name))
		}
		contents[name] = updated
		changes = append(changes, fmt.Sprintf("%s: %s", path.Base(name), describeGaps(gaps)))
	}
	if len(changes) == 0 {
		return false, nil
	}
	name := entry.Name()
	old, err := s.installDerived(p, entry, contents, "updated model", "before model update")
	if err != nil {
		return false, err
	}
	p.say("Brought '%s' up to date (%s). The original is kept, switched off, as '%s'.", name, strings.Join(changes, "; "), old)
	return true, nil
}
