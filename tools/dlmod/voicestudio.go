package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"net/url"
	"os"
	"os/exec"
	"path"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/MrHakan/deadlock-modkit/tools/dlmod/source2"
)

// VoiceStudio (https://github.com/debpalash/voicestudio) is a speech app that runs on this
// computer and answers ElevenLabs-style requests. The Sounds tab asks it to say a hero's voice
// lines, as the game's subtitles write them, in a voice the player chose there: one line at a
// time, or several at once. Each line becomes one file in game/dlmod/voices/<hero>/<voice>/,
// named like the game's sound, and installing compiles them into the Custom sounds mod.
//
// Requests go through the system's curl, as dlmod's other requests do. Plain HTTP is used only
// to reach this computer; a VoiceStudio on another computer needs HTTPS and its API key.

const defaultVoiceStudio = "http://127.0.0.1:3900/elevenlabs"

// maxVoiceWorkers bounds how many lines are spoken at once. maxVoiceText is VoiceStudio's limit
// for one request, in characters.
const maxVoiceWorkers, maxVoiceText = 8, 4096

func (g Game) voicesDir() string { return filepath.Join(g.StateDir(), "voices") }

// voiceSettings are the Sounds tab's VoiceStudio choices, kept in game/dlmod/voices/settings.json.
// The API key, needed only for a VoiceStudio on another computer, is kept apart in voices/key.
type voiceSettings struct {
	URL             string  `json:"url"`
	Voice           string  `json:"voice"`
	VoiceName       string  `json:"voiceName"`
	Language        string  `json:"language"` // the game's subtitle language, such as english
	Speed           float64 `json:"speed"`    // 0.7 to 1.2; 0 leaves it to VoiceStudio
	Workers         int     `json:"workers"`  // lines spoken at once
	InstallWhenDone bool    `json:"installWhenDone"`
}

var voiceLanguageName = regexp.MustCompile(`^[a-z]{2,20}$`)

func (v *voiceSettings) normalize() {
	v.URL = strings.TrimRight(strings.TrimSpace(v.URL), "/")
	if v.URL == "" {
		v.URL = defaultVoiceStudio
	}
	v.Workers = max(1, min(maxVoiceWorkers, v.Workers))
	if !voiceLanguageName.MatchString(v.Language) {
		v.Language = "english"
	}
	if v.Speed != 0 {
		v.Speed = max(0.7, min(1.2, v.Speed))
	}
}

func loadVoiceSettings(game Game) voiceSettings {
	settings := voiceSettings{URL: defaultVoiceStudio, Language: "english", Workers: 1, InstallWhenDone: true}
	if data, err := os.ReadFile(filepath.Join(game.voicesDir(), "settings.json")); err == nil {
		json.Unmarshal(data, &settings)
	}
	settings.normalize()
	return settings
}

func saveVoiceSettings(game Game, settings voiceSettings) error {
	data, err := json.MarshalIndent(settings, "", "  ")
	if err != nil {
		return err
	}
	if err := os.MkdirAll(game.voicesDir(), 0o755); err != nil {
		return err
	}
	return os.WriteFile(filepath.Join(game.voicesDir(), "settings.json"), data, 0o644)
}

func voiceKeyFile(game Game) string { return filepath.Join(game.voicesDir(), "key") }

func loadVoiceKey(game Game) string {
	data, err := os.ReadFile(voiceKeyFile(game))
	if err != nil {
		return ""
	}
	return strings.TrimSpace(string(data))
}

func saveVoiceKey(game Game, key string) error {
	if key == "" {
		if err := os.Remove(voiceKeyFile(game)); err != nil && !errors.Is(err, os.ErrNotExist) {
			return err
		}
		return nil
	}
	if err := os.MkdirAll(game.voicesDir(), 0o755); err != nil {
		return err
	}
	return os.WriteFile(voiceKeyFile(game), []byte(key+"\n"), 0o600)
}

