// winres writes what Windows shows for dlmod's .exe: the icon and the version details of the
// file's properties. The Go linker takes them from rsrc_windows_amd64.syso, next to dlmod's source.
// It also writes the same icon as trainer/icon.svg, for the browser pages and the README.
//
// Run it in tools/dlmod after changing the icon or the name, and with the version before building a
// release:
//
//	go run ./winres [-version v1.2.3]
package main

import (
	"bytes"
	"encoding/binary"
	"flag"
	"fmt"
	"os"
	"regexp"
	"strconv"
	"unicode/utf16"
)

// appName must be the appName of dlmod itself; dlmod's tests compare them.
const appName = "Deadlock Modkit"

func main() {
	version := flag.String("version", "dev", "the version to write into the file's details")
	out := flag.String("o", "rsrc_windows_amd64.syso", "the resource file for the Go linker")
	svg := flag.String("svg", "trainer/icon.svg", "the icon as a picture; empty writes none")
	flag.Parse()
	err := os.WriteFile(*out, resourceObject(*version), 0o644)
	if err == nil && *svg != "" {
		err = os.WriteFile(*svg, []byte(iconSVG()), 0o644)
	}
	if err != nil {
		fmt.Fprintln(os.Stderr, "winres:", err)
		os.Exit(1)
	}
}

// Resource types and the one language used, US English.
const (
	typeIcon, typeIconGroup, typeVersion = 3, 14, 16
	language                             = 0x0409
)

type resource struct {
	kind, id uint32
	data     []byte
}

// resourceObject is a COFF object file with one section, .rsrc: a tree of type, id and language
// whose leaves point at the data. The pointers are filled in by the linker (relocations), since
// they count from where the program is loaded.
func resourceObject(version string) []byte {
	var resources []resource
	group := pack(uint16(0), uint16(1), uint16(len(iconSizes)))
	for i, size := range iconSizes {
		picture := iconImage(size)
		resources = append(resources, resource{typeIcon, uint32(i + 1), picture})
		// 256 does not fit in the byte and is written as 0.
		group = append(group, pack(uint8(size), uint8(size), uint8(0), uint8(0), uint16(1), uint16(32),
			uint32(len(picture)), uint16(i+1))...)
	}
	resources = append(resources, resource{typeIconGroup, 1, group}, resource{typeVersion, 1, versionInfo(version)})
	section, relocations := resourceSection(resources)

	const headerSize, sectionSize = 20, 40
	relocationsAt := headerSize + sectionSize + len(section)
	symbolsAt := relocationsAt + 10*len(relocations)
	var file bytes.Buffer
	file.Write(pack(uint16(0x8664), uint16(1), uint32(0), uint32(symbolsAt), uint32(1), uint16(0), uint16(0)))
	file.Write(pack([8]byte{'.', 'r', 's', 'r', 'c'}, uint32(0), uint32(0), uint32(len(section)),
		uint32(headerSize+sectionSize), uint32(relocationsAt), uint32(0), uint16(len(relocations)), uint16(0),
		uint32(0x40000040))) // initialized, readable data
	file.Write(section)
	for _, at := range relocations {
		file.Write(pack(uint32(at), uint32(0), uint16(3))) // IMAGE_REL_AMD64_ADDR32NB of symbol 0
	}
	file.Write(pack([8]byte{'.', 'r', 's', 'r', 'c'}, uint32(0), uint16(1), uint16(0), uint8(3), uint8(0)))
	file.Write(pack(uint32(4))) // an empty string table
	return file.Bytes()
}

