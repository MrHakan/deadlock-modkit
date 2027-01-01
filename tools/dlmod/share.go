package main

import (
	"bytes"
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"errors"
	"fmt"
	"hash/crc32"
	"io"
	"math/big"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"slices"
	"sort"
	"strconv"
	"strings"
	"unicode"
)

// Sharing mods. "dlmod share" turns the mods that are on into one line of text, and a friend who
// pastes it into dlmod (or runs "dlmod get <code>") gets the same mods in the same load order. The
// code holds no mod files: it says which GameBanana file each mod came from, and dlmod downloads
// them from there. Mods that are not online (the person's own, or files from elsewhere) travel as a
// name only, so that the friend is told what is missing.
//
// A code is codePrefix and a number in base 62, which a chat neither formats nor breaks. The
// number's bytes are: the version, the set's name, the number of mods, each mod, and the CRC-32 of
// all that, which tells a code that was cut short or mistyped.

const (
	codePrefix  = "DLMOD"
	codeVersion = 1
	maxCode     = 16 << 10 // characters; 99 mods with long names stay well below
	maxNameLen  = 40       // characters of a name kept in a code
)

// What a mod in a code is.
const (
	sharedMissing = iota // only its name: it cannot be downloaded
	sharedBanana         // a file on GameBanana
	sharedHUD            // this project's HUD and Olde chat, which each game build has its own file of
	sharedChat
)

type sharedMod struct {
	kind  byte
	title string  // sharedMissing: its name
	id    uint64  // sharedBanana: the GameBanana number,
	file  [4]byte // the start of the file name's SHA-256,
	sum   [6]byte // and of any mod's own, which tells variants in one archive apart and finds mods that are here
}

// sharedSet is what a code holds: the mods, the one that loads first in front.
type sharedSet struct {
	name string // the profile they were, if any
	mods []sharedMod
}

func (set sharedSet) encode() string {
	data := []byte{codeVersion}
	text := func(s string) {
		s = cleanName(s)
		data = append(binary.AppendUvarint(data, uint64(len(s))), s...)
	}
	text(set.name)
	data = binary.AppendUvarint(data, uint64(len(set.mods)))
	for _, mod := range set.mods {
		data = append(data, mod.kind)
		switch mod.kind {
		case sharedMissing:
			text(mod.title)
			data = append(data, mod.sum[:]...)
		case sharedBanana:
			data = binary.AppendUvarint(data, mod.id)
			data = append(append(data, mod.file[:]...), mod.sum[:]...)
		}
	}
	data = binary.BigEndian.AppendUint32(data, crc32.ChecksumIEEE(data))
	return codePrefix + new(big.Int).SetBytes(data).Text(62) // the version is never 0, so no byte is lost
}

var (
	errBadCode = errors.New("this code is not complete; copy all of it and try again")
	errNewCode = errors.New("this code was made with a newer dlmod; update yours first (v, or dlmod selfupdate)")
)

// decodeSet reads the characters after codePrefix.
func decodeSet(digits string) (sharedSet, error) {
	var set sharedSet
	number, ok := new(big.Int).SetString(digits, 62)
	if !ok {
		return set, errBadCode
	}
	data := number.Bytes()
	if len(data) < 5 || crc32.ChecksumIEEE(data[:len(data)-4]) != binary.BigEndian.Uint32(data[len(data)-4:]) {
		return set, errBadCode
	}
	if data[0] != codeVersion {
		return set, errNewCode
	}
	r := bytes.NewReader(data[1 : len(data)-4])
	text := func() (string, error) {
		size, err := binary.ReadUvarint(r)
		if err != nil || size > uint64(r.Len()) {
			return "", errBadCode
		}
		raw := make([]byte, size)
		io.ReadFull(r, raw)
		return cleanName(string(raw)), nil
	}
	var err error
	if set.name, err = text(); err != nil {
		return set, err
	}
	count, err := binary.ReadUvarint(r)
	if err != nil || count > uint64(r.Len()) {
		return set, errBadCode
	}
	for ; count > 0; count-- {
		var mod sharedMod
		if mod.kind, err = r.ReadByte(); err != nil {
			return set, errBadCode
		}
		switch mod.kind {
		case sharedMissing:
			if mod.title, err = text(); err != nil {
				return set, err
			}
			if _, err := io.ReadFull(r, mod.sum[:]); err != nil {
				return set, errBadCode
			}
		case sharedBanana:
			if mod.id, err = binary.ReadUvarint(r); err != nil {
				return set, errBadCode
			}
			if _, err := io.ReadFull(r, mod.file[:]); err != nil {
				return set, errBadCode
			}
			if _, err := io.ReadFull(r, mod.sum[:]); err != nil {
				return set, errBadCode
			}
		case sharedHUD, sharedChat:
		default:
			return set, errBadCode
		}
		set.mods = append(set.mods, mod)
	}
	return set, nil
}

