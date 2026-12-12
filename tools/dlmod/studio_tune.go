package main

import (
	"bytes"
	"encoding/base64"
	"encoding/binary"
	"errors"
	"fmt"
	"hash/crc32"
	"math"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"

	"github.com/MrHakan/deadlock-modkit/tools/dlmod/source2"
)

// The studio's Accessories and Animation tabs show the hero with their textures, wearing their
// accessories and playing their clips, to place a hat or tune a clip by eye. Saving does what
// "dlmod accessory" and "dlmod animation" do, so the tabs and the commands can be used in turn.

// tuneSaving lets one save build its mod at a time.
var tuneSaving sync.Mutex

// stageModel is the hero's model the accessories go on: the one the game uses, leaving out the
// Attached mod, which the accessories are built into.
type stageModel struct {
	key      string
	model    *source2.Model
	skeleton *source2.Skeleton
	from     string
}

func (s *studio) store() (*Store, *gameFiles, error) {
	store, err := openStore(s.game)
	if err != nil {
		return nil, nil, err
	}
	files, err := openGameFiles(s.game)
	if err != nil {
		return nil, nil, err
	}
	return store, files, nil
}

func (s *studio) stageModel(hero string) (*stageModel, error) {
	store, files, err := s.store()
	if err != nil {
		return nil, err
	}
	raw, _, from, err := store.heroModelInUse(files, hero)
	if err != nil {
		return nil, err
	}
	key := fmt.Sprintf("%s|%d|%08x", hero, len(raw), crc32.ChecksumIEEE(raw))
	s.mu.Lock()
	cached := s.stage
	s.mu.Unlock()
	if cached != nil && cached.key == key {
		return cached, nil
	}
	model, err := source2.LoadModel(raw)
	if err != nil {
		return nil, fmt.Errorf("%s's model cannot be read: %v", heroDisplayName(hero), err)
	}
	skeleton, err := model.Skeleton()
	if err != nil {
		return nil, fmt.Errorf("%s's model has no skeleton", heroDisplayName(hero))
	}
	m := &stageModel{key, model, skeleton, from}
	s.mu.Lock()
	s.stage = m
	s.mu.Unlock()
	return m, nil
}

func uint16Bytes(values [][4]uint16) string {
	out := make([]byte, 0, len(values)*8)
	for _, v := range values {
		for _, b := range v {
			out = binary.LittleEndian.AppendUint16(out, b)
		}
	}
	return base64.StdEncoding.EncodeToString(out)
}

func weightBytes(values [][4]float32) string {
	out := make([]byte, 0, len(values)*16)
	for _, v := range values {
		for _, w := range v {
			out = binary.LittleEndian.AppendUint32(out, math.Float32bits(w))
		}
	}
	return base64.StdEncoding.EncodeToString(out)
}

// stageHero sends the hero's model by material, with each vertex's bones, and the skeleton.
func (s *studio) stageHero(r *http.Request) (any, error) {
	var request struct {
		Hero string `json:"hero"`
	}
	if err := readJSON(r, &request); err != nil {
		return nil, err
	}
	m, err := s.stageModel(request.Hero)
	if err != nil {
		return nil, err
	}
	meshes, err := m.model.MaterialMeshes()
	if err != nil {
		return nil, err
	}
	type part struct {
		Material  string `json:"material"`
		Positions string `json:"positions"`
		UVs       string `json:"uvs"`
		Indices   string `json:"indices"`
		Bones     string `json:"bones"`
		Weights   string `json:"weights"`
	}
	parts := []part{}
	for _, mesh := range meshes {
		if len(mesh.Bones) != len(mesh.Positions) {
			continue
		}
		parts = append(parts, part{mesh.Material, floats(mesh.Positions), uvFloats(mesh.UVs), indexBytes(mesh.Indices),
			uint16Bytes(mesh.Bones), weightBytes(mesh.Weights)})
	}
	var world []float64
	core := []bool{}
	for i, name := range m.skeleton.Names {
		world = append(world, m.skeleton.World[i][:]...)
		core = append(core, source2.CoreBone(name))
	}
	return map[string]any{
		"parts":    parts,
		"skeleton": map[string]any{"names": m.skeleton.Names, "parents": m.skeleton.Parent, "world": world, "core": core},
		"from":     m.from,
		"model":    m.key,
	}, nil
}

// --- accessories ---

// accessoryPart is how a part of an accessory looks: its colour and picture, if it has one.
type accessoryPart struct {
	Color   [4]float32 `json:"color"`
	Texture string     `json:"texture,omitempty"` // a data: URL
}

