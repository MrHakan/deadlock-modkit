package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"time"
)

// Every time dlmod is opened (the full-screen view, the menu, the studio or the trainer) it asks
// GitHub in the background whether a newer release is out, and says so. It replaces its own file
// only when told to: with v, "dlmod selfupdate" or the button on the browser pages.

// appName is the program's name for people. The command and the files keep the name dlmod, which
// shortcuts, scripts and the mods' folder (game/dlmod) rely on.
const appName = "Deadlock Modkit"

// latestReleaseURL answers with the newest release that is neither a draft nor a pre-release.
// Tests point it at a local server.
var latestReleaseURL = "https://api.github.com/repos/MrHakan/deadlock-modkit/releases/latest"

// programPath is the running file. It is read at the start, since Linux follows a renamed file.
var programPath, programPathErr = os.Executable()

var versionPattern = regexp.MustCompile(`^v?(\d+)\.(\d+)\.(\d+)(-.+)?$`)

// newerVersion tells whether version a came after b. A test build (v1.2.3-test) comes before
// v1.2.3. Without two version numbers, as in a build of one's own ("dev"), nothing is newer.
func newerVersion(a, b string) bool {
	one, two := versionPattern.FindStringSubmatch(a), versionPattern.FindStringSubmatch(b)
	if one == nil || two == nil {
		return false
	}
	for i := 1; i <= 3; i++ {
		x, _ := strconv.Atoi(one[i])
		y, _ := strconv.Atoi(two[i])
		if x != y {
			return x > y
		}
	}
	return one[4] == "" && two[4] != ""
}

// programAsset is the name of dlmod's file for this system in a release.
func programAsset() string {
	name := "dlmod-" + runtime.GOOS + "-" + runtime.GOARCH
	if runtime.GOOS == "windows" {
		name += ".exe"
	}
	return name
}

// newerRelease asks GitHub for the newest release and returns it when it is newer than this
// program and has a file for this system.
func newerRelease() (*release, error) {
	var answer bytes.Buffer
	if err := fetchWithin(10, latestReleaseURL, &answer); err != nil {
		var status *statusError
		if errors.As(err, &status) && (status.Status == 403 || status.Status == 429) {
			return nil, errGitHubLimit
		}
		return nil, err
	}
	var latest release
	if err := json.Unmarshal(answer.Bytes(), &latest); err != nil {
		return nil, fmt.Errorf("unexpected answer from GitHub: %v", err)
	}
	if _, ok := latest.asset(programAsset()); !ok || !latest.published() || !newerVersion(latest.Tag, version) {
		return nil, nil
	}
	return &latest, nil
}

// launchCheck is the one look for a newer release after dlmod was opened.
type launchCheck struct {
	done   chan struct{}
	latest *release // set before done is closed
}

var launch = sync.OnceValue(func() *launchCheck {
	c := &launchCheck{done: make(chan struct{})}
	if os.Getenv("DLMOD_NO_UPDATE_CHECK") != "" || !versionPattern.MatchString(version) {
		close(c.done)
		return c
	}
	go func() {
		defer close(c.done)
		c.latest, _ = newerRelease() // offline or limited: the next launch looks again
	}()
	return c
})

// wait returns the newer release, or nil when there is none or the answer takes longer.
func (c *launchCheck) wait(longest time.Duration) *release {
	select {
	case <-c.done:
		return c.latest
	case <-time.After(longest):
		return nil
	}
}

func updateNotice(latest *release) string {
	return fmt.Sprintf("%s %s is out (you have %s).", appName, latest.Tag, version)
}

var (
	updating  sync.Mutex
	updatedTo string // the release that already took this program's place on disk
)