// cleanName makes a name from somebody else's code safe to print: no control characters, which
// could steer the terminal, and not too long.
func cleanName(name string) string {
	name = strings.Map(func(r rune) rune {
		if r == unicode.ReplacementChar || !unicode.IsPrint(r) {
			return ' '
		}
		return r
	}, name)
	return truncate(strings.Join(strings.Fields(name), " "), maxNameLen)
}

// findCode finds a code in pasted text, which can have words around it or line breaks inside it,
// as when it was copied from a narrow window. found with an error is a code that cannot be used.
func findCode(text string) (set sharedSet, found bool, err error) {
	if len(text) > maxCode {
		return set, false, nil
	}
	for {
		_, rest, ok := strings.Cut(text, codePrefix)
		if !ok {
			return set, found, err
		}
		digits := ""
		for i, field := range strings.Fields(rest) {
			end := strings.IndexFunc(field, func(r rune) bool {
				return !(r >= '0' && r <= '9' || r >= 'a' && r <= 'z' || r >= 'A' && r <= 'Z')
			})
			if i == 0 && !strings.HasPrefix(rest, field) {
				break // white space right after the prefix: a word, not a code
			}
			whole := end < 0
			if !whole {
				field = field[:end]
			}
			digits += field
			decoded, problem := decodeSet(digits)
			if problem == nil {
				return decoded, true, nil
			}
			if len(digits) >= 16 && (err == nil || problem == errNewCode) {
				found, err = true, problem
			}
			if !whole || i >= 100 {
				break
			}
		}
		text = rest
	}
}

func shortHash(text string) (short [4]byte) {
	sum := sha256.Sum256([]byte(text))
	copy(short[:], sum[:])
	return short
}

// --- making a code ---

// projectKind tells this project's own mods by the release file they were installed from.
func projectKind(mod *Mod) byte {
	switch {
	case hudAssetName.MatchString(mod.Source):
		return sharedHUD
	case chatAssetName.MatchString(mod.Source):
		return sharedChat
	}
	return sharedMissing
}

// expandMerged puts the mods a merged mod was made from in its place, since those can be
// downloaded. A merged mod whose originals are not all there any more stays as it is.
func expandMerged(chosen, all []*Entry) []*Entry {
	byID := map[int]*Entry{}
	for _, entry := range all {
		if entry.Mod != nil {
			byID[entry.Mod.ID] = entry
		}
	}
	var result []*Entry
	seen := map[*Entry]bool{}
	var add func(*Entry)
	add = func(entry *Entry) {
		if seen[entry] {
			return
		}
		seen[entry] = true
		if entry.Mod != nil && len(entry.Mod.MergedFrom) > 0 &&
			!slices.ContainsFunc(entry.Mod.MergedFrom, func(id int) bool { return byID[id] == nil }) {
			for _, id := range entry.Mod.MergedFrom {
				add(byID[id])
			}
			return
		}
		result = append(result, entry)
	}
	for _, entry := range chosen {
		add(entry)
	}
	return result
}

