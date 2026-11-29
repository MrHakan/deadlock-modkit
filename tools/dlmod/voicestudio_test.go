package main

import (
	"bytes"
	"encoding/json"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"reflect"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/MrHakan/deadlock-modkit/tools/dlmod/source2"
)

const testSubtitles = `"lang"
{
	"Language"		"English"
	"Tokens"
	{
		"wraith_kill_01_hero_3d"		"<sigh> Too  easy."
		"wraith_kill_02_hero_zipline_3d"		"Next."
		"wraith_ping_attack_ping_2d"		"Attack \"here\"."
		"wraith_effort_01_hero_3d"		"<grunts>"
		"wraith_kill_01_extra_long_hero_3d"		"Not this one."
		"haze_kill_01_hero_3d"		"Not Wraith's."
	}
}
`

func TestMatchVoiceLines(t *testing.T) {
	sounds := []string{"sounds/vo/wraith/wraith_kill_01.vsnd_c", "sounds/vo/wraith/wraith_kill_02.vsnd_c",
		"sounds/vo/wraith/ping/wraith_ping_attack.vsnd_c", "sounds/vo/wraith/wraith_effort_01.vsnd_c",
		"sounds/abilities/wraith/wraith_kill_01_hero.vsnd_c"}
	groups := map[string]string{}
	for _, name := range sounds {
		groups[name] = heroSoundGroup(name, "wraith")
	}
	got := map[string]string{}
	for _, line := range matchVoiceLines(parseTokens(testSubtitles), sounds, groups) {
		got[line.Name] = line.Group + ": " + line.Text
	}
	want := map[string]string{
		"wraith_kill_01":     "Voice: Too easy.", // the closest key wins, and <sigh> is not said
		"wraith_kill_02":     "Voice: Next.",
		"wraith_ping_attack": `Pings: Attack "here".`,
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("lines %v\nwant %v", got, want)
	}
}

func TestVoiceStudioURL(t *testing.T) {
	for address, ok := range map[string]bool{
		"http://127.0.0.1:3900/elevenlabs": true, "http://localhost:3900/elevenlabs": true, "http://[::1]:3900/elevenlabs": true,
		"https://voices.example.com/elevenlabs": true, "http://192.168.1.5:3900/elevenlabs": false,
		"http://user:pass@127.0.0.1:3900": false, "file:///c:/x": false, "127.0.0.1:3900": false, "http://127.0.0.1:3900/?x=1": false,
	} {
		if err := voiceStudioURL(address); (err == nil) != ok {
			t.Errorf("%s: %v", address, err)
		}
	}
}

func TestVoiceFolder(t *testing.T) {
	game := Game{Root: "root"}
	for voice, want := range map[string]string{"a1-B_2": "a1-B_2", "../x": "___x", "con": "voice_con", "": "voice_", "c:\\v": "c__v"} {
		if got := filepath.Base(voiceFolder(game, "haze", voice)); got != want {
			t.Errorf("%q: %q, want %q", voice, got, want)
		}
	}
}

// fakeVoiceStudio answers like VoiceStudio's ElevenLabs routes: two voices, and speech as a WAV,
// slowly enough that lines spoken at once overlap. A text with "fail" in it is refused.
type fakeVoiceStudio struct {
	mu           sync.Mutex
	said         []string
	now, most    int
	keys         []string
	languageCode string
	speed        float64
}

