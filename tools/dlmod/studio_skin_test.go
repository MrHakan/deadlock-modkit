package main

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"image/color"
	"image/png"
	"io"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/MrHakan/deadlock-modkit/tools/dlmod/source2"
)

// The Skin tab lists Haze's own texture, shows the game's picture and a thumbnail of the one in
// her folder, installs a painted picture with the mask kept, and puts the game's back.
func TestStudioSkin(t *testing.T) {
	game, _ := skinGame(t)
	s := &studio{game: game.Game, token: "secret"}
	server := httptest.NewServer(s.routes())
	t.Cleanup(server.Close)
	post := func(name, contentType string, body []byte, into any) int {
		request, _ := http.NewRequest("POST", server.URL+"/api/"+name, bytes.NewReader(body))
		request.Header.Set("Content-Type", contentType)
		request.Header.Set("X-Studio", "secret")
		response, err := http.DefaultClient.Do(request)
		if err != nil {
			t.Fatal(err)
		}
		defer response.Body.Close()
		json.NewDecoder(response.Body).Decode(into)
		return response.StatusCode
	}
	type listing struct {
		Folder   string
		Textures []struct {
			File, Channel, Format string
			Materials             []string
			Width                 int
			Edited, Installed     bool
		}
	}
	list := func() listing {
		var out listing
		if code := post("skin", "application/json", []byte(`{"hero":"haze"}`), &out); code != 200 {
			t.Fatalf("skin: %d", code)
		}
		return out
	}
	got := list()
	if len(got.Textures) != 1 || got.Textures[0].File != "haze_body_color.png" || got.Textures[0].Channel != "color" ||
		got.Textures[0].Width != 16 || len(got.Textures[0].Materials) != 1 || got.Textures[0].Materials[0] != skinBody ||
		got.Textures[0].Edited || got.Textures[0].Installed || !strings.HasSuffix(got.Folder, "haze") {
		t.Fatalf("Haze's skin: %+v", got)
	}

	picture := func(query string) (int, int, color.NRGBA) {
		response, err := http.Get(server.URL + "/api/skin/picture?t=secret&hero=haze&file=haze_body_color.png&" + query)
		if err != nil {
			t.Fatal(err)
		}
		defer response.Body.Close()
		data, _ := io.ReadAll(response.Body)
		img, err := png.Decode(bytes.NewReader(data))
		if err != nil {
			t.Fatalf("%s: %v (%s)", query, err, data)
		}
		return img.Bounds().Dx(), img.Bounds().Dy(), color.NRGBAModel.Convert(img.At(1, 1)).(color.NRGBA)
	}
	if w, h, c := picture("which=game&size=0"); w != 16 || h != 16 || c.A != 255 || c.G < 140 {
		t.Fatalf("the game's picture: %dx%d %v, want 16x16 opaque green", w, h, c)
	}
	if w, h, _ := picture("which=yours&size=8"); w != 8 || h != 8 {
		t.Fatalf("the thumbnail is %dx%d, want 8x8", w, h)
	}

	save := func(file string) (int, map[string]any) {
		var body bytes.Buffer
		form := multipart.NewWriter(&body)
		form.WriteField("hero", "haze")
		form.WriteField("file", file)
		part, _ := form.CreateFormFile("picture", "painted.png")
		part.Write(pngFile(t, 16, 16, color.NRGBA{210, 30, 40, 255}))
		form.Close()
		var out map[string]any
		return post("skin/save", form.FormDataContentType(), body.Bytes(), &out), out
	}
	if code, out := save("nothing.png"); code != 400 || !strings.Contains(out["error"].(string), "no picture nothing.png") {
		t.Fatalf("saving a picture Haze has not: %d %v", code, out)
	}
	if code, out := save("haze_body_color.png"); code != 200 || !strings.Contains(strings.Join(toStrings(out["messages"]), "\n"), "1 textures changed") {
		t.Fatalf("save: %d %v", code, out)
	}
	installed, err := game.installed(t, customSkinsName).Read(skinColor + "_c")
	if err != nil {
		t.Fatal(err)
	}
	img, _, err := source2.DecodeTexture(installed)
	if err != nil {
		t.Fatal(err)
	}
	if l, r := img.At(2, 5).(color.NRGBA), img.At(13, 5).(color.NRGBA); l.R < 190 || l.A < 250 || r.R < 190 || r.A > 72 || r.A < 56 {
		t.Fatalf("installed pixels %v and %v, want red with the mask (255, 64)", l, r)
	}
	if got := list(); !got.Textures[0].Edited || !got.Textures[0].Installed {
		t.Fatalf("after saving: %+v", got)
	}

	var restored map[string]any
	if code := post("skin/restore", "application/json", []byte(`{"hero":"haze","files":["haze_body_color.png"]}`), &restored); code != 200 {
		t.Fatalf("restore: %d %v", code, restored)
	}
	if _, _, c := picture("which=yours&size=0"); c.G < 140 || c.R > 80 {
		t.Fatalf("the folder's picture after restoring is %v, want the game's green", c)
	}
	if game.hasMod(t, customSkinsName) {
		t.Fatal("with nothing painted, the skin mod should be gone")
	}
	if got := list(); got.Textures[0].Edited || got.Textures[0].Installed {
		t.Fatalf("after restoring: %+v", got)
	}
}

func toStrings(v any) []string {
	var out []string
	list, _ := v.([]any)
	for _, s := range list {
		out = append(out, s.(string))
	}
	return out
}

// The tab draws the hero by material, with UVs to put the textures on.
func TestStudioSkinMesh(t *testing.T) {
	_, post, _ := studioServer(t, map[string][]byte{})
	var out struct {
		Parts []struct{ Material, Positions, UVs, Indices string }
	}
	if code := post("skin/mesh", "application/json", []byte(`{"hero":"wraith"}`), &out); code != 200 || len(out.Parts) != 2 || out.Parts[1].Material != "models/sample/gun.vmat" {
		t.Fatalf("mesh: %d, %d parts", code, len(out.Parts))
	}
	p := out.Parts[0]
	positions, _ := base64.StdEncoding.DecodeString(p.Positions)
	uvs, _ := base64.StdEncoding.DecodeString(p.UVs)
	indices, _ := base64.StdEncoding.DecodeString(p.Indices)
	vertices := len(positions) / 12
	if p.Material != "models/sample/body.vmat" || vertices == 0 || len(uvs) != vertices*8 || len(indices) == 0 || len(indices)%12 != 0 {
		t.Fatalf("part %s: %d positions bytes, %d UV bytes, %d index bytes", p.Material, len(positions), len(uvs), len(indices))
	}
}
