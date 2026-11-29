package main

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"time"
)

// The Sounds tab's AI voice lines: VoiceStudio speaks a hero's lines in a chosen voice, as a run
// that takes lines from a queue, as many at once as the player chose (voicestudio.go has the
// client). The page polls the run's progress; it can pause, resume, stop, change how many lines
// are spoken at once, and add lines while it goes. A finished run installs what it made.

// voiceWork is the studio's VoiceStudio state: the current run and the subtitles read so far.
type voiceWork struct {
	mu  sync.Mutex
	run *voiceRun

	textMu    sync.Mutex
	subtitles map[string][]kvToken // by language

	installMu sync.Mutex // one install at a time
}

// voiceRun is one go at speaking lines.
type voiceRun struct {
	Hero, Voice, VoiceName, Language string
	speed                            float64
	folder                           string
	client                           *voiceClient
	ctx                              context.Context
	cancel                           context.CancelFunc

	queue           []voiceLine
	limit, active   int // lines spoken at once at most, and now
	inRow           int // lines that failed in a row
	paused, stopped bool
	finished        bool
	installWhenDone bool
	installing      bool
	message         string
	started, ended  time.Time

	seq    int // counts changes, so the page asks only for what changed
	states map[string]voiceLineState
}

type voiceLineState struct {
	Status string `json:"status"` // queued, working, made, failed, or "" when left undone
	Error  string `json:"error,omitempty"`
	seq    int
}

func (r *voiceRun) set(path, status, problem string) {
	r.seq++
	r.states[path] = voiceLineState{Status: status, Error: problem, seq: r.seq}
}

func (r *voiceRun) label() string {
	if r.VoiceName != "" {
		return r.VoiceName
	}
	return r.Voice
}

func (r *voiceRun) status(since int) map[string]any {
	counts := map[string]int{}
	changes := map[string]voiceLineState{}
	for path, state := range r.states {
		counts[state.Status]++
		if state.seq > since {
			changes[path] = state
		}
	}
	return map[string]any{"running": !r.finished, "hero": r.Hero, "heroName": heroLabel(r.Hero), "voice": r.Voice,
		"voiceName": r.label(), "language": r.Language, "workers": r.limit, "active": r.active, "queued": len(r.queue),
		"made": counts["made"], "failed": counts["failed"], "paused": r.paused, "stopped": r.stopped,
		"installing": r.installing, "message": r.message, "elapsed": voiceElapsed(r.started, r.ended),
		"seq": r.seq, "changes": changes}
}

func (s *studio) voiceRoutes(api func(string, func(*http.Request) (any, error))) {
	api("voices/settings", s.voiceSettings)
	api("voices/connect", s.voiceConnect)
	api("voices/lines", s.voiceLineList)
	api("voices/text", s.voiceText)
	api("voices/start", s.voiceStart)
	api("voices/status", s.voiceStatus)
	api("voices/control", s.voiceControl)
	api("voices/audio", s.voiceAudio)
	api("voices/install", s.voiceInstall)
}

// voiceSubtitles reads the game's voice line subtitles in a language, once per studio.
func (s *studio) voiceSubtitles(language string) ([]kvToken, error) {
	s.voice.textMu.Lock()
	defer s.voice.textMu.Unlock()
	if tokens, ok := s.voice.subtitles[language]; ok {
		return tokens, nil
	}
	if !voiceLanguageName.MatchString(language) {
		return nil, fmt.Errorf("no language %q", language)
	}
	data, err := os.ReadFile(voiceSubtitleFile(s.game, language))
	if err != nil {
		return nil, fmt.Errorf("the game has no voice line subtitles in %s", language)
	}
	tokens := parseTokens(string(bytes.TrimPrefix(data, []byte(string(rune(0xFEFF))))))
	if s.voice.subtitles == nil {
		s.voice.subtitles = map[string][]kvToken{}
	}
	s.voice.subtitles[language] = tokens
	return tokens, nil
}

