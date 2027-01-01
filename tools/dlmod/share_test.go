package main

import (
	"bytes"
	"crypto/md5"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
)

func TestCodesSurviveChatsAndRefuseDamage(t *testing.T) {
	set := sharedSet{name: "Ranked", mods: []sharedMod{
		{kind: sharedBanana, id: 650634, file: shortHash("a.zip"), sum: [6]byte{1, 2, 3, 4, 5, 6}},
		{kind: sharedMissing, title: "Şapkalı Haze"},
		{kind: sharedHUD}, {kind: sharedChat},
	}}
	code := set.encode()
	for label, text := range map[string]string{
		"alone":     code,
		"in a chat": "here are my DLMOD mods: `" + code + "` have fun",
		"wrapped":   "  " + code[:20] + "\r\n  " + code[20:50] + "\n " + code[50:] + "\n thanks",
		"at an end": "(" + code + ")",
	} {
		got, found, err := findCode(text)
		if !found || err != nil || !reflect.DeepEqual(got, set) {
			t.Errorf("%s: %v %v %+v", label, found, err, got)
		}
	}
	for label, text := range map[string]string{
		"cut short": code[:len(code)-3],
		"mistyped":  strings.Replace(code, code[20:21], string(rune('a'+(code[20]-'a'+1)%2)), 1),
	} {
		if _, found, err := findCode(text); !found || err != errBadCode {
			t.Errorf("%s: %v %v", label, found, err)
		}
	}
	for _, text := range []string{"", "742960", `C:\mods\DLMOD\mod.zip`, "DLMOD", "DLMOD is the program"} {
		if _, found, _ := findCode(text); found {
			t.Errorf("%q is not a code", text)
		}
	}
	// A full list of mods still fits in one chat message.
	full := sharedSet{name: "Everything"}
	for i := 0; i < maxSlot; i++ {
		full.mods = append(full.mods, sharedMod{kind: sharedBanana, id: uint64(900000 + i), file: shortHash("x"), sum: [6]byte{255, byte(i)}})
	}
	if size := len(full.encode()); size > 2000 {
		t.Errorf("99 mods make a code of %d characters; Discord takes 2000", size)
	}
	// Names in a code cannot steer the terminal.
	evil, _, err := findCode(sharedSet{mods: []sharedMod{{title: "a\x1b[2J\u202eb\n" + strings.Repeat("x", 80)}}}.encode())
	if name := evil.mods[0].title; err != nil || strings.ContainsAny(name, "\x1b\n\u202e") || len([]rune(name)) > maxNameLen {
		t.Errorf("unsafe name %q %v", name, err)
	}
}

// shareWorld is an online catalog with two skins: one in an archive of two variants, and one whose
// author has replaced the file, so the one everybody had is in GameBanana's archive.
func shareWorld(t *testing.T) *int {
	t.Helper()
	variants := map[string][]byte{}
	for _, color := range []string{"Blue", "Red"} {
		vpk := buildVPK(2, "models/wraith.vmdl_c")
		variants[color+"/pak01_dir.vpk"] = append(vpk, color...)
	}
	archives := map[string]map[string][]byte{
		"colors.zip": variants,
		"old.zip":    {"pak01_dir.vpk": buildVPK(2, "models/haze.vmdl_c")},
		"new.zip":    {"pak01_dir.vpk": buildVPK(2, "models/haze.vmdl_c", "materials/haze.vmat_c")},
	}
	data := map[string][]byte{}
	for name, files := range archives {
		data[name], _ = os.ReadFile(writeZip(t, filepath.Join(t.TempDir(), name), files))
	}
	downloads := 0
	var server *httptest.Server
	file := func(name string) map[string]any {
		sum := md5.Sum(data[name])
		return map[string]any{"_sFile": name, "_sDownloadUrl": server.URL + "/file/" + name, "_nFilesize": len(data[name]),
			"_sMd5Checksum": hex.EncodeToString(sum[:])}
	}
	server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case r.URL.Path == "/banana/101":
			json.NewEncoder(w).Encode(map[string]any{"_aFiles": []any{file("colors.zip")}})
		case r.URL.Path == "/banana/102":
			json.NewEncoder(w).Encode(map[string]any{"_aFiles": []any{file("new.zip")}, "_aArchivedFiles": []any{file("old.zip")}})
		case strings.HasPrefix(r.URL.Path, "/file/"):
			downloads++
			w.Write(data[strings.TrimPrefix(r.URL.Path, "/file/")])
		default:
			http.NotFound(w, r) // the mirror has nothing, so GameBanana is asked
		}
	}))
	saved := [2]string{dmmFilesURL, bananaFilesURL}
	dmmFilesURL, bananaFilesURL = server.URL+"/dmm/%s", server.URL+"/banana/%s"
	t.Cleanup(func() { dmmFilesURL, bananaFilesURL = saved[0], saved[1]; server.Close() })
	return &downloads
}

var shareCatalog = []RemoteMod{
	{ID: "101", Name: "Wraith Colors", Downloadable: true},
	{ID: "102", Name: "Haze Skin", Downloadable: true, NSFW: true},
}