func accessoryLooks(mesh *source2.ImportedMesh) []accessoryPart {
	var out []accessoryPart
	for _, p := range mesh.Parts {
		look := accessoryPart{Color: p.Color}
		if look.Color == [4]float32{} {
			look.Color = [4]float32{1, 1, 1, 1}
		}
		if len(p.Texture) > 0 {
			kind := "image/png"
			if bytes.HasPrefix(p.Texture, []byte{0xff, 0xd8}) {
				kind = "image/jpeg"
			}
			look.Texture = "data:" + kind + ";base64," + base64.StdEncoding.EncodeToString(p.Texture)
		}
		out = append(out, look)
	}
	return out
}

// placedAccessory is an accessory on the hero, ready to draw and to bend with the hero.
func placedAccessory(m *stageModel, a source2.Accessory) (map[string]any, error) {
	mesh, skin, err := m.model.PlaceAccessory(a)
	if err != nil {
		return nil, err
	}
	bones, weights := m.skeleton.BoneWeights(skin)
	var parts []string
	for _, p := range mesh.Parts {
		parts = append(parts, indexBytes(p.Indices))
	}
	return map[string]any{"positions": floats(mesh.Positions), "uvs": uvFloats(mesh.UVs), "parts": parts,
		"bones": uint16Bytes(bones), "weights": weightBytes(weights)}, nil
}

// accessoryDraft is a model dropped on the Accessories tab, kept in a folder of its own until it
// is put on the hero.
type accessoryDraft struct {
	folder, file string
	mesh         *source2.ImportedMesh
}

func (s *studio) accessoryList(r *http.Request) (any, error) {
	var request struct {
		Hero string `json:"hero"`
	}
	if err := readJSON(r, &request); err != nil {
		return nil, err
	}
	store, _, err := s.store()
	if err != nil {
		return nil, err
	}
	m, err := s.stageModel(request.Hero)
	if err != nil {
		return nil, err
	}
	worn, err := store.loadAccessories()
	if err != nil {
		return nil, err
	}
	type entry struct {
		wornAccessory
		Where  string          `json:"where"`
		Looks  []accessoryPart `json:"looks"`
		Placed map[string]any  `json:"placed,omitempty"`
		Error  string          `json:"error,omitempty"`
	}
	list := []entry{}
	for _, a := range worn[request.Hero] {
		e := entry{wornAccessory: a, Where: strings.Trim(a.where(), "()")}
		items, err := store.accessoryItems(request.Hero, []wornAccessory{a})
		if err == nil {
			e.Looks = accessoryLooks(items[0].Mesh)
			e.Placed, err = placedAccessory(m, items[0])
		}
		if err != nil {
			e.Error = err.Error()
		}
		list = append(list, e)
	}
	return map[string]any{"list": list, "mod": attachedModName(request.Hero), "model": m.key}, nil
}

// accessoryUpload takes the files of a model to wear: a .glb, or a .gltf or .obj with its
// buffers, materials and pictures.
func (s *studio) accessoryUpload(r *http.Request) (any, error) {
	if err := r.ParseMultipartForm(256 << 20); err != nil {
		return nil, fmt.Errorf("the upload failed: %v", err)
	}
	folder, err := os.MkdirTemp("", "dlmod-accessory-")
	if err != nil {
		return nil, err
	}
	model := ""
	for _, header := range r.MultipartForm.File["file"] {
		name := filepath.Base(filepath.FromSlash(header.Filename))
		if name == "." || name == string(filepath.Separator) {
			continue
		}
		f, err := header.Open()
		if err != nil {
			os.RemoveAll(folder)
			return nil, err
		}
		data := new(bytes.Buffer)
		_, err = data.ReadFrom(f)
		f.Close()
		if err == nil {
			err = os.WriteFile(filepath.Join(folder, name), data.Bytes(), 0o644)
		}
		if err != nil {
			os.RemoveAll(folder)
			return nil, err
		}
		if isModelFile(name) && model == "" {
			model = name
		}
	}
	if model == "" {
		os.RemoveAll(folder)
		return nil, errors.New("drop a .glb, .gltf or .obj file, with its .bin, .mtl and pictures")
	}
	mesh, err := source2.LoadMeshFile(filepath.Join(folder, model))
	if err != nil {
		os.RemoveAll(folder)
		return nil, err
	}
	s.mu.Lock()
	if s.draft != nil {
		os.RemoveAll(s.draft.folder)
	}
	s.draft = &accessoryDraft{folder, model, mesh}
	s.mu.Unlock()
	return map[string]any{"name": strings.TrimSuffix(model, filepath.Ext(model)), "triangles": mesh.TriangleCount(), "looks": accessoryLooks(mesh)}, nil
}

