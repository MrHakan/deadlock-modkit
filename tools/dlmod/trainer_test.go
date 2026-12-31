package main

import (
	"encoding/json"
	"fmt"
	"io"
	"io/fs"
	"net/http"
	"strings"
	"testing"

	"github.com/MrHakan/deadlock-modkit/tools/dlmod/source2"
)

func getPage(t *testing.T, url string) (int, string, string) {
	t.Helper()
	response, err := http.Get(url)
	if err != nil {
		t.Fatal(err)
	}
	defer response.Body.Close()
	body, _ := io.ReadAll(response.Body)
	return response.StatusCode, response.Header.Get("Content-Type"), string(body)
}

// The trainer opens without the game: every file it needs comes out of dlmod, scripts as
// JavaScript whatever the computer thinks .mjs is.
func TestTrainerWithoutTheGame(t *testing.T) {
	url, serve, own, err := startTrainer(nil)
	if err != nil {
		t.Fatal(err)
	}
	go serve()
	url, token, _ := strings.Cut(url, "?t=")
	if own || !strings.HasSuffix(url, "/trainer/") {
		t.Fatalf("without a game it is the trainer alone: %s", url)
	}
	if _, kind, _ := getPage(t, strings.TrimSuffix(url, "trainer/")+"api/heroes?t="+token); kind == "application/json" {
		t.Error("without a game there is no studio behind it")
	}
	files, _ := fs.Glob(trainerFiles, "trainer/*")
	if len(files) < 8 {
		t.Fatalf("files in dlmod: %v", files)
	}
	for _, name := range append(files, "trainer/") {
		code, kind, body := getPage(t, strings.TrimSuffix(url, "trainer/")+name)
		if code != 200 || body == "" || strings.HasSuffix(name, ".mjs") && !strings.HasPrefix(kind, "text/javascript") {
			t.Errorf("%s: %d %q, %d bytes", name, code, kind, len(body))
		}
	}
	if code, _, _ := getPage(t, url+"nothing.js"); code != 404 {
		t.Errorf("a file that is not there: %d", code)
	}
	if _, _, body := getPage(t, strings.TrimSuffix(url, "trainer/")); !strings.Contains(body, "app.mjs") {
		t.Errorf("the bare address leads to the trainer: %.80s", body)
	}
}

// With the game, the studio serves the trainer and tells it which heroes and numbers the game has.
func TestTrainerWithTheGame(t *testing.T) {
	game := newFakeGame(t)
	property := func(value string) *source2.Value {
		return source2.NewObject().Set("m_strValue", source2.NewString(value))
	}
	game.setGameFiles("6999", map[string][]byte{
		heroModels["wraith"] + "_c": source2.SampleHero(),
		heroesVdata:                 vdataFile(t, source2.NewObject().Set("hero_wraith", source2.NewObject())),
		abilitiesVdata: vdataFile(t, source2.NewObject().Set("upgrade_sample", source2.NewObject().Set("m_mapAbilityProperties",
			source2.NewObject().Set("Damage", property("12.5")).Set("Radius", property("13m")).Set("Kind", property("fast"))))),
	})
	url, serve, own, err := startTrainer(&game.Game)
	if err != nil {
		t.Fatal(err)
	}
	go serve()
	if code, _, body := getPage(t, url); !own || code != 200 || !strings.Contains(body, "app.mjs") {
		t.Fatalf("the studio serves the trainer: %v %d %s", own, code, url)
	}
	base, token, _ := strings.Cut(url, "/trainer/?t=")
	if code, _, _ := getPage(t, base+"/api/trainer"); code != http.StatusForbidden {
		t.Errorf("the game's data needs the token: %d", code)
	}
	var out struct {
		Build  int
		Heroes []string
		Values map[string]map[string]float64
	}
	_, _, body := getPage(t, base+"/api/trainer?t="+token)
	if err := json.Unmarshal([]byte(body), &out); err != nil {
		t.Fatalf("%v: %s", err, body)
	}
	if out.Build != 6999 || len(out.Heroes) != 1 || out.Heroes[0] != "wraith" {
		t.Errorf("build and heroes: %+v", out)
	}
	if v := out.Values["upgrade_sample"]; len(v) != 2 || v["Damage"] != 12.5 || v["Radius"] != 13 {
		t.Errorf("numbers, with units and without words: %v", out.Values)
	}
	if _, _, page := getPage(t, base+"/?t="+token); !strings.Contains(page, `href="/trainer/?t=`+token+`"`) {
		t.Error("the studio links to the trainer")
	}
}

