package main

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
)

func installVPK(t *testing.T, game fakeGame, store *Store, name, path string) {
	t.Helper()
	file := game.write("downloads/"+name+".vpk", buildVPK(2, path))
	if err := store.install(quietUI(""), file, ""); err != nil {
		t.Fatal(err)
	}
}

func enabledNames(t *testing.T, store *Store) []string {
	t.Helper()
	entries, err := store.entries()
	if err != nil {
		t.Fatal(err)
	}
	var names []string
	for _, entry := range entries {
		if entry.Enabled() {
			names = append(names, entry.Name())
		}
	}
	return names
}

func TestProfilesSwitchBetweenSetsOfMods(t *testing.T) {
	game := newFakeGame(t)
	store, _ := openStore(game.Game)
	installVPK(t, game, store, "Alpha", "sounds/alpha.vsnd_c")
	installVPK(t, game, store, "Bravo", "sounds/bravo.vsnd_c")
	game.write("game/citadel/addons/pak03_dir.vpk", buildVPK(2, "sounds/hand.vsnd_c")) // added by hand

	if count, err := store.saveProfile("All"); err != nil || count != 3 {
		t.Fatalf("save All: %d %v", count, err)
	}
	entries, _ := store.entries()
	if err := store.disable(entries[1]); err != nil { // Bravo off
		t.Fatal(err)
	}
	if _, err := store.saveProfile("Ranked"); err != nil {
		t.Fatal(err)
	}
	var log bytes.Buffer
	ui := quietUI("")
	ui.out = &log
	if err := store.useProfile(ui, "all"); err != nil {
		t.Fatal(err)
	}
	if got := enabledNames(t, store); !reflect.DeepEqual(got, []string{"Alpha", "Bravo", "pak03 (added outside dlmod)"}) {
		t.Fatalf("after All: %v", got)
	}
	entries, _ = store.entries()
	if store.activeProfile(entries) != "All" || !strings.Contains(log.String(), "1 switched on, 0 switched off") {
		t.Fatalf("active %q, log %q", store.activeProfile(entries), log.String())
	}
	if err := store.useProfile(ui, "Ranked"); err != nil {
		t.Fatal(err)
	}
	if got := enabledNames(t, store); !reflect.DeepEqual(got, []string{"Alpha", "pak03 (added outside dlmod)"}) {
		t.Fatalf("after Ranked: %v", got)
	}
	if err := store.useProfile(ui, "Ranked"); err != nil || !strings.Contains(log.String(), "already in use") {
		t.Fatalf("using the same profile twice: %v %q", err, log.String())
	}

	// Removing a mod drops it from every profile; deleting a profile keeps the mods.
	entries, _ = store.entries()
	if err := store.remove(entries[0]); err != nil {
		t.Fatal(err)
	}
	store, _ = openStore(game.Game)
	if got := store.manifest.Profiles["All"]; len(got) != 2 {
		t.Fatalf("All should keep 2 mods, has %v", got)
	}
	if err := store.deleteProfile("ALL"); err != nil || !reflect.DeepEqual(store.profileNames(), []string{"Ranked"}) {
		t.Fatalf("delete: %v %v", err, store.profileNames())
	}
	if err := store.useProfile(ui, "nope"); err == nil {
		t.Fatal("an unknown profile must be an error")
	}
	if _, err := store.saveProfile("  "); err == nil {
		t.Fatal("a profile needs a name")
	}
}

// newRelease builds a GitHub release with its files.
func newRelease(tag, date string, files ...releaseAsset) release {
	return release{Tag: tag, PublishedAt: date, Assets: files}
}

// releaseFile is a file the fake server serves. Its download address redirects to the file, as
// GitHub's does.
func releaseFile(base, tag, name string) releaseAsset {
	return releaseAsset{Name: name, URL: base + "/MrHakan/deadlock-modkit/releases/download/" + tag + "/" + name}
}