// voiceStudioURL accepts HTTPS addresses, and plain HTTP to this computer, where VoiceStudio
// usually runs.
func voiceStudioURL(address string) error {
	parsed, err := url.Parse(address)
	if err != nil || parsed.Host == "" || parsed.User != nil || parsed.RawQuery != "" || parsed.Fragment != "" {
		return fmt.Errorf("%q is not a VoiceStudio address; it looks like %s", address, defaultVoiceStudio)
	}
	switch {
	case parsed.Scheme == "https":
		return nil
	case parsed.Scheme == "http" && loopbackHost(parsed.Hostname()):
		return nil
	case parsed.Scheme == "http":
		return fmt.Errorf("a VoiceStudio on another computer must be reached over HTTPS, not %s", address)
	}
	return fmt.Errorf("%q is not a VoiceStudio address; it looks like %s", address, defaultVoiceStudio)
}

func loopbackHost(host string) bool {
	if strings.EqualFold(host, "localhost") {
		return true
	}
	ip := net.ParseIP(host)
	return ip != nil && ip.IsLoopback()
}

type voiceClient struct {
	base, key string
	tmp       string // folder for the header file that carries the key
}

func newVoiceClient(game Game, address, key string) (*voiceClient, error) {
	if err := voiceStudioURL(address); err != nil {
		return nil, err
	}
	return &voiceClient{base: address, key: key, tmp: game.voicesDir()}, nil
}

// voiceOffline is VoiceStudio not answering at its address at all, as when it is not running.
type voiceOffline struct{ base string }

func (e *voiceOffline) Error() string {
	return "VoiceStudio is not answering at " + e.base + ". Start it, then try again."
}

// call sends one request and returns the response body. Cancelling ctx stops it.
func (c *voiceClient) call(ctx context.Context, method, endpoint string, body any) ([]byte, error) {
	address := c.base + endpoint
	if err := voiceStudioURL(c.base); err != nil {
		return nil, err
	}
	local := strings.HasPrefix(address, "http:")
	protocol := "=https"
	if local {
		protocol = "=http"
	}
	args := []string{"--silent", "--show-error", "--fail-with-body", "--connect-timeout", "10", "--max-time", "900",
		"--max-filesize", "268435456", "--proto", protocol, "--user-agent", "dlmod/" + version, "--request", method}
	if local {
		args = append(args, "--noproxy", "*") // a proxy would send this computer's address elsewhere
	}
	if c.key != "" {
		// The key goes in a file curl reads, not on the command line, where other programs see it.
		if err := os.MkdirAll(c.tmp, 0o755); err != nil {
			return nil, err
		}
		header, err := os.CreateTemp(c.tmp, "request-*.txt")
		if err != nil {
			return nil, err
		}
		fmt.Fprintf(header, "xi-api-key: %s\nAuthorization: Bearer %s\n", c.key, c.key)
		header.Close()
		defer os.Remove(header.Name())
		args = append(args, "--header", "@"+header.Name())
	}
	var input []byte
	if body != nil {
		data, err := json.Marshal(body)
		if err != nil {
			return nil, err
		}
		input = data
		args = append(args, "--header", "Content-Type: application/json", "--data-binary", "@-")
	}
	command := exec.CommandContext(ctx, "curl", append(args, "--url", address)...)
	if input != nil {
		command.Stdin = bytes.NewReader(input)
	}
	var out, problems bytes.Buffer
	command.Stdout, command.Stderr = &out, &problems
	if err := command.Run(); err != nil {
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		if errors.Is(err, exec.ErrNotFound) {
			return nil, errors.New("curl was not found; it comes with Windows 10 and later")
		}
		var exit *exec.ExitError
		if errors.As(err, &exit) && exit.ExitCode() == 7 { // curl could not connect
			return nil, &voiceOffline{c.base}
		}
		if message := voiceErrorMessage(out.Bytes()); message != "" {
			return nil, fmt.Errorf("VoiceStudio: %s", message)
		}
		return nil, fmt.Errorf("VoiceStudio did not answer: %s", strings.TrimSpace(problems.String()))
	}
	return out.Bytes(), nil
}