// accessoryRequest is where the page puts an accessory: the one dropped last (Index -1) or one
// the hero wears (from 0).
type accessoryRequest struct {
	Hero   string     `json:"hero"`
	Index  int        `json:"index"`
	Bone   string     `json:"bone"`
	Offset [3]float64 `json:"offset"`
	Scale  float64    `json:"scale"`
	Yaw    float64    `json:"yaw"`
	ZUp    bool       `json:"zup"`
}

func (a accessoryRequest) worn(w wornAccessory) wornAccessory {
	w.Bone, w.Offset, w.Scale, w.Yaw, w.ZUp = a.Bone, a.Offset, a.Scale, a.Yaw, a.ZUp
	if w.Scale == 1 {
		w.Scale = 0
	}
	return w
}

// accessoryMesh finds the accessory a request is about.
func (s *studio) accessoryMesh(store *Store, request accessoryRequest) (*source2.ImportedMesh, []wornAccessory, error) {
	worn, err := store.loadAccessories()
	if err != nil {
		return nil, nil, err
	}
	list := worn[request.Hero]
	if request.Index < 0 {
		s.mu.Lock()
		draft := s.draft
		s.mu.Unlock()
		if draft == nil {
			return nil, nil, errors.New("drop a model to wear first")
		}
		return draft.mesh, list, nil
	}
	if request.Index >= len(list) {
		return nil, nil, errors.New("that accessory is no longer worn; the list is read again")
	}
	items, err := store.accessoryItems(request.Hero, list[request.Index:request.Index+1])
	if err != nil {
		return nil, nil, err
	}
	return items[0].Mesh, list, nil
}

func (s *studio) accessoryPlace(r *http.Request) (any, error) {
	var request accessoryRequest
	if err := readJSON(r, &request); err != nil {
		return nil, err
	}
	store, _, err := s.store()
	if err != nil {
		return nil, err
	}
	mesh, _, err := s.accessoryMesh(store, request)
	if err != nil {
		return nil, err
	}
	m, err := s.stageModel(request.Hero)
	if err != nil {
		return nil, err
	}
	w := request.worn(wornAccessory{})
	return placedAccessory(m, source2.Accessory{Name: "preview", Mesh: mesh, ZUp: w.ZUp, Scale: w.Scale, Yaw: w.Yaw, Bone: w.Bone, Offset: w.Offset})
}

// accessorySave puts the dropped model on the hero, or moves one the hero wears, and builds the
// Attached mod.
func (s *studio) accessorySave(r *http.Request) (any, error) {
	tuneSaving.Lock()
	defer tuneSaving.Unlock()
	var request accessoryRequest
	if err := readJSON(r, &request); err != nil {
		return nil, err
	}
	store, files, err := s.store()
	if err != nil {
		return nil, err
	}
	if _, err := findHero(request.Hero); err != nil {
		return nil, err
	}
	if _, _, err := s.accessoryMesh(store, request); err != nil {
		return nil, err
	}
	worn, err := store.loadAccessories()
	if err != nil {
		return nil, err
	}
	list := append([]wornAccessory{}, worn[request.Hero]...)
	newFile := ""
	if request.Index < 0 {
		s.mu.Lock()
		draft := s.draft
		s.mu.Unlock()
		var a wornAccessory
		if a.File, a.Name, err = store.addAccessoryFile(request.Hero, filepath.Join(draft.folder, draft.file), list); err != nil {
			return nil, err
		}
		newFile = a.File
		list = append(list, request.worn(a))
	} else {
		list[request.Index] = request.worn(list[request.Index])
	}
	p := &webPrompter{}
	if err := store.setAccessories(p, files, request.Hero, list, newFile); err != nil {
		return nil, err
	}
	if request.Index < 0 {
		s.mu.Lock()
		if s.draft != nil {
			os.RemoveAll(s.draft.folder)
			s.draft = nil
		}
		s.mu.Unlock()
	}
	return map[string]any{"messages": p.messages}, nil
}