// withDigest is a release file with the SHA-256 GitHub publishes for it.
func withDigest(file releaseAsset, data []byte) releaseAsset {
	file.Digest = "sha256:" + sha256Of(data)
	return file
}

// fakeGitHub serves a release list and the files it names.
func fakeGitHub(t *testing.T, files map[string][]byte, releases func(base string) []release) *httptest.Server {
	t.Helper()
	var server *httptest.Server
	server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("User-Agent") == "" {
			http.Error(w, "a User-Agent is required", http.StatusForbidden)
			return
		}
		if r.URL.Path == "/releases" {
			json.NewEncoder(w).Encode(releases(server.URL))
			return
		}
		if strings.HasPrefix(r.URL.Path, "/MrHakan/deadlock-modkit/releases/download/") {
			name := r.URL.Path[strings.LastIndex(r.URL.Path, "/")+1:]
			http.Redirect(w, r, "/download/"+name, http.StatusFound)
			return
		}
		if data, ok := files[strings.TrimPrefix(r.URL.Path, "/download/")]; ok {
			w.Write(data)
			return
		}
		http.NotFound(w, r)
	}))
	saved := releasesURL
	releasesURL = server.URL + "/releases?per_page=100"
	t.Cleanup(func() { releasesURL = saved; server.Close() })
	return server
}

func sha256Of(data []byte) string {
	sum := sha256.Sum256(data)
	return hex.EncodeToString(sum[:])
}

func TestUpdateInstallsTheHUDForTheGameBuild(t *testing.T) {
	game := newFakeGame(t) // build 6864
	hud := writeZip(t, filepath.Join(t.TempDir(), "hud.zip"), map[string][]byte{
		"pak01_dir.vpk": buildVPK(2, "panorama/layout/hud.vxml_c", "panorama/scripts/dci_hud.vts_c"),
	})
	zipData, _ := os.ReadFile(hud)
	const name6864 = "deadlock-counter-intelligence-6864-hud-en.zip"
	const name6870 = "deadlock-counter-intelligence-6870-hud-en.zip"
	fakeGitHub(t, map[string][]byte{name6864: zipData, name6870: []byte("newer")}, func(base string) []release {
		draft := newRelease("v0.5.0", "2099-01-01T00:00:00Z", releaseFile(base, "v0.5.0", name6864))
		draft.Draft = true
		// Listed out of order: the newest release by date wins.
		return []release{
			newRelease("v0.3.0", "2026-03-01T10:00:00Z", withDigest(releaseFile(base, "v0.3.0", name6864), zipData)),
			draft,
			newRelease("v0.4.1-beta", "2026-05-01T10:00:00Z", releaseFile(base, "v0.4.1-beta", name6864)),
			newRelease("v0.4.0", "2026-04-01T10:00:00Z", releaseFile(base, "v0.4.0", name6870), releaseFile(base, "v0.4.0", "dlmod-windows-amd64.exe")),
			newRelease("v0.2.0", "2026-02-01T10:00:00Z", releaseFile(base, "v0.2.0", name6864)),
		}
	})
	store, _ := openStore(game.Game)
	var log bytes.Buffer
	ui := quietUI("")
	ui.out = &log
	if err := store.updateHUD(ui); err != nil {
		t.Fatal(err)
	}
	if got := enabledNames(t, store); !reflect.DeepEqual(got, []string{"Deadlock Counter Intelligence v0.3.0"}) {
		t.Fatalf("installed %v; log %q", got, log.String())
	}
	if err := store.updateHUD(ui); err != nil || !strings.Contains(log.String(), "already installed") || len(game.addons()) != 1 {
		t.Fatalf("updating twice: %v %q %v", err, log.String(), game.addons())
	}

	os.WriteFile(filepath.Join(game.Citadel(), "steam.inf"), []byte("ClientVersion=6999\n"), 0o644)
	err := store.updateHUD(ui)
	if err == nil || !strings.Contains(err.Error(), "no HUD for game build 6999 yet; the newest release (v0.4.0) is for build 6870") {
		t.Fatalf("missing build: %v", err)
	}
}