// voiceLines lists what a hero says in a language, with the player's edits.
func (s *studio) voiceLines(hero, language string) ([]voiceLine, error) {
	if !heroCodename.MatchString(hero) {
		return nil, fmt.Errorf("no hero %q", hero)
	}
	sounds, groups, err := s.heroSounds(hero)
	if err != nil {
		return nil, err
	}
	tokens, err := s.voiceSubtitles(language)
	if err != nil {
		return nil, err
	}
	lines := matchVoiceLines(tokens, sounds, groups)
	edits := loadVoiceEdits(s.game, hero)[language]
	for i := range lines {
		if text, ok := edits[lines[i].Path]; ok && text != lines[i].Text {
			lines[i].GameText, lines[i].Text = lines[i].Text, text
		}
	}
	return lines, nil
}

func (s *studio) voiceSettings(*http.Request) (any, error) {
	settings := loadVoiceSettings(s.game)
	return map[string]any{"settings": settings, "hasKey": loadVoiceKey(s.game) != "", "languages": voiceLanguages(s.game)}, nil
}

// voiceConnect checks a VoiceStudio address, keeps it and returns its voices. A key given is
// kept with it; forgetKey drops the kept one.
func (s *studio) voiceConnect(r *http.Request) (any, error) {
	var request struct {
		URL       string `json:"url"`
		Key       string `json:"key"`
		ForgetKey bool   `json:"forgetKey"`
	}
	if err := readJSON(r, &request); err != nil {
		return nil, err
	}
	settings := loadVoiceSettings(s.game)
	settings.URL = request.URL
	settings.normalize()
	key := strings.TrimSpace(request.Key)
	if key == "" && !request.ForgetKey {
		key = loadVoiceKey(s.game)
	}
	client, err := newVoiceClient(s.game, settings.URL, key)
	if err != nil {
		return nil, err
	}
	ctx, cancel := context.WithTimeout(r.Context(), 30*time.Second)
	defer cancel()
	voices, err := client.voices(ctx)
	if err != nil {
		return nil, err
	}
	if err := saveVoiceSettings(s.game, settings); err != nil {
		return nil, err
	}
	if err := saveVoiceKey(s.game, key); err != nil {
		return nil, err
	}
	return map[string]any{"voices": voices, "url": settings.URL, "hasKey": key != ""}, nil
}

// voiceLineList lists a hero's lines, and which of them a voice has said.
func (s *studio) voiceLineList(r *http.Request) (any, error) {
	var request struct {
		Hero, Voice, Language string
	}
	if err := readJSON(r, &request); err != nil {
		return nil, err
	}
	lines, err := s.voiceLines(request.Hero, request.Language)
	if err != nil {
		return nil, err
	}
	type row struct {
		voiceLine
		Made bool `json:"made"`
	}
	rows := make([]row, len(lines))
	folder := ""
	if request.Voice != "" {
		folder = voiceFolder(s.game, request.Hero, request.Voice)
	}
	for i, line := range lines {
		rows[i] = row{line, folder != "" && madeFile(folder, line.Name) != ""}
	}
	return map[string]any{"lines": rows}, nil
}

