package main

import (
	"bytes"
	"fmt"
	"image"
	"image/color"
	"image/png"
	"math"
)

// The icon is a hex nut whose hole is a keyhole: a kit of parts for a game called Deadlock. It is
// drawn on a square of 256 units, from the same numbers as a picture for Windows and as an SVG.
const (
	center     = 128.0
	rimSize    = 104.0 // from the middle to the rim's corners, before they are rounded
	nutSize    = 94.0
	corner     = 20.0 // rounds the corners, and adds as much all around
	faceRadius = 83.0

	holeY, holeRadius      = 108.0, 29.0
	slotTop, slotBottom    = 108.0, 176.0
	slotNarrow, slotWide   = 11.0, 25.0 // half the slot's width at its top and at its bottom
	smallest, holeForSmall = 24, 1.22   // the keyhole is larger in icons up to this many pixels
)

var (
	ink  = color.NRGBA{0x15, 0x16, 0x1b, 255}
	edge = color.NRGBA{0xc4, 0x7f, 0x1d, 255}
	face = color.NRGBA{0xf6, 0xbd, 0x45, 255}
)

// iconSizes are the pixels across that Windows asks for, from the title bar to large tiles.
var iconSizes = []int{16, 20, 24, 32, 40, 48, 64, 128, 256}

type hexagon [6][2]float64

var rim, nut = newHexagon(rimSize), newHexagon(nutSize)

func newHexagon(size float64) (out hexagon) {
	for i := range out {
		angle := math.Pi/2 + float64(i)*math.Pi/3
		out[i] = [2]float64{center + size*math.Cos(angle), center + size*math.Sin(angle)}
	}
	return out
}

// holds tells whether a point is in the hexagon grown by corner, which rounds its corners.
func (points *hexagon) holds(x, y float64) bool {
	inside, near := true, math.Inf(1)
	for i, a := range points {
		b := points[(i+1)%6]
		dx, dy := b[0]-a[0], b[1]-a[1]
		if dx*(y-a[1])-dy*(x-a[0]) < 0 {
			inside = false
		}
		along := math.Max(0, math.Min(1, ((x-a[0])*dx+(y-a[1])*dy)/(dx*dx+dy*dy)))
		near = math.Min(near, math.Hypot(x-a[0]-along*dx, y-a[1]-along*dy))
	}
	return inside || near <= corner
}

func inKeyhole(x, y, scale float64) bool {
	const middle = (holeY - holeRadius + slotBottom) / 2
	x, y = (x-center)/scale, (y-middle)/scale+middle
	if math.Hypot(x, y-holeY) <= holeRadius {
		return true
	}
	return y >= slotTop && y <= slotBottom &&
		math.Abs(x) <= slotNarrow+(slotWide-slotNarrow)*(y-slotTop)/(slotBottom-slotTop)
}

// colorAt is the icon's colour at a point; transparent outside.
func colorAt(x, y, keyhole float64) color.NRGBA {
	switch {
	case !rim.holds(x, y):
		return color.NRGBA{}
	case !nut.holds(x, y) || inKeyhole(x, y, keyhole):
		return ink
	case math.Hypot(x-center, y-center) <= faceRadius:
		return face
	}
	return edge
}

// drawIcon averages 8 by 8 points in every pixel, for smooth edges.
func drawIcon(size int) *image.NRGBA {
	const points = 8
	keyhole := 1.0
	if size <= smallest {
		keyhole = holeForSmall
	}
	out := image.NewNRGBA(image.Rect(0, 0, size, size))
	step := 256 / float64(size*points)
	for py := 0; py < size; py++ {
		for px := 0; px < size; px++ {
			var r, g, b, covered int
			for i := 0; i < points*points; i++ {
				c := colorAt((float64(px*points+i%points)+0.5)*step, (float64(py*points+i/points)+0.5)*step, keyhole)
				if c.A > 0 {
					r, g, b, covered = r+int(c.R), g+int(c.G), b+int(c.B), covered+1
				}
			}
			if covered > 0 {
				out.SetNRGBA(px, py, color.NRGBA{uint8(r / covered), uint8(g / covered), uint8(b / covered),
					uint8(covered * 255 / (points * points))})
			}
		}
	}
	return out
}

// iconImage is one size of the icon as Windows stores it: a PNG when large, and otherwise a bitmap
// from the bottom row up with an unused mask after it, which old parts of Windows still expect.
func iconImage(size int) []byte {
	picture := drawIcon(size)
	if size > 64 {
		var out bytes.Buffer
		if err := png.Encode(&out, picture); err != nil {
			panic(err)
		}
		return out.Bytes()
	}
	out := pack(uint32(40), int32(size), int32(2*size), uint16(1), uint16(32), uint32(0), uint32(0),
		int32(0), int32(0), uint32(0), uint32(0))
	for y := size - 1; y >= 0; y-- {
		for x := 0; x < size; x++ {
			c := picture.NRGBAAt(x, y)
			out = append(out, c.B, c.G, c.R, c.A)
		}
	}
	return append(out, make([]byte, align(size, 32)/8*size)...)
}

func iconSVG() string {
	hex := func(corners hexagon, c color.NRGBA) string {
		points := ""
		for i, p := range corners {
			if i > 0 {
				points += " "
			}
			points += fmt.Sprintf("%.2f,%.2f", p[0], p[1])
		}
		fill := css(c)
		return fmt.Sprintf(`<polygon points="%s" fill="%s" stroke="%s" stroke-width="%g" stroke-linejoin="round"/>`,
			points, fill, fill, 2*corner)
	}
	return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256" role="img" aria-label="` + appName + `">` + "\n" +
		hex(rim, ink) + "\n" + hex(nut, edge) + "\n" +
		fmt.Sprintf(`<circle cx="%g" cy="%g" r="%g" fill="%s"/>`, center, center, faceRadius, css(face)) + "\n" +
		fmt.Sprintf(`<path d="M%g %gL%g %gH%gL%g %gZ" fill="%s"/>`, center-slotNarrow, slotTop, center-slotWide, slotBottom,
			center+slotWide, center+slotNarrow, slotTop, css(ink)) + "\n" +
		fmt.Sprintf(`<circle cx="%g" cy="%g" r="%g" fill="%s"/>`, center, holeY, holeRadius, css(ink)) + "\n</svg>\n"
}

func css(c color.NRGBA) string { return fmt.Sprintf("#%02x%02x%02x", c.R, c.G, c.B) }