func (s *studio) accessoryRemove(r *http.Request) (any, error) {
	tuneSaving.Lock()
	defer tuneSaving.Unlock()
	var request accessoryRequest
	if err := readJSON(r, &request); err != nil {
		return nil, err
	}
	store, files, err := s.store()
	if err != nil {
		return nil, err
	}
	worn, err := store.loadAccessories()
	if err != nil {
		return nil, err
	}
	list := worn[request.Hero]
	if request.Index < 0 || request.Index >= len(list) {
		return nil, errors.New("that accessory is no longer worn; the list is read again")
	}
	list = append(list[:request.Index:request.Index], list[request.Index+1:]...)
	p := &webPrompter{}
	if err := store.setAccessories(p, files, request.Hero, list, ""); err != nil {
		return nil, err
	}
	return map[string]any{"messages": p.messages}, nil
}

// --- animations ---

func (s *studio) animationList(r *http.Request) (any, error) {
	var request struct {
		Hero string `json:"hero"`
	}
	if err := readJSON(r, &request); err != nil {
		return nil, err
	}
	store, files, err := s.store()
	if err != nil {
		return nil, err
	}
	set, err := findHeroClips(files, request.Hero)
	if err != nil {
		return nil, err
	}
	// The bones to turn; without the skeleton, clips can still change speed.
	bones, core := []string{}, []bool{}
	if raw, err := files.read(set.skeleton + "_c"); err == nil {
		if skeleton, err := source2.LoadAnimSkeleton(raw); err == nil {
			bones = skeleton.Bones
			for _, b := range bones {
				core = append(core, source2.CoreBone(b))
			}
		}
	}
	all, err := store.loadAnimations()
	if err != nil {
		return nil, err
	}
	changes := all[request.Hero]
	if changes == nil {
		changes = map[string]clipChange{}
	}
	described := map[string]string{}
	for name, c := range changes {
		described[name] = c.String()
	}
	return map[string]any{
		"clips":     set.clips,
		"changes":   changes,
		"described": described,
		"bones":     bones,
		"core":      core,
		"play":      firstOf(set.clips, "weapon_run_n", "run_n", "weapon_walk_n", "weapon_idle", "out_of_combat_idle"),
		"idle":      firstOf(set.clips, "weapon_idle", "out_of_combat_idle", "idle"),
		"mod":       animationModName(request.Hero),
	}, nil
}

// animationSave keeps one clip's change, or the game's clip when the change is empty, and builds
// the hero's Animations mod. With no clip named, every clip of the hero goes back to the game's.
func (s *studio) animationSave(r *http.Request) (any, error) {
	tuneSaving.Lock()
	defer tuneSaving.Unlock()
	var request struct {
		Hero   string     `json:"hero"`
		Clip   string     `json:"clip"`
		Change clipChange `json:"change"`
	}
	if err := readJSON(r, &request); err != nil {
		return nil, err
	}
	if request.Change.Speed != 0 && (request.Change.Speed < 0.1 || request.Change.Speed > 10) {
		return nil, errors.New("the speed is how many times as fast, from 0.1 to 10")
	}
	store, files, err := s.store()
	if err != nil {
		return nil, err
	}
	set, err := findHeroClips(files, request.Hero)
	if err != nil {
		return nil, err
	}
	all, err := store.loadAnimations()
	if err != nil {
		return nil, err
	}
	changes := map[string]clipChange{}
	for name, c := range all[request.Hero] {
		changes[name] = c
	}
	if request.Clip == "" {
		changes = map[string]clipChange{}
	} else {
		if !containsString(set.clips, request.Clip) {
			return nil, fmt.Errorf("%s has no clip %s", heroDisplayName(request.Hero), request.Clip)
		}
		var turns []boneTurns
		for _, t := range request.Change.Turns {
			if t.Degrees != [3]float64{} {
				turns = append(turns, t)
			}
		}
		request.Change.Turns = turns
		if request.Change.empty() {
			delete(changes, request.Clip)
		} else {
			changes[request.Clip] = request.Change
		}
	}
	p := &webPrompter{}
	if err := store.setAnimations(p, files, set, request.Hero, changes); err != nil {
		return nil, err
	}
	return map[string]any{"messages": p.messages}, nil
}

func (s *studio) tuneRoutes(api func(string, func(*http.Request) (any, error))) {
	api("stage/hero", s.stageHero)
	api("accessories", s.accessoryList)
	api("accessories/upload", s.accessoryUpload)
	api("accessories/place", s.accessoryPlace)
	api("accessories/save", s.accessorySave)
	api("accessories/remove", s.accessoryRemove)
	api("animations", s.animationList)
	api("animations/save", s.animationSave)
}