func (f *fakeVoiceStudio) handler(t *testing.T) http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("/elevenlabs/v1/voices", func(w http.ResponseWriter, r *http.Request) {
		f.mu.Lock()
		f.keys = append(f.keys, r.Header.Get("xi-api-key"))
		f.mu.Unlock()
		io.WriteString(w, `{"voices":[{"voice_id":"default","name":"Default","category":"premade"},
			{"voice_id":"v-7f3a","name":"Narrator","category":"cloned","labels":{"language":"en"}}]}`)
	})
	mux.HandleFunc("/elevenlabs/v1/text-to-speech/", func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			Text          string `json:"text"`
			LanguageCode  string `json:"language_code"`
			VoiceSettings struct {
				Speed float64 `json:"speed"`
			} `json:"voice_settings"`
		}
		json.NewDecoder(r.Body).Decode(&body)
		if r.URL.Query().Get("output_format") != "mp3_44100_128" || r.URL.Path != "/elevenlabs/v1/text-to-speech/v-7f3a" || r.Method != "POST" {
			t.Errorf("asked %s", r.URL)
		}
		f.mu.Lock()
		f.now++
		f.most = max(f.most, f.now)
		f.said = append(f.said, body.Text)
		f.languageCode, f.speed = body.LanguageCode, body.VoiceSettings.Speed
		f.mu.Unlock()
		time.Sleep(150 * time.Millisecond)
		f.mu.Lock()
		f.now--
		f.mu.Unlock()
		if strings.Contains(body.Text, "fail") {
			w.WriteHeader(http.StatusUnprocessableEntity)
			io.WriteString(w, `{"detail":{"status":"text_rejected","message":"the engine cannot say this"}}`)
			return
		}
		w.Header().Set("Content-Type", "audio/wav")
		w.Write(testWAV(t, 4410))
	})
	return mux
}

// voiceGame is a fake game with three Wraith lines, one of them a ping, and their subtitles.
func voiceGame(t *testing.T) (fakeGame, string, func(name string, request any, into any) int) {
	game := newFakeGame(t)
	original, _, err := source2.CompileSound(testWAV(t, 10))
	if err != nil {
		t.Fatal(err)
	}
	game.write("game/citadel/pak01_dir.vpk", source2.WriteVPK(map[string][]byte{
		heroModels["wraith"] + "_c":                       source2.SampleHero(),
		"sounds/vo/wraith/wraith_kill_01.vsnd_c":          original,
		"sounds/vo/wraith/wraith_kill_02.vsnd_c":          original,
		"sounds/vo/wraith/ping/wraith_ping_attack.vsnd_c": original,
		"sounds/vo/wraith/wraith_effort_01.vsnd_c":        original,
	}))
	game.write("game/citadel/resource/localization/citadel_generated_vo/citadel_generated_vo_english.txt",
		append([]byte(string(rune(0xFEFF))), testSubtitles...))
	game.write("game/citadel/resource/localization/citadel_generated_vo/citadel_generated_vo_turkish.txt", []byte(testSubtitles))
	index, err := openHeroModels(game.Game)
	if err != nil {
		t.Fatal(err)
	}
	s := &studio{game: game.Game, index: index, token: "secret"}
	server := httptest.NewServer(s.routes())
	t.Cleanup(server.Close)
	post := func(name string, request any, into any) int {
		data, _ := json.Marshal(request)
		r, _ := http.NewRequest("POST", server.URL+"/api/"+name, bytes.NewReader(data))
		r.Header.Set("X-Studio", "secret")
		response, err := http.DefaultClient.Do(r)
		if err != nil {
			t.Fatal(err)
		}
		defer response.Body.Close()
		raw, _ := io.ReadAll(response.Body)
		if into != nil {
			if err := json.Unmarshal(raw, into); err != nil {
				t.Fatalf("%s: %s", name, raw)
			}
		}
		if response.StatusCode != 200 {
			t.Logf("%s: %s", name, raw)
		}
		return response.StatusCode
	}
	return game, server.URL, post
}

type voiceStatusReply struct {
	Running, Paused, Installing bool
	Made, Failed, Queued        int
	Message                     string
	Seq                         int
	Changes                     map[string]struct{ Status, Error string }
}

func waitForRun(t *testing.T, post func(string, any, any) int, done func(voiceStatusReply) bool) voiceStatusReply {
	t.Helper()
	deadline := time.Now().Add(20 * time.Second)
	for {
		var status voiceStatusReply
		post("voices/status", map[string]int{"since": 0}, &status)
		if done(status) {
			return status
		}
		if time.Now().After(deadline) {
			t.Fatalf("the run did not get there: %+v", status)
		}
		time.Sleep(50 * time.Millisecond)
	}
}

