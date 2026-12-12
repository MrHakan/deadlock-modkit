package main

import (
	"bytes"
	"errors"
	"fmt"
	"image"
	"image/png"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strconv"

	"github.com/MrHakan/deadlock-modkit/tools/dlmod/source2"
)

// The studio's Skin tab paints a hero's textures in the browser, on the flat texture or on the
// hero itself, with the textures shown on the model as they change. It works on the same folder
// as "dlmod skin <hero>" (game/dlmod/skins/<hero>): saving writes the painted picture there and
// installs the hero's changed pictures as the Custom skins mod, so the command and the tab can be
// used in turn.

// skinIndex reads the game's models, materials and textures once per studio.
func (s *studio) skinIndex() (*source2.VPKIndex, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.skins == nil {
		index, err := openSkinVPK(s.game)
		if err != nil {
			return nil, err
		}
		s.skins = index
	}
	return s.skins, nil
}

func (s *studio) skinFolder(hero string) string { return filepath.Join(s.game.skinsDir(), hero) }

// skinManifest reads the hero's skin.json, writing the pictures first when there are none.
func (s *studio) skinManifest(hero string, p prompter) (*skinManifest, error) {
	if _, err := findHero(hero); err != nil {
		return nil, err
	}
	folder := s.skinFolder(hero)
	if m, err := loadSkinManifest(folder); err == nil && m.Hero == hero {
		return m, nil
	}
	index, err := s.skinIndex()
	if err != nil {
		return nil, err
	}
	if err := exportSkinWith(p, s.game, index, hero, folder); err != nil {
		return nil, err
	}
	return loadSkinManifest(folder)
}

func skinTextureByFile(m *skinManifest, file string) (*skinTexture, error) {
	for i := range m.Textures {
		if m.Textures[i].File == file {
			return &m.Textures[i], nil
		}
	}
	return nil, fmt.Errorf("%s's skin has no picture %s", heroDisplayName(m.Hero), file)
}

func (s *studio) skinList(r *http.Request) (any, error) {
	var request struct {
		Hero string `json:"hero"`
	}
	if err := readJSON(r, &request); err != nil {
		return nil, err
	}
	p := &webPrompter{}
	m, err := s.skinManifest(request.Hero, p)
	if err != nil {
		return nil, err
	}
	project, err := loadReplacements(s.game.skinsDir(), customSkinsName)
	if err != nil {
		return nil, err
	}
	folder := s.skinFolder(request.Hero)
	type entry struct {
		skinTexture
		Edited    bool `json:"edited"`
		Installed bool `json:"installed"`
	}
	out := []entry{}
	for _, t := range m.Textures {
		edited, _ := skinEdited(folder, t)
		_, installed := project.Replaced[t.Game]
		out = append(out, entry{t, edited, installed})
	}
	return map[string]any{"model": m.Model, "folder": folder, "textures": out, "shared": len(m.Shared), "messages": p.messages}, nil
}

// skinPicture sends a texture's colour picture as PNG, at most size pixels across (0: full
// size): the game's own, or the one in the hero's folder.
func (s *studio) skinPicture(r *http.Request) (any, error) {
	q := r.URL.Query()
	hero := q.Get("hero")
	m, err := s.skinManifest(hero, &webPrompter{})
	if err != nil {
		return nil, err
	}
	t, err := skinTextureByFile(m, q.Get("file"))
	if err != nil {
		return nil, err
	}
	var img image.Image
	if q.Get("which") == "game" {
		index, err := s.skinIndex()
		if err != nil {
			return nil, err
		}
		data, err := index.Read(t.Game)
		if err != nil {
			return nil, err
		}
		decoded, _, err := source2.DecodeTexture(data)
		if err != nil {
			return nil, err
		}
		img, _ = splitSkinPicture(decoded, t.Channel == "normal" && t.Format == "BC5")
	} else {
		data, err := os.ReadFile(filepath.Join(s.skinFolder(hero), t.File))
		if err != nil {
			return nil, err
		}
		size, _ := strconv.Atoi(q.Get("size"))
		if size <= 0 {
			return data, nil
		}
		if img, err = source2.DecodeImage(data); err != nil {
			return nil, fmt.Errorf("%s: %v", t.File, err)
		}
	}
	if size, _ := strconv.Atoi(q.Get("size")); size > 0 {
		img = source2.Thumbnail(img, size)
	}
	var out bytes.Buffer
	if err := png.Encode(&out, img); err != nil {
		return nil, err
	}
	return out.Bytes(), nil
}

