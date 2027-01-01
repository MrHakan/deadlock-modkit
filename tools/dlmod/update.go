package main

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"
	"unicode/utf16"
)

// dlmod only goes online to look for its own updates (selfupdate.go), for "dlmod update", browsing
// mods, the character creator and VoiceStudio.
// "dlmod update" downloads the Counter Intelligence HUD built for the installed game build from the
// project's GitHub releases. Everything else works offline.
//
// Downloads go through the system's curl, which Windows 10 and later include and Linux systems
// have, rather than Go's HTTP and TLS stack, which would double the size of dlmod. curl also
// brings proxy settings, redirects and the system's certificate store.

// projectURL is the project's home page, for messages.
const projectURL = "https://github.com/MrHakan/deadlock-modkit"

// releasesURL lists the project's releases, newest first. Tests point it at a local server.
var releasesURL = "https://api.github.com/repos/MrHakan/deadlock-modkit/releases?per_page=100"

// releasesPerPage matches per_page in releasesURL; maxReleasePages bounds how far back to look.
const releasesPerPage, maxReleasePages = 100, 20

var (
	hudAssetName  = regexp.MustCompile(`^deadlock-counter-intelligence-(\d+)-hud-(?:en|tr)\.zip$`)
	chatAssetName = regexp.MustCompile(`^deadlock-olde-chat-(\d+)\.zip$`)
)

// installedHUD is the file an installed HUD came from, also when the browser saved it under a name
// such as "...-hud-tr (1).zip".
var installedHUD = regexp.MustCompile(`(?i)^deadlock-counter-intelligence-\d+-hud-(en|tr).*\.zip$`)

// projectMod is a mod this project releases for each game build.
type projectMod struct {
	name  string         // what it is installed as, before the release's version
	short string         // for messages
	asset *regexp.Regexp // its file in a release; the number in it is the game build
}

// projectMods are the project's mods, by what they are in a code of shared mods (share.go).
var projectMods = map[byte]projectMod{
	sharedHUD:  {"Deadlock Counter Intelligence", "HUD", hudAssetName},
	sharedChat: {"Olde chat", "Olde chat", chatAssetName},
}

// releaseAsset is one file attached to a GitHub release. GitHub publishes each file's SHA-256 as
// its digest.
type releaseAsset struct {
	Name   string `json:"name"`
	URL    string `json:"browser_download_url"`
	Size   int64  `json:"size"`
	Digest string `json:"digest"` // "sha256:<hex>"
}

// address is the file's download address, which must be HTTPS.
func (a releaseAsset) address() (string, error) {
	if a.URL != "" && allowedURL(a.URL) == nil {
		return a.URL, nil
	}
	return "", fmt.Errorf("the release lists %s without an HTTPS address", a.Name)
}

type release struct {
	Tag         string         `json:"tag_name"`
	Draft       bool           `json:"draft"`
	Prerelease  bool           `json:"prerelease"`
	PublishedAt string         `json:"published_at"`
	Assets      []releaseAsset `json:"assets"`
}

// published leaves out drafts and pre-releases (marked as such, or a tag such as v0.4.1-beta).
func (r release) published() bool {
	return !r.Draft && !r.Prerelease && !strings.Contains(r.Tag, "-")
}

func (r release) asset(name string) (releaseAsset, bool) {
	for _, a := range r.Assets {
		if a.Name == name {
			return a, true
		}
	}
	return releaseAsset{}, false
}

// allowLocalHTTP lets plain HTTP to this computer through: for the tests' stand-in servers, and
// for a stand-in for Meshy set with DLMOD_MESHY_API. Downloads otherwise need HTTPS.
var allowLocalHTTP = os.Getenv("DLMOD_MESHY_API") != ""

// allowedURL accepts HTTPS addresses, and plain HTTP to this computer when allowLocalHTTP is set.
func allowedURL(address string) error {
	parsed, err := url.Parse(address)
	if err != nil {
		return err
	}
	if parsed.Scheme == "https" || localHTTP(parsed) {
		return nil
	}
	return fmt.Errorf("refusing to download from %s", address)
}

func localHTTP(parsed *url.URL) bool {
	host := parsed.Hostname()
	return allowLocalHTTP && parsed.Scheme == "http" && (host == "127.0.0.1" || host == "localhost")
}

// statusError is a download the server answered with an HTTP error.
type statusError struct {
	Status int
	Detail string
}

func (e *statusError) Error() string { return "download failed: " + e.Detail }

var errGitHubLimit = errors.New("GitHub is limiting requests from this address right now (60 an hour without an account); try again later")

var curlStatus = regexp.MustCompile(`returned error: (\d{3})`)

// fetch streams an address into w through curl. Redirects are followed over HTTPS only (and
// over HTTP between local test servers).
func fetch(address string, w io.Writer) error { return fetchWithin(300, address, w) }

