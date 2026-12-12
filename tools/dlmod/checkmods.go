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
	"sync"
	"time"

	"github.com/MrHakan/deadlock-modkit/tools/dlmod/source2"
)

// Checking mods after a game update. A VPK lists the CRC-32 of every file it holds, the game's
// own archive included. When dlmod installs a mod it notes the game's CRC of each file the mod
// replaces (its baseline); after an update, a file whose CRC in the game is no longer the noted
// one was changed by Valve, so the mod's copy is older than the game's.
//
// An old copy of a picture, model or sound still loads; it can only look or sound out of date.
// An old copy of an interface layout or script, of gameplay data or of sound events replaces the
// game's newer one whole and can stop the game from starting or break the HUD. Repairing a mod
// leaves those out: a fixed copy is installed in the mod's slot and the original is kept as a
// switched-off version. Models are also compared with the game's skeleton (bones the game's
// animations need), and models and materials with what they load (references to files that
// neither the game nor a mod has).

// riskyStale are the kinds of file whose old copies can stop the game or break the interface.
var riskyStale = map[string]bool{
	".vxml_c": true, ".vjs_c": true, ".vts_c": true, ".vcss_c": true, // panorama layouts, scripts, styles
	".vdata_c":    true, // gameplay data: abilities, heroes, items
	".vsndevts_c": true, // sound events
}

func isRisky(file string) bool { return riskyStale[strings.ToLower(path.Ext(file))] }

const (
	healthWorks = iota
	healthLook
	healthRepairable
	healthAuthor
)

var healthNames = []string{"works", "worth a look", "can be repaired", "needs its author"}

// modHealth is what checking found about one mod.
type modHealth struct {
	entry    *Entry
	verdict  int
	replaced int      // files the mod replaces (the rest it adds)
	stale    []string // replaced files the game changed since the mod was installed
	drop     []string // of those, the ones a repair leaves out
	unknown  bool     // installed on an earlier build without a baseline: changes cannot be told
	missing  []string // files the mod's models and materials load that nothing provides
	bones    []string // "model: bone, bone" for models that lack bones of the game's model
	models   []string // "model (what it lacks)" for hero models older than the game's: dlmod upgrade
}

func (h *modHealth) worse(verdict int) {
	h.verdict = max(h.verdict, verdict)
}

func (h *modHealth) reasons() []string {
	var out []string
	if len(h.drop) > 0 {
		out = append(out, fmt.Sprintf("older copies of %s, which the game changed since; old ones can stop it from starting "+
			"(a repair leaves them out)", describePaths(h.drop)))
	}
	if others := len(h.stale) - len(h.drop); others > 0 {
		kept := make([]string, 0, others)
		for _, file := range h.stale {
			if !isRisky(file) {
				kept = append(kept, file)
			}
		}
		out = append(out, fmt.Sprintf("older copies of %s, which the game changed since; they still load but may look out of date",
			describePaths(kept)))
	}
	if h.unknown {
		out = append(out, fmt.Sprintf("installed on build %d, before dlmod noted the game's files, so changes cannot be told; "+
			"it replaces %s", h.entry.Mod.GameVersion, plural(h.replaced, "%d game file", "%d game files")))
	}
	for _, line := range h.bones {
		out = append(out, "a model without bones the game's animations move: "+line)
	}
	if len(h.missing) > 0 {
		out = append(out, "loads files that neither the game nor your mods have: "+describePaths(h.missing))
	}
	for _, line := range h.models {
		out = append(out, "an older hero model that lacks what game updates added since: "+line+"; dlmod upgrade adds it")
	}
	return out
}

// gameFiles is the game's own archive: every file and its CRC. Opening it reads its tree only.
type gameFiles struct {
	citadel *source2.VPKIndex
	core    *source2.VPKIndex
	crc     map[string]uint32 // lowercase path
}

var gameFilesCache struct {
	mu    sync.Mutex // the studio opens the files from several requests at once
	key   string
	files *gameFiles
}