// The Sounds tab connects to VoiceStudio, lists a hero's lines with their subtitles, takes an
// edited wording, speaks every line two at a time, and installs them as the custom sounds mod.
func TestVoiceStudioRun(t *testing.T) {
	game, studioURL, post := voiceGame(t)
	fake := &fakeVoiceStudio{}
	voices := httptest.NewServer(fake.handler(t))
	defer voices.Close()

	var connected struct {
		Voices []voiceOption
		URL    string
	}
	if code := post("voices/connect", map[string]string{"url": voices.URL + "/elevenlabs/", "key": "sesame"}, &connected); code != 200 ||
		len(connected.Voices) != 2 || connected.Voices[1] != (voiceOption{"v-7f3a", "Narrator", "cloned", "en"}) {
		t.Fatalf("connect: %d %+v", code, connected)
	}
	if fake.keys[0] != "sesame" || loadVoiceKey(game.Game) != "sesame" || loadVoiceSettings(game.Game).URL != voices.URL+"/elevenlabs" {
		t.Fatalf("the key and address are kept: %v %+v", fake.keys, loadVoiceSettings(game.Game))
	}
	var settings struct {
		HasKey    bool
		Languages []string
	}
	post("voices/settings", nil, &settings)
	if !settings.HasKey || !reflect.DeepEqual(settings.Languages, []string{"english", "turkish"}) {
		t.Fatalf("settings: %+v", settings)
	}

	type lineRow struct {
		Path, Name, Group, Text, GameText string
		Made                              bool
	}
	lines := func() []lineRow {
		var out struct{ Lines []lineRow }
		post("voices/lines", map[string]string{"hero": "wraith", "voice": "v-7f3a", "language": "english"}, &out)
		return out.Lines
	}
	if got := lines(); len(got) != 3 || got[0].Text != "Too easy." || got[2].Group != "Pings" || got[0].Made {
		t.Fatalf("lines: %+v", got)
	}
	var edited struct {
		Text   string
		Edited bool
	}
	post("voices/text", map[string]string{"hero": "wraith", "language": "english", "path": "sounds/vo/wraith/wraith_kill_02.vsnd_c",
		"text": "  Next   one. "}, &edited)
	if !edited.Edited || edited.Text != "Next one." || lines()[1].GameText != "Next." {
		t.Fatalf("edit: %+v %+v", edited, lines()[1])
	}

	var started struct{ Added int }
	if code := post("voices/start", map[string]any{"hero": "wraith", "voice": "v-7f3a", "voiceName": "Narrator", "language": "english",
		"workers": 2, "speed": 1.1, "installWhenDone": true}, &started); code != 200 || started.Added != 3 {
		t.Fatalf("start: %d %+v", code, started)
	}
	status := waitForRun(t, post, func(s voiceStatusReply) bool { return !s.Running && !s.Installing })
	if status.Made != 3 || status.Failed != 0 || !strings.Contains(status.Message, "3 lines of Wraith now play in Narrator's voice") {
		t.Fatalf("finished: %+v", status)
	}
	fake.mu.Lock()
	if fake.most != 2 || len(fake.said) != 3 || fake.languageCode != "en" || fake.speed != 1.1 {
		t.Fatalf("VoiceStudio was asked %v, at most %d at once, in %q at %v", fake.said, fake.most, fake.languageCode, fake.speed)
	}
	if !strings.Contains(strings.Join(fake.said, "|"), "Next one.") {
		t.Fatalf("the edited wording was not said: %v", fake.said)
	}
	fake.mu.Unlock()
	for _, line := range lines() {
		if !line.Made {
			t.Fatalf("%s is not made", line.Name)
		}
	}
	if !fileExists(filepath.Join(game.voicesDir(), "wraith", "v-7f3a", "wraith_ping_attack.wav")) {
		t.Fatal("the ping was not saved as a WAV, the kind VoiceStudio sent")
	}
	vpk := game.installed(t, customSoundsName)
	for _, name := range []string{"sounds/vo/wraith/wraith_kill_01.vsnd_c", "sounds/vo/wraith/ping/wraith_ping_attack.vsnd_c"} {
		if _, ok := vpk.Files[name]; !ok {
			t.Errorf("%s is not in the custom sounds mod", name)
		}
	}
	project, _ := loadSoundProject(game.Game)
	if source := project.Replaced["sounds/vo/wraith/wraith_kill_01.vsnd_c"].Source; source != "VoiceStudio · Narrator · wraith_kill_01.wav" {
		t.Fatalf("the sound list shows %q", source)
	}

	// Lines said before are left out unless redo is asked; a failing line is reported apart.
	if post("voices/start", map[string]any{"hero": "wraith", "voice": "v-7f3a", "language": "english"}, &started); started.Added != 0 {
		t.Fatalf("said again without redo: %+v", started)
	}
	post("voices/text", map[string]string{"hero": "wraith", "language": "english", "path": "sounds/vo/wraith/wraith_kill_01.vsnd_c", "text": "please fail"}, nil)
	post("voices/start", map[string]any{"hero": "wraith", "voice": "v-7f3a", "language": "english", "redo": true,
		"paths": []string{"sounds/vo/wraith/wraith_kill_01.vsnd_c"}}, &started)
	status = waitForRun(t, post, func(s voiceStatusReply) bool { return !s.Running })
	if failed := status.Changes["sounds/vo/wraith/wraith_kill_01.vsnd_c"]; status.Failed != 1 || failed.Error != "VoiceStudio: the engine cannot say this" {
		t.Fatalf("a failed line: %+v", status)
	}

	response, err := http.Get(studioURL + "/api/voices/audio?t=secret&hero=wraith&voice=v-7f3a&path=sounds/vo/wraith/wraith_kill_02.vsnd_c")
	if err != nil {
		t.Fatal(err)
	}
	response.Body.Close()
	if response.StatusCode != 200 || response.Header.Get("Content-Type") != "audio/wav" {
		t.Fatalf("the page plays what was said: %d %s", response.StatusCode, response.Header.Get("Content-Type"))
	}
}

