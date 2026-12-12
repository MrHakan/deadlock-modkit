package source2

import (
	"encoding/binary"
	"image"
	"image/color"
	"math"
	"testing"
)

// gradientBlock is a 4x4 block of colours along one line, and alpha changing on its own, as
// a mask in a colour texture does.
func gradientBlock() [16][4]uint8 {
	var b [16][4]uint8
	for i := range b {
		x, y := i%4, i/4
		t := x + 4*y
		b[i] = [4]uint8{uint8(40 + 12*t), uint8(200 - 8*t), uint8(90 + 4*t), uint8(255 - 60*y)}
	}
	return b
}

func maxBlockError(t *testing.T, want *[16][4]uint8, got *[16]color.NRGBA, channels int) int {
	t.Helper()
	worst := 0
	for i := range want {
		c := [4]uint8{got[i].R, got[i].G, got[i].B, got[i].A}
		for k := 0; k < channels; k++ {
			worst = max(worst, int(math.Abs(float64(c[k])-float64(want[i][k]))))
		}
	}
	return worst
}

// BC7 blocks dlmod writes decode back close to the pixels, alpha too; a solid block comes back
// within the last bit.
func TestEncodeBC7(t *testing.T) {
	block := gradientBlock()
	enc := encodeBC7(&block)
	if len(enc) != 16 || enc[0]&0x7f != 1<<6 && enc[0]&0x3f != 1<<5 {
		t.Fatalf("not a mode 5 or 6 block: % x", enc)
	}
	var out [16]color.NRGBA
	decodeBC7Block(enc, &out)
	if worst := maxBlockError(t, &block, &out, 4); worst > 20 {
		t.Fatalf("gradient: worst channel error %d", worst)
	}
	var solid [16][4]uint8
	for i := range solid {
		solid[i] = [4]uint8{36, 103, 255, 0}
	}
	decodeBC7Block(encodeBC7(&solid), &out)
	if worst := maxBlockError(t, &solid, &out, 4); worst > 1 {
		t.Fatalf("solid: worst channel error %d (%v)", worst, out[0])
	}
}

// On a smooth picture with a mask in alpha, dlmod's BC7 is at least as close as its DXT5, which
// repainted BC7 textures were written as before.
func TestBC7AtLeastAsCloseAsDXT5(t *testing.T) {
	const n = 64
	pix := make([]byte, n*n*4)
	for y := 0; y < n; y++ {
		for x := 0; x < n; x++ {
			i := (y*n + x) * 4
			pix[i] = uint8(128 + 120*math.Sin(float64(x)/9))
			pix[i+1] = uint8(128 + 120*math.Sin(float64(x+y)/13))
			pix[i+2] = uint8(128 + 120*math.Cos(float64(y)/7))
			pix[i+3] = 255
			if (x/5+y/7)%3 == 0 {
				pix[i+3] = 0
			}
		}
	}
	squared := func(format int, data []byte) float64 {
		img := image.NewNRGBA(image.Rect(0, 0, n, n))
		decodeBlocks(data, img, format)
		sum := 0.0
		for i := range pix {
			sum += sq64(float64(img.Pix[i]) - float64(pix[i]))
		}
		return sum
	}
	bc7 := squared(textureBC7, encodeBlocksWith(pix, n, n, encodeBC7))
	dxt5 := squared(textureDXT5, encodeBlocks(pix, n, n, textureDXT5, 16))
	if bc7 > dxt5 {
		t.Fatalf("BC7 squared error %.0f, DXT5 %.0f", bc7, dxt5)
	}
	t.Logf("squared error: BC7 %.0f, DXT5 %.0f", bc7, dxt5)
}

// BC4 keeps one channel and BC5 two, each with eight steps between its ends.
func TestEncodeBC4AndBC5(t *testing.T) {
	block := gradientBlock()
	var out [16]color.NRGBA
	decodeBC5Block(encodeBC5(&block), &out)
	if worst := maxBlockError(t, &block, &out, 2); worst > 14 { // eight steps over 180
		t.Fatalf("BC5: worst error %d", worst)
	}
	enc := encodeBC4(&block, 2)
	decodeBC4Block(enc, &out)
	for i := range block {
		if d := math.Abs(float64(out[i].R) - float64(block[i][2])); d > 5 {
			t.Fatalf("BC4 pixel %d = %d, want ~%d", i, out[i].R, block[i][2])
		}
	}
}

// lz4Repeat is an LZ4 block of data made of one 16-byte piece repeated, at least four times:
// the first piece as literals, a match copying it up to the last piece, and the last piece as
// literals, as LZ4 blocks must end.
func lz4Repeat(data []byte) []byte {
	length := func(out []byte, n int) []byte {
		for ; n >= 255; n -= 255 {
			out = append(out, 255)
		}
		return append(out, byte(n))
	}
	match := len(data) - 32
	out := []byte{0xF0 | 0x0F}
	out = length(out, 16-15)
	out = append(out, data[:16]...)
	out = append(out, 16, 0) // offset
	out = length(out, match-4-15)
	out = append(out, 0xF0)
	out = length(out, 16-15)
	return append(out, data[len(data)-16:]...)
}

