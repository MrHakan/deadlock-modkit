package source2

import (
	"errors"
	"fmt"
	"strings"
)

// Always-on effects on a model, the way nine of the game's own hero models carry theirs
// (Celeste's horn, Abrams' book, Doorman's keys): the model's settings text lists effects in
// particle_cfg_list ({ name = resource:"x.vpcf" config = "preview" }), and each listed effect
// binds its control points to the model's attachments in its control point configuration of that
// name. To put any effect on a bone, dlmod adds an attachment on that bone and lists a small
// wrapper effect made from the game's own wrapper of this kind (EffectTemplate: one
// configuration, one operator that puts a control point at an attachment, one child): its
// control points follow the attachment and its child is the chosen effect.
//
// Found by S2ModKit (github.com/Ainzak/Source-2-Mod-Kit-for-DeadLock, MIT); offline evidence
// until checked in the game.

// EffectTemplate is the game effect wrappers are made from.
const EffectTemplate = "particles/abilities/doorman/doorman_ambient.vpcf"

const effectConfig = "preview"
const effectList = "particle_cfg_list"

// EffectAttachment is a named point on a bone, offset in that bone's space, that follows the
// bone in every animation.
type EffectAttachment struct {
	Name   string
	Bone   string
	Offset [3]float64
}

// ModelBones lists a compiled model's bones.
func ModelBones(model []byte) ([]string, error) {
	m, err := openModel(model)
	if err != nil {
		return nil, err
	}
	var names []string
	for _, name := range m.data.Get("m_modelSkeleton").Get("m_boneName").Items {
		names = append(names, name.S)
	}
	return names, nil
}

// listSpan finds the entries of the text's particle_cfg_list: after its opening bracket, up to
// its closing one; (-1, -1) without a list.
func listSpan(text string) (int, int, error) {
	key := strings.Index(text, "\n\t"+effectList+" = ")
	if key < 0 {
		return -1, -1, nil
	}
	open := strings.Index(text[key:], "[")
	if open < 0 {
		return -1, -1, errors.New("the model's list of always-on effects has an unknown layout")
	}
	open += key
	end := strings.Index(text[open:], "\n\t]")
	if end < 0 {
		return -1, -1, errors.New("the model's list of always-on effects has an unknown layout")
	}
	return open + 1, open + end + 1, nil
}

// ModelEffects lists the effects a model's text lists as always on.
func ModelEffects(model []byte) ([]string, error) {
	m, err := openModel(model)
	if err != nil {
		return nil, err
	}
	return listedEffects(ModelText(m.data))
}

func listedEffects(text string) ([]string, error) {
	start, end, err := listSpan(text)
	if err != nil || start < 0 {
		return nil, err
	}
	const marker = `name = resource:"`
	var out []string
	body := text[start:end]
	for {
		at := strings.Index(body, marker)
		if at < 0 {
			return out, nil
		}
		body = body[at+len(marker):]
		close := strings.IndexByte(body, '"')
		if close < 0 {
			return out, nil
		}
		out = append(out, body[:close])
		body = body[close:]
	}
}

// AddModelEffects returns a copy of a model with attachments added to every mesh that lists
// attachments (one of the same name is replaced) and effects (.vpcf paths) listed as always on.
func AddModelEffects(model []byte, attachments []EffectAttachment, effects []string) ([]byte, error) {
	m, err := openModel(model)
	if err != nil {
		return nil, err
	}
	editedMeshes := false
	if len(attachments) > 0 {
		for _, attachment := range attachments {
			if !m.bones[attachment.Bone] {
				return nil, fmt.Errorf("the model has no bone %q", attachment.Bone)
			}
		}
		if len(m.meshes) == 0 || len(m.meshes[0].root.Get("m_attachments").Items) == 0 {
			return nil, errors.New("the model has no attachment points of its own to copy the layout from; " +
				"add the effect at the hero's feet instead")
		}
		for _, mesh := range m.meshes {
			list := mesh.root.Get("m_attachments")
			if len(list.Items) == 0 {
				continue
			}
			template := list.Items[0]
			for _, attachment := range attachments {
				entry, err := newAttachment(template, attachment)
				if err != nil {
					return nil, err
				}
				kept := list.Items[:0]
				for _, item := range list.Items {
					if item.Get("key") == nil || item.Get("key").S != attachment.Name {
						kept = append(kept, item)
					}
				}
				list.Items = append(kept, entry)
			}
		}
		editedMeshes = true
	}
	var refs []Reference
	editedData := false
	if len(effects) > 0 {
		text := ModelText(m.data)
		if m.data.Get("m_modelInfo").Get("m_keyValueText") == nil {
			return nil, errors.New("the model has no settings text to list effects in")
		}
		listed, err := listedEffects(text)
		if err != nil {
			return nil, err
		}
		seen := map[string]bool{}
		for _, effect := range listed {
			seen[strings.ToLower(effect)] = true
		}
		var added []string
		for _, effect := range effects {
			if !seen[strings.ToLower(effect)] {
				seen[strings.ToLower(effect)] = true
				added = append(added, effect)
			}
		}
		if len(added) > 0 {
			if text, err = listEffects(text, added); err != nil {
				return nil, err
			}
			m.data.Get("m_modelInfo").Get("m_keyValueText").S = text
			refs = withReferences(m.references(), added)
			editedData = true
		}
	}
	if !editedData && !editedMeshes {
		return model, nil
	}
	return m.encode(editedData, editedMeshes, refs)
}

