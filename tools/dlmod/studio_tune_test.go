package main

import (
	"bytes"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"math"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/MrHakan/deadlock-modkit/tools/dlmod/source2"
)

// The Accessories tab shows Haze's model with its bones, places a dropped hat as dlmod accessory
// would, puts it on, moves it and takes it off; the Animation tab lists the clips, plays one
// changed, and saves and resets the changes into the Animations mod.
func TestStudioTune(t *testing.T) {
	game := newFakeGame(t)
	const model = "models/heroes_staging/haze/haze.vmdl_c"
	const folder = "models/sample/clips/"
	hero := source2.SampleHero()
	game.setGameFiles("6864", map[string][]byte{
		model:                            hero,
		"models/sample/sample.vnmskel_c": source2.SampleSkeleton(),
		folder + "idle.vnmclip_c":        source2.SampleClip(false),
		folder + "melee_hit.vnmclip_c":   source2.SampleClip(false),
	})
	store, _ := openStore(game.Game)
	s := &studio{game: game.Game, token: "secret"}
	server := httptest.NewServer(s.routes())
	t.Cleanup(server.Close)
	send := func(name, contentType string, body []byte, into any) {
		t.Helper()
		request, _ := http.NewRequest("POST", server.URL+"/api/"+name, bytes.NewReader(body))
		request.Header.Set("Content-Type", contentType)
		request.Header.Set("X-Studio", "secret")
		response, err := http.DefaultClient.Do(request)
		if err != nil {
			t.Fatal(err)
		}
		defer response.Body.Close()
		var raw json.RawMessage
		json.NewDecoder(response.Body).Decode(&raw)
		if response.StatusCode != 200 {
			t.Fatalf("%s: %d %s", name, response.StatusCode, raw)
		}
		if into != nil {
			if err := json.Unmarshal(raw, into); err != nil {
				t.Fatalf("%s: %v", name, err)
			}
		}
	}
	post := func(name string, body, into any) {
		t.Helper()
		data, _ := json.Marshal(body)
		send(name, "application/json", data, into)
	}
	floats := func(b64 string) []float32 {
		data, _ := base64.StdEncoding.DecodeString(b64)
		out := make([]float32, len(data)/4)
		for i := range out {
			out[i] = math.Float32frombits(binary.LittleEndian.Uint32(data[i*4:]))
		}
		return out
	}
	shorts := func(b64 string) []uint16 {
		data, _ := base64.StdEncoding.DecodeString(b64)
		out := make([]uint16, len(data)/2)
		for i := range out {
			out[i] = binary.LittleEndian.Uint16(data[i*2:])
		}
		return out
	}

	// The model, each vertex with four bones whose weights add up to one.
	var stage struct {
		Parts []struct{ Material, Positions, Bones, Weights string }
		From  string
		Model string
		Skel  struct {
			Names   []string
			Parents []int
			World   []float64
		} `json:"skeleton"`
	}
	post("stage/hero", map[string]string{"hero": "haze"}, &stage)
	if len(stage.Parts) == 0 || stage.From != "the game's" || stage.Model == "" || len(stage.Skel.World) != 12*len(stage.Skel.Names) {
		t.Fatalf("stage: %d parts, from %q, %d bones, %d floats", len(stage.Parts), stage.From, len(stage.Skel.Names), len(stage.Skel.World))
	}
	for _, p := range stage.Parts {
		positions, bones, weights := floats(p.Positions), shorts(p.Bones), floats(p.Weights)
		if len(bones) != len(positions)/3*4 || len(weights) != len(bones) {
			t.Fatalf("%s: %d positions, %d bones, %d weights", p.Material, len(positions)/3, len(bones), len(weights))
		}
		for v := 0; v < len(weights); v += 4 {
			if sum := weights[v] + weights[v+1] + weights[v+2] + weights[v+3]; math.Abs(float64(sum)-1) > 1e-4 {
				t.Fatalf("%s: vertex %d weighs %g", p.Material, v/4, sum)
			}
			for k := 0; k < 4; k++ {
				if int(bones[v+k]) >= len(stage.Skel.Names) {
					t.Fatalf("bone %d of %d", bones[v+k], len(stage.Skel.Names))
				}
			}
		}
	}
	head := -1
	for i, name := range stage.Skel.Names {
		if name == "head" {
			head = i
		}
	}

	// A hat with its .mtl, dropped.
	var form bytes.Buffer
	w := multipart.NewWriter(&form)
	for name, text := range map[string]string{"Top Hat.obj": "mtllib hat.mtl\n" + testHat, "hat.mtl": "newmtl felt\nKd 0.5 0.25 1\n"} {
		part, _ := w.CreateFormFile("file", name)
		part.Write([]byte(text))
	}
	w.Close()
	var dropped struct {
		Name      string
		Triangles int
		Looks     []accessoryPart
	}
	send("accessories/upload", w.FormDataContentType(), form.Bytes(), &dropped)
	if dropped.Name != "Top Hat" || dropped.Triangles != 4 || len(dropped.Looks) != 1 || dropped.Looks[0].Color != [4]float32{0.5, 0.25, 1, 1} {
		t.Fatalf("dropped: %+v", dropped)
	}
	type placed struct{ Positions, Bones, Weights string }
	var onHead placed
	place := map[string]any{"hero": "haze", "index": -1, "bone": "head", "offset": []float64{0, 0, 2}, "scale": 1.5}
	post("accessories/place", place, &onHead)
	// Placed as dlmod accessory places it.
	sample, _ := source2.LoadModel(hero)
	hat := filepath.Join(t.TempDir(), "hat.obj")
	os.WriteFile(hat, []byte(testHat), 0o644)
	mesh, err := source2.LoadMeshFile(hat)
	if err != nil {
		t.Fatal(err)
	}
	want, _, err := sample.PlaceAccessory(source2.Accessory{Mesh: mesh, Bone: "head", Offset: [3]float64{0, 0, 2}, Scale: 1.5})
	if err != nil {
		t.Fatal(err)
	}
	got := floats(onHead.Positions)
	if len(got) != 3*len(want.Positions) {
		t.Fatalf("%d floats for %d points", len(got), len(want.Positions))
	}
	for i, p := range want.Positions {
		for k := 0; k < 3; k++ {
			if math.Abs(float64(got[i*3+k]-p[k])) > 1e-4 {
				t.Fatalf("point %d: %v, want %v", i, got[i*3:i*3+3], p)
			}
		}
	}
	if bones, weights := shorts(onHead.Bones), floats(onHead.Weights); int(bones[0]) != head || weights[0] != 1 || weights[1] != 0 {
		t.Fatalf("a hat on the head follows only the head (%d): %v %v", head, bones[:4], weights[:4])
	}

	// Put on, the hat is in the Attached mod, with its .mtl kept for the next build.
	var saved struct{ Messages []string }
	post("accessories/save", place, &saved)
	worn, _ := store.loadAccessories()
	if len(worn["haze"]) != 1 || worn["haze"][0].Bone != "head" || worn["haze"][0].Offset != [3]float64{0, 0, 2} || worn["haze"][0].Scale != 1.5 {
		t.Fatalf("worn: %+v", worn)
	}
	if _, err := os.Stat(filepath.Join(store.accessoryFolder("haze"), "hat.mtl")); err != nil {
		t.Fatalf("the .mtl was not kept: %v", err)
	}
	attached := func() map[string][]byte {
		t.Helper()
		entries, _ := store.entries()
		for _, entry := range entries {
			if entry.Name() == "Attached: Haze" {
				files, err := readModFiles(entry, nil)
				if err != nil {
					t.Fatal(err)
				}
				return files
			}
		}
		return nil
	}
	if files := attached(); files == nil || files[model] == nil {
		t.Fatalf("no Attached mod; %v", saved.Messages)
	}
	var list struct {
		List []struct {
			wornAccessory
			Where  string
			Looks  []accessoryPart
			Placed map[string]any
			Error  string
		}
		Mod, Model string
	}
	post("accessories", map[string]string{"hero": "haze"}, &list)
	if len(list.List) != 1 || list.List[0].Error != "" || list.List[0].Placed == nil || list.Mod != "Attached: Haze" || list.Model != stage.Model ||
		len(list.List[0].Looks) != 1 || list.List[0].Looks[0].Color != [4]float32{0.5, 0.25, 1, 1} || !strings.Contains(list.List[0].Where, "head") {
		t.Fatalf("list: %+v", list)
	}

	// Moved, then taken off.
	post("accessories/save", map[string]any{"hero": "haze", "index": 0, "bone": "", "offset": []float64{1, 0, 0}, "scale": 1}, nil)
	if worn, _ = store.loadAccessories(); len(worn["haze"]) != 1 || worn["haze"][0].Bone != "" || worn["haze"][0].Offset != [3]float64{1, 0, 0} || worn["haze"][0].Scale != 0 {
		t.Fatalf("moved: %+v", worn)
	}
	post("accessories/remove", map[string]any{"hero": "haze", "index": 0}, nil)
	if worn, _ = store.loadAccessories(); len(worn["haze"]) != 0 || attached() != nil {
		t.Fatalf("taken off: %+v", worn)
	}
	if _, err := os.Stat(filepath.Join(store.accessoryFolder("haze"), "Top_Hat.obj")); !os.IsNotExist(err) {
		t.Fatalf("the copy stays: %v", err)
	}

	// Animations.
	var clips struct {
		Clips []string
		Bones []string
		Mod   string
	}
	post("animations", map[string]string{"hero": "haze"}, &clips)
	if !containsString(clips.Clips, "melee_hit") || !containsString(clips.Bones, "spine") || clips.Mod != "Animations: Haze" {
		t.Fatalf("animations: %+v", clips)
	}
	type frames struct{ Duration float64 }
	var plain, faster frames
	post("clip", map[string]any{"hero": "haze", "clip": "melee_hit", "inUse": true}, &plain)
	post("clip", map[string]any{"hero": "haze", "clip": "melee_hit", "inUse": true, "edit": map[string]any{"speed": 2, "turns": []any{map[string]any{"bone": "spine", "degrees": []float64{0, 0, 30}}}}}, &faster)
	if plain.Duration <= 0 || math.Abs(faster.Duration-plain.Duration/2) > 1e-4 {
		t.Fatalf("durations %g and %g at speed 2", plain.Duration, faster.Duration)
	}
	post("animations/save", map[string]any{"hero": "haze", "clip": "melee_hit", "change": map[string]any{"speed": 1.5, "turns": []any{map[string]any{"bone": "spine", "degrees": []float64{0, 0, 0}}}}}, nil)
	all, _ := store.loadAnimations()
	if c := all["haze"]["melee_hit"]; c.Speed != 1.5 || len(c.Turns) != 0 || len(all["haze"]) != 1 {
		t.Fatalf("saved: %+v", all)
	}
	installed := func() bool {
		entries, _ := store.entries()
		for _, entry := range entries {
			if entry.Name() == "Animations: Haze" {
				return true
			}
		}
		return false
	}
	if !installed() {
		t.Fatal("no Animations mod")
	}
	post("animations/save", map[string]any{"hero": "haze", "clip": ""}, nil)
	if all, _ = store.loadAnimations(); len(all["haze"]) != 0 || installed() {
		t.Fatalf("after the reset: %+v, installed %v", all, installed())
	}
}