// fetchWithin is fetch with a limit on how many seconds it may take.
func fetchWithin(seconds int, address string, w io.Writer) error {
	if err := allowedURL(address); err != nil {
		return err
	}
	protocols := "=https"
	if parsed, _ := url.Parse(address); localHTTP(parsed) {
		protocols = "=http,https"
	}
	command := exec.Command("curl", "--fail", "--silent", "--show-error", "--location",
		"--proto", protocols, "--proto-redir", protocols, "--max-time", strconv.Itoa(seconds),
		"--user-agent", "dlmod/"+version, "--url", address)
	var problems bytes.Buffer
	command.Stdout, command.Stderr = w, &problems
	if err := command.Run(); err != nil {
		if errors.Is(err, exec.ErrNotFound) {
			return errors.New("curl was not found; it comes with Windows 10 and later. Everything dlmod downloads " +
				"from GitHub is at " + projectURL + "/releases too")
		}
		detail := strings.TrimSpace(problems.String())
		if match := curlStatus.FindStringSubmatch(detail); match != nil {
			status, _ := strconv.Atoi(match[1])
			return &statusError{Status: status, Detail: detail}
		}
		return fmt.Errorf("download failed: %s", detail)
	}
	return nil
}

// cappedWriter keeps at most limit bytes and fails past them, for small files such as checksums.
type cappedWriter struct {
	bytes.Buffer
	limit int
}

func (w *cappedWriter) Write(data []byte) (int, error) {
	if w.Len()+len(data) > w.limit {
		return 0, fmt.Errorf("the file is larger than %d bytes", w.limit)
	}
	return w.Buffer.Write(data)
}

var sha256Hex = regexp.MustCompile(`(?i)\b[0-9a-f]{64}\b`)

// parseChecksum reads the SHA-256 of name from a checksum file as people write them: "<hex>",
// sha256sum's "<hex>  <name>", or PowerShell's Get-FileHash table, in UTF-8 or UTF-16, with or
// without a byte order mark, upper or lower case. A file with several hashes must name the file
// on the hash's line.
func parseChecksum(data []byte, name string) (string, error) {
	text := decodeText(data)
	var found []string
	for _, line := range strings.Split(text, "\n") {
		hashes := sha256Hex.FindAllString(line, -1)
		if len(hashes) == 1 && strings.Contains(line, name) {
			return strings.ToLower(hashes[0]), nil
		}
		for _, hash := range hashes {
			found = append(found, strings.ToLower(hash))
		}
	}
	if len(found) == 1 {
		return found[0], nil
	}
	if len(found) == 0 {
		return "", errors.New("it has no SHA-256")
	}
	return "", fmt.Errorf("it has %d hashes and none is on a line naming %s", len(found), name)
}

// decodeText turns UTF-16 (as PowerShell 5.1 writes with ">") or UTF-8 into a string.
func decodeText(data []byte) string {
	littleEndian := len(data) >= 2 && data[0] == 0xFF && data[1] == 0xFE
	bigEndian := len(data) >= 2 && data[0] == 0xFE && data[1] == 0xFF
	if !littleEndian && !bigEndian && len(data) >= 2 && data[1] == 0 && data[0] != 0 {
		littleEndian = true // UTF-16 without a byte order mark
	}
	if littleEndian || bigEndian {
		if data[0] == 0xFF || data[0] == 0xFE {
			data = data[2:]
		}
		units := make([]uint16, len(data)/2)
		for i := range units {
			if littleEndian {
				units[i] = uint16(data[2*i]) | uint16(data[2*i+1])<<8
			} else {
				units[i] = uint16(data[2*i])<<8 | uint16(data[2*i+1])
			}
		}
		return string(utf16.Decode(units))
	}
	return strings.TrimPrefix(string(data), string(rune(0xFEFF)))
}

// newestFirst orders releases by when they were published, newest first. GitHub lists them by
// when their tags were made, which can differ.
func newestFirst(releases []release) {
	stamp := func(r release) time.Time {
		parsed, _ := time.Parse(time.RFC3339, r.PublishedAt)
		return parsed
	}
	sort.SliceStable(releases, func(i, j int) bool { return stamp(releases[i]).After(stamp(releases[j])) })
}

// buildRelease finds the newest published release with a file for the game build, such as the HUD,
// and otherwise reports the newest build any release covers.
func buildRelease(releases []release, name *regexp.Regexp, build int) (release, releaseAsset, int, string) {
	newestFirst(releases)
	newest, newestTag := 0, ""
	for _, candidate := range releases {
		if !candidate.published() {
			continue
		}
		for _, file := range candidate.Assets {
			match := name.FindStringSubmatch(file.Name)
			if match == nil {
				continue
			}
			assetBuild, _ := strconv.Atoi(match[1])
			if assetBuild == build {
				return candidate, file, assetBuild, candidate.Tag
			}
			if assetBuild > newest {
				newest, newestTag = assetBuild, candidate.Tag
			}
		}
	}
	return release{}, releaseAsset{}, newest, newestTag
}