// voiceText keeps the player's wording of a line; an empty text or the subtitle's own goes back
// to the subtitle.
func (s *studio) voiceText(r *http.Request) (any, error) {
	var request struct {
		Hero, Language, Path, Text string
	}
	if err := readJSON(r, &request); err != nil {
		return nil, err
	}
	lines, err := s.voiceLines(request.Hero, request.Language)
	if err != nil {
		return nil, err
	}
	var line *voiceLine
	for i := range lines {
		if lines[i].Path == request.Path {
			line = &lines[i]
		}
	}
	if line == nil {
		return nil, fmt.Errorf("%s says no line %s", heroLabel(request.Hero), request.Path)
	}
	subtitle := line.Text
	if line.GameText != "" {
		subtitle = line.GameText
	}
	text := strings.Join(strings.Fields(request.Text), " ")
	edits := loadVoiceEdits(s.game, request.Hero)
	if text == "" || text == subtitle {
		delete(edits[request.Language], request.Path)
		text = subtitle
	} else {
		if err := validLineText(text); err != nil {
			return nil, err
		}
		if edits[request.Language] == nil {
			edits[request.Language] = map[string]string{}
		}
		edits[request.Language][request.Path] = text
	}
	if err := edits.save(s.game, request.Hero); err != nil {
		return nil, err
	}
	return map[string]any{"text": text, "edited": text != subtitle}, nil
}

// voiceStart speaks lines of a hero: the paths given, or all of them, leaving out those the voice
// said before unless redo is set. While a run of the same hero, voice and language goes on, the
// lines join its queue.
func (s *studio) voiceStart(r *http.Request) (any, error) {
	var request struct {
		Hero            string   `json:"hero"`
		Voice           string   `json:"voice"`
		VoiceName       string   `json:"voiceName"`
		Language        string   `json:"language"`
		Speed           float64  `json:"speed"`
		Workers         int      `json:"workers"`
		InstallWhenDone bool     `json:"installWhenDone"`
		Paths           []string `json:"paths"` // none for every line
		Redo            bool     `json:"redo"`
	}
	if err := readJSON(r, &request); err != nil {
		return nil, err
	}
	if request.Voice == "" {
		return nil, errors.New("pick a voice first (Connect lists VoiceStudio's voices)")
	}
	settings := loadVoiceSettings(s.game)
	settings.Voice, settings.VoiceName, settings.Language = request.Voice, request.VoiceName, request.Language
	settings.Speed, settings.Workers, settings.InstallWhenDone = request.Speed, request.Workers, request.InstallWhenDone
	settings.normalize()
	if err := saveVoiceSettings(s.game, settings); err != nil {
		return nil, err
	}
	lines, err := s.voiceLines(request.Hero, settings.Language)
	if err != nil {
		return nil, err
	}
	folder := voiceFolder(s.game, request.Hero, settings.Voice)
	wanted := map[string]bool{}
	for _, p := range request.Paths {
		wanted[p] = true
	}
	var todo []voiceLine
	for _, line := range lines {
		if len(wanted) > 0 && !wanted[line.Path] || !request.Redo && madeFile(folder, line.Name) != "" {
			continue
		}
		todo = append(todo, line)
	}

	s.voice.mu.Lock()
	defer s.voice.mu.Unlock()
	run := s.voice.run
	if run != nil && !run.finished {
		if run.Hero != request.Hero || run.Voice != settings.Voice || run.Language != settings.Language {
			return nil, fmt.Errorf("%s's lines are being spoken in %s; stop that first", heroLabel(run.Hero), run.label())
		}
		run.limit, run.speed, run.installWhenDone = settings.Workers, settings.Speed, settings.InstallWhenDone
		added := 0
		for _, line := range todo {
			if state := run.states[line.Path].Status; state != "queued" && state != "working" {
				run.queue = append(run.queue, line)
				run.set(line.Path, "queued", "")
				added++
			}
		}
		if added > 0 {
			run.paused, run.inRow, run.message = false, 0, ""
		}
		s.pumpVoices(run)
		return map[string]any{"added": added}, nil
	}
	if len(todo) == 0 {
		return map[string]any{"added": 0}, nil
	}
	client, err := newVoiceClient(s.game, settings.URL, loadVoiceKey(s.game))
	if err != nil {
		return nil, err
	}
	ctx, cancel := context.WithCancel(context.Background())
	run = &voiceRun{Hero: request.Hero, Voice: settings.Voice, VoiceName: settings.VoiceName, Language: settings.Language,
		speed: settings.Speed, folder: folder, client: client, ctx: ctx, cancel: cancel, limit: settings.Workers,
		installWhenDone: settings.InstallWhenDone, started: time.Now(), states: map[string]voiceLineState{}}
	for _, line := range todo {
		run.queue = append(run.queue, line)
		run.set(line.Path, "queued", "")
	}
	s.voice.run = run
	s.pumpVoices(run)
	return map[string]any{"added": len(todo)}, nil
}

