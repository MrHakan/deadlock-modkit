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
	"strings"
	"sync"
	"testing"
)

// fakeBanana serves a mod's files the way the Deadlock Mod Manager API lists them.
type fakeBanana struct {
	mu     sync.Mutex
	server *httptest.Server
	files  map[string][]RemoteFile // mod number -> files
	data   map[string][]byte       // file name -> bytes
}

func newFakeBanana(t *testing.T) *fakeBanana {
	b := &fakeBanana{files: map[string][]RemoteFile{}, data: map[string][]byte{}}
	b.server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		b.mu.Lock()
		defer b.mu.Unlock()
		if id, ok := strings.CutPrefix(r.URL.Path, "/dmm/"); ok {
			json.NewEncoder(w).Encode(b.files[strings.TrimSuffix(id, "/download")])
			return
		}
		if data, ok := b.data[strings.TrimPrefix(r.URL.Path, "/file/")]; ok {
			w.Write(data)
			return
		}
		http.NotFound(w, r)
	}))
	t.Cleanup(b.server.Close)
	saved := [2]string{dmmFilesURL, bananaFilesURL}
	t.Cleanup(func() { dmmFilesURL, bananaFilesURL = saved[0], saved[1] })
	dmmFilesURL, bananaFilesURL = b.server.URL+"/dmm/%s/download", b.server.URL+"/banana/%s"
	return b
}

func (b *fakeBanana) upload(t *testing.T, id, name, added, description string, vpkPaths ...string) {
	archive := writeZip(t, filepath.Join(t.TempDir(), name), map[string][]byte{"pak01_dir.vpk": buildVPK(2, vpkPaths...)})
	data, _ := os.ReadFile(archive)
	sum := md5.Sum(data)
	b.mu.Lock()
	defer b.mu.Unlock()
	b.data[name] = data
	b.files[id] = append(b.files[id], RemoteFile{Name: name, URL: b.server.URL + "/file/" + name, Size: int64(len(data)),
		MD5: hex.EncodeToString(sum[:]), Description: description, Added: added})
}

func TestNewFilesOnGameBananaInstallAsANewVersion(t *testing.T) {
	game := newFakeGame(t)
	banana := newFakeBanana(t)
	banana.upload(t, "101", "curly.zip", "2026-10-01T10:00:00Z", "", "models/heroes_wip/wraith/wraith.vmdl_c")
	store, _ := openStore(game.Game)
	// Another mod loads first, so the skin is in pak02.
	game.write("game/citadel/addons/pak01_dir.vpk", buildVPK(2, "sounds/a.vsnd_c"))
	if err := store.installRemote(quietUI(""), sampleCatalog[0]); err != nil {
		t.Fatal(err)
	}
	entries, _ := store.entries()
	skin := entries[1].Mod
	if skin.RemoteID != "101" || skin.RemoteFile != "curly.zip" || skin.RemoteDate != "2026-10-01T10:00:00Z" {
		t.Fatalf("the download's origin was not kept: %+v", skin)
	}

	var log bytes.Buffer
	ui := quietUI("")
	ui.out = &log
	writeCatalog(t, game.Game, sampleCatalog)
	if err := updatesCommand(ui, store, nil); err != nil || !strings.Contains(log.String(), "No new files") {
		t.Fatalf("nothing new yet: %v %s", err, log.String())
	}

	banana.upload(t, "101", "curly-v2.zip", "2026-11-20T10:00:00Z", "Fixed the hat clipping",
		"models/heroes_wip/wraith/wraith.vmdl_c", "materials/wraith_hat.vmat_c")
	log.Reset()
	if err := updatesCommand(ui, store, nil); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(log.String(), "New file for 'Curly Hair Wraith': curly-v2.zip") ||
		!strings.Contains(log.String(), "Fixed the hat clipping") {
		t.Fatalf("report: %s", log.String())
	}
	store, _ = openStore(game.Game)
	if entries, _ = store.entries(); entries[1].Mod.NewFile != "curly-v2.zip" {
		t.Fatalf("the new file is remembered for the list: %+v", entries[1].Mod)
	}

	if err := updatesCommand(ui, store, []string{"curly"}); err != nil {
		t.Fatal(err)
	}
	store, _ = openStore(game.Game)
	entries, _ = store.entries()
	if len(entries) != 3 {
		t.Fatalf("entries %d", len(entries))
	}
	current, previous := entries[1], entries[2]
	if current.Name() != "Curly Hair Wraith" || current.Slot != 2 || !current.Enabled() || len(current.Paths) != 2 ||
		current.Mod.RemoteFile != "curly-v2.zip" || current.Mod.NewFile != "" {
		t.Fatalf("new version %s pak%02d %v %+v", current.Name(), current.Slot, current.Paths, current.Mod)
	}
	if previous.Name() != "Curly Hair Wraith (previous version)" || previous.Enabled() {
		t.Fatalf("old version %s %v", previous.Name(), previous.Enabled())
	}
	log.Reset()
	if err := updatesCommand(ui, store, nil); err != nil || !strings.Contains(log.String(), "No new files") {
		t.Fatalf("after updating: %v %s", err, log.String())
	}
}

func TestOlderDownloadsAreFoundByNameAndFile(t *testing.T) {
	game := newFakeGame(t)
	banana := newFakeBanana(t)
	banana.upload(t, "103", "haze recolor.zip", "2026-09-01T10:00:00Z", "", "materials/haze.vtex_c")
	banana.upload(t, "103", "haze recolor v2.zip", "2026-12-01T10:00:00Z", "", "materials/haze.vtex_c")
	writeCatalog(t, game.Game, sampleCatalog)
	store, _ := openStore(game.Game)
	file := game.write("game/dlmod/downloads/haze recolor.zip", buildVPK(2, "materials/haze.vtex_c"))
	vpk := strings.TrimSuffix(file, ".zip") + ".vpk"
	os.Rename(file, vpk)
	if err := store.install(quietUI(""), vpk, "Haze Recolor"); err != nil {
		t.Fatal(err)
	}
	// Installed before dlmod kept the origin: only the name and the file name are known.
	entries, _ := store.entries()
	entries[0].Mod.Source = "haze recolor.zip"
	store.save()
	var log bytes.Buffer
	ui := quietUI("")
	ui.out = &log
	if err := updatesCommand(ui, store, nil); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(log.String(), "Found the GameBanana pages of 1 mod") || !strings.Contains(log.String(), "haze recolor v2.zip") {
		t.Fatalf("report: %s", log.String())
	}
}
