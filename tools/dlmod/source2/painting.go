package source2

import (
	"errors"
	"image"
	"math"
)

// PaintCanvas repaints a painting's colour texture with a picture. The painting's canvas shows
// the span uv (u0, v0, u1, v1) of the texture and has the shape aspect (width / height): the
// picture is cropped to that shape, around its middle, and laid over the span. A span past the
// texture's edge repeats the texture, so there the canvas shows the picture's other edge again.
func PaintCanvas(original []byte, picture image.Image, uv [4]float64, aspect float64) ([]byte, error) {
	r, err := DecodeResource(original)
	if err != nil {
		return nil, err
	}
	info, err := textureHeader(r)
	if err != nil {
		return nil, err
	}
	if uv[2] <= uv[0] || uv[3] <= uv[1] || aspect <= 0 {
		return nil, errors.New("the painting's measurements are wrong")
	}
	b := picture.Bounds()
	if b.Dx() <= 0 || b.Dy() <= 0 {
		return nil, errors.New("the picture is empty")
	}
	// Crop to the canvas's shape.
	crop := b
	if float64(b.Dx())/float64(b.Dy()) > aspect {
		w := int(math.Round(float64(b.Dy()) * aspect))
		crop.Min.X += (b.Dx() - w) / 2
		crop.Max.X = crop.Min.X + w
	} else {
		h := int(math.Round(float64(b.Dx()) / aspect))
		crop.Min.Y += (b.Dy() - h) / 2
		crop.Max.Y = crop.Min.Y + h
	}
	cropped := image.NewNRGBA(image.Rect(0, 0, crop.Dx(), crop.Dy()))
	for y := 0; y < crop.Dy(); y++ {
		for x := 0; x < crop.Dx(); x++ {
			cropped.Set(x, y, picture.At(crop.Min.X+x, crop.Min.Y+y))
		}
	}
	// The canvas in texture pixels; a big picture is halved first, so it is not sampled sparsely.
	cw := max(1, int(math.Round(float64(info.Width)*(uv[2]-uv[0]))))
	ch := max(1, int(math.Round(float64(info.Height)*(uv[3]-uv[1]))))
	pix, w, h := cropped.Pix, crop.Dx(), crop.Dy()
	for w >= 2*cw && h >= 2*ch {
		pix, w, h = halve(pix, w, h)
	}
	canvas := resample(&image.NRGBA{Pix: pix, Stride: w * 4, Rect: image.Rect(0, 0, w, h)}, cw, ch, [4]float32{1, 1, 1, 1})
	out := image.NewNRGBA(image.Rect(0, 0, info.Width, info.Height))
	x0 := uv[0] * float64(info.Width)
	y0 := uv[1] * float64(info.Height)
	for y := 0; y < info.Height; y++ {
		cy := min(ch-1, max(0, int(math.Floor(float64(y)-y0))))
		for x := 0; x < info.Width; x++ {
			cx := min(cw-1, max(0, int(math.Floor(float64(x)-x0))))
			copy(out.Pix[y*out.Stride+x*4:y*out.Stride+x*4+4], canvas[(cy*cw+cx)*4:])
		}
	}
	for i := 3; i < len(out.Pix); i += 4 {
		out.Pix[i] = 255 // a painting is opaque
	}
	return RepaintTexture(original, out)
}