// installRelease puts a release's program in the place of the running one, which keeps running
// until it is closed. The download must match the checksum GitHub published and must start.
func installRelease(latest *release, p prompter) error {
	updating.Lock()
	defer updating.Unlock()
	if updatedTo == latest.Tag {
		return nil
	}
	if programPathErr != nil {
		return programPathErr
	}
	program, err := filepath.EvalSymlinks(programPath)
	if err != nil {
		return err
	}
	file, ok := latest.asset(programAsset())
	if !ok {
		return fmt.Errorf("release %s has no %s", latest.Tag, programAsset())
	}
	want, err := releaseChecksum(*latest, file)
	if err != nil {
		return err
	}
	address, err := file.address()
	if err != nil {
		return err
	}
	// The new file starts next to the old one: a rename works only within a drive. Its name must
	// end in .exe for Windows to run it.
	ending := filepath.Ext(program)
	if !strings.EqualFold(ending, ".exe") {
		ending = ""
	}
	fresh := strings.TrimSuffix(program, ending) + ".new" + ending
	defer os.Remove(fresh)
	probe, err := os.Create(fresh)
	if err != nil {
		return fmt.Errorf("dlmod cannot write to its folder, %s. Move it to a folder of yours, or download %s from %s/releases",
			filepath.Dir(program), latest.Tag, projectURL)
	}
	probe.Close()
	sum, err := downloadFile(address, fresh, file.Size, file.Name, p)
	if err != nil {
		return err
	}
	if sum != want {
		return errors.New("the download does not match the checksum published with the release; nothing was changed")
	}
	if err := os.Chmod(fresh, 0o755); err != nil {
		return err
	}
	if answer, err := exec.Command(fresh, "-version").Output(); err != nil || !strings.Contains(string(answer), latest.Tag) {
		return fmt.Errorf("the downloaded %s does not start here (an antivirus may be holding it), so nothing was changed", latest.Tag)
	}
	if err := swapProgram(program, fresh); err != nil {
		return err
	}
	updatedTo = latest.Tag
	return nil
}

// oldPrograms are the names a replaced program waits under until it is no longer running. More
// than one is needed when several windows of dlmod are open.
func oldPrograms(program string) []string {
	names := make([]string, 5)
	for i := range names {
		names[i] = fmt.Sprintf("%s.old%d", program, i+1)
	}
	return names
}

// swapProgram puts fresh in program's place. Windows does not let a running program's file be
// deleted or overwritten, but it can be renamed; removeOldPrograms deletes it at a later start.
func swapProgram(program, fresh string) error {
	aside := ""
	for _, name := range oldPrograms(program) {
		if err := os.Remove(name); err == nil || errors.Is(err, os.ErrNotExist) {
			aside = name
			break
		}
	}
	if aside == "" {
		return errors.New("older copies of dlmod are still running; close its other windows and try again")
	}
	if err := os.Rename(program, aside); err != nil {
		return fmt.Errorf("the running program could not be replaced: %v", err)
	}
	if err := os.Rename(fresh, program); err != nil {
		if back := os.Rename(aside, program); back != nil {
			return fmt.Errorf("the update failed (%v). Your program is now named %s; rename it back to %s",
				err, filepath.Base(aside), filepath.Base(program))
		}
		return fmt.Errorf("the update could not be put in place, so nothing was changed: %v", err)
	}
	os.Remove(aside) // works where a running program can be deleted
	return nil
}

func removeOldPrograms() {
	if program, err := filepath.EvalSymlinks(programPath); err == nil && programPathErr == nil {
		for _, name := range oldPrograms(program) {
			os.Remove(name)
		}
	}
}

// selfUpdate is "dlmod selfupdate". It works without the game.
func selfUpdate(p prompter) error {
	if !versionPattern.MatchString(version) {
		return fmt.Errorf("this dlmod was built from source (version %s) and does not update itself; releases are at %s/releases", version, projectURL)
	}
	latest, err := newerRelease()
	if err != nil {
		return err
	}
	if latest == nil {
		p.say("%s %s is the newest version.", appName, version)
		return nil
	}
	p.say("%s", updateNotice(latest))
	if err := installRelease(latest, p); err != nil {
		return err
	}
	p.say("Updated to %s. Open dlmod again to use it.", latest.Tag)
	return nil
}

// announceUpdate says so in the console when the check finds a newer release.
func announceUpdate(ui *UI) {
	if latest := launch().wait(15 * time.Second); latest != nil {
		ui.say("%s Press Update on the page, or run: dlmod selfupdate", updateNotice(latest))
	}
}

// about tells the browser pages the program's version and the newer release, if there is one.
func (s *studio) about(*http.Request) (any, error) {
	out := map[string]string{"name": appName, "version": version}
	if latest := launch().wait(12 * time.Second); latest != nil {
		out["latest"] = latest.Tag
		out["notes"] = projectURL + "/releases/tag/" + latest.Tag
	}
	return out, nil
}

// updateProgram is the Update button of the browser pages.
func (s *studio) updateProgram(*http.Request) (any, error) {
	latest := launch().wait(12 * time.Second)
	if latest == nil {
		return nil, errors.New("there is no newer version")
	}
	if err := installRelease(latest, &webPrompter{}); err != nil {
		return nil, err
	}
	return map[string]string{"updated": latest.Tag}, nil
}