// pumpVoices starts lines while the run has room for them and finishes the run when nothing is
// left. s.voice.mu is held.
func (s *studio) pumpVoices(r *voiceRun) {
	for !r.paused && !r.stopped && r.active < r.limit && len(r.queue) > 0 {
		line := r.queue[0]
		r.queue = r.queue[1:]
		r.active++
		r.set(line.Path, "working", "")
		go s.speakLine(r, line)
	}
	if r.finished || r.active > 0 || len(r.queue) > 0 {
		return
	}
	r.finished, r.ended = true, time.Now()
	r.cancel()
	counts := r.status(r.seq)
	made, failed := counts["made"].(int), counts["failed"].(int)
	verb := "Done"
	if r.stopped {
		verb = "Stopped"
	}
	r.message = fmt.Sprintf("%s: %d made, %d failed.", verb, made, failed)
	if r.installWhenDone && !r.stopped && made > 0 {
		r.installing = true
		go s.installAfterRun(r)
	}
}

// speakLine has VoiceStudio say one line and records how it went. A VoiceStudio that stops
// answering pauses the run with the line back in front of the queue, and so do five failures in a
// row, rather than failing every line left.
func (s *studio) speakLine(r *voiceRun, line voiceLine) {
	err := validLineText(line.Text)
	if err == nil {
		var audio []byte
		var extension string
		if audio, extension, err = r.client.speak(r.ctx, r.Voice, line.Text, r.Language, r.speed); err == nil {
			err = saveVoiceLine(r.folder, line, audio, extension)
		}
	}
	s.voice.mu.Lock()
	defer s.voice.mu.Unlock()
	r.active--
	var offline *voiceOffline
	switch {
	case err == nil:
		r.inRow = 0
		r.set(line.Path, "made", "")
	case r.stopped || errors.Is(err, context.Canceled):
		r.set(line.Path, "", "")
	case errors.As(err, &offline):
		r.queue = append([]voiceLine{line}, r.queue...)
		r.set(line.Path, "queued", "")
		r.paused, r.message = true, err.Error()+" The run is paused; press Resume when it is back."
	default:
		r.inRow++
		r.set(line.Path, "failed", err.Error())
		if r.inRow >= 5 {
			r.paused = true
			r.message = fmt.Sprintf("%d lines failed in a row, so the run is paused. The last one: %v", r.inRow, err)
		}
	}
	s.pumpVoices(r)
}

func (s *studio) voiceStatus(r *http.Request) (any, error) {
	var request struct {
		Since int `json:"since"`
	}
	if err := readJSON(r, &request); err != nil {
		return nil, err
	}
	s.voice.mu.Lock()
	defer s.voice.mu.Unlock()
	if s.voice.run == nil {
		return map[string]any{"running": false, "seq": 0}, nil
	}
	return s.voice.run.status(request.Since), nil
}