// An update keeps the language of the installed HUD, whose ZIP may have a browser's "(1)" in its name.
func TestUpdateKeepsTheHUDLanguage(t *testing.T) {
	game := newFakeGame(t) // build 6864
	hudZip := func(name, script string) (string, []byte) {
		file := writeZip(t, filepath.Join(t.TempDir(), name), map[string][]byte{
			"pak01_dir.vpk": buildVPK(2, "panorama/layout/hud.vxml_c", "panorama/scripts/"+script),
		})
		data, _ := os.ReadFile(file)
		return file, data
	}
	const english, turkish = "deadlock-counter-intelligence-6864-hud-en.zip", "deadlock-counter-intelligence-6864-hud-tr.zip"
	_, englishZip := hudZip("en.zip", "dci_hud.vts_c")
	_, turkishZip := hudZip("tr.zip", "dci_hud_tr.vts_c") // another script, to tell the two apart
	fakeGitHub(t, map[string][]byte{english: englishZip, turkish: turkishZip}, func(base string) []release {
		return []release{newRelease("v0.8.0", "2027-01-02T10:00:00Z", withDigest(releaseFile(base, "v0.8.0", english), englishZip),
			withDigest(releaseFile(base, "v0.8.0", turkish), turkishZip))}
	})
	for _, c := range []struct{ installed, want string }{
		{"", english},
		{"deadlock-counter-intelligence-6860-hud-en.zip", english},
		{"deadlock-counter-intelligence-6860-hud-tr (1).zip", turkish},
	} {
		store, _ := openStore(game.Game)
		store.manifest.Mods = nil
		for _, file := range game.addons() {
			os.Remove(filepath.Join(game.Addons(), file))
		}
		store.save()
		if c.installed != "" {
			file, _ := hudZip(c.installed, "old.vts_c")
			if err := store.install(quietUI(""), file, ""); err != nil {
				t.Fatal(err)
			}
		}
		if err := store.updateHUD(quietUI("")); err != nil {
			t.Fatal(err)
		}
		if got := store.manifest.Mods[len(store.manifest.Mods)-1].Source; got != c.want {
			t.Errorf("with %q installed: got %s, want %s", c.installed, got, c.want)
		}
	}
}

// A release file without GitHub's digest is checked against a "<file>.sha256" next to it.
func TestUpdateChecksAgainstASidecar(t *testing.T) {
	game := newFakeGame(t)
	hud := writeZip(t, filepath.Join(t.TempDir(), "hud.zip"), map[string][]byte{
		"pak01_dir.vpk": buildVPK(2, "panorama/layout/hud.vxml_c", "panorama/scripts/dci_hud.vts_c"),
	})
	zipData, _ := os.ReadFile(hud)
	const name = "deadlock-counter-intelligence-6864-hud-en.zip"
	// The checksum as sha256sum writes it.
	sidecar := []byte(sha256Of(zipData) + "  " + name + "\n")
	fakeGitHub(t, map[string][]byte{name: zipData, name + ".sha256": sidecar}, func(base string) []release {
		return []release{newRelease("v0.3.0", "2026-03-01T10:00:00Z", releaseFile(base, "v0.3.0", name), releaseFile(base, "v0.3.0", name+".sha256"))}
	})
	store, _ := openStore(game.Game)
	if err := store.updateHUD(quietUI("")); err != nil {
		t.Fatal(err)
	}
	if got := enabledNames(t, store); !reflect.DeepEqual(got, []string{"Deadlock Counter Intelligence v0.3.0"}) {
		t.Fatalf("installed %v", got)
	}
}