func openGameFiles(game Game) (*gameFiles, error) {
	dir := filepath.Join(game.Citadel(), "pak01_dir.vpk")
	info, err := os.Stat(dir)
	if err != nil {
		return nil, fmt.Errorf("the game's archive (%s) was not found", dir)
	}
	key := fmt.Sprintf("%s|%d|%d", dir, info.Size(), info.ModTime().UnixNano())
	gameFilesCache.mu.Lock()
	defer gameFilesCache.mu.Unlock()
	if gameFilesCache.key == key {
		return gameFilesCache.files, nil
	}
	files := &gameFiles{crc: map[string]uint32{}}
	if files.citadel, err = source2.OpenVPK(dir); err != nil {
		return nil, err
	}
	for name, entry := range files.citadel.Files {
		files.crc[strings.ToLower(name)] = entry.CRC
	}
	// core holds the engine's shared files, which mods also load.
	if core, err := source2.OpenVPK(filepath.Join(game.Root, "game", "core", "pak01_dir.vpk")); err == nil {
		files.core = core
		for name, entry := range core.Files {
			if _, ok := files.crc[strings.ToLower(name)]; !ok {
				files.crc[strings.ToLower(name)] = entry.CRC
			}
		}
	}
	gameFilesCache.key, gameFilesCache.files = key, files
	return files, nil
}

func (g *gameFiles) read(name string) ([]byte, error) {
	if _, ok := g.citadel.Files[name]; ok {
		return g.citadel.Read(name)
	}
	if g.core != nil {
		if _, ok := g.core.Files[name]; ok {
			return g.core.Read(name)
		}
	}
	return nil, fmt.Errorf("%s is not in the game", name)
}

// baseline is the game's CRC of each file a mod replaces, as it was when the mod was installed.
type baseline struct {
	Build int               `json:"build"`
	CRC   map[string]uint32 `json:"crc"`
}

func (s *Store) baselineFile(mod *Mod) string {
	return filepath.Join(s.game.StateDir(), "baseline", strconv.Itoa(mod.ID)+".json")
}

func (s *Store) loadBaseline(mod *Mod) (*baseline, bool) {
	data, err := os.ReadFile(s.baselineFile(mod))
	if err != nil {
		return nil, false
	}
	var b baseline
	if json.Unmarshal(data, &b) != nil || b.CRC == nil {
		return nil, false
	}
	return &b, true
}

func (s *Store) saveBaseline(mod *Mod, b *baseline) error {
	if err := os.MkdirAll(filepath.Dir(s.baselineFile(mod)), 0o755); err != nil {
		return err
	}
	data, err := json.Marshal(b)
	if err != nil {
		return err
	}
	return writeFileAtomic(s.baselineFile(mod), data)
}

// recordBaseline notes the game's CRC of each file a mod replaces. Without the game's archive
// (or in tests) there is nothing to note, and checking later says so.
func (s *Store) recordBaseline(mod *Mod, paths []string) {
	files, err := openGameFiles(s.game)
	if err != nil {
		return
	}
	b := &baseline{Build: s.game.Version(), CRC: map[string]uint32{}}
	for _, file := range paths {
		if crc, ok := files.crc[strings.ToLower(file)]; ok {
			b.CRC[strings.ToLower(file)] = crc
		}
	}
	s.saveBaseline(mod, b)
}

// checkMods looks at every switched-on mod.
func (s *Store) checkMods(entries []*Entry) ([]*modHealth, error) {
	files, err := openGameFiles(s.game)
	if err != nil {
		return nil, err
	}
	current := s.game.Version()
	provided := map[string]bool{} // what the switched-on mods add
	for _, entry := range entries {
		if entry.Enabled() {
			for _, file := range entry.Paths {
				provided[strings.ToLower(file)] = true
			}
		}
	}
	var results []*modHealth
	for _, entry := range entries {
		if !entry.Enabled() || entry.Err != nil {
			continue
		}
		health := &modHealth{entry: entry}
		var known *baseline
		if entry.Mod != nil {
			if b, ok := s.loadBaseline(entry.Mod); ok {
				known = b
			} else if entry.Mod.GameVersion > 0 && entry.Mod.GameVersion == current {
				// Installed on this build: the game's files now are the ones it was made against.
				s.recordBaseline(entry.Mod, entry.Paths)
				known, _ = s.loadBaseline(entry.Mod)
			}
		}
		for _, file := range entry.Paths {
			name := strings.ToLower(file)
			crc, inGame := files.crc[name]
			if !inGame {
				continue
			}
			health.replaced++
			if known == nil {
				continue
			}
			if was, ok := known.CRC[name]; ok && was != crc {
				health.stale = append(health.stale, name)
				if isRisky(name) {
					health.drop = append(health.drop, name)
				}
			}
		}
		if known == nil && health.replaced > 0 && entry.Mod != nil && entry.Mod.GameVersion > 0 && entry.Mod.GameVersion != current {
			health.unknown = true
		}
		s.checkContents(health, files, provided)
		switch {
		case len(health.bones) > 0 || len(health.missing) > 0:
			health.worse(healthAuthor)
		}
		if len(health.drop) > 0 {
			health.worse(healthRepairable)
		}
		if len(health.stale) > len(health.drop) || health.unknown {
			health.worse(healthLook)
		}
		results = append(results, health)
	}
	return results, nil
}