// voiceControl pauses, resumes or stops the run, or changes how many lines it speaks at once.
func (s *studio) voiceControl(r *http.Request) (any, error) {
	var request struct {
		Action  string `json:"action"`
		Workers int    `json:"workers"`
	}
	if err := readJSON(r, &request); err != nil {
		return nil, err
	}
	s.voice.mu.Lock()
	defer s.voice.mu.Unlock()
	run := s.voice.run
	if run == nil || run.finished {
		return nil, errors.New("no lines are being spoken")
	}
	switch request.Action {
	case "pause":
		run.paused, run.message = true, "Paused: the lines being spoken finish, then it waits."
	case "resume":
		run.paused, run.inRow, run.message = false, 0, ""
	case "stop":
		run.stopped, run.paused = true, false
		for _, line := range run.queue {
			run.set(line.Path, "", "")
		}
		run.queue = nil
		run.cancel() // the lines being spoken stop too
	case "workers":
		run.limit = max(1, min(maxVoiceWorkers, request.Workers))
		settings := loadVoiceSettings(s.game)
		settings.Workers = run.limit
		saveVoiceSettings(s.game, settings)
	default:
		return nil, fmt.Errorf("no action %q", request.Action)
	}
	s.pumpVoices(run)
	return map[string]any{"ok": true}, nil
}

var lineName = regexp.MustCompile(`^[A-Za-z0-9_-]{1,120}$`)

// voiceAudio sends a line a voice said, to play in the page.
func (s *studio) voiceAudio(r *http.Request) (any, error) {
	query := r.URL.Query()
	hero, voice := query.Get("hero"), query.Get("voice")
	name := strings.TrimSuffix(filepath.Base(filepath.FromSlash(query.Get("path"))), ".vsnd_c")
	if !heroCodename.MatchString(hero) || !lineName.MatchString(name) || voice == "" {
		return nil, errors.New("bad request")
	}
	file := madeFile(voiceFolder(s.game, hero, voice), name)
	if file == "" {
		return nil, fmt.Errorf("%s was not said yet", name)
	}
	data, err := os.ReadFile(file)
	if err != nil {
		return nil, err
	}
	contentType := "audio/mpeg"
	if filepath.Ext(file) == ".wav" {
		contentType = "audio/wav"
	}
	return download{data, contentType}, nil
}

func (s *studio) voiceInstall(r *http.Request) (any, error) {
	var request struct {
		Hero, Voice, VoiceName, Language string
	}
	if err := readJSON(r, &request); err != nil {
		return nil, err
	}
	if request.Voice == "" {
		return nil, errors.New("pick a voice first")
	}
	return s.installVoices(request.Hero, request.Voice, request.VoiceName, request.Language)
}

// installVoices compiles every line a voice said for a hero into the custom sounds mod and
// installs it.
func (s *studio) installVoices(hero, voice, voiceName, language string) (map[string]any, error) {
	s.voice.installMu.Lock()
	defer s.voice.installMu.Unlock()
	if gameRunning() {
		return nil, errRunning
	}
	lines, err := s.voiceLines(hero, language)
	if err != nil {
		return nil, err
	}
	project, err := loadSoundProject(s.game)
	if err != nil {
		return nil, err
	}
	label := voiceName
	if label == "" {
		label = voice
	}
	installed, problems, err := compileVoiceLines(project, lines, voiceFolder(s.game, hero, voice), "VoiceStudio · "+label)
	if err != nil {
		return nil, err
	}
	if installed == 0 {
		return nil, fmt.Errorf("%s has said none of %s's lines yet", label, heroLabel(hero))
	}
	p := &webPrompter{}
	p.say("%s of %s now play in %s's voice.", plural(installed, "%d line", "%d lines"), heroLabel(hero), label)
	if err := s.rebuild(p, project); err != nil {
		return nil, err
	}
	return map[string]any{"messages": p.messages, "problems": problems, "installed": installed}, nil
}

// installAfterRun installs what a finished run made.
func (s *studio) installAfterRun(r *voiceRun) {
	result, err := s.installVoices(r.Hero, r.Voice, r.VoiceName, r.Language)
	s.voice.mu.Lock()
	defer s.voice.mu.Unlock()
	r.installing = false
	r.seq++ // the page sees the new message
	if err != nil {
		r.message += " Installing failed: " + err.Error() + " Press Install made lines to try again."
		return
	}
	messages, _ := result["messages"].([]string)
	r.message += " " + strings.Join(messages, " ")
}