// A VoiceStudio that does not answer pauses the run with the line still queued, rather than
// failing every line; stop ends it.
func TestVoiceStudioOffline(t *testing.T) {
	game, _, post := voiceGame(t)
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	closed := "http://" + listener.Addr().String() + "/elevenlabs"
	listener.Close()
	var reply struct{ Error string }
	if code := post("voices/connect", map[string]string{"url": closed}, &reply); code == 200 || !strings.Contains(reply.Error, "not answering") {
		t.Fatalf("connect to nothing: %d %+v", code, reply)
	}
	// A run started while VoiceStudio is away waits for it.
	saveVoiceSettings(game.Game, voiceSettings{URL: closed, Workers: 1})
	var started struct{ Added int }
	if code := post("voices/start", map[string]any{"hero": "wraith", "voice": "v-7f3a", "language": "english", "workers": 2}, &started); code != 200 || started.Added != 3 {
		t.Fatalf("start: %d %+v", code, started)
	}
	status := waitForRun(t, post, func(s voiceStatusReply) bool { return s.Paused })
	if !status.Running || status.Queued != 3 || status.Failed != 0 || !strings.Contains(status.Message, "not answering") {
		t.Fatalf("paused: %+v", status)
	}
	var other struct{ Error string }
	if code := post("voices/start", map[string]any{"hero": "wraith", "voice": "default", "language": "english"}, &other); code == 200 ||
		!strings.Contains(other.Error, "stop that first") {
		t.Fatalf("a second voice while one runs: %d %+v", code, other)
	}
	post("voices/control", map[string]string{"action": "stop"}, nil)
	status = waitForRun(t, post, func(s voiceStatusReply) bool { return !s.Running })
	if status.Queued != 0 || status.Made != 0 || !strings.HasPrefix(status.Message, "Stopped: 0 made, 0 failed.") {
		t.Fatalf("stopped: %+v", status)
	}
}
