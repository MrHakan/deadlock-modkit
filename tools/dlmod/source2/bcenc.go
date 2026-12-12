package source2

import (
	"encoding/binary"
	"math"
)

// Block encoders for the formats hero skins come in, so a repainted texture keeps its format:
// BC4 (one channel: roughness, ambient occlusion, masks), BC5 (two channels: normal maps) and
// BC7 (colour). BC1 and BC3 are in texture.go.

// encodeBlocksWith compresses an image into 4x4 blocks with one block encoder; edges repeat the
// last pixel.
func encodeBlocksWith(pix []byte, w, h int, encode func(*[16][4]uint8) []byte) []byte {
	bw, bh := (w+3)/4, (h+3)/4
	var out []byte
	var block [16][4]uint8
	for by := 0; by < bh; by++ {
		for bx := 0; bx < bw; bx++ {
			for i := 0; i < 16; i++ {
				x, y := min(w-1, bx*4+i%4), min(h-1, by*4+i/4)
				copy(block[i][:], pix[(y*w+x)*4:(y*w+x)*4+4])
			}
			out = append(out, encode(&block)...)
		}
	}
	return out
}

// encodeBC4 writes a BC4 block of one channel (0 red to 3 alpha): two endpoints and a 3-bit
// choice among eight steps per pixel. BC3's alpha block is the same.
func encodeBC4(block *[16][4]uint8, ch int) []byte {
	lo, hi := uint8(255), uint8(0)
	for _, p := range block {
		lo, hi = min(lo, p[ch]), max(hi, p[ch])
	}
	out := make([]byte, 8)
	out[0], out[1] = hi, lo
	if hi == lo {
		return out
	}
	var palette [8]float64
	palette[0], palette[1] = float64(hi), float64(lo)
	for i := 1; i < 7; i++ {
		palette[i+1] = (float64(7-i)*float64(hi) + float64(i)*float64(lo)) / 7
	}
	var bits uint64
	for i, p := range block {
		best, bestDist := 0, math.Inf(1)
		for c, q := range palette {
			if d := math.Abs(float64(p[ch]) - q); d < bestDist {
				best, bestDist = c, d
			}
		}
		bits |= uint64(best) << (3 * i)
	}
	for k := 0; k < 6; k++ {
		out[2+k] = byte(bits >> (8 * k))
	}
	return out
}

// encodeBC5 writes a BC5 block: the red and the green channel, each as a BC4 block.
func encodeBC5(block *[16][4]uint8) []byte {
	return append(encodeBC4(block, 0), encodeBC4(block, 1)...)
}

// encodeBC7 writes a BC7 block in mode 6: one pair of RGBA endpoints of 7 bits a channel plus a
// low bit each, and a 4-bit choice among 16 steps between them per pixel; or in mode 5 when that
// is closer. The endpoints start on the pixels' main direction and are refined once by least
// squares.
func encodeBC7(block *[16][4]uint8) []byte {
	var px [16][4]float64
	var mean [4]float64
	for i, p := range block {
		for k := 0; k < 4; k++ {
			px[i][k] = float64(p[k])
			mean[k] += px[i][k] / 16
		}
	}
	var cov [4][4]float64
	for _, p := range px {
		for i := 0; i < 4; i++ {
			for j := 0; j < 4; j++ {
				cov[i][j] += (p[i] - mean[i]) * (p[j] - mean[j])
			}
		}
	}
	axis := [4]float64{0.5, 0.5, 0.5, 0.5}
	for iter := 0; iter < 8; iter++ {
		var next [4]float64
		for i := 0; i < 4; i++ {
			for j := 0; j < 4; j++ {
				next[i] += cov[i][j] * axis[j]
			}
		}
		l := math.Sqrt(next[0]*next[0] + next[1]*next[1] + next[2]*next[2] + next[3]*next[3])
		if l < 1e-9 {
			break
		}
		for k := range axis {
			axis[k] = next[k] / l
		}
	}
	lo, hi := math.Inf(1), math.Inf(-1)
	for _, p := range px {
		t := 0.0
		for k := 0; k < 4; k++ {
			t += (p[k] - mean[k]) * axis[k]
		}
		lo, hi = math.Min(lo, t), math.Max(hi, t)
	}
	var e0, e1 [4]float64
	for k := 0; k < 4; k++ {
		e0[k], e1[k] = mean[k]+axis[k]*lo, mean[k]+axis[k]*hi
	}
	best := bc7Fit(&px, e0, e1)
	if refined, ok := bc7Refine(&px, best); ok {
		if next := bc7Fit(&px, refined[0], refined[1]); next.err < best.err {
			best = next
		}
	}
	// Alpha that changes apart from the colour (a mask) fits mode 5 better: colour and alpha
	// each with their own endpoints and steps.
	if cov[3][3] > 0 {
		colour := bc7FitLine(&px, []int{0, 1, 2}, 7)
		alpha := bc7FitLine(&px, []int{3}, 8)
		if colour.err+alpha.err < best.err {
			return bc7PackMode5(colour, alpha)
		}
	}
	return best.pack()
}

