package source2

import (
	"image"
	"image/color"
	"testing"
)

func TestPaintCanvasCropsToTheCanvasAndFillsItsSpan(t *testing.T) {
	green := image.NewNRGBA(image.Rect(0, 0, 64, 64))
	for i := 0; i < len(green.Pix); i += 4 {
		green.Pix[i], green.Pix[i+1], green.Pix[i+2], green.Pix[i+3] = 0, 255, byte(i%7), 255 // not one colour, so it stays 64x64
	}
	original, err := CompileTexture(green, 64, [4]float32{1, 1, 1, 1})
	if err != nil {
		t.Fatal(err)
	}
	// A wide picture: red | white | blue in thirds. A canvas twice as tall as wide keeps the white
	// middle only.
	picture := image.NewNRGBA(image.Rect(0, 0, 300, 100))
	for y := 0; y < 100; y++ {
		for x := 0; x < 300; x++ {
			c := color.NRGBA{255, 255, 255, 255}
			if x < 100 {
				c = color.NRGBA{255, 0, 0, 255}
			} else if x >= 200 {
				c = color.NRGBA{0, 0, 255, 255}
			}
			picture.Set(x, y, c)
		}
	}
	painted, err := PaintCanvas(original, picture, [4]float64{0, 0, 1, 1}, 0.5)
	if err != nil {
		t.Fatal(err)
	}
	img, info, err := DecodeTexture(painted)
	if err != nil || info.Width != 64 {
		t.Fatal(info, err)
	}
	for _, at := range [][2]int{{1, 1}, {info.Width - 2, info.Height - 2}, {info.Width / 2, info.Height / 2}} {
		r, g, b, _ := img.At(at[0], at[1]).RGBA()
		if r>>8 < 230 || g>>8 < 230 || b>>8 < 230 {
			t.Fatalf("pixel %v: %d %d %d, want the picture's white middle", at, r>>8, g>>8, b>>8)
		}
	}
	// A span of the left half only: the canvas is squeezed into it, the rest keeps its edge.
	painted, err = PaintCanvas(original, picture, [4]float64{0, 0, 0.5, 1}, 3)
	if err != nil {
		t.Fatal(err)
	}
	img, info, _ = DecodeTexture(painted)
	r, _, b, _ := img.At(2, info.Height/2).RGBA()
	r2, _, b2, _ := img.At(info.Width/2-3, info.Height/2).RGBA()
	if r>>8 < 200 || b>>8 > 60 || b2>>8 < 200 || r2>>8 > 60 {
		t.Fatalf("red on the left, blue at the span's right edge: %d,%d %d,%d", r>>8, b>>8, r2>>8, b2>>8)
	}
}
