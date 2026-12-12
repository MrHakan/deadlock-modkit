package source2

import (
	"errors"
	"fmt"
	"regexp"
	"sort"
	"strings"
)

// A compiled model keeps settings of its own as KV3 text in DATA's m_modelInfo.m_keyValueText:
// Deadlock's hero models hold their cameras, the health bar's position, sounds tied to
// animations, the hero select scene and the always-on effects there, each a top-level block
// ("\tCitadelCameraSettings_t = { ... }"). Attachment points (named places on bones) are listed
// in each embedded mesh's own block, m_attachments.
//
// The layouts here follow S2ModKit (github.com/Ainzak/Source-2-Mod-Kit-for-DeadLock, MIT), which
// found them by comparing the game's hero models with older model mods.

// RestorableSettings are the blocks later game updates added to hero models that an older model
// mod can be given from the game's model without changing anything it chose: cameras, the health
// bar and status offsets, sounds tied to animations, the hero select scene and damage numbers.
// Blocks a mod may leave out on purpose (always-on effects, cloth, physics) are not on the list.
var RestorableSettings = []string{
	"CitadelCameraSettings_t", "AttachmentCameraData", "CitadelUnitStatusSettings_t", "TaggedSoundSettings_t",
	"CitadelModelSceneData_t", "CitadelModelDamageNumberSettings_t",
}

// ModelText returns a model's settings text, or "" when it has none.
func ModelText(data *Value) string {
	if text := data.Get("m_modelInfo").Get("m_keyValueText"); text != nil {
		return text.S
	}
	return ""
}

// TopKeys lists the keys of the text's top-level blocks: a tab, the key, " = ".
func TopKeys(text string) map[string]bool {
	keys := map[string]bool{}
	for _, line := range strings.Split(text, "\n") {
		line = strings.TrimRight(line, "\r")
		if len(line) > 1 && line[0] == '\t' && line[1] != '\t' {
			if at := strings.Index(line, " = "); at > 1 {
				keys[line[1:at]] = true
			}
		}
	}
	return keys
}

// TextBlock returns one top-level block of the text, from its tab and key to the end of its
// value (a braced or bracketed value is matched outside quoted strings), or "" when the key is
// missing or its value never closes.
func TextBlock(text, key string) string {
	start := -1
	if at := strings.Index(text, "\n\t"+key+" = "); at >= 0 {
		start = at + 1
	}
	if start < 0 {
		return ""
	}
	value := start + 1 + len(key) + 3
	depth, quoted := 0, false
	for i := value; i < len(text); i++ {
		c := text[i]
		if quoted {
			quoted = !(c == '"' && text[i-1] != '\\')
			continue
		}
		switch c {
		case '"':
			quoted = true
		case '{', '[':
			depth++
		case '}', ']':
			depth--
			if depth == 0 {
				return text[start : i+1]
			}
			if depth < 0 {
				return ""
			}
		case '\n':
			if depth == 0 && strings.TrimSpace(text[value:i]) != "" {
				return strings.TrimRight(text[start:i], "\r") // a plain value on one line
			}
		}
	}
	return ""
}

// ModelGaps is what a model mod lacks that the game's model of the same path has.
type ModelGaps struct {
	Settings    []string // settings blocks to copy from the game's model
	Attachments []string // attachment points to copy (their bones are in the mod's skeleton)
	Skipped     []string // attachment points that cannot be copied (bones missing, another layout)
}

func (g ModelGaps) Any() bool { return len(g.Settings) > 0 || len(g.Attachments) > 0 }

// openedModel is a compiled model with its DATA, RERL and mesh blocks decoded for editing.
type openedModel struct {
	resource *Resource
	data     *Value
	format   [16]byte
	dataAt   int
	meshes   []openedBlock // embedded mesh blocks that list attachments
	bones    map[string]bool
}

type openedBlock struct {
	at     int
	root   *Value
	format [16]byte
}

