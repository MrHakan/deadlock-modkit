package main

import (
	"embed"
	"fmt"
	"net"
	"net/http"
	"os"
	"path"
	"strconv"
	"strings"
	"time"
)

// The item trainer is a page of its own (trainer/): it simulates items, abilities and fights in
// the browser, so it runs without the game. When Deadlock is installed, the studio serves it and
// lends it the game's own hero models, skins and animations; without the game it uses the online
// copies that deadlock-api keeps. docs/trainer.md describes it.

//go:embed trainer/index.html trainer/trainer.css trainer/data.json trainer/history.json trainer/sounds.json trainer/clips.json trainer/icon.svg trainer/*.mjs
var trainerFiles embed.FS

// Content types are set here: Windows takes them from the registry, where scripts can be anything,
// and browsers refuse modules that are not called JavaScript.
var trainerTypes = map[string]string{
	".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8",
	".mjs": "text/javascript; charset=utf-8", ".json": "application/json",
	".svg": "image/svg+xml",
}

// trainerPage serves the trainer's files under /trainer/. They hold nothing private, so they need
// no token; what the page asks about the installed game does.
func trainerPage(w http.ResponseWriter, r *http.Request) {
	name := strings.TrimPrefix(r.URL.Path, "/trainer/")
	if name == "" {
		name = "index.html"
	}
	data, err := trainerFiles.ReadFile("trainer/" + name)
	if err != nil {
		http.NotFound(w, r)
		return
	}
	w.Header().Set("Content-Type", trainerTypes[path.Ext(name)])
	w.Header().Set("Cache-Control", "no-cache")
	w.Write(data)
}

// trainerGame tells the page what it can take from the installed game: the build, the heroes whose
// models can be read, and the numbers of items and abilities.
func (s *studio) trainerGame(*http.Request) (any, error) {
	out := struct {
		Build  int                           `json:"build"`
		Heroes []string                      `json:"heroes"`
		Values map[string]map[string]float64 `json:"values"`
	}{Build: s.game.Version(), Heroes: []string{}, Values: map[string]map[string]float64{}}
	for _, id := range heroIDs() {
		if _, err := heroModelPath(s.index, id); err == nil {
			out.Heroes = append(out.Heroes, id)
		}
	}
	index, err := s.workspaceIndex()
	if err != nil {
		return out, nil // the page has values of its own
	}
	data, err := loadGameData(index)
	if err != nil {
		return out, nil
	}
	for key, ability := range data.abilities {
		values := map[string]float64{}
		for _, v := range ability.Values {
			if n, ok := leadingNumber(v.Value); ok {
				values[v.Name] = n
			}
		}
		if len(values) > 0 {
			out.Values[key] = values
		}
	}
	return out, nil
}

// leadingNumber reads values as the game writes them: "12", "0.5" or, with a unit, "13m".
func leadingNumber(text string) (float64, bool) {
	number := strings.TrimRightFunc(strings.TrimSpace(text), func(r rune) bool { return (r < '0' || r > '9') && r != '.' })
	n, err := strconv.ParseFloat(number, 64)
	return n, err == nil
}

// startTrainer returns the trainer's address and the function that serves it. With an installed
// game it is a page of the studio.
func startTrainer(game *Game) (url string, serve func() error, own bool, err error) {
	if game != nil {
		if url, serve, _, err := startStudio(*game); err == nil {
			return trainerURL(url), serve, true, nil
		}
	}
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return "", nil, false, err
	}
	token, err := newToken()
	if err != nil {
		return "", nil, false, err
	}
	mux := http.NewServeMux()
	mux.HandleFunc("/trainer/", trainerPage)
	s := &studio{token: token} // without a game, for the version and the update alone
	api := s.api(mux)
	api("about", s.about)
	api("selfupdate", s.updateProgram)
	mux.Handle("/", http.RedirectHandler("/trainer/", http.StatusFound))
	server := &http.Server{Handler: mux, ReadHeaderTimeout: 10 * time.Second}
	return fmt.Sprintf("http://%s/trainer/?t=%s", listener.Addr(), token), func() error { return server.Serve(listener) }, false, nil
}

// trainerURL is the trainer's address in the studio at url.
func trainerURL(url string) string { return strings.Replace(url, "/?t=", "/trainer/?t=", 1) }

func runTrainer(ui *UI, game *Game) error {
	url, serve, own, err := startTrainer(game)
	if err != nil {
		return err
	}
	ui.say("The item trainer is at %s", url)
	if own {
		ui.say("Heroes come from your game, with the model, skin and animation mods you have on.")
	} else {
		ui.say("Deadlock's files could not be read here, so heroes come from online copies; everything else is the same.")
	}
	ui.say("It opens in your browser and does not need the game to run. Leave this window open while you use it, and press Ctrl+C to stop.")
	go announceUpdate(ui)
	if os.Getenv("DLMOD_NO_BROWSER") == "" {
		if err := openInPlayer(url); err != nil {
			ui.say("Open the address above in your browser.")
		}
	}
	return serve()
}
