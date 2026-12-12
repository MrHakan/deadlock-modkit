package source2

import (
	"encoding/binary"
	"errors"
	"fmt"
)

// Compiled textures can store each mip level compressed on its own. The texture header then has
// extra data of type 4 (COMPRESSED_MIP_SIZE): the method (0 none, 1 LZ4, 2 Zstandard), and the
// stored size of every level, the largest level first. The levels are stored smallest first, as
// uncompressed ones are, and a level whose stored size is not smaller than its pixels is stored
// as it is. ValveResourceFormat reads them the same way. Hero skins use them; interface images
// do not.

const extraCompressedMips = 4

// extraEntry is one entry of a texture header's extra data table: its type, and where its data
// starts and how long it is.
type extraEntry struct {
	kind, data, size int
}

// extraEntries lists a texture header's extra data. The table's offset (at 32) counts from
// itself; each entry is three uint32s (type, offset, size), the offset counting from the entry's
// own offset field.
func extraEntries(h []byte) []extraEntry {
	if len(h) < 40 {
		return nil
	}
	count := int(binary.LittleEndian.Uint32(h[36:]))
	table := 32 + int(binary.LittleEndian.Uint32(h[32:]))
	var out []extraEntry
	for i := 0; i < count; i++ {
		e := table + 12*i
		if e < 40 || e+12 > len(h) {
			break
		}
		out = append(out, extraEntry{
			kind: int(binary.LittleEndian.Uint32(h[e:])),
			data: e + 4 + int(binary.LittleEndian.Uint32(h[e+4:])),
			size: int(binary.LittleEndian.Uint32(h[e+8:])),
		})
	}
	return out
}

// mipCompression says how a texture stores its mip levels.
type mipCompression struct {
	method int // 0 none, 1 LZ4, 2 Zstandard
	listAt int // where the stored sizes are in the header
	sizes  []int
}

// compressedMips reads the COMPRESSED_MIP_SIZE extra data of a texture header, or returns nil
// when the levels are stored as they are.
func compressedMips(h []byte, mips int) (*mipCompression, error) {
	for _, e := range extraEntries(h) {
		if e.kind != extraCompressedMips {
			continue
		}
		if e.data < 0 || e.data+12 > len(h) {
			return nil, errors.New("the texture's mip sizes are cut short")
		}
		method := int(binary.LittleEndian.Uint32(h[e.data:]))
		listAt := e.data + 4 + int(binary.LittleEndian.Uint32(h[e.data+4:]))
		count := int(binary.LittleEndian.Uint32(h[e.data+8:]))
		if method > 2 {
			return nil, fmt.Errorf("the texture's mips are compressed with method %d, which dlmod does not know", method)
		}
		if count != mips || listAt < 0 || listAt+4*count > len(h) {
			return nil, errors.New("the texture's mip sizes do not match its mip levels")
		}
		mc := &mipCompression{method: method, listAt: listAt}
		for i := 0; i < count; i++ {
			mc.sizes = append(mc.sizes, max(0, int(int32(binary.LittleEndian.Uint32(h[listAt+4*i:])))))
		}
		return mc, nil
	}
	return nil, nil
}

// largestMip returns the pixels of a texture's largest mip level, decompressed when the texture
// stores its levels compressed.
func largestMip(r *Resource, info TextureInfo) ([]byte, error) {
	size, err := mipBytes(info.Format, info.Width, info.Height)
	if err != nil {
		return nil, err
	}
	pixels := r.Streaming
	mc, err := compressedMips(r.Block("DATA"), info.Mips)
	if err != nil {
		return nil, err
	}
	if mc == nil {
		if len(pixels) < size {
			return nil, errors.New("the texture's pixels are missing; it may be compressed in a way dlmod does not read")
		}
		return pixels[len(pixels)-size:], nil // the smallest mip comes first, the largest last
	}
	levels := mipSizes(info.Width, info.Height, info.Mips)
	offset := 0
	for j := info.Mips - 1; j >= 1; j-- {
		full, _ := mipBytes(info.Format, levels[j][0], levels[j][1])
		offset += min(full, mc.sizes[j])
	}
	stored := min(size, mc.sizes[0])
	if offset+stored > len(pixels) {
		return nil, errors.New("the texture's pixels are cut short")
	}
	data := pixels[offset : offset+stored]
	switch {
	case stored >= size || mc.method == 0:
		if stored < size {
			return nil, errors.New("the texture's pixels are cut short")
		}
		return data, nil
	case mc.method == 1:
		return decodeLZ4Block(data, size)
	}
	out, err := DecodeZstd(data, size)
	if err == nil && len(out) != size {
		err = fmt.Errorf("zstd: decoded %d bytes, expected %d", len(out), size)
	}
	return out, err
}

// storeMipsRaw rewrites the stored mip sizes of a header with compressed mips to the full size
// of each level, in a new format, for a texture written back uncompressed: a level stored at its
// full size is read as it is, so the header keeps its layout and the game reads plain pixels.
func storeMipsRaw(h []byte, format, width, height, mips int) error {
	mc, err := compressedMips(h, mips)
	if err != nil || mc == nil {
		return err
	}
	for j, level := range mipSizes(width, height, mips) {
		full, err := mipBytes(format, level[0], level[1])
		if err != nil {
			return err
		}
		binary.LittleEndian.PutUint32(h[mc.listAt+4*j:], uint32(full))
	}
	return nil
}