func openModel(compiled []byte) (*openedModel, error) {
	resource, err := DecodeResource(compiled)
	if err != nil {
		return nil, err
	}
	m := &openedModel{resource: resource, dataAt: -1, bones: map[string]bool{}}
	for i, block := range resource.Blocks {
		if block.Type == "DATA" && m.dataAt < 0 {
			if m.data, m.format, err = ReadKV3(block.Data); err != nil {
				return nil, fmt.Errorf("model DATA: %v", err)
			}
			m.dataAt = i
		}
	}
	if m.data == nil || m.data.Get("m_modelSkeleton") == nil {
		return nil, errors.New("not a compiled model")
	}
	if names := m.data.Get("m_modelSkeleton").Get("m_boneName"); names != nil {
		for _, name := range names.Items {
			m.bones[name.S] = true
		}
	}
	// Embedded meshes are KV3 blocks of their own (MDAT) whose root has m_attachments.
	for i, block := range resource.Blocks {
		if i == m.dataAt || (block.Type != "MDAT" && block.Type != "DATA") {
			continue
		}
		root, format, err := ReadKV3(block.Data)
		if err != nil || root.Kind != Object {
			continue
		}
		if list := root.Get("m_attachments"); list != nil && list.Kind == Array {
			m.meshes = append(m.meshes, openedBlock{i, root, format})
		}
	}
	return m, nil
}

// attachments maps each attachment's name to its entry ({key, value}) across the meshes.
func (m *openedModel) attachments() map[string]*Value {
	found := map[string]*Value{}
	for _, mesh := range m.meshes {
		for _, entry := range mesh.root.Get("m_attachments").Items {
			if key := entry.Get("key"); key != nil {
				if _, seen := found[key.S]; !seen {
					found[key.S] = entry
				}
			}
		}
	}
	return found
}

// encode writes the edited blocks back; the rest keep their bytes.
func (m *openedModel) encode(editedData bool, editedMeshes bool, refs []Reference) ([]byte, error) {
	blocks := append([]Block(nil), m.resource.Blocks...)
	if editedData {
		data, err := WriteKV3(m.data, m.format)
		if err != nil {
			return nil, err
		}
		blocks[m.dataAt].Data = data
	}
	if editedMeshes {
		for _, mesh := range m.meshes {
			data, err := WriteKV3(mesh.root, mesh.format)
			if err != nil {
				return nil, err
			}
			blocks[mesh.at].Data = data
		}
	}
	if refs != nil {
		found := false
		for i := range blocks {
			if blocks[i].Type == "RERL" {
				blocks[i].Data = WriteReferences(refs)
				found = true
			}
		}
		if !found {
			return nil, errors.New("the model has no list of the files it uses")
		}
	}
	return (&Resource{Version: m.resource.Version, Blocks: blocks, Streaming: m.resource.Streaming}).Encode(), nil
}

func (m *openedModel) references() []Reference {
	refs, _ := ReadReferences(m.resource.Block("RERL"))
	return refs
}

// withReferences adds paths to a reference list, each once.
func withReferences(refs []Reference, paths []string) []Reference {
	out := append([]Reference(nil), refs...)
	for _, path := range paths {
		id := ResourceID(path)
		known := false
		for _, ref := range out {
			if ref.ID == id {
				known = true
			}
		}
		if !known {
			out = append(out, Reference{ID: id, Name: path})
		}
	}
	return out
}

// attachmentFields are the fields of an attachment's value that a copy carries.
var attachmentFields = []string{"m_influenceNames", "m_vInfluenceRotations", "m_vInfluenceOffsets", "m_influenceWeights",
	"m_bInfluenceRootTransform", "m_nInfluences"}

func influences(entry *Value) []string {
	value := entry.Get("value")
	names := value.Get("m_influenceNames")
	if names == nil {
		return nil
	}
	count := min(intOf(value.Get("m_nInfluences")), len(names.Items))
	var out []string
	for i := 0; i < count; i++ {
		if names.Items[i].S != "" {
			out = append(out, names.Items[i].S)
		}
	}
	return out
}

// sameLayout reports whether the game's attachment has every field the mod's attachments have,
// in the same kinds, so a copy reads like the mod's own.
func sameLayout(template, entry *Value) bool {
	a, b := template.Get("value"), entry.Get("value")
	if a == nil || b == nil || template.Get("key") == nil || entry.Get("key") == nil {
		return false
	}
	for _, field := range append([]string{"m_name"}, attachmentFields...) {
		x, y := a.Get(field), b.Get(field)
		if x == nil || y == nil || x.Kind != y.Kind {
			return false
		}
	}
	return true
}

