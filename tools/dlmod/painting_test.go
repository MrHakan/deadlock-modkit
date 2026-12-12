package main

import (
	"bytes"
	"image"
	"image/png"
	"strings"
	"testing"

	"github.com/MrHakan/deadlock-modkit/tools/dlmod/source2"
)

func TestPaintingShowsThePlayersPicture(t *testing.T) {
	game := newFakeGame(t)
	canvas := image.NewNRGBA(image.Rect(0, 0, 64, 64))
	for i := range canvas.Pix {
		canvas.Pix[i] = byte(i % 251)
	}
	texture, err := source2.CompileTexture(canvas, 64, [4]float32{1, 1, 1, 1})
	if err != nil {
		t.Fatal(err)
	}
	target := paintings[0].texture
	game.setGameFiles("6864", map[string][]byte{target: texture})
	store, _ := openStore(game.Game)
	picture := image.NewNRGBA(image.Rect(0, 0, 40, 60))
	for i := range picture.Pix {
		picture.Pix[i] = 200
	}
	var file bytes.Buffer
	png.Encode(&file, picture)
	path := game.write("me.png", file.Bytes())
	var log bytes.Buffer
	ui := quietUI("")
	ui.out = &log
	if err := paintingCommand(ui, store, []string{path}); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(log.String(), "The Patron's portrait now shows me.png") {
		t.Fatalf("log: %s", log.String())
	}
	entries, _ := store.entries()
	if len(entries) != 1 || entries[0].Name() != customPaintingsName || len(entries[0].Paths) != 1 || entries[0].Paths[0] != target {
		t.Fatalf("installed: %+v", entries)
	}
	log.Reset()
	if err := paintingCommand(ui, store, nil); err != nil || !strings.Contains(log.String(), "hideout-portrait: The Patron's portrait, in the Hideout, above the fireplace (shows me.png)") {
		t.Fatalf("list: %v %s", err, log.String())
	}
	if err := paintingCommand(ui, store, []string{"hideout", "restore"}); err != nil {
		t.Fatal(err)
	}
	if entries, _ = store.entries(); len(entries) != 0 {
		t.Fatalf("restore leaves %+v", entries)
	}
}