// listEffects adds entries to the text's list, creating the list before the closing brace when
// the model has none.
func listEffects(text string, effects []string) (string, error) {
	line := "\n"
	if strings.Contains(text, "\r\n") {
		line = "\r\n"
	}
	var entries strings.Builder
	for _, effect := range effects {
		fmt.Fprintf(&entries, "\t\t{%s\t\t\tname = resource:\"%s\"%s\t\t\tconfig = \"%s\"%s\t\t},%s",
			line, effect, line, effectConfig, line, line)
	}
	start, end, err := listSpan(text)
	if err != nil {
		return "", err
	}
	if start >= 0 {
		return text[:end] + entries.String() + text[end:], nil
	}
	last := strings.LastIndex(text, "}")
	if last < 0 {
		return "", errors.New("the model's settings text has an unknown layout")
	}
	return text[:last] + "\t" + effectList + " = " + line + "\t[" + line + entries.String() + "\t]" + line + text[last:], nil
}

// setNumber writes a number into a value of its own kind; the engine reads fields by type.
func setKindNumber(v *Value, number float64) {
	switch v.Kind {
	case Float32, Float64:
		v.F = number
	case Uint16, Uint32, Uint64:
		v.U = uint64(number)
	case Bool:
		v.B = number != 0
	default:
		v.I = int64(number)
	}
}

// newAttachment makes an attachment in the layout and number kinds of the model's own.
func newAttachment(template *Value, attachment EffectAttachment) (*Value, error) {
	entry := cloneValue(template)
	value := entry.Get("value")
	if entry.Get("key") == nil || value == nil || value.Get("m_name") == nil {
		return nil, errors.New("the model's attachment points have an unknown layout")
	}
	for _, field := range attachmentFields {
		if value.Get(field) == nil {
			return nil, errors.New("the model's attachment points have an unknown layout")
		}
	}
	names := value.Get("m_influenceNames")
	if len(names.Items) == 0 {
		return nil, errors.New("the model's attachment points have an unknown layout")
	}
	entry.Get("key").S = attachment.Name
	value.Get("m_name").S = attachment.Name
	for i, name := range names.Items {
		name.S = ""
		if i == 0 {
			name.S = attachment.Bone
		}
	}
	upright := [4]float64{0, 0, 0, 1}
	for _, rotation := range value.Get("m_vInfluenceRotations").Items {
		for k, number := range rotation.Items {
			if k < 4 {
				setKindNumber(number, upright[k])
			}
		}
	}
	for i, offset := range value.Get("m_vInfluenceOffsets").Items {
		for k, number := range offset.Items {
			if k < 3 {
				setKindNumber(number, 0)
				if i == 0 {
					setKindNumber(number, attachment.Offset[k])
				}
			}
		}
	}
	for i, weight := range value.Get("m_influenceWeights").Items {
		setKindNumber(weight, map[bool]float64{true: 1, false: 0}[i == 0])
	}
	for _, flag := range value.Get("m_bInfluenceRootTransform").Items {
		setKindNumber(flag, 0)
	}
	setKindNumber(value.Get("m_nInfluences"), 1)
	if ignore := value.Get("m_bIgnoreRotation"); ignore != nil {
		setKindNumber(ignore, 0)
	}
	return entry, nil
}