func TestUpdateRejectsADownloadThatFailsItsChecksum(t *testing.T) {
	const name = "deadlock-counter-intelligence-6864-hud-en.zip"
	for label, sidecar := range map[string][]byte{"sidecar": []byte(strings.Repeat("0", 64)), "digest": nil, "missing": nil} {
		game := newFakeGame(t)
		files := map[string][]byte{name: []byte("tampered")}
		fakeGitHub(t, files, func(base string) []release {
			hud := releaseFile(base, "v0.3.0", name)
			if label == "digest" {
				hud = withDigest(hud, []byte("the file as it was published"))
			}
			assets := []releaseAsset{hud}
			if sidecar != nil {
				files[name+".sha256"] = sidecar
				assets = append(assets, releaseFile(base, "v0.3.0", name+".sha256"))
			}
			return []release{newRelease("v0.3.0", "2026-03-01T10:00:00Z", assets...)}
		})
		store, _ := openStore(game.Game)
		err := store.updateHUD(quietUI(""))
		if label == "missing" && (err == nil || !strings.Contains(err.Error(), "has no checksum for "+name)) {
			t.Fatalf("without a checksum: %v", err)
		}
		if label != "missing" && (err == nil || !strings.Contains(err.Error(), "checksum")) {
			t.Fatalf("with a wrong %s checksum: %v", label, err)
		}
		if len(game.addons()) != 0 {
			t.Fatalf("nothing may be installed: %v", game.addons())
		}
		if leftovers, _ := os.ReadDir(filepath.Join(game.StateDir(), "downloads")); len(leftovers) != 0 {
			t.Fatalf("the download must be deleted: %v", leftovers)
		}
	}
}

func TestUpdateExplainsAMissingProject(t *testing.T) {
	game := newFakeGame(t)
	server := httptest.NewServer(http.NotFoundHandler())
	defer server.Close()
	saved := releasesURL
	releasesURL = server.URL + "/releases?per_page=100"
	defer func() { releasesURL = saved }()
	store, _ := openStore(game.Game)
	if err := store.updateHUD(quietUI("")); err == nil || !strings.Contains(err.Error(), "may not be public") {
		t.Fatalf("got %v", err)
	}
}

func TestParseChecksum(t *testing.T) {
	const name = "hud.zip"
	hash := sha256Of([]byte("hud"))
	upper := strings.ToUpper(hash)
	utf16le := func(text string) []byte {
		out := []byte{0xFF, 0xFE}
		for _, r := range text {
			out = append(out, byte(r), byte(r>>8))
		}
		return out
	}
	good := map[string][]byte{
		"bare":            []byte(hash),
		"sha256sum":       []byte(hash + "  " + name + "\n"),
		"upper and CRLF":  []byte(upper + "\r\n"),
		"UTF-8 BOM":       append([]byte{0xEF, 0xBB, 0xBF}, hash...),
		"UTF-16":          utf16le(upper + "\r\n"),
		"Get-FileHash":    []byte("\r\nAlgorithm       Hash                                                                   Path\r\n---------       ----                                                                   ----\r\nSHA256          " + upper + "       C:\\dist\\" + name + "\r\n"),
		"several, named":  []byte(sha256Of([]byte("other")) + "  other.zip\n" + hash + "  " + name + "\n"),
		"star for binary": []byte(hash + " *" + name),
	}
	for label, data := range good {
		if got, err := parseChecksum(data, name); err != nil || got != hash {
			t.Errorf("%s: %q, %v", label, got, err)
		}
	}
	bad := map[string][]byte{
		"empty":            nil,
		"too short":        []byte(hash[:63]),
		"several, no name": []byte(hash + "\n" + sha256Of([]byte("other")) + "\n"),
	}
	for label, data := range bad {
		if got, err := parseChecksum(data, name); err == nil {
			t.Errorf("%s: accepted %q", label, got)
		}
	}
}