// t in the full-screen view opens the trainer in the studio that m opens.
func TestTrainerFromTheFullScreenView(t *testing.T) {
	game := newFakeGame(t)
	game.write("game/citadel/pak01_dir.vpk", source2.WriteVPK(map[string][]byte{heroModels["wraith"] + "_c": source2.SampleHero()}))
	var opened []string
	saved := openInPlayer
	openInPlayer = func(url string) error { opened = append(opened, url); return nil }
	defer func() { openInPlayer = saved }()
	ui := newTestTUI(t, game.Game)
	ui.handle([]byte("t"))
	ui.handle([]byte("m"))
	if len(opened) != 2 || opened[0] != trainerURL(opened[1]) || opened[0] == opened[1] {
		t.Fatalf("t opens the trainer, m the studio, of one server: %v", opened)
	}
	if code, _, _ := getPage(t, opened[0]); code != 200 {
		t.Fatalf("the trainer answers: %d", code)
	}
}

// The trainer plays the clips made for the hero's skeleton, which can be in another folder, and
// the sounds the game plays with the mods that are on.
func TestTrainerClipsAndSounds(t *testing.T) {
	game := newFakeGame(t)
	own, _, err := source2.CompileSound(testWAV(t, 10))
	if err != nil {
		t.Fatal(err)
	}
	modded, _, _ := source2.CompileSound(testWAV(t, 40))
	const shot, other = "sounds/weapons/wraith/shot.vsnd_c", "sounds/weapons/wraith/other.vsnd_c"
	files := map[string][]byte{
		heroModels["wraith"] + "_c": source2.SampleHero(), "models/sample/sample.vnmskel_c": source2.SampleSkeleton(),
		shot: own, other: own, "models/sample/dmx/pose.vnmclip_c": source2.SampleClip(false),
	}
	for i := 0; i < wholeClipSet+5; i++ {
		files[fmt.Sprintf("models/another/clips/c%02d.vnmclip_c", i)] = []byte("another skeleton's")
		if i < wholeClipSet {
			files[fmt.Sprintf("models/sample_v2/clips/c%02d.vnmclip_c", i)] = source2.SampleClip(false)
		}
	}
	files["models/sample_v2/clips/weapon_stand_idle.vnmclip_c"] = source2.SampleClip(false)
	game.setGameFiles("6999", files)
	store, _ := openStore(game.Game)
	if err := store.install(quietUI(""), game.write("downloads/shot.vpk", source2.WriteVPK(map[string][]byte{shot: modded})), "Loud shot"); err != nil {
		t.Fatal(err)
	}
	url, serve, _, err := startTrainer(&game.Game)
	if err != nil {
		t.Fatal(err)
	}
	go serve()
	base, token, _ := strings.Cut(url, "/trainer/?t=")
	request, _ := http.NewRequest("POST", base+"/api/clips", strings.NewReader(`{"hero":"wraith"}`))
	request.Header.Set("X-Studio", token)
	request.Header.Set("Content-Type", "application/json")
	response, err := http.DefaultClient.Do(request)
	if err != nil {
		t.Fatal(err)
	}
	defer response.Body.Close()
	var list struct{ Folder, Base string }
	if json.NewDecoder(response.Body).Decode(&list); list.Folder != "models/sample_v2/clips/" || list.Base != "weapon_stand_idle" {
		t.Errorf("the clips made for the skeleton: %+v", list)
	}
	sound := func(name string) (int, int) {
		code, _, body := getPage(t, base+"/api/sound?which=inuse&path="+name+"&t="+token)
		return code, len(body)
	}
	_, long := sound(shot)
	code, short := sound(other)
	if code != 200 || long <= short {
		t.Errorf("a sound mod's file is played in place of the game's: %d bytes, the game's %d", long, short)
	}
	if code, _ := sound("cfg/secret.txt"); code == 200 {
		t.Error("only sounds are read")
	}
}