// compressedVTex is a 32x32 BC7 texture of one colour with four mip levels; the largest is stored
// with method (1 LZ4, 2 Zstandard) and the others as they are, as the game's hero skins are.
func compressedVTex(t *testing.T, method int, c [4]uint8) []byte {
	t.Helper()
	var solid [16][4]uint8
	for i := range solid {
		solid[i] = c
	}
	block := encodeBC7(&solid)
	sizes := []int{1024, 256, 64, 16}
	full := func(n int) []byte {
		var out []byte
		for len(out) < n {
			out = append(out, block...)
		}
		return out
	}
	var top []byte
	switch method {
	case 1:
		top = lz4Repeat(full(1024))
	case 2:
		// A Zstandard frame of one RLE block can only repeat one byte, so this level is 1024
		// bytes of 0x40: mode 6 blocks, whatever their colour.
		top = []byte{0x28, 0xb5, 0x2f, 0xfd, 0x60, 0x00, 0x03} // magic, single segment, size 256+768
		top = append(top, 0x03, 0x20, 0x00, 0x40)              // last RLE block of 1024 bytes of 0x40
	}
	stored := []int{len(top), 256, 64, 16}
	streaming := append(append(append(full(16), full(64)...), full(256)...), top...)
	var extra []byte
	extra = binary.LittleEndian.AppendUint32(extra, extraCompressedMips)
	extra = binary.LittleEndian.AppendUint32(extra, 8) // data right after the entry
	extra = binary.LittleEndian.AppendUint32(extra, uint32(12+4*len(sizes)))
	extra = binary.LittleEndian.AppendUint32(extra, uint32(method))
	extra = binary.LittleEndian.AppendUint32(extra, 8) // the sizes right after the count
	extra = binary.LittleEndian.AppendUint32(extra, uint32(len(sizes)))
	for _, s := range stored {
		extra = binary.LittleEndian.AppendUint32(extra, uint32(s))
	}
	return makeRawVTex(32, 32, textureBC7, 4, 0, extra, 1, streaming)
}

// A hero skin texture with its largest mip LZ4-compressed decodes; repainted, it keeps its BC7
// format and mip levels, stores them as they are and says so in the header, and decodes again.
func TestCompressedMipsDecodeAndRepaint(t *testing.T) {
	original := compressedVTex(t, 1, [4]uint8{200, 40, 30, 128})
	img, info, err := DecodeTexture(original)
	if err != nil {
		t.Fatal(err)
	}
	if info.Width != 32 || info.Mips != 4 || info.Format != textureBC7 {
		t.Fatalf("info %+v", info)
	}
	if c := img.At(17, 9).(color.NRGBA); math.Abs(float64(c.R)-200) > 2 || math.Abs(float64(c.A)-128) > 2 {
		t.Fatalf("decoded pixel %v, want ~(200,40,30,128)", c)
	}

	paint := image.NewNRGBA(image.Rect(0, 0, 32, 32))
	for i := 0; i < 32*32; i++ {
		paint.SetNRGBA(i%32, i/32, color.NRGBA{20, 220, 90, 128})
	}
	repainted, err := RepaintTexture(original, paint)
	if err != nil {
		t.Fatal(err)
	}
	r, _ := DecodeResource(repainted)
	if want := 1024 + 256 + 64 + 16; len(r.Streaming) != want {
		t.Fatalf("streaming %d bytes, want %d", len(r.Streaming), want)
	}
	mc, err := compressedMips(r.Block("DATA"), 4)
	if err != nil || mc == nil || mc.method != 1 {
		t.Fatalf("mip sizes %+v %v", mc, err)
	}
	for j, want := range []int{1024, 256, 64, 16} {
		if mc.sizes[j] != want {
			t.Fatalf("stored size of mip %d = %d, want %d", j, mc.sizes[j], want)
		}
	}
	img, info, err = DecodeTexture(repainted)
	if err != nil {
		t.Fatal(err)
	}
	if info.Format != textureBC7 {
		t.Fatalf("format %d, want BC7", info.Format)
	}
	if c := img.At(5, 30).(color.NRGBA); math.Abs(float64(c.G)-220) > 2 || math.Abs(float64(c.A)-128) > 2 {
		t.Fatalf("repainted pixel %v, want ~(20,220,90,128)", c)
	}
}

// A two-channel normal map stays BC5 and a one-channel mask BC4 when repainted.
func TestRepaintKeepsBC4AndBC5(t *testing.T) {
	for _, format := range []int{textureATI2N, textureATI1N} {
		original := makeRawVTex(8, 8, format, 2, 0, nil, 0, make([]byte, (4+1)*blockBytes(format)))
		paint := image.NewNRGBA(image.Rect(0, 0, 8, 8))
		for i := 0; i < 64; i++ {
			paint.SetNRGBA(i%8, i/8, color.NRGBA{180, 60, 120, 255})
		}
		repainted, err := RepaintTexture(original, paint)
		if err != nil {
			t.Fatal(err)
		}
		img, info, err := DecodeTexture(repainted)
		if err != nil {
			t.Fatal(err)
		}
		if info.Format != format {
			t.Fatalf("format %d became %d", format, info.Format)
		}
		c := img.At(3, 3).(color.NRGBA)
		if format == textureATI2N && (c.R != 180 || c.G != 60) {
			t.Fatalf("BC5 pixel %v, want (180,60)", c)
		}
		if format == textureATI1N && c.R != 120 { // the average of 180, 60 and 120
			t.Fatalf("BC4 pixel %v, want 120", c)
		}
	}
}

// The largest mip level can be Zstandard-compressed too.
func TestZstdCompressedMip(t *testing.T) {
	img, _, err := DecodeTexture(compressedVTex(t, 2, [4]uint8{1, 2, 3, 4}))
	if err != nil {
		t.Fatal(err)
	}
	raw := make([]byte, 1024)
	for i := range raw {
		raw[i] = 0x40
	}
	want := image.NewNRGBA(image.Rect(0, 0, 32, 32))
	decodeBlocks(raw, want, textureBC7)
	if got := img.(*image.NRGBA); string(got.Pix) != string(want.Pix) {
		t.Fatal("the Zstandard level decoded to other pixels")
	}
}