func TestProfilesInTheFullScreenView(t *testing.T) {
	game := newFakeGame(t)
	store, _ := openStore(game.Game)
	installVPK(t, game, store, "Alpha", "sounds/alpha.vsnd_c")
	installVPK(t, game, store, "Bravo", "sounds/bravo.vsnd_c")
	// f opens the dialog; without profiles "Save the mods that are on now…" comes first; then type a name.
	ui := newTestTUI(t, game.Game, "\r")
	ui.handle([]byte("f"))
	if ui.mode != modePrompt || ui.purpose != "profile" {
		t.Fatalf("expected the profile name prompt, mode %d purpose %q", ui.mode, ui.purpose)
	}
	ui.handle([]byte("Ranked"))
	ui.handle([]byte("\r"))
	screen := ui.screen()
	if !strings.Contains(screen, "Saved profile 'Ranked' with 2 mods") || !strings.Contains(screen, "profile Ranked") {
		t.Fatalf("after saving:\n%s", screen)
	}
}

func TestOnlySecureAddressesAreDownloaded(t *testing.T) {
	for address, ok := range map[string]bool{
		"https://github.com/MrHakan/deadlock-modkit/releases/download/v0.3.0/x.zip": true,
		"http://127.0.0.1:8080/releases":                                            true, // only while allowLocalHTTP is set, as in tests
		"http://example.com/x.zip":                                                  false,
		"file:///etc/passwd":                                                        false,
		"ftp://example.com/x.zip":                                                   false,
	} {
		if err := allowedURL(address); (err == nil) != ok {
			t.Errorf("allowedURL(%q) = %v", address, err)
		}
	}
}

// A HUD for an old build can be on a later page of releases; dlmod reads on until it finds one.
func TestUpdateReadsOlderPagesOfReleases(t *testing.T) {
	game := newFakeGame(t) // build 6864
	hud := writeZip(t, filepath.Join(t.TempDir(), "hud.zip"), map[string][]byte{"pak01_dir.vpk": buildVPK(2, "panorama/layout/hud.vxml_c")})
	zipData, _ := os.ReadFile(hud)
	const name = "deadlock-counter-intelligence-6864-hud-en.zip"
	var pages []string
	var server *httptest.Server
	server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/releases":
			pages = append(pages, r.URL.Query().Get("page"))
			var list []release
			if r.URL.Query().Get("page") == "1" {
				for i := 0; i < releasesPerPage; i++ {
					list = append(list, newRelease(fmt.Sprintf("v1.%d.0", i), "2026-10-01T00:00:00Z",
						releaseFile(server.URL, "v1.0.0", "deadlock-counter-intelligence-7000-hud-en.zip")))
				}
			} else {
				list = []release{newRelease("v0.9.0", "2026-01-01T00:00:00Z", releaseFile(server.URL, "v0.9.0", name), releaseFile(server.URL, "v0.9.0", name+".sha256"))}
			}
			json.NewEncoder(w).Encode(list)
		case "/download/" + name:
			w.Write(zipData)
		case "/download/" + name + ".sha256":
			fmt.Fprintf(w, "%s  %s\n", sha256Of(zipData), name)
		default:
			if strings.HasPrefix(r.URL.Path, "/MrHakan/deadlock-modkit/releases/download/") {
				http.Redirect(w, r, "/download/"+r.URL.Path[strings.LastIndex(r.URL.Path, "/")+1:], http.StatusFound)
				return
			}
			http.NotFound(w, r)
		}
	}))
	defer server.Close()
	saved := releasesURL
	releasesURL = server.URL + "/releases?per_page=100"
	defer func() { releasesURL = saved }()
	store, _ := openStore(game.Game)
	if err := store.updateHUD(quietUI("")); err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(pages, []string{"1", "2"}) || !reflect.DeepEqual(enabledNames(t, store), []string{"Deadlock Counter Intelligence v0.9.0"}) {
		t.Fatalf("pages %v, installed %v", pages, enabledNames(t, store))
	}
}