func compareModels(mod, game *openedModel) ModelGaps {
	var gaps ModelGaps
	modText, gameText := ModelText(mod.data), ModelText(game.data)
	if modText != "" {
		have, offered := TopKeys(modText), TopKeys(gameText)
		for _, key := range RestorableSettings {
			if !have[key] && offered[key] && TextBlock(gameText, key) != "" {
				gaps.Settings = append(gaps.Settings, key)
			}
		}
	}
	modNames := mod.attachments()
	var template *Value
	if len(mod.meshes) > 0 && len(mod.meshes[0].root.Get("m_attachments").Items) > 0 {
		template = mod.meshes[0].root.Get("m_attachments").Items[0]
	}
	gameAttachments := game.attachments()
	names := make([]string, 0, len(gameAttachments))
	for name := range gameAttachments {
		names = append(names, name)
	}
	sort.Strings(names)
	for _, name := range names {
		if _, ok := modNames[name]; ok {
			continue
		}
		entry := gameAttachments[name]
		bones := influences(entry)
		usable := template != nil && len(bones) > 0 && sameLayout(template, entry)
		for _, bone := range bones {
			usable = usable && mod.bones[bone]
		}
		if usable {
			gaps.Attachments = append(gaps.Attachments, name)
		} else {
			gaps.Skipped = append(gaps.Skipped, name)
		}
	}
	return gaps
}

// CompareModels finds what a model mod lacks that the game's model of the same path has.
func CompareModels(mod, game []byte) (ModelGaps, error) {
	m, err := openModel(mod)
	if err != nil {
		return ModelGaps{}, err
	}
	g, err := openModel(game)
	if err != nil {
		return ModelGaps{}, err
	}
	return compareModels(m, g), nil
}

var namedResource = regexp.MustCompile(`resource(?:_name)?:"([^"]+)"`)

// RestoreModelSettings returns a copy of a model mod with what CompareModels finds copied from
// the game's model: the settings blocks are added to its text (and the files they name to its
// references), the attachment points to every mesh that lists attachments. Nothing the mod has
// is changed.
func RestoreModelSettings(mod, game []byte) ([]byte, ModelGaps, error) {
	m, err := openModel(mod)
	if err != nil {
		return nil, ModelGaps{}, err
	}
	g, err := openModel(game)
	if err != nil {
		return nil, ModelGaps{}, err
	}
	gaps := compareModels(m, g)
	if !gaps.Any() {
		return mod, gaps, nil
	}
	var refs []Reference
	if len(gaps.Settings) > 0 {
		text, gameText := ModelText(m.data), ModelText(g.data)
		line := "\n"
		if strings.Contains(text, "\r\n") {
			line = "\r\n"
		}
		var added strings.Builder
		for _, key := range gaps.Settings {
			block := strings.ReplaceAll(strings.ReplaceAll(TextBlock(gameText, key), "\r\n", "\n"), "\n", line)
			added.WriteString(block + line)
		}
		last := strings.LastIndex(text, "}")
		if last < 0 {
			return nil, gaps, errors.New("the model's settings text has an unknown layout")
		}
		m.data.Get("m_modelInfo").Get("m_keyValueText").S = text[:last] + added.String() + text[last:]
		var named []string
		for _, match := range namedResource.FindAllStringSubmatch(added.String(), -1) {
			named = append(named, match[1])
		}
		if len(named) > 0 {
			refs = withReferences(m.references(), named)
		}
	}
	if len(gaps.Attachments) > 0 {
		source := g.attachments()
		for _, mesh := range m.meshes {
			list := mesh.root.Get("m_attachments")
			for _, name := range gaps.Attachments {
				list.Items = append(list.Items, cloneValue(source[name]))
			}
		}
	}
	out, err := m.encode(len(gaps.Settings) > 0, len(gaps.Attachments) > 0, refs)
	return out, gaps, err
}