// checkContents reads a mod's models and materials: each model must have the bones of the
// game's model it replaces, and each file they load must be in the game or a mod.
func (s *Store) checkContents(health *modHealth, files *gameFiles, provided map[string]bool) {
	var wanted []string
	for _, file := range health.entry.Paths {
		switch strings.ToLower(path.Ext(file)) {
		case ".vmdl_c", ".vmat_c":
			wanted = append(wanted, file)
		}
	}
	if len(wanted) == 0 {
		return
	}
	index, err := source2.OpenVPK(health.entry.Files[0])
	if err != nil {
		return
	}
	names := map[string]string{}
	for name := range index.Files {
		names[strings.ToLower(name)] = name
	}
	missing := map[string]bool{}
	for _, file := range wanted {
		name, ok := names[strings.ToLower(file)]
		if !ok {
			continue
		}
		data, err := index.Read(name)
		if err != nil {
			continue
		}
		resource, err := source2.DecodeResource(data)
		if err != nil {
			continue
		}
		refs, _ := source2.ReadReferences(resource.Block("RERL"))
		for _, ref := range refs {
			target := strings.ToLower(ref.Name)
			if !checkableReference(target) {
				continue
			}
			if !strings.HasSuffix(target, "_c") {
				target += "_c"
			}
			if _, inGame := files.crc[target]; !inGame && !provided[target] {
				missing[target] = true
			}
		}
		if strings.HasSuffix(strings.ToLower(file), ".vmdl_c") {
			if gaps, ok := heroModelGaps(data, files, strings.ToLower(file)); ok {
				health.models = append(health.models, fmt.Sprintf("%s (%s)", path.Base(file), describeGaps(gaps)))
			}
			if lacking := missingBones(resource, files, strings.ToLower(file)); len(lacking) > 0 {
				shown := lacking
				if len(shown) > 4 {
					shown = append(append([]string(nil), shown[:4]...), fmt.Sprintf("and %d more", len(lacking)-4))
				}
				health.bones = append(health.bones, fmt.Sprintf("%s (%s)", path.Base(file), strings.Join(shown, ", ")))
			}
		}
	}
	for target := range missing {
		health.missing = append(health.missing, target)
	}
	sort.Strings(health.missing)
}

// checkableReference keeps references to kinds of file that are always shipped compiled, so a
// missing one is a real gap and not a source file the compiler used.
func checkableReference(name string) bool {
	switch strings.TrimSuffix(path.Ext(name), "_c") {
	case ".vmat", ".vtex", ".vmdl", ".vpcf", ".vanmgrph", ".vmesh", ".vphys", ".vsnd":
		return true
	}
	return false
}

// missingBones lists the bones of the game's model that a replacement lacks. The game plays its
// own animations on the replacement, so a bone it moves that the model does not have is lost.
func missingBones(resource *source2.Resource, files *gameFiles, name string) []string {
	if _, ok := files.crc[name]; !ok {
		return nil
	}
	theirs, err := skeletonNames(resource)
	if err != nil || len(theirs) == 0 {
		return nil
	}
	data, err := files.read(name)
	if err != nil {
		return nil
	}
	gameResource, err := source2.DecodeResource(data)
	if err != nil {
		return nil
	}
	ours, err := skeletonNames(gameResource)
	if err != nil {
		return nil
	}
	have := map[string]bool{}
	for _, bone := range theirs {
		have[strings.ToLower(bone)] = true
	}
	var lacking []string
	for _, bone := range ours {
		if !have[strings.ToLower(bone)] {
			lacking = append(lacking, bone)
		}
	}
	return lacking
}

func skeletonNames(resource *source2.Resource) ([]string, error) {
	data, _, err := source2.ReadKV3(resource.Block("DATA"))
	if err != nil {
		return nil, err
	}
	skeleton := data.Get("m_modelSkeleton")
	if skeleton == nil || skeleton.Get("m_boneName") == nil {
		return nil, errors.New("no skeleton")
	}
	var names []string
	for _, bone := range skeleton.Get("m_boneName").Items {
		names = append(names, bone.S)
	}
	return names, nil
}