// downloadFile writes a file to disk and returns its SHA-256.
func downloadFile(address, target string, total int64, label string, p prompter) (string, error) {
	file, err := os.Create(target)
	if err != nil {
		return "", err
	}
	hash := sha256.New()
	sinks := []io.Writer{file, hash}
	if total > 0 {
		sinks = append(sinks, &progressWriter{label: label, total: total, report: p})
	}
	err = fetch(address, io.MultiWriter(sinks...))
	if closeErr := file.Close(); err == nil {
		err = closeErr
	}
	return hex.EncodeToString(hash.Sum(nil)), err
}

// releaseChecksum is the SHA-256 a release file must have: the digest GitHub published for it, or
// else a "<file>.sha256" published next to it. A file with neither is refused: the checksum is
// what tells a complete download from a broken one.
func releaseChecksum(found release, file releaseAsset) (string, error) {
	name := file.Name
	if digest, ok := strings.CutPrefix(file.Digest, "sha256:"); ok && len(digest) == 64 && sha256Hex.MatchString(digest) {
		return strings.ToLower(digest), nil
	}
	sidecar, ok := found.asset(name + ".sha256")
	if !ok {
		return "", fmt.Errorf("release %s has no checksum for %s to check the download against; nothing was downloaded", found.Tag, name)
	}
	address, err := sidecar.address()
	if err != nil {
		return "", err
	}
	body := &cappedWriter{limit: 4096}
	if err := fetch(address, body); err != nil {
		return "", err
	}
	sum, err := parseChecksum(body.Bytes(), name)
	if err != nil {
		return "", fmt.Errorf("%s.sha256 of release %s cannot be read: %v", name, found.Tag, err)
	}
	return sum, nil
}

// updateHUD installs the HUD release for the installed game build, replacing an older version
// in its slot. Installing the same version again changes nothing.
func (s *Store) updateHUD(p prompter) error { return s.installProjectMod(p, sharedHUD) }

// hudLanguage is the language of the installed HUD, which an update keeps, or else "en". Of two
// HUDs, the one that is switched on counts.
func (s *Store) hudLanguage() (string, error) {
	entries, err := s.entries()
	if err != nil {
		return "", err
	}
	language := "en"
	for _, entry := range entries {
		if entry.Mod == nil {
			continue
		}
		if match := installedHUD.FindStringSubmatch(entry.Mod.Source); match != nil {
			language = strings.ToLower(match[1])
			if entry.Enabled() {
				break
			}
		}
	}
	return language, nil
}

// installProjectMod installs the release file of one of projectMods for the installed game build.
func (s *Store) installProjectMod(p prompter, kind byte) error {
	mod := projectMods[kind]
	if kind == sharedHUD {
		language, err := s.hudLanguage()
		if err != nil {
			return err
		}
		mod.asset = regexp.MustCompile(`^deadlock-counter-intelligence-(\d+)-hud-` + language + `\.zip$`)
	}
	build := s.game.Version()
	if build == 0 {
		return errors.New("the game build is unknown because game/citadel/steam.inf is missing")
	}
	// GitHub lists up to 100 releases a page, newest first; older pages are read only until one has
	// a file for this build (a game update brings a release a day, so an old build's may be far back).
	var releases []release
	var found release
	var asset releaseAsset
	var newest int
	var newestTag string
	for page := 1; page <= maxReleasePages; page++ {
		var listing bytes.Buffer
		if err := fetch(releasesURL+"&page="+strconv.Itoa(page), &listing); err != nil {
			var status *statusError
			if errors.As(err, &status) && status.Status == 404 {
				return fmt.Errorf("GitHub did not find the project's releases (%s). The project or its releases may not be public", projectURL)
			}
			if errors.As(err, &status) && (status.Status == 403 || status.Status == 429) {
				return errGitHubLimit
			}
			return err
		}
		var batch []release
		if err := json.Unmarshal(listing.Bytes(), &batch); err != nil {
			return fmt.Errorf("unexpected answer from GitHub: %v", err)
		}
		releases = append(releases, batch...)
		if found, asset, newest, newestTag = buildRelease(releases, mod.asset, build); asset.Name != "" || len(batch) < releasesPerPage {
			break
		}
	}
	if asset.Name == "" {
		if newest > 0 {
			return fmt.Errorf("there is no %s for game build %d yet; the newest release (%s) is for build %d. "+
				"A new one usually follows a game update within a day", mod.short, build, newestTag, newest)
		}
		return fmt.Errorf("no release has a file of the %s for game build %d", mod.short, build)
	}
	want, err := releaseChecksum(found, asset)
	if err != nil {
		return err
	}
	address, err := asset.address()
	if err != nil {
		return err
	}
	folder := filepath.Join(s.game.StateDir(), "downloads")
	if err := os.MkdirAll(folder, 0o755); err != nil {
		return err
	}
	target := filepath.Join(folder, asset.Name)
	defer os.Remove(target)
	sum, err := downloadFile(address, target, asset.Size, asset.Name, p)
	if err != nil {
		return err
	}
	if sum != want {
		return errors.New("the download does not match the checksum published with the release; nothing was installed")
	}
	p.say("Downloaded the %s for build %d from release %s.", mod.short, build, found.Tag)
	return s.install(p, target, mod.name+" "+found.Tag)
}