// skinSave takes a painted picture, writes it to the hero's folder and installs the hero's skin.
func (s *studio) skinSave(r *http.Request) (any, error) {
	if err := r.ParseMultipartForm(128 << 20); err != nil {
		return nil, fmt.Errorf("the upload failed: %v", err)
	}
	if gameRunning() {
		return nil, errRunning
	}
	hero := r.FormValue("hero")
	m, err := s.skinManifest(hero, &webPrompter{})
	if err != nil {
		return nil, err
	}
	t, err := skinTextureByFile(m, r.FormValue("file"))
	if err != nil {
		return nil, err
	}
	files := r.MultipartForm.File["picture"]
	if len(files) != 1 {
		return nil, errors.New("send one picture")
	}
	f, err := files[0].Open()
	if err != nil {
		return nil, err
	}
	data, err := io.ReadAll(io.LimitReader(f, 256<<20))
	f.Close()
	if err != nil {
		return nil, err
	}
	picture, err := source2.DecodeImage(data)
	if err != nil {
		return nil, fmt.Errorf("%s: %v (use a PNG or JPEG)", files[0].Filename, err)
	}
	folder := s.skinFolder(hero)
	if _, err := writePNG(filepath.Join(folder, t.File), picture); err != nil {
		return nil, err
	}
	return s.applySkin(hero)
}

// skinRestore writes the game's pictures back for some of the hero's textures and reinstalls
// the skin without them.
func (s *studio) skinRestore(r *http.Request) (any, error) {
	var request struct {
		Hero  string   `json:"hero"`
		Files []string `json:"files"`
	}
	if err := readJSON(r, &request); err != nil {
		return nil, err
	}
	if gameRunning() {
		return nil, errRunning
	}
	m, err := s.skinManifest(request.Hero, &webPrompter{})
	if err != nil {
		return nil, err
	}
	index, err := s.skinIndex()
	if err != nil {
		return nil, err
	}
	folder := s.skinFolder(request.Hero)
	for _, file := range request.Files {
		t, err := skinTextureByFile(m, file)
		if err != nil {
			return nil, err
		}
		data, err := index.Read(t.Game)
		if err != nil {
			return nil, err
		}
		img, _, err := source2.DecodeTexture(data)
		if err != nil {
			return nil, err
		}
		if err := writeGamePicture(folder, t, img); err != nil {
			return nil, err
		}
	}
	if err := saveSkinManifest(folder, m); err != nil {
		return nil, err
	}
	return s.applySkin(request.Hero)
}

func (s *studio) applySkin(hero string) (any, error) {
	store, err := openStore(s.game)
	if err != nil {
		return nil, err
	}
	p := &webPrompter{}
	if err := applySkin(p, store, s.game, hero, s.skinFolder(hero)); err != nil {
		return nil, err
	}
	return map[string]any{"messages": p.messages}, nil
}

// skinMesh sends the hero's model by material, with UVs, to draw it with its textures.
func (s *studio) skinMesh(r *http.Request) (any, error) {
	var request struct {
		Hero string `json:"hero"`
	}
	if err := readJSON(r, &request); err != nil {
		return nil, err
	}
	modelPath, err := heroModelPath(s.index, request.Hero)
	if err != nil {
		return nil, err
	}
	raw, err := s.index.Read(modelPath + "_c")
	if err != nil {
		return nil, err
	}
	model, err := source2.LoadModel(raw)
	if err != nil {
		return nil, fmt.Errorf("%s's model cannot be read: %v", heroDisplayName(request.Hero), err)
	}
	meshes, err := model.MaterialMeshes()
	if err != nil {
		return nil, err
	}
	type part struct {
		Material  string `json:"material"`
		Positions string `json:"positions"`
		UVs       string `json:"uvs"`
		Indices   string `json:"indices"`
	}
	parts := []part{}
	for _, m := range meshes {
		parts = append(parts, part{m.Material, floats(m.Positions), uvFloats(m.UVs), indexBytes(m.Indices)})
	}
	return map[string]any{"parts": parts}, nil
}

func (s *studio) skinRoutes(api func(string, func(*http.Request) (any, error))) {
	api("skin", s.skinList)
	api("skin/picture", s.skinPicture)
	api("skin/save", s.skinSave)
	api("skin/restore", s.skinRestore)
	api("skin/mesh", s.skinMesh)
}