// shareMods makes a code of the mods that are on, or of a profile's. It also returns how many of
// them a friend can download and the names of the ones that are not online.
func (s *Store) shareMods(profile string) (code string, online int, offline []string, err error) {
	entries, err := s.entries()
	if err != nil {
		return "", 0, nil, err
	}
	var chosen []*Entry
	set := sharedSet{name: s.activeProfile(entries)}
	if profile != "" {
		key, ok := s.findProfile(profile)
		if !ok {
			return "", 0, nil, fmt.Errorf("there is no profile named %q", profile)
		}
		set.name = key
		for _, entry := range entries {
			if entry.Mod != nil && slices.Contains(s.manifest.Profiles[key], entry.Mod.ID) {
				chosen = append(chosen, entry)
			}
		}
	} else {
		for _, entry := range entries {
			if entry.Enabled() {
				chosen = append(chosen, entry)
			}
		}
	}
	if len(chosen) == 0 {
		return "", 0, nil, errors.New("no mod is on, so there is nothing to share")
	}
	chosen = expandMerged(chosen, entries)
	s.findOrigins(chosen)
	for _, entry := range chosen {
		shared := sharedMod{kind: sharedMissing, title: entry.Name()}
		if mod := entry.Mod; mod != nil {
			sum, _ := hex.DecodeString(mod.SHA256)
			copy(shared.sum[:], sum)
			if id, err := strconv.ParseUint(mod.RemoteID, 10, 64); err == nil {
				shared = sharedMod{kind: sharedBanana, id: id, file: shortHash(mod.RemoteFile), sum: shared.sum}
			} else if kind := projectKind(mod); kind != sharedMissing {
				shared = sharedMod{kind: kind}
			}
		}
		if shared.kind == sharedMissing {
			offline = append(offline, entry.Name())
		} else {
			online++
		}
		set.mods = append(set.mods, shared)
	}
	if online == 0 {
		return "", 0, offline, errors.New("none of these mods was downloaded from GameBanana with dlmod, so a friend's dlmod " +
			"could not find them. Mods you install with b, or with dlmod get, can be shared")
	}
	return set.encode(), online, offline, nil
}

// findOrigins looks up mods downloaded before dlmod kept their GameBanana page. Without a
// connection they stay unknown.
func (s *Store) findOrigins(entries []*Entry) {
	unknown := slices.DeleteFunc(slices.Clone(entries), func(entry *Entry) bool {
		mod := entry.Mod
		return mod == nil || mod.RemoteID != "" || mod.Source == "" || projectKind(mod) != sharedMissing
	})
	if len(unknown) == 0 {
		return
	}
	if catalog, _, err := loadCatalog(s.game, false); err == nil && s.adoptRemote(unknown, catalog, modFiles) > 0 {
		s.save()
	}
}

// quoted lists names as 'A', 'B' and 2 more.
func quoted(names []string, most int) string {
	shown := make([]string, 0, most)
	for _, name := range names[:min(len(names), most)] {
		shown = append(shown, "'"+name+"'")
	}
	return strings.Join(shown, ", ") + plural(len(names)-len(shown), " and %d more", " and %d more")
}

func offlineNote(offline []string) string {
	return fmt.Sprintf("Not from GameBanana, so your friend only sees the name: %s. If one is there, install it once with b "+
		"or dlmod get and make the code again.", quoted(offline, 5))
}

func shareCommand(ui *UI, store *Store, args []string) error {
	code, online, offline, err := store.shareMods(strings.Join(args, " "))
	if err != nil {
		return err
	}
	ui.say("%s\n", code)
	copied := ""
	if ui.interactive && copyText(code) == nil {
		copied = " It is copied."
	}
	ui.say("This code has %s.%s Your friend pastes it into the dlmod window, or runs: dlmod get <code>",
		plural(online, "%d mod", "%d mods"), copied)
	if len(offline) > 0 {
		ui.say("Warning: %s", offlineNote(offline))
	}
	return nil
}

// copyText puts text on the clipboard with the system's own tool. Tests replace it.
var copyText = func(text string) error {
	tools := [][]string{{"wl-copy"}, {"xclip", "-selection", "clipboard"}, {"xsel", "--clipboard", "--input"}}
	switch runtime.GOOS {
	case "windows":
		tools = [][]string{{"clip"}}
	case "darwin":
		tools = [][]string{{"pbcopy"}}
	}
	err := errors.New("no clipboard tool")
	for _, tool := range tools {
		command := exec.Command(tool[0], tool[1:]...)
		command.Stdin = strings.NewReader(text)
		if err = command.Run(); err == nil {
			return nil
		}
	}
	return err
}

// --- using a code ---