// sender installs both colours, the old Haze skin and a mod of their own, with Haze first and Red
// before Blue.
func sender(t *testing.T) (fakeGame, *Store) {
	t.Helper()
	game := newFakeGame(t)
	writeCatalog(t, game.Game, shareCatalog)
	store, _ := openStore(game.Game)
	_, haze, err := bananaFiles("102")
	if err != nil {
		t.Fatal(err)
	}
	colors, err := modFiles("101")
	if err != nil {
		t.Fatal(err)
	}
	for id, file := range map[string]RemoteFile{"101": colors[0], "102": haze[0]} {
		saved, err := downloadMod(game.Game, file, quietUI(""))
		if err != nil {
			t.Fatal(err)
		}
		store.origin = &remoteOrigin{id, file.Name, file.Added}
		name := map[string]string{"101": "Wraith Colors", "102": "Haze Skin"}[id]
		if err := store.install(quietly{quietUI("")}, saved, name); err != nil {
			t.Fatal(err)
		}
		store.origin = nil
	}
	installVPK(t, game, store, "My own", "sounds/own.vsnd_c")
	var ids []int
	for _, name := range []string{"Haze Skin", "My own", "Wraith Colors (Red/pak01_dir.vpk)", "Wraith Colors (Blue/pak01_dir.vpk)"} {
		entries, _ := store.entries()
		entry, err := resolve(entries, name)
		if err != nil {
			t.Fatal(err)
		}
		ids = append(ids, entry.Mod.ID)
	}
	if err := store.arrange(ids); err != nil {
		t.Fatal(err)
	}
	return game, store
}

func TestAFriendGetsTheSameModsFromACode(t *testing.T) {
	downloads := shareWorld(t)
	_, from := sender(t)
	if _, err := from.saveProfile("Ranked"); err != nil {
		t.Fatal(err)
	}
	code, online, offline, err := from.shareMods("")
	if err != nil || online != 3 || !reflect.DeepEqual(offline, []string{"My own"}) {
		t.Fatalf("%d %v %v", online, offline, err)
	}

	// The friend has a mod by hand, and a skin that changes the same file as the Wraith colours.
	*downloads = 0
	game := newFakeGame(t)
	writeCatalog(t, game.Game, shareCatalog)
	game.write("game/citadel/addons/pak01_dir.vpk", buildVPK(2, "sounds/hand.vsnd_c"))
	to, _ := openStore(game.Game)
	installVPK(t, game, to, "Other Wraith", "models/wraith.vmdl_c")
	var log bytes.Buffer
	ui := quietUI("")
	ui.out = &log
	if err := execute(ui, game.Game, "get", []string{code}, options{}); err != nil {
		t.Fatal(err)
	}
	want := []string{"Haze Skin", "Wraith Colors (Red/pak01_dir.vpk)", "Wraith Colors (Blue/pak01_dir.vpk)"}
	if got := enabledNames(t, to); !reflect.DeepEqual(got, want) {
		t.Fatalf("on: %v\n%s", got, log.String())
	}
	if *downloads != 2 {
		t.Errorf("%d downloads; the two colours come from one file", *downloads)
	}
	for _, text := range []string{"'My own' (not from GameBanana", "3 mods of this code on, as profile 'Ranked'", "'Before Ranked' brings back"} {
		if !strings.Contains(log.String(), text) {
			t.Errorf("missing %q in %s", text, log.String())
		}
	}
	// What the friend had is still there, one switch away.
	if err := to.useProfile(ui, "Before Ranked"); err != nil {
		t.Fatal(err)
	}
	if got := enabledNames(t, to); !reflect.DeepEqual(got, []string{"pak01 (added outside dlmod)", "Other Wraith"}) {
		t.Fatalf("before: %v", got)
	}
	// The same code again downloads nothing and makes no further profiles.
	if err := execute(ui, game.Game, "get", []string{code}, options{}); err != nil {
		t.Fatal(err)
	}
	if got := enabledNames(t, to); !reflect.DeepEqual(got, want) || *downloads != 2 || len(to.manifest.Profiles) != 2 {
		t.Fatalf("again: %v, %d downloads, profiles %v", got, *downloads, to.manifest.Profiles)
	}
	// Once the friend has the file of the mod that was missing, the code finds it by its content.
	installVPK(t, game, to, "From a chat", "sounds/own.vsnd_c")
	if err := execute(ui, game.Game, "get", []string{code}, options{}); err != nil {
		t.Fatal(err)
	}
	if got := enabledNames(t, to); len(got) != 4 || got[1] != "From a chat" {
		t.Fatalf("with the missing mod: %v", got)
	}
	// What came from a code can be shared on.
	if again, _, _, err := to.shareMods("Ranked"); err != nil || len(again) >= len(code) { // without the missing mod
		t.Fatalf("%q %v", again, err)
	}
}

