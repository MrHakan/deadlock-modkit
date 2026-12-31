package main

import (
	"bytes"
	"debug/pe"
	"encoding/binary"
	"image/png"
	"os"
	"reflect"
	"strings"
	"testing"
)

// leaves reads the resource tree back from the object file, as "type/id" and the data.
func leaves(t *testing.T, object []byte) map[[2]uint32][]byte {
	t.Helper()
	file, err := pe.NewFile(bytes.NewReader(object))
	if err != nil {
		t.Fatal(err)
	}
	section := file.Section(".rsrc")
	data, err := section.Data()
	if err != nil {
		t.Fatal(err)
	}
	u32 := func(at uint32) uint32 { return binary.LittleEndian.Uint32(data[at:]) }
	entries := func(at uint32) (out [][2]uint32) {
		for i := uint32(0); i < uint32(binary.LittleEndian.Uint16(data[at+14:])); i++ {
			out = append(out, [2]uint32{u32(at + 16 + 8*i), u32(at+20+8*i) &^ 0x80000000})
		}
		return out
	}
	found := map[[2]uint32][]byte{}
	for _, kind := range entries(0) {
		for _, id := range entries(kind[1]) {
			for _, lang := range entries(id[1]) {
				start, size := u32(lang[1]), u32(lang[1]+4)
				found[[2]uint32{kind[0], id[0]}] = data[start : start+size]
			}
		}
	}
	if len(section.Relocs) != len(found) {
		t.Errorf("%d relocations for %d resources", len(section.Relocs), len(found))
	}
	return found
}

func TestResources(t *testing.T) {
	found := leaves(t, resourceObject("v1.20.3-test"))
	for i, size := range iconSizes {
		picture := found[[2]uint32{typeIcon, uint32(i + 1)}]
		if size > 64 {
			if !bytes.HasPrefix(picture, []byte("\x89PNG")) {
				t.Errorf("icon of %d is not a PNG", size)
			}
		} else if len(picture) < 40 || binary.LittleEndian.Uint32(picture[4:]) != uint32(size) {
			t.Errorf("icon of %d is wrong", size)
		}
	}
	if group := found[[2]uint32{typeIconGroup, 1}]; len(group) != 6+14*len(iconSizes) {
		t.Errorf("icon group of %d bytes", len(group))
	}
	info := found[[2]uint32{typeVersion, 1}]
	if int(binary.LittleEndian.Uint16(info)) != len(info) {
		t.Error("the version details give a wrong length")
	}
	for _, text := range []string{appName, "v1.20.3-test"} {
		if !bytes.Contains(info, wide(text)) {
			t.Errorf("the version details lack %q", text)
		}
	}
	if !bytes.Contains(info, pack(uint32(1<<16|20), uint32(3<<16))) {
		t.Error("the version number is wrong")
	}
}

// The files in the repository must be what this program writes, under the name dlmod uses.
func TestFilesAreCurrent(t *testing.T) {
	object, err := os.ReadFile("../rsrc_windows_amd64.syso")
	if err != nil {
		t.Fatal(err)
	}
	want, got := leaves(t, resourceObject("dev")), leaves(t, object)
	for id, data := range want {
		same := bytes.Equal(data, got[id])
		// Go versions compress PNGs differently, so their pixels count, not their bytes or length.
		if one, err := png.Decode(bytes.NewReader(data)); err == nil {
			other, err := png.Decode(bytes.NewReader(got[id]))
			same = err == nil && reflect.DeepEqual(one, other)
		} else if id[0] == typeIconGroup {
			same = len(data) == len(got[id])
		}
		if !same || len(got) != len(want) {
			t.Fatal("rsrc_windows_amd64.syso is old; run in tools/dlmod: go run ./winres")
		}
	}
	if svg, err := os.ReadFile("../trainer/icon.svg"); err != nil || strings.ReplaceAll(string(svg), "\r\n", "\n") != iconSVG() {
		t.Errorf("trainer/icon.svg is old (%v); run in tools/dlmod: go run ./winres", err)
	}
	if source, err := os.ReadFile("../selfupdate.go"); err != nil || !strings.Contains(string(source), `const appName = "`+appName+`"`) {
		t.Error("dlmod's appName differs")
	}
}