// voiceErrorMessage reads an error reply: ElevenLabs' {"detail": {"status", "message"}}, or the
// plainer forms a server may send.
func voiceErrorMessage(body []byte) string {
	var reply struct {
		Detail  json.RawMessage `json:"detail"`
		Message string          `json:"message"`
	}
	if json.Unmarshal(body, &reply) != nil {
		return ""
	}
	var detail struct{ Status, Message string }
	var text string
	var list []struct {
		Msg string `json:"msg"`
	}
	switch {
	case json.Unmarshal(reply.Detail, &detail) == nil && detail.Message != "":
		return detail.Message
	case json.Unmarshal(reply.Detail, &text) == nil && text != "":
		return text
	case json.Unmarshal(reply.Detail, &list) == nil && len(list) > 0:
		var messages []string
		for _, item := range list {
			messages = append(messages, item.Msg)
		}
		return strings.Join(messages, "; ")
	}
	return reply.Message
}

// voiceOption is one voice VoiceStudio offers: a voice profile the player made there, or
// "default", the active engine's own voice.
type voiceOption struct {
	ID       string `json:"id"`
	Name     string `json:"name"`
	Category string `json:"category,omitempty"`
	Language string `json:"language,omitempty"`
}

func (c *voiceClient) voices(ctx context.Context) ([]voiceOption, error) {
	data, err := c.call(ctx, "GET", "/v1/voices", nil)
	if err != nil {
		return nil, err
	}
	var reply struct {
		Voices []struct {
			ID       string         `json:"voice_id"`
			Name     string         `json:"name"`
			Category string         `json:"category"`
			Labels   map[string]any `json:"labels"`
		} `json:"voices"`
	}
	if err := json.Unmarshal(data, &reply); err != nil {
		return nil, fmt.Errorf("VoiceStudio sent a list of voices dlmod cannot read: %v", err)
	}
	out := make([]voiceOption, 0, len(reply.Voices))
	for _, v := range reply.Voices {
		if v.ID == "" {
			continue
		}
		language, _ := v.Labels["language"].(string)
		name := v.Name
		if name == "" {
			name = v.ID
		}
		out = append(out, voiceOption{ID: v.ID, Name: name, Category: v.Category, Language: language})
	}
	return out, nil
}

// voiceLanguageCodes turns the game's language names into the ISO 639-1 codes VoiceStudio takes.
var voiceLanguageCodes = map[string]string{
	"english": "en", "brazilian": "pt", "bulgarian": "bg", "czech": "cs", "danish": "da", "dutch": "nl",
	"finnish": "fi", "french": "fr", "german": "de", "greek": "el", "hungarian": "hu", "indonesian": "id",
	"italian": "it", "japanese": "ja", "koreana": "ko", "latam": "es", "norwegian": "no", "polish": "pl",
	"portuguese": "pt", "romanian": "ro", "russian": "ru", "schinese": "zh", "spanish": "es", "swedish": "sv",
	"tchinese": "zh", "thai": "th", "turkish": "tr", "ukrainian": "uk", "vietnamese": "vi",
}

// speak says text in a voice and returns the audio (MP3 as asked, or WAV) and its extension.
func (c *voiceClient) speak(ctx context.Context, voice, text, language string, speed float64) ([]byte, string, error) {
	body := map[string]any{"text": text}
	if code := voiceLanguageCodes[language]; code != "" {
		body["language_code"] = code
	}
	if speed != 0 && speed != 1 {
		body["voice_settings"] = map[string]any{"speed": speed}
	}
	data, err := c.call(ctx, "POST", "/v1/text-to-speech/"+url.PathEscape(voice)+"?output_format=mp3_44100_128", body)
	if err != nil {
		return nil, "", err
	}
	extension := audioExtension(data)
	if extension == "" {
		return nil, "", fmt.Errorf("VoiceStudio sent something that is not audio (%d bytes)", len(data))
	}
	return data, extension, nil
}