// incoming is a mod of a friend's code on its way in.
type incoming struct {
	sharedMod
	name    string       // what it is installed as
	label   string       // the same for questions and messages, which say when it is NSFW
	have    int          // the dlmod ID of the installed mod, 0 until there is one
	files   []RemoteFile // the file to download, or the ones to choose from when it is gone
	problem string       // why it will be missing
}

// quietly installs without the messages and questions of a single install: a mod that changes the
// same files as one already there must not replace it, since the friend's set is switched on as a
// whole afterwards and the person's own mods have to stay.
type quietly struct{ prompter }

func (quietly) say(string, ...any)        {}
func (quietly) confirm(string, bool) bool { return false }

// receive installs the mods of a code and switches on exactly those, as a new profile. Mods that
// are here already are not downloaded again, and the mods that were on stay installed, in a
// profile of their own.
func (s *Store) receive(p prompter, set sharedSet) error {
	mods, err := s.lookUp(set)
	if err != nil {
		return err
	}
	var names, missing []string
	var size int64
	here, downloads := 0, 0
	for _, mod := range mods {
		switch {
		case mod.problem != "":
			missing = append(missing, mod.label)
			continue
		case mod.have != 0:
			here++
		default:
			downloads++
			if len(mod.files) > 0 {
				size += mod.files[0].Size
			}
		}
		names = append(names, mod.label)
	}
	if len(names) == 0 {
		return fmt.Errorf("none of the mods in this code can be downloaded: %s", problems(mods))
	}
	question := fmt.Sprintf("This code has %s: %s.", plural(len(names), "%d mod", "%d mods"), quoted(names, 12))
	if len(missing) > 0 {
		question += fmt.Sprintf(" Your friend also has %s, which cannot be downloaded.", quoted(missing, 5))
	}
	if here > 0 && downloads > 0 {
		question += fmt.Sprintf(" You have %d of them already.", here)
	}
	if downloads > 0 {
		question += fmt.Sprintf(" Download %s", plural(downloads, "%d mod", "%d mods"))
		if size > 0 {
			question += " (" + formatSize(size) + ")"
		}
		question += " and switch on only these?"
	} else {
		question += " You have them already. Switch on only these?"
	}
	if !p.confirm(question+" Your other mods are switched off, not deleted.", true) {
		return errors.New("nothing installed")
	}

	entries, err := s.entries()
	if err != nil {
		return err
	}
	s.adopt(entries)
	var before []int
	for _, entry := range entries {
		if entry.Enabled() {
			before = append(before, entry.Mod.ID)
		}
	}
	if err := s.save(); err != nil {
		return err
	}
	for i, mod := range mods {
		if mod.have != 0 || mod.problem != "" {
			continue
		}
		if mod.kind != sharedBanana {
			s.receiveProjectMod(p, mod)
			continue
		}
		// Variants from one archive arrive together, so it is downloaded once.
		together := []*incoming{mod}
		for _, other := range mods[i+1:] {
			if other.kind == sharedBanana && other.have == 0 && other.problem == "" && other.id == mod.id && other.file == mod.file {
				together = append(together, other)
			}
		}
		if err := s.receiveFile(p, together); err != nil {
			for _, mod := range together {
				if mod.have == 0 {
					mod.problem = err.Error()
				}
			}
		}
	}

	var ids []int
	for _, mod := range mods {
		if mod.have != 0 && !slices.Contains(ids, mod.have) {
			ids = append(ids, mod.have)
		}
	}
	if len(ids) == 0 {
		return fmt.Errorf("no mod could be installed: %s", problems(mods))
	}
	name, back, err := s.switchToShared(set.name, ids, before)
	if err != nil {
		return err
	}
	if text := problems(mods); text != "" {
		p.say("Warning: missing from your friend's mods: %s.", text)
	}
	if back != "" {
		back = fmt.Sprintf(" Profile '%s' brings back what you had on before.", back)
	}
	p.say("Installed: you now have %s on, as profile '%s'.%s", plural(len(ids), "%d mod of this code", "%d mods of this code"), name, back)
	return nil
}

// problems says which mods are missing and why.
func problems(mods []*incoming) string {
	var parts []string
	for _, mod := range mods {
		if mod.problem != "" {
			parts = append(parts, fmt.Sprintf("'%s' (%s)", mod.label, mod.problem))
		}
	}
	return strings.Join(parts, ", ")
}

