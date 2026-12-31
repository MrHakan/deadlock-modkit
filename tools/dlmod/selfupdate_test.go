package main

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

func TestNewerVersion(t *testing.T) {
	for _, c := range []struct {
		a, b  string
		newer bool
	}{
		{"v0.7.2", "v0.7.1", true}, {"v0.10.0", "v0.9.9", true}, {"v1.0.0", "v0.99.99", true},
		{"v0.7.1", "v0.7.1", false}, {"v0.7.1", "v0.7.2", false},
		{"v0.7.2", "v0.7.2-test", true}, {"v0.7.2-test", "v0.7.2", false}, {"v0.7.1", "v0.7.2-test", false},
		{"v0.7.2", "dev", false}, {"nightly", "v0.7.1", false}, {"", "v0.7.1", false},
	} {
		if got := newerVersion(c.a, c.b); got != c.newer {
			t.Errorf("newerVersion(%q, %q) = %v", c.a, c.b, got)
		}
	}
}

// latestRelease stands in for GitHub: its newest release is the one given, with these files.
// This program is v0.7.1 meanwhile, in a file of its own.
func latestRelease(t *testing.T, found release, files map[string]string) (program string) {
	t.Helper()
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/latest" {
			for i := range found.Assets {
				found.Assets[i].URL = "http://" + r.Host + "/" + found.Assets[i].Name
			}
			json.NewEncoder(w).Encode(found)
		} else if data, ok := files[r.URL.Path[1:]]; ok {
			w.Write([]byte(data))
		} else {
			http.NotFound(w, r)
		}
	}))
	program = filepath.Join(t.TempDir(), "dlmod.exe")
	if err := os.WriteFile(program, []byte("the old program"), 0o755); err != nil {
		t.Fatal(err)
	}
	savedURL, savedVersion, savedPath := latestReleaseURL, version, programPath
	latestReleaseURL, version, programPath = server.URL+"/latest", "v0.7.1", program
	t.Cleanup(func() {
		latestReleaseURL, version, programPath, updatedTo = savedURL, savedVersion, savedPath, ""
		server.Close()
	})
	return program
}

func programFile(data string) releaseAsset {
	return releaseAsset{Name: programAsset(), Size: int64(len(data)), Digest: "sha256:" + sha256Of([]byte(data))}
}

// folderHas checks the program's content and that nothing else is left next to it.
func folderHas(t *testing.T, program, content string) {
	t.Helper()
	if got, err := os.ReadFile(program); err != nil || string(got) != content {
		t.Errorf("the program holds %q, %v", got, err)
	}
	if files, _ := os.ReadDir(filepath.Dir(program)); len(files) != 1 {
		t.Errorf("left behind: %v", files)
	}
}

func TestSelfUpdateReplacesTheProgram(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("the stand-in program is a shell script")
	}
	script := "#!/bin/sh\necho Deadlock Modkit v0.8.0\n"
	program := latestRelease(t, release{Tag: "v0.8.0", Assets: []releaseAsset{programFile(script)}},
		map[string]string{programAsset(): script})
	ui, out := quietUI(""), &bytes.Buffer{}
	ui.out = out
	if err := selfUpdate(ui); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(out.String(), "v0.8.0 is out (you have v0.7.1)") || !strings.Contains(out.String(), "Updated to v0.8.0") {
		t.Errorf("said %q", out)
	}
	folderHas(t, program, script)
	if info, _ := os.Stat(program); info.Mode()&0o100 == 0 {
		t.Error("the new program cannot be run")
	}
}