// audioExtension recognizes MP3 and WAV by their first bytes.
func audioExtension(data []byte) string {
	switch {
	case len(data) >= 12 && string(data[:4]) == "RIFF" && string(data[8:12]) == "WAVE":
		return ".wav"
	case len(data) >= 3 && string(data[:3]) == "ID3":
		return ".mp3"
	case len(data) >= 2 && data[0] == 0xFF && data[1]&0xE0 == 0xE0:
		return ".mp3"
	}
	return ""
}

// voiceLine is one thing a hero says: the game's sound and the subtitle written for it.
type voiceLine struct {
	Path     string `json:"path"`               // the game's sound
	Name     string `json:"name"`               // its file name, without .vsnd_c
	Group    string `json:"group"`              // Voice or Pings
	Key      string `json:"key"`                // the subtitle's key in citadel_generated_vo
	Text     string `json:"text"`               // what is said: the subtitle, or the player's edit
	GameText string `json:"gameText,omitempty"` // the subtitle, when Text is the player's edit
}

var stageDirection = regexp.MustCompile(`<[^<>]*>`)

// speechText is a subtitle as it is said: without stage directions such as <sigh>, on one line.
func speechText(subtitle string) string {
	return strings.Join(strings.Fields(stageDirection.ReplaceAllString(subtitle, " ")), " ")
}

// matchVoiceLines pairs subtitles with a hero's voice sounds. A subtitle's key is the sound's
// name with words after it (haze_kill_01_hero_3d is said by sounds/vo/haze/haze_kill_01), so
// words are dropped from the end of the key until a sound has that name. When two subtitles
// reach the same sound, the one that needed fewer words dropped wins.
func matchVoiceLines(tokens []kvToken, sounds []string, groups map[string]string) []voiceLine {
	byName := map[string]string{}
	for _, name := range sounds {
		if group := groups[name]; group == "Voice" || group == "Pings" {
			byName[strings.ToLower(strings.TrimSuffix(path.Base(name), ".vsnd_c"))] = name
		}
	}
	type match struct {
		line    voiceLine
		dropped int
	}
	best := map[string]match{}
	for _, token := range tokens {
		text := speechText(token.Value)
		if text == "" {
			continue
		}
		key := strings.ToLower(token.Key)
		for dropped := 0; ; dropped++ {
			if name, ok := byName[key]; ok {
				if found, seen := best[name]; !seen || dropped < found.dropped {
					best[name] = match{voiceLine{Path: name, Name: strings.TrimSuffix(path.Base(name), ".vsnd_c"),
						Group: groups[name], Key: token.Key, Text: text}, dropped}
				}
				break
			}
			cut := strings.LastIndexByte(key, '_')
			if cut <= 0 {
				break
			}
			key = key[:cut]
		}
	}
	lines := make([]voiceLine, 0, len(best))
	for _, found := range best {
		lines = append(lines, found.line)
	}
	sort.Slice(lines, func(a, b int) bool {
		if ga, gb := soundGroupOrder[lines[a].Group], soundGroupOrder[lines[b].Group]; ga != gb {
			return ga < gb
		}
		return lines[a].Path < lines[b].Path
	})
	return lines
}

func voiceSubtitleFile(game Game, language string) string {
	return filepath.Join(game.Citadel(), filepath.FromSlash(localizationFile("citadel_generated_vo", language)))
}

// voiceLanguages lists the languages the game has voice line subtitles in.
func voiceLanguages(game Game) []string {
	matches, _ := filepath.Glob(voiceSubtitleFile(game, "*"))
	var out []string
	for _, match := range matches {
		name := strings.TrimSuffix(strings.TrimPrefix(filepath.Base(match), "citadel_generated_vo_"), ".txt")
		if voiceLanguageName.MatchString(name) {
			out = append(out, name)
		}
	}
	sort.Strings(out)
	return out
}

// voiceEdits are the player's own wording of lines, kept in voices/<hero>/texts.json:
// language -> game sound -> text.
type voiceEdits map[string]map[string]string