// resourceSection lays the tree out level by level, then the leaves, then the data. resources must
// be in order of type and id. relocations are the places that hold an address.
func resourceSection(resources []resource) (section []byte, relocations []int) {
	const directory, entry, leaf, subdirectory = 16, 8, 16, 0x80000000
	kinds := []uint32{}
	byKind := map[uint32][]resource{}
	for _, r := range resources {
		if byKind[r.kind] == nil {
			kinds = append(kinds, r.kind)
		}
		byKind[r.kind] = append(byKind[r.kind], r)
	}
	idsAt := directory + entry*len(kinds)
	languagesAt := idsAt + directory*len(kinds) + entry*len(resources)
	leavesAt := languagesAt + (directory+entry)*len(resources)
	dataAt := align(leavesAt+leaf*len(resources), 16)

	head := func(entries int) []byte {
		return pack(uint32(0), uint32(0), uint16(0), uint16(0), uint16(0), uint16(entries))
	}
	var kindLevel, idLevel, languageLevel, leaves, data []byte
	kindLevel = head(len(kinds))
	n := 0
	for _, kind := range kinds {
		kindLevel = append(kindLevel, pack(kind, uint32(subdirectory|(idsAt+len(idLevel))))...)
		idLevel = append(idLevel, head(len(byKind[kind]))...)
		for _, r := range byKind[kind] {
			idLevel = append(idLevel, pack(r.id, uint32(subdirectory|(languagesAt+len(languageLevel))))...)
			languageLevel = append(append(languageLevel, head(1)...), pack(uint32(language), uint32(leavesAt+leaf*n))...)
			relocations = append(relocations, leavesAt+leaf*n)
			leaves = append(leaves, pack(uint32(dataAt+len(data)), uint32(len(r.data)), uint32(0), uint32(0))...)
			data = append(data, r.data...)
			data = append(data, make([]byte, align(len(data), 16)-len(data))...)
			n++
		}
	}
	section = append(append(append(kindLevel, idLevel...), languageLevel...), leaves...)
	section = append(section, make([]byte, dataAt-len(section))...)
	return append(section, data...), relocations
}

var numbers = regexp.MustCompile(`\d+`)

// versionInfo is the VS_VERSIONINFO block behind the Details tab of the file's properties.
func versionInfo(version string) []byte {
	var parts [4]uint16
	for i, number := range numbers.FindAllString(version, 3) {
		value, _ := strconv.ParseUint(number, 10, 16)
		parts[i] = uint16(value)
	}
	high, low := uint32(parts[0])<<16|uint32(parts[1]), uint32(parts[2])<<16|uint32(parts[3])
	fixed := pack(uint32(0xFEEF04BD), uint32(0x10000), high, low, high, low, uint32(0x3F), uint32(0),
		uint32(0x40004), uint32(1), uint32(0), uint32(0), uint32(0)) // a program for Windows NT
	var texts []byte
	for _, pair := range [][2]string{
		{"Comments", "https://github.com/MrHakan/deadlock-modkit"},
		{"FileDescription", appName}, // the name in Task Manager and "Open with"
		{"FileVersion", version},
		{"InternalName", "dlmod"},
		{"OriginalFilename", "dlmod-windows-amd64.exe"},
		{"ProductName", appName},
		{"ProductVersion", version},
	} {
		value := wide(pair[1])
		texts = padded(texts)
		texts = append(texts, block(pair[0], 1, len(value)/2, value)...)
	}
	table := block("040904B0", 1, 0, texts) // US English, Unicode
	children := block("StringFileInfo", 1, 0, table)
	children = append(padded(children), block("VarFileInfo", 1, 0,
		block("Translation", 0, 4, pack(uint16(language), uint16(0x04B0))))...)
	return block("VS_VERSION_INFO", 0, len(fixed), append(padded(fixed), children...))
}

// block is one node of the version details: its length, its value's length, whether it is text,
// its name and then its value or children, on a 4-byte boundary.
func block(name string, text uint16, valueLength int, body []byte) []byte {
	key := wide(name)
	head := padded(append(make([]byte, 6), key...))
	out := append(head, body...)
	copy(out, pack(uint16(len(out)), uint16(valueLength), text))
	return out
}

func wide(text string) []byte { return pack(append(utf16.Encode([]rune(text)), 0)) }

func padded(data []byte) []byte { return append(data, make([]byte, align(len(data), 4)-len(data))...) }

func align(n, to int) int { return (n + to - 1) / to * to }

func pack(values ...any) []byte {
	var out bytes.Buffer
	for _, value := range values {
		if err := binary.Write(&out, binary.LittleEndian, value); err != nil {
			panic(err)
		}
	}
	return out.Bytes()
}