func checkCommand(p prompter, store *Store) error {
	entries, err := store.entries()
	if err != nil {
		return err
	}
	results, err := store.checkMods(entries)
	if err != nil {
		return err
	}
	reportHealth(p, results, store.game.Version())
	return nil
}

func reportHealth(p prompter, results []*modHealth, build int) {
	if len(results) == 0 {
		p.say("No switched-on mods to check.")
		return
	}
	counts := make([]int, len(healthNames))
	repairable := 0
	for _, health := range results {
		counts[health.verdict]++
		if len(health.drop) > 0 {
			repairable++
		}
		if health.verdict == healthWorks && len(health.models) == 0 {
			continue
		}
		label := "Warning"
		if health.verdict == healthLook {
			label = "Look"
		}
		if health.verdict == healthWorks {
			label = "Update"
		}
		verdict := healthNames[health.verdict]
		if health.verdict == healthWorks {
			verdict = "works and can be updated"
		}
		p.say("%s: pak%02d '%s' %s:", label, health.entry.Slot, health.entry.Name(), verdict)
		for _, reason := range health.reasons() {
			p.say("  - %s", reason)
		}
	}
	summary := []string{}
	for verdict, count := range counts {
		if count > 0 {
			summary = append(summary, fmt.Sprintf("%d %s", count, healthNames[verdict]))
		}
	}
	p.say("Checked %s against build %d: %s.", plural(len(results), "%d mod", "%d mods"), build, strings.Join(summary, ", "))
	if repairable > 0 {
		p.say("%s can be repaired: dlmod fix <mod>, or dlmod fix all. The original stays as a switched-off version.",
			plural(repairable, "%d mod", "%d mods"))
	}
	updatable := 0
	for _, health := range results {
		if len(health.models) > 0 {
			updatable++
		}
	}
	if updatable > 0 {
		p.say("%s older hero models: dlmod upgrade <mod>, or dlmod upgrade all, adds what the game's models gained "+
			"(cameras, health bar position, sounds, hero select scene, attachment points).", plural(updatable, "%d mod has", "%d mods have"))
	}
	if counts[healthAuthor] > 0 {
		p.say("Mods that need their author still load; look for a newer version (dlmod updates) or switch them off if something is wrong.")
	}
}

func fixCommand(p prompter, store *Store, args []string) error {
	if len(args) != 1 {
		return errors.New("name the mod to repair, or all: dlmod fix 3, dlmod fix all")
	}
	entries, err := store.entries()
	if err != nil {
		return err
	}
	results, err := store.checkMods(entries)
	if err != nil {
		return err
	}
	var chosen []*modHealth
	if strings.EqualFold(args[0], "all") {
		for _, health := range results {
			if len(health.drop) > 0 {
				chosen = append(chosen, health)
			}
		}
		if len(chosen) == 0 {
			p.say("No mod needs repairing.")
			return nil
		}
	} else {
		entry, err := resolve(entries, args[0])
		if err != nil {
			return err
		}
		for _, health := range results {
			if health.entry == entry {
				chosen = append(chosen, health)
			}
		}
		if len(chosen) == 0 || len(chosen[0].drop) == 0 {
			return fmt.Errorf("'%s' has nothing a repair can fix; dlmod check says why", entry.Name())
		}
	}
	for _, health := range chosen {
		if err := store.repair(p, health); err != nil {
			return fmt.Errorf("'%s': %v", health.entry.Name(), err)
		}
	}
	return nil
}

// repair installs a copy of the mod without its stale interface, data and sound event files, in
// the mod's slot; the original is kept as a switched-off version.
func (s *Store) repair(p prompter, health *modHealth) error {
	drop := map[string]bool{}
	for _, file := range health.drop {
		drop[file] = true
	}
	files, err := readModFiles(health.entry, func(name string) bool { return !drop[strings.ToLower(name)] })
	if err != nil {
		return err
	}
	if len(files) == 0 {
		return errors.New("every file it has is out of date; switch it off and look for a newer version")
	}
	name := health.entry.Name()
	old, err := s.installDerived(p, health.entry, files, "repaired", "before repair")
	if err != nil {
		return err
	}
	p.say("Repaired '%s': left out %s. The original is kept, switched off, as '%s'.", name, describePaths(health.drop), old)
	return nil
}