// bc7Line is a line between two endpoints over some channels, as mode 5 stores colour and
// alpha: endpoints quantised to bits, and a 2-bit step per pixel.
type bc7Line struct {
	ends  [2][4]int // quantised
	index [16]int
	err   float64
}

// bc7FitLine fits the pixels' channels with a line along their main direction, quantised to
// bits a channel, refined once by least squares.
func bc7FitLine(px *[16][4]float64, chans []int, bits int) bc7Line {
	var mean [4]float64
	for _, p := range px {
		for _, k := range chans {
			mean[k] += p[k] / 16
		}
	}
	var cov [4][4]float64
	for _, p := range px {
		for _, i := range chans {
			for _, j := range chans {
				cov[i][j] += (p[i] - mean[i]) * (p[j] - mean[j])
			}
		}
	}
	var axis [4]float64
	for _, k := range chans {
		axis[k] = 1
	}
	for iter := 0; iter < 8; iter++ {
		var next [4]float64
		l := 0.0
		for _, i := range chans {
			for _, j := range chans {
				next[i] += cov[i][j] * axis[j]
			}
			l += next[i] * next[i]
		}
		if l < 1e-9 {
			break
		}
		for _, k := range chans {
			axis[k] = next[k] / math.Sqrt(l)
		}
	}
	lo, hi := math.Inf(1), math.Inf(-1)
	for _, p := range px {
		t := 0.0
		for _, k := range chans {
			t += (p[k] - mean[k]) * axis[k]
		}
		lo, hi = math.Min(lo, t), math.Max(hi, t)
	}
	var e0, e1 [4]float64
	for _, k := range chans {
		e0[k], e1[k] = mean[k]+axis[k]*lo, mean[k]+axis[k]*hi
	}
	quantize := func(e [4]float64) (q [4]int) {
		top := float64(int(1)<<bits - 1)
		for _, k := range chans {
			q[k] = int(math.Max(0, math.Min(top, math.Round(e[k]*top/255))))
		}
		return q
	}
	fit := func(e0, e1 [4]float64) bc7Line {
		l := bc7Line{ends: [2][4]int{quantize(e0), quantize(e1)}}
		var c0, c1, d [4]float64
		dd := 0.0
		for _, k := range chans {
			c0[k], c1[k] = float64(bc7Unquantize(l.ends[0][k], bits)), float64(bc7Unquantize(l.ends[1][k], bits))
			d[k] = c1[k] - c0[k]
			dd += d[k] * d[k]
		}
		for i, p := range px {
			idx := 0
			if dd > 0 {
				t := 0.0
				for _, k := range chans {
					t += (p[k] - c0[k]) * d[k]
				}
				w := t / dd * 64
				for j := 1; j < 4; j++ {
					if math.Abs(float64(bc7Weight2[j])-w) < math.Abs(float64(bc7Weight2[idx])-w) {
						idx = j
					}
				}
			}
			l.index[i] = idx
			for _, k := range chans {
				l.err += sq64(float64(bc7Interpolate(int(c0[k]), int(c1[k]), idx, 2)) - p[k])
			}
		}
		return l
	}
	best := fit(e0, e1)
	var a, m, c float64
	var d0, d1 [4]float64
	for i, p := range px {
		w := float64(bc7Weight2[best.index[i]]) / 64
		a += (1 - w) * (1 - w)
		m += (1 - w) * w
		c += w * w
		for _, k := range chans {
			d0[k] += (1 - w) * p[k]
			d1[k] += w * p[k]
		}
	}
	if det := a*c - m*m; math.Abs(det) > 1e-9 {
		var r0, r1 [4]float64
		for _, k := range chans {
			r0[k] = math.Max(0, math.Min(255, (c*d0[k]-m*d1[k])/det))
			r1[k] = math.Max(0, math.Min(255, (a*d1[k]-m*d0[k])/det))
		}
		if next := fit(r0, r1); next.err < best.err {
			best = next
		}
	}
	return best
}

// bc7PackMode5 writes a mode 5 block: colour endpoints of 7 bits, alpha endpoints of 8, and a
// 2-bit step for each. The first pixel's steps have no top bit, so a line whose first step needs
// one is turned around.
func bc7PackMode5(colour, alpha bc7Line) []byte {
	for _, l := range []*bc7Line{&colour, &alpha} {
		if l.index[0] >= 2 {
			l.ends[0], l.ends[1] = l.ends[1], l.ends[0]
			for i := range l.index {
				l.index[i] = 3 - l.index[i]
			}
		}
	}
	var w bitWriter
	w.write(1<<5, 6) // mode 5
	w.write(0, 2)    // no rotation
	for k := 0; k < 3; k++ {
		w.write(colour.ends[0][k], 7)
		w.write(colour.ends[1][k], 7)
	}
	w.write(alpha.ends[0][3], 8)
	w.write(alpha.ends[1][3], 8)
	for _, l := range []bc7Line{colour, alpha} {
		w.write(l.index[0], 1)
		for i := 1; i < 16; i++ {
			w.write(l.index[i], 2)
		}
	}
	return w.bytes()
}