func TestAMergedModIsSharedAsItsOriginals(t *testing.T) {
	shareWorld(t)
	_, from := sender(t)
	before, _, _, err := from.shareMods("")
	if err != nil {
		t.Fatal(err)
	}
	entries, _ := from.entries()
	if err := from.merge(quietUI(""), []*Entry{entries[2], entries[3]}, "Both"); err != nil {
		t.Fatal(err)
	}
	if after, _, _, err := from.shareMods(""); err != nil || after != before {
		t.Fatalf("%v\n%s\n%s", err, before, after)
	}
}

func TestACodeThatBringsNothingChangesNothing(t *testing.T) {
	shareWorld(t)
	game := newFakeGame(t)
	writeCatalog(t, game.Game, shareCatalog)
	store, _ := openStore(game.Game)
	installVPK(t, game, store, "Mine", "sounds/mine.vsnd_c")
	if _, _, offline, err := store.shareMods(""); err == nil || len(offline) != 1 {
		t.Fatalf("a code of nothing but own mods: %v %v", offline, err)
	}
	for _, set := range []sharedSet{
		{mods: []sharedMod{{title: "Theirs"}}},
		{mods: []sharedMod{{kind: sharedBanana, id: 999}}},
		{},
	} {
		if err := store.receive(quietUI(""), set); err == nil {
			t.Fatalf("%+v should fail", set)
		}
	}
	if got := enabledNames(t, store); !reflect.DeepEqual(got, []string{"Mine"}) || len(store.manifest.Profiles) != 0 {
		t.Fatalf("%v %v", got, store.manifest.Profiles)
	}
}

func TestProjectModsComeInTheFriendsOwnBuild(t *testing.T) {
	game := newFakeGame(t) // build 6864
	data, _ := os.ReadFile(writeZip(t, filepath.Join(t.TempDir(), "chat.zip"), map[string][]byte{
		"pak01_dir.vpk": buildVPK(2, "panorama/layout/chat.vxml_c")}))
	const name = "deadlock-olde-chat-6864.zip"
	fakeGitHub(t, map[string][]byte{name: data}, func(base string) []release {
		return []release{newRelease("v0.7.0", "2026-03-01T10:00:00Z", withDigest(releaseFile(base, "v0.7.0", name), data))}
	})
	store, _ := openStore(game.Game)
	var log bytes.Buffer
	ui := quietUI("")
	ui.out = &log
	if err := store.receive(ui, sharedSet{mods: []sharedMod{{kind: sharedChat}, {kind: sharedHUD}}}); err != nil {
		t.Fatal(err)
	}
	if got := enabledNames(t, store); !reflect.DeepEqual(got, []string{"Olde chat v0.7.0"}) || !strings.Contains(log.String(), "no release has a file of the HUD") {
		t.Fatalf("%v %s", got, log.String())
	}
	if entries, _ := store.entries(); projectKind(entries[0].Mod) != sharedChat {
		t.Fatal("it should be shared as the Olde chat")
	}
}

func TestSharingInTheWindow(t *testing.T) {
	shareWorld(t)
	copied := ""
	saved := copyText
	copyText = func(text string) error { copied = text; return nil }
	defer func() { copyText = saved }()

	game, _ := sender(t)
	ui := newTestTUI(t, game.Game, "\x1b[B", "\r") // from Save… down to Share…
	ui.width = 60
	ui.handle([]byte("f"))
	screen := ui.screen()
	if ui.mode != modeShare || !strings.Contains(screen, "It is copied") || !strings.Contains(screen, "'My own'") {
		t.Fatalf("no code:\n%s", screen)
	}
	if _, found, err := findCode(screen); !found || err != nil {
		t.Fatalf("the code copied off the screen does not work: %v\n%s", err, screen)
	}
	ui.handle([]byte(" "))
	if ui.mode != modeList || !ui.entries[0].Enabled() {
		t.Fatal("any key goes back and does nothing else")
	}

	for label, burst := range map[string]string{"bracketed": "\x1b[200~" + copied + "\x1b[201~", "plain": copied + "\r"} {
		friend := newFakeGame(t)
		writeCatalog(t, friend.Game, shareCatalog)
		ui = newTestTUI(t, friend.Game, "y")
		ui.handle([]byte(burst))
		if screen := ui.screen(); len(ui.entries) != 3 || !strings.Contains(screen, "MODS ON") || !strings.Contains(screen, "missing from your friend's mods: 'My own'") {
			t.Fatalf("%s paste:\n%s", label, screen)
		}
	}
	// Typed into the prompt, and a code that lost its end.
	friend := newFakeGame(t)
	ui = newTestTUI(t, friend.Game, "\x1b[B", "\x1b[B", "\r")
	ui.handle([]byte("f"))
	if !strings.Contains(ui.screen(), "Paste the code your friend sent you") {
		t.Fatalf("no prompt:\n%s", ui.screen())
	}
	ui.handle([]byte("\x1b[200~" + copied[:30] + "\x1b[201~"))
	if !strings.Contains(ui.screen(), "not complete") || len(ui.entries) != 0 {
		t.Fatalf("half a code:\n%s", ui.screen())
	}
}