// Whatever is wrong with a release, the program that works stays.
func TestSelfUpdateKeepsTheProgram(t *testing.T) {
	const script = "#!/bin/sh\necho Deadlock Modkit v0.8.0\n"
	broken := programFile(script)
	broken.Digest = "sha256:" + strings.Repeat("0", 64)
	unchecked := programFile(script)
	unchecked.Digest = ""
	for name, c := range map[string]struct {
		found  release
		served string
		says   string // in the error or the output
	}{
		"same version":     {release{Tag: "v0.7.1", Assets: []releaseAsset{programFile(script)}}, script, "v0.7.1 is the newest"},
		"older version":    {release{Tag: "v0.7.0", Assets: []releaseAsset{programFile(script)}}, script, "v0.7.1 is the newest"},
		"pre-release":      {release{Tag: "v0.8.0", Prerelease: true, Assets: []releaseAsset{programFile(script)}}, script, "is the newest"},
		"no program in it": {release{Tag: "v0.8.0"}, script, "is the newest"},
		"wrong checksum":   {release{Tag: "v0.8.0", Assets: []releaseAsset{broken}}, script, "does not match the checksum"},
		"no checksum":      {release{Tag: "v0.8.0", Assets: []releaseAsset{unchecked}}, script, "no checksum"},
		"does not start":   {release{Tag: "v0.8.0", Assets: []releaseAsset{programFile("junk")}}, "junk", "does not start"},
		"another version":  {release{Tag: "v0.9.0", Assets: []releaseAsset{programFile(script)}}, script, "does not start"},
	} {
		t.Run(name, func(t *testing.T) {
			program := latestRelease(t, c.found, map[string]string{programAsset(): c.served})
			ui, out := quietUI(""), &bytes.Buffer{}
			ui.out = out
			said := ""
			if err := selfUpdate(ui); err != nil {
				said = err.Error()
			}
			if said += out.String(); !strings.Contains(said, c.says) {
				t.Errorf("said %q", said)
			}
			folderHas(t, program, "the old program")
		})
	}
}

func TestSwapProgramPutsTheOldOneBack(t *testing.T) {
	program := filepath.Join(t.TempDir(), "dlmod.exe")
	os.WriteFile(program, []byte("the old program"), 0o755)
	if err := swapProgram(program, program+".missing"); err == nil || !strings.Contains(err.Error(), "nothing was changed") {
		t.Errorf("error %v", err)
	}
	folderHas(t, program, "the old program")
}

func TestBuildsFromSourceDoNotUpdate(t *testing.T) {
	if latest := launch().wait(0); latest != nil {
		t.Errorf("%q looks for updates", version)
	}
	ui := quietUI("")
	if err := selfUpdate(ui); err == nil || !strings.Contains(err.Error(), "built from source") {
		t.Errorf("error %v", err)
	}
}

func TestFullScreenShowsVersionAndUpdate(t *testing.T) {
	latestRelease(t, release{Tag: "v0.8.0", Assets: []releaseAsset{programFile("junk")}}, map[string]string{programAsset(): "junk"})
	ui := newTestTUI(t, newFakeGame(t).Game)
	if screen := ui.screen(); !strings.Contains(screen, "Deadlock Modkit v0.7.1") || strings.Contains(screen, "NEW VERSION") {
		t.Errorf("screen:\n%s", screen)
	}
	ui.latest = &release{Tag: "v0.8.0"}
	if screen := ui.screen(); !strings.Contains(screen, "v0.8.0 is out. Press v to update") {
		t.Errorf("screen:\n%s", screen)
	}
	ui.latest = nil // v asks again when the check at the start found nothing
	if ui.handle([]byte("v")) || ui.restart || !strings.Contains(ui.screen(), "does not start") {
		t.Errorf("a program that does not start was taken:\n%s", ui.screen())
	}
}

// The browser pages show the version, and only they may ask for an update.
func TestPagesKnowTheVersion(t *testing.T) {
	address, serve, own, err := startTrainer(nil)
	if err != nil || own {
		t.Fatal(own, err)
	}
	go serve()
	about := strings.Replace(address, "/trainer/", "/api/about", 1)
	response, err := http.Get(about)
	if err != nil {
		t.Fatal(err)
	}
	defer response.Body.Close()
	var answer map[string]string
	if json.NewDecoder(response.Body).Decode(&answer); answer["name"] != appName || answer["version"] != version || answer["latest"] != "" {
		t.Errorf("about: %v", answer)
	}
	for _, name := range []string{"about", "selfupdate"} {
		path, _, _ := strings.Cut(address, "/trainer/")
		if response, err := http.Post(path+"/api/"+name, "", nil); err != nil || response.StatusCode != http.StatusForbidden {
			t.Errorf("%s without the token: %v %v", name, response.Status, err)
		}
	}
	if response, err := http.Get(strings.Replace(address, "/trainer/", "/trainer/icon.svg", 1)); err != nil || response.Header.Get("Content-Type") != "image/svg+xml" {
		t.Errorf("icon: %v %v", response.Header, err)
	}
}