// readModFiles reads the files of a mod that keep accepts (all of them when keep is nil).
func readModFiles(entry *Entry, keep func(name string) bool) (map[string][]byte, error) {
	index, err := source2.OpenVPK(entry.Files[0])
	if err != nil {
		return nil, err
	}
	files := map[string][]byte{}
	for name := range index.Files {
		if keep != nil && !keep(name) {
			continue
		}
		data, err := index.Read(name)
		if err != nil {
			return nil, err
		}
		files[name] = data
	}
	return files, nil
}

// suffixed names a version of a mod: its name without an earlier version's note, then this one's.
func suffixed(name, note string) string {
	for _, earlier := range []string{"repaired", "before repair", "updated model", "before model update"} {
		name = strings.TrimSuffix(name, " ("+earlier+")")
	}
	return name + " (" + note + ")"
}

// installDerived installs files made from a switched-on mod as its new version in its slot and
// keeps the mod, switched off, as the old version. The new version carries the mod's GameBanana
// page, build and baseline on (its files are as old as the mod's). It returns the old version's
// new name.
func (s *Store) installDerived(p prompter, entry *Entry, files map[string][]byte, newNote, oldNote string) (string, error) {
	if entry.Mod == nil { // added by hand: give it a record, so the original can be kept
		entry.Mod = &Mod{ID: s.manifest.NextID, Name: entry.Name(), Slot: entry.Slot, Enabled: true}
		s.manifest.NextID++
		s.manifest.Mods = append(s.manifest.Mods, entry.Mod)
	}
	old := entry.Mod
	oldBaseline, hadBaseline := s.loadBaseline(old)
	if err := os.MkdirAll(s.game.StateDir(), 0o755); err != nil {
		return "", err
	}
	staging, err := os.MkdirTemp(s.game.StateDir(), "derived-")
	if err != nil {
		return "", err
	}
	defer os.RemoveAll(staging)
	file := filepath.Join(staging, "derived.vpk")
	if err := os.WriteFile(file, source2.WriteVPK(files), 0o644); err != nil {
		return "", err
	}
	name, slot, wasOn := old.Name, entry.Slot, entry.Enabled()
	if wasOn {
		if err := s.disable(entry); err != nil {
			return "", err
		}
	}
	old.Name = suffixed(name, oldNote)
	origin := &remoteOrigin{old.RemoteID, old.RemoteFile, old.RemoteDate}
	old.RemoteID, old.NewFile = "", ""
	if err := s.save(); err != nil {
		return "", err
	}
	before := map[int]bool{}
	for _, mod := range s.manifest.Mods {
		before[mod.ID] = true
	}
	if origin.id != "" {
		s.origin = origin
	}
	err = s.install(p, file, suffixed(name, newNote))
	s.origin = nil
	if err != nil {
		return "", err
	}
	entries, err := s.entries()
	if err != nil {
		return "", err
	}
	for _, derived := range entries {
		if derived.Mod == nil || before[derived.Mod.ID] {
			continue
		}
		if hadBaseline {
			kept := &baseline{Build: oldBaseline.Build, CRC: map[string]uint32{}}
			for _, path := range derived.Paths {
				if crc, ok := oldBaseline.CRC[strings.ToLower(path)]; ok {
					kept.CRC[strings.ToLower(path)] = crc
				}
			}
			s.saveBaseline(derived.Mod, kept)
		} else {
			os.Remove(s.baselineFile(derived.Mod)) // as unknown as the original's
		}
		derived.Mod.GameVersion = old.GameVersion
		if err := s.save(); err != nil {
			return "", err
		}
		if wasOn && derived.Enabled() && derived.Slot != slot {
			if _, err := s.moveMod(derived, slot); err != nil {
				return "", err
			}
		}
		return old.Name, nil
	}
	return "", errors.New("the new version was not installed")
}

// gameUpdated reports whether the game's build differs from the one the last check saw, and
// remembers the current one.
func (s *Store) gameUpdated() bool {
	file := filepath.Join(s.game.StateDir(), "checked-build")
	current := s.game.Version()
	data, _ := os.ReadFile(file)
	first, _, _ := strings.Cut(string(data), "\n")
	seen, _ := strconv.Atoi(strings.TrimSpace(first))
	if current > 0 && seen != current {
		os.MkdirAll(s.game.StateDir(), 0o755)
		os.WriteFile(file, []byte(strconv.Itoa(current)+"\n"+time.Now().UTC().Format(time.RFC3339)+"\n"), 0o644)
		return seen != 0
	}
	return false
}