// lookUp finds each mod of a code among the installed ones or online. Names come from the catalog,
// not from the code, so a code cannot pass one mod off as another.
func (s *Store) lookUp(set sharedSet) ([]*incoming, error) {
	entries, err := s.entries()
	if err != nil {
		return nil, err
	}
	catalog := map[string]RemoteMod{}
	if slices.ContainsFunc(set.mods, func(mod sharedMod) bool { return mod.kind == sharedBanana }) {
		if mods, _, err := loadCatalog(s.game, false); err == nil {
			for _, mod := range mods {
				catalog[mod.ID] = mod
			}
		}
	}
	var mods []*incoming
	for _, shared := range set.mods {
		mod := &incoming{sharedMod: shared}
		mods = append(mods, mod)
		for _, entry := range entries {
			if shared.sum != [6]byte{} && entry.Mod != nil && strings.HasPrefix(entry.Mod.SHA256, hex.EncodeToString(shared.sum[:])) {
				mod.have = entry.Mod.ID
			}
		}
		switch shared.kind {
		case sharedMissing:
			if mod.label = shared.title; mod.have == 0 {
				mod.problem = "not from GameBanana; get the file from your friend, install it and use the code again"
			}
		case sharedBanana:
			id := strconv.FormatUint(shared.id, 10)
			mod.name = "GameBanana mod " + id
			known := catalog[id]
			if known.ID != "" {
				mod.name = remoteModName(known)
			}
			if mod.label = mod.name; known.NSFW {
				mod.label += " (NSFW)"
			}
			if mod.have == 0 {
				if mod.files, err = sharedFiles(id, shared.file); err != nil {
					mod.problem = err.Error()
				}
			}
		default:
			mod.label = projectMods[shared.kind].name
			mod.have = projectModID(entries, shared.kind, s.game.Version())
		}
	}
	return mods, nil
}

// sharedFiles returns the file a friend has of a mod, also when its author has archived it for a
// newer one, or every current file when it is gone altogether.
func sharedFiles(id string, file [4]byte) ([]RemoteFile, error) {
	same := func(f RemoteFile) bool { return shortHash(f.Name) == file }
	files, err := modFiles(id)
	if i := slices.IndexFunc(files, same); i >= 0 {
		return files[i : i+1], nil
	}
	if _, archived, bananaErr := bananaFiles(id); bananaErr == nil {
		if i := slices.IndexFunc(archived, same); i >= 0 {
			return archived[i : i+1], nil
		}
	}
	return files, err
}

// projectModID finds the installed copy of one of this project's mods for the game build.
func projectModID(entries []*Entry, kind byte, build int) int {
	id := 0
	for _, entry := range entries {
		if entry.Mod != nil && build > 0 && entry.Mod.GameVersion == build && projectKind(entry.Mod) == kind {
			id = max(id, entry.Mod.ID)
		}
	}
	return id
}

func (s *Store) receiveProjectMod(p prompter, mod *incoming) {
	err := s.installProjectMod(quietly{p}, projectMods[mod.kind])
	if err == nil {
		var entries []*Entry
		if entries, err = s.entries(); err == nil {
			mod.have = projectModID(entries, mod.kind, s.game.Version())
		}
	}
	if err != nil {
		mod.problem = err.Error()
	} else if mod.have == 0 {
		mod.problem = "it was not installed"
	}
}