func (v *Value) remove(key string) {
	for i, existing := range v.Keys {
		if existing == key {
			v.Keys = append(v.Keys[:i:i], v.Keys[i+1:]...)
			v.Fields = append(v.Fields[:i:i], v.Fields[i+1:]...)
			return
		}
	}
}

func (v *Value) has(key string) bool { return v.Get(key) != nil }

// EffectWrapper makes the listed effect for one added effect from template (the compiled
// EffectTemplate): it plays child at attachment, or at the model's origin when attachment is "".
func EffectWrapper(template []byte, child, attachment string) ([]byte, error) {
	resource, err := DecodeResource(template)
	if err != nil {
		return nil, err
	}
	dataAt := -1
	for i, block := range resource.Blocks {
		if block.Type == "DATA" {
			dataAt = i
			break
		}
	}
	if dataAt < 0 {
		return nil, wrapperChanged("it has no effect data")
	}
	root, format, err := ReadKV3(resource.Blocks[dataAt].Data)
	if err != nil {
		return nil, err
	}
	configurations, operators, children := root.Get("m_controlPointConfigurations"), root.Get("m_PreEmissionOperators"), root.Get("m_Children")
	if configurations == nil || configurations.Kind != Array || operators == nil || operators.Kind != Array || len(operators.Items) != 1 ||
		children == nil || children.Kind != Array || len(children.Items) != 1 || children.Items[0].Get("m_ChildRef") == nil {
		return nil, wrapperChanged("its configuration, operator or child is not where it was")
	}
	var configuration *Value
	for _, item := range configurations.Items {
		if item.Get("m_name") != nil && item.Get("m_name").S == effectConfig {
			configuration = item
		}
	}
	if configuration == nil || configuration.Get("m_drivers") == nil {
		return nil, wrapperChanged("it has no " + effectConfig + " configuration")
	}
	var origin, follow *Value
	for _, driver := range configuration.Get("m_drivers").Items {
		switch {
		case !driver.has("m_attachmentName") && !driver.has("m_iControlPoint") && origin == nil:
			origin = driver
		case driver.has("m_attachmentName") && driver.has("m_iControlPoint") && follow == nil:
			follow = driver
		}
	}
	if origin == nil || follow == nil {
		return nil, wrapperChanged("its drivers changed")
	}
	operation := operators.Items[0]
	position := operation.Get("m_vecCP1Pos").Get("m_vLiteralValue")
	if operation.Get("_class") == nil || operation.Get("_class").S != "C_OP_SetSingleControlPointPosition" ||
		operation.Get("m_nCP1") == nil || position == nil {
		return nil, wrapperChanged("its operator changed")
	}
	drivers := &Value{Kind: Array, Flag: configuration.Get("m_drivers").Flag}
	if attachment == "" {
		drivers.Items = []*Value{cloneValue(origin)}
		operators.Items = nil
	} else {
		first := cloneValue(follow) // control point 0 at the attachment
		first.remove("m_iControlPoint")
		first.Get("m_attachmentName").S = attachment
		second := cloneValue(follow) // and point 1, which the operator copies to point 0
		setKindNumber(second.Get("m_iControlPoint"), 1)
		second.Get("m_attachmentName").S = attachment
		drivers.Items = []*Value{first, second}
		setKindNumber(operation.Get("m_nCP1"), 0)
		for _, number := range position.Items {
			setKindNumber(number, 0)
		}
	}
	configuration.Set("m_drivers", drivers)
	configurations.Items = []*Value{configuration}
	children.Items[0].Get("m_ChildRef").S = child
	data, err := WriteKV3(root, format)
	if err != nil {
		return nil, err
	}
	blocks := append([]Block(nil), resource.Blocks...)
	blocks[dataAt].Data = data
	found := false
	for i := range blocks {
		if blocks[i].Type == "RERL" {
			blocks[i].Data = WriteReferences([]Reference{{ID: ResourceID(child), Name: child}})
			found = true
		}
	}
	if !found {
		return nil, wrapperChanged("it has no list of the files it uses")
	}
	return (&Resource{Version: resource.Version, Blocks: blocks, Streaming: resource.Streaming}).Encode(), nil
}

func wrapperChanged(what string) error {
	return fmt.Errorf("the game's effect %s changed (%s), so effects cannot be added this way until dlmod is updated", EffectTemplate, what)
}