// bc7Mode6 is a quantised mode 6 block: endpoints of 7 bits a channel, their low bits, and the
// pixels' choices.
type bc7Mode6 struct {
	ends  [2][4]int // 7-bit values
	pbits [2]int
	index [16]int
	err   float64
}

// bc7Quantize picks a 7-bit endpoint and its low bit closest to an 8-bit colour.
func bc7Quantize(e [4]float64) (q [4]int, pbit int) {
	bestErr := math.Inf(1)
	for p := 0; p < 2; p++ {
		var c [4]int
		errSum := 0.0
		for k := 0; k < 4; k++ {
			c[k] = int(math.Max(0, math.Min(127, math.Round((e[k]-float64(p))/2))))
			errSum += sq64(float64(c[k]<<1|p) - e[k])
		}
		if errSum < bestErr {
			bestErr, q, pbit = errSum, c, p
		}
	}
	return q, pbit
}

// bc7Fit quantises two endpoints and chooses each pixel's step by its place between them.
func bc7Fit(px *[16][4]float64, e0, e1 [4]float64) bc7Mode6 {
	var b bc7Mode6
	b.ends[0], b.pbits[0] = bc7Quantize(e0)
	b.ends[1], b.pbits[1] = bc7Quantize(e1)
	var c0, c1 [4]int
	for k := 0; k < 4; k++ {
		c0[k], c1[k] = b.ends[0][k]<<1|b.pbits[0], b.ends[1][k]<<1|b.pbits[1]
	}
	var d [4]float64
	dd := 0.0
	for k := 0; k < 4; k++ {
		d[k] = float64(c1[k] - c0[k])
		dd += d[k] * d[k]
	}
	for i, p := range px {
		idx := 0
		if dd > 0 {
			t := 0.0
			for k := 0; k < 4; k++ {
				t += (p[k] - float64(c0[k])) * d[k]
			}
			w := t / dd * 64
			for j := 1; j < 16; j++ {
				if math.Abs(float64(bc7Weight4[j])-w) < math.Abs(float64(bc7Weight4[idx])-w) {
					idx = j
				}
			}
		}
		b.index[i] = idx
		for k := 0; k < 4; k++ {
			b.err += sq64(float64(bc7Interpolate(c0[k], c1[k], idx, 4)) - p[k])
		}
	}
	return b
}

// bc7Refine solves for the two endpoints that best fit the pixels with their chosen steps.
func bc7Refine(px *[16][4]float64, b bc7Mode6) ([2][4]float64, bool) {
	var a, m, c float64
	var d0, d1 [4]float64
	for i, p := range px {
		w := float64(bc7Weight4[b.index[i]]) / 64
		a += (1 - w) * (1 - w)
		m += (1 - w) * w
		c += w * w
		for k := 0; k < 4; k++ {
			d0[k] += (1 - w) * p[k]
			d1[k] += w * p[k]
		}
	}
	det := a*c - m*m
	if math.Abs(det) < 1e-9 {
		return [2][4]float64{}, false
	}
	var out [2][4]float64
	for k := 0; k < 4; k++ {
		out[0][k] = math.Max(0, math.Min(255, (c*d0[k]-m*d1[k])/det))
		out[1][k] = math.Max(0, math.Min(255, (a*d1[k]-m*d0[k])/det))
	}
	return out, true
}

// pack writes the block's bits. The first pixel's choice has no top bit, so when it would need
// one, the endpoints swap and every choice turns around.
func (b bc7Mode6) pack() []byte {
	if b.index[0] >= 8 {
		b.ends[0], b.ends[1] = b.ends[1], b.ends[0]
		b.pbits[0], b.pbits[1] = b.pbits[1], b.pbits[0]
		for i := range b.index {
			b.index[i] = 15 - b.index[i]
		}
	}
	var w bitWriter
	w.write(1<<6, 7) // mode 6
	for k := 0; k < 4; k++ {
		w.write(b.ends[0][k], 7)
		w.write(b.ends[1][k], 7)
	}
	w.write(b.pbits[0], 1)
	w.write(b.pbits[1], 1)
	w.write(b.index[0], 3)
	for i := 1; i < 16; i++ {
		w.write(b.index[i], 4)
	}
	return w.bytes()
}

// bitWriter writes a 128-bit block from its lowest bit up, as bitReader reads it.
type bitWriter struct {
	lo, hi uint64
	pos    uint
}

func (w *bitWriter) write(val int, n uint) {
	v := uint64(val) & ((1 << n) - 1)
	if w.pos+n <= 64 {
		w.lo |= v << w.pos
	} else if w.pos >= 64 {
		w.hi |= v << (w.pos - 64)
	} else {
		loBits := 64 - w.pos
		w.lo |= v << w.pos
		w.hi |= v >> loBits
	}
	w.pos += n
}

func (w *bitWriter) bytes() []byte {
	out := make([]byte, 16)
	binary.LittleEndian.PutUint64(out[0:8], w.lo)
	binary.LittleEndian.PutUint64(out[8:16], w.hi)
	return out
}