// receiveFile downloads one file and installs the mods of the code that come from it.
func (s *Store) receiveFile(p prompter, mods []*incoming) error {
	first := mods[0]
	file := first.files[0]
	if len(first.files) > 1 {
		labels := make([]string, len(first.files))
		for i, candidate := range first.files {
			labels[i] = fmt.Sprintf("%s (%s)", candidate.Name, formatSize(candidate.Size))
		}
		index, _, ok := p.choose(fmt.Sprintf("Your friend's file of %s is no longer on GameBanana. Download which one instead?",
			first.label), labels)
		if !ok {
			return errors.New("skipped")
		}
		file = first.files[index]
	}
	saved, err := downloadMod(s.game, file, p)
	if err != nil {
		return err
	}
	defer os.Remove(saved)
	sources, _, closeSources, err := readSources(saved)
	if err != nil {
		return err
	}
	defer closeSources()
	if len(sources) == 0 {
		return fmt.Errorf("%s contains no .vpk file", file.Name)
	}
	sums := make([]string, len(sources))
	labels := make([]string, len(sources))
	for i, src := range sources {
		labels[i] = src.label
		if sums[i], err = src.sum(); err != nil {
			return err
		}
	}
	s.origin = &remoteOrigin{strconv.FormatUint(first.id, 10), file.Name, file.Added}
	defer func() { s.origin = nil }()
	buffer := make([]byte, 1<<20)
	for _, mod := range mods {
		index := slices.IndexFunc(sums, func(sum string) bool { return strings.HasPrefix(sum, hex.EncodeToString(mod.sum[:])) })
		if index < 0 && len(sources) == 1 {
			index = 0 // the friend's copy was repaired or updated by dlmod since; this is the author's
		}
		if index < 0 {
			var ok bool
			index, _, ok = p.choose(fmt.Sprintf("%s has %d variants and none is exactly your friend's. Install which one?",
				mod.label, len(sources)), labels)
			if !ok {
				mod.problem = "skipped"
				continue
			}
		}
		name := mod.name
		if len(sources) > 1 {
			name = fmt.Sprintf("%s (%s)", name, sources[index].label)
		}
		if err := s.installOne(quietly{p}, sources[index], name, filepath.Base(saved), buffer); err != nil {
			return err
		}
		for _, installed := range s.manifest.Mods {
			if installed.SHA256 == sums[index] {
				mod.have = installed.ID
			}
		}
	}
	return nil
}

// sum is the SHA-256 dlmod knows an installed mod by: its directory file's.
func (src *source) sum() (string, error) {
	reader, err := src.dir.open()
	if err != nil {
		return "", err
	}
	defer reader.Close()
	hash := sha256.New()
	_, err = io.Copy(hash, reader)
	return hex.EncodeToString(hash.Sum(nil)), err
}

// switchToShared saves the mods as a profile, switches on exactly those and puts them in the
// code's load order. back names the profile that has the mods that were on before.
func (s *Store) switchToShared(name string, ids, before []int) (used, back string, err error) {
	if name == "" {
		name = "From a friend"
	}
	used = s.keepProfile(name, ids)
	if len(before) > 0 && !sameMods(before, ids) {
		back = s.keepProfile("Before "+used, before)
	}
	if err := s.save(); err != nil {
		return "", "", err
	}
	if err := s.useProfile(quietly{}, used); err != nil {
		return "", "", err
	}
	return used, back, s.arrange(ids)
}

func sameMods(a, b []int) bool {
	a, b = slices.Clone(a), slices.Clone(b)
	sort.Ints(a)
	sort.Ints(b)
	return slices.Equal(a, b)
}

// keepProfile saves mods under a name and returns it: the name of a profile that already has
// exactly these mods, or name with a number when another set has it.
func (s *Store) keepProfile(name string, ids []int) string {
	for _, existing := range s.profileNames() {
		if sameMods(s.manifest.Profiles[existing], ids) {
			return existing
		}
	}
	free := name
	for n := 2; ; n++ {
		if _, taken := s.findProfile(free); !taken {
			break
		}
		free = fmt.Sprintf("%s %d", name, n)
	}
	if s.manifest.Profiles == nil {
		s.manifest.Profiles = map[string][]int{}
	}
	s.manifest.Profiles[free] = slices.Clone(ids)
	return free
}

// arrange puts switched-on mods in the given load order, using the slots they have now.
func (s *Store) arrange(ids []int) error {
	for i, id := range ids {
		entries, err := s.entries()
		if err != nil {
			return err
		}
		var slots []int
		var entry *Entry
		for _, candidate := range entries { // by slot
			if candidate.Mod == nil || !candidate.Enabled() || !slices.Contains(ids, candidate.Mod.ID) {
				continue
			}
			slots = append(slots, candidate.Slot)
			if candidate.Mod.ID == id {
				entry = candidate
			}
		}
		if entry == nil || i >= len(slots) || entry.Slot == slots[i] {
			continue
		}
		if _, err := s.moveMod(entry, slots[i]); err != nil {
			return err
		}
	}
	return nil
}