func voiceEditsFile(game Game, hero string) string {
	return filepath.Join(game.voicesDir(), hero, "texts.json")
}

func loadVoiceEdits(game Game, hero string) voiceEdits {
	edits := voiceEdits{}
	if data, err := os.ReadFile(voiceEditsFile(game, hero)); err == nil {
		json.Unmarshal(data, &edits)
	}
	return edits
}

func (e voiceEdits) save(game Game, hero string) error {
	data, err := json.MarshalIndent(e, "", "  ")
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(voiceEditsFile(game, hero)), 0o755); err != nil {
		return err
	}
	return os.WriteFile(voiceEditsFile(game, hero), data, 0o644)
}

var heroCodename = regexp.MustCompile(`^[a-z0-9_]{1,40}$`)

// voiceFolder is where a voice's lines for a hero are kept: voices/<hero>/<voice>, the voice's
// ID made safe as a folder name.
func voiceFolder(game Game, hero, voice string) string {
	safe := strings.Map(func(r rune) rune {
		if r >= 'a' && r <= 'z' || r >= 'A' && r <= 'Z' || r >= '0' && r <= '9' || r == '-' || r == '_' {
			return r
		}
		return '_'
	}, voice)
	if len(safe) > 64 {
		safe = safe[:64]
	}
	if safe == "" || windowsDevice(safe) {
		safe = "voice_" + safe
	}
	return filepath.Join(game.voicesDir(), hero, safe)
}

// madeFile is the file a line was spoken into, or "" when it was not made yet.
func madeFile(folder, name string) string {
	for _, extension := range []string{".mp3", ".wav"} {
		file := filepath.Join(folder, name+extension)
		if info, err := os.Stat(file); err == nil && info.Mode().IsRegular() {
			return file
		}
	}
	return ""
}

// saveVoiceLine writes a spoken line, replacing an earlier take of it.
func saveVoiceLine(folder string, line voiceLine, audio []byte, extension string) error {
	if err := os.MkdirAll(folder, 0o755); err != nil {
		return err
	}
	file := filepath.Join(folder, line.Name+extension)
	if err := os.WriteFile(file+".part", audio, 0o644); err != nil {
		return err
	}
	for _, other := range []string{".mp3", ".wav"} {
		if other != extension {
			os.Remove(filepath.Join(folder, line.Name+other)) // an earlier take of the other kind would be installed instead
		}
	}
	return os.Rename(file+".part", file)
}

// compileVoiceLines puts every made line of a hero in a voice into the custom sounds project
// and says how many went in. The project is saved once, after them all.
func compileVoiceLines(project *replacementProject, lines []voiceLine, folder, label string) (int, []string, error) {
	installed := 0
	var problems []string
	for _, line := range lines {
		file := madeFile(folder, line.Name)
		if file == "" {
			continue
		}
		audio, err := os.ReadFile(file)
		if err != nil {
			problems = append(problems, err.Error())
			continue
		}
		compiled, _, err := source2.CompileSound(audio)
		if err != nil {
			problems = append(problems, fmt.Sprintf("%s: %v", filepath.Base(file), err))
			continue
		}
		if err := project.put(line.Path, label+" · "+filepath.Base(file), compiled); err != nil {
			return installed, problems, err
		}
		installed++
	}
	if installed == 0 {
		return 0, problems, nil
	}
	return installed, problems, project.save()
}

// validLineText checks a line's text before it is sent.
func validLineText(text string) error {
	if strings.TrimSpace(text) == "" {
		return errors.New("the line has no text to say")
	}
	if n := utf8.RuneCountInString(text); n > maxVoiceText {
		return fmt.Errorf("the line is %d characters; VoiceStudio says at most %d at once", n, maxVoiceText)
	}
	return nil
}

// voiceElapsed is how long a run has gone on, up to its end.
func voiceElapsed(started, ended time.Time) float64 {
	if ended.IsZero() {
		ended = time.Now()
	}
	return ended.Sub(started).Seconds()
}
