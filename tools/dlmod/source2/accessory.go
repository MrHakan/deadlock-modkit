package source2

import (
	"errors"
	"fmt"
	"math"
	"path"
	"sort"
	"strings"
)

// UnitsPerMetre turns a model file's metres (glTF's unit, and Blender's) into game units.
const UnitsPerMetre = 39.37

// Accessory is a model added to a hero, such as a hat, a cape or a backpack. Every part of the
// hero stays as it is.
type Accessory struct {
	Name  string        // names its materials
	Mesh  *ImportedMesh // as loaded from its file
	ZUp   bool          // the file is Z-up (Blender's axes) rather than Y-up
	Scale float64       // on top of metres to game units; 0 means 1
	Yaw   float64       // degrees around the up axis
	// Bone places the file's origin on this bone of the hero, and the accessory follows only it,
	// without bending. Empty: the file is in the hero's own space (feet on the floor at the
	// origin, facing forward), and each point follows the hero's body nearest to it.
	Bone   string
	Offset [3]float64 // game units, after placing; Z is up
}

// placeAccessory turns an accessory into the hero's space and rigs it.
func (m *Model) placeAccessory(a Accessory, skeleton *Skeleton, samples func() ([]heroSample, error)) (*ImportedMesh, [][]BoneWeight, error) {
	if a.Mesh == nil || len(a.Mesh.Positions) == 0 {
		return nil, nil, fmt.Errorf("%s has no triangles", a.Name)
	}
	scale := UnitsPerMetre
	if a.Scale > 0 {
		scale *= a.Scale
	}
	origin := a.Offset
	bone := ""
	if a.Bone != "" {
		if skeleton == nil {
			return nil, nil, errors.New("the hero's model has no skeleton to put it on")
		}
		bone = findBone(skeleton, a.Bone)
		if bone == "" {
			return nil, nil, fmt.Errorf("the hero has no bone %q; some it has: %s", a.Bone, strings.Join(notableBones(skeleton), ", "))
		}
		at, _ := skeleton.position(bone)
		for k := 0; k < 3; k++ {
			origin[k] += at[k]
		}
	}
	sin, cos := math.Sincos(a.Yaw * math.Pi / 180)
	turn := func(v [3]float32) [3]float64 {
		x, y, z := float64(v[0]), float64(v[1]), float64(v[2])
		if a.ZUp {
			x, y = -y, x // Blender's front faces -Y
		} else {
			x, y, z = z, x, y // glTF's front faces +Z, up is +Y
		}
		return [3]float64{x*cos - y*sin, x*sin + y*cos, z}
	}
	out := &ImportedMesh{Parts: a.Mesh.Parts, UVs: a.Mesh.UVs}
	out.Positions = make([][3]float32, len(a.Mesh.Positions))
	for i, p := range a.Mesh.Positions {
		t := turn(p)
		for k := 0; k < 3; k++ {
			out.Positions[i][k] = float32(t[k]*scale + origin[k])
		}
	}
	if len(a.Mesh.Normals) == len(a.Mesh.Positions) {
		out.Normals = make([][3]float32, len(a.Mesh.Normals))
		for i, n := range a.Mesh.Normals {
			t := normalize(turn(n))
			out.Normals[i] = [3]float32{float32(t[0]), float32(t[1]), float32(t[2])}
		}
	} else {
		out.Normals = computeNormals(out)
	}
	if len(out.UVs) != len(out.Positions) {
		out.UVs = make([][2]float32, len(out.Positions))
	}
	skin := make([][]BoneWeight, len(out.Positions))
	if bone != "" {
		for i := range skin {
			skin[i] = []BoneWeight{{bone, 1}}
		}
		return out, skin, nil
	}
	hero, err := samples()
	if err != nil {
		return nil, nil, err
	}
	skin = followSkin(hero, out.Positions, 4)
	return out, skin, nil
}

// PlaceAccessory puts an accessory on the hero as AddAccessories does, without building
// anything: the mesh in the hero's space and each point's bones, to show it before it is added.
func (m *Model) PlaceAccessory(a Accessory) (*ImportedMesh, [][]BoneWeight, error) {
	skeleton, _ := m.Skeleton()
	return m.placeAccessory(a, skeleton, func() ([]heroSample, error) { return m.heroSamples(ImportOptions{}, skeleton) })
}

// followSkin gives each point the bone weights of the hero's body nearest to it, mixed over a
// few neighbours by distance so the weights change smoothly across the accessory.
func followSkin(hero []heroSample, points [][3]float32, maxBones int) [][]BoneWeight {
	lo := [3]float64{math.Inf(1), math.Inf(1), math.Inf(1)}
	hi := [3]float64{math.Inf(-1), math.Inf(-1), math.Inf(-1)}
	for _, s := range hero {
		for k := 0; k < 3; k++ {
			lo[k], hi[k] = math.Min(lo[k], s.position[k]), math.Max(hi[k], s.position[k])
		}
	}
	cell := math.Max(1, math.Max(hi[0]-lo[0], math.Max(hi[1]-lo[1], hi[2]-lo[2]))/64)
	grid := newPointGrid(cell)
	for i, s := range hero {
		grid.add(i, [3]float32{float32(s.position[0]), float32(s.position[1]), float32(s.position[2])})
	}
	out := make([][]BoneWeight, len(points))
	for i, p := range points {
		hits := grid.nearest(p, 6)
		weights := map[string]float64{}
		for _, h := range hits {
			w := 1 / math.Max(h.distance, 0.01)
			for _, b := range hero[h.index].bones {
				weights[b.Bone] += w * float64(b.Weight)
			}
		}
		out[i] = topWeights(weights, maxBones)
	}
	return out
}

// topWeights keeps the strongest bones, scaled to add up to one.
func topWeights(weights map[string]float64, n int) []BoneWeight {
	var list []BoneWeight
	for bone, w := range weights {
		if w > 0 {
			list = append(list, BoneWeight{bone, float32(w)})
		}
	}
	sort.Slice(list, func(a, b int) bool {
		if list[a].Weight != list[b].Weight {
			return list[a].Weight > list[b].Weight
		}
		return list[a].Bone < list[b].Bone
	})
	list = list[:min(len(list), n)]
	var total float32
	for _, b := range list {
		total += b.Weight
	}
	for k := range list {
		list[k].Weight /= total
	}
	return list
}

// findBone matches a bone by name, ignoring case.
func findBone(s *Skeleton, name string) string {
	for _, n := range s.Names {
		if strings.EqualFold(n, name) {
			return n
		}
	}
	return ""
}

// notableBones are the body bones worth naming in a message.
func notableBones(s *Skeleton) []string {
	var out []string
	for _, n := range s.Names {
		if coreBone(n) && !strings.Contains(strings.ToLower(n), "_fx") {
			out = append(out, n)
		}
	}
	return out[:min(len(out), 24)]
}

// AddAccessories returns the hero's model with the accessories added, and the materials and
// textures they are drawn with. raw is the hero's compiled model and modelPath where it lives in
// the game, such as "models/heroes_staging/haze/haze.vmdl".
func AddAccessories(raw []byte, modelPath string, items []Accessory) (*ImportResult, error) {
	if len(items) == 0 {
		return nil, errors.New("no accessories to add")
	}
	model, err := LoadModel(raw)
	if err != nil {
		return nil, err
	}
	skeleton, _ := model.Skeleton()
	var hero []heroSample
	samples := func() ([]heroSample, error) {
		if hero == nil {
			var err error
			if hero, err = model.heroSamples(ImportOptions{}, skeleton); err != nil {
				return nil, err
			}
		}
		return hero, nil
	}
	result := &ImportResult{Files: map[string][]byte{}}
	name := strings.TrimSuffix(path.Base(modelPath), path.Ext(modelPath))
	folder := "models/dlmod/" + safeName(name) + "/accessories"
	merged := &ImportedMesh{}
	var skin [][]BoneWeight
	materials := map[string]string{}
	for n, a := range items {
		placed, rig, err := model.placeAccessory(a, skeleton, samples)
		if err != nil {
			return nil, err
		}
		// Parts are renamed so two accessories' "Material" parts keep their own materials.
		own := map[string]string{}
		if err := compileMaterials(placed, folder, safeName(a.Name)+"_", own, result); err != nil {
			return nil, fmt.Errorf("%s: %v", a.Name, err)
		}
		base := uint32(len(merged.Positions))
		merged.Positions = append(merged.Positions, placed.Positions...)
		merged.Normals = append(merged.Normals, placed.Normals...)
		merged.UVs = append(merged.UVs, placed.UVs...)
		skin = append(skin, rig...)
		for _, part := range placed.Parts {
			indices := make([]uint32, len(part.Indices))
			for k, i := range part.Indices {
				indices[k] = i + base
			}
			name := fmt.Sprintf("%d:%s", n, part.Name)
			merged.Parts = append(merged.Parts, ImportedPart{Name: name, Indices: indices})
			materials[name] = own[part.Name]
		}
		result.Vertices += len(placed.Positions)
	}
	built, err := model.addMesh(raw, merged, skin, materials)
	if err != nil {
		return nil, err
	}
	result.Files[modelPath+"_c"] = built
	return result, nil
}

// addMesh writes the model again with mesh drawn as well, at every level of detail, by the hero's
// mesh whose bones carry most of its weights.
func (m *Model) addMesh(raw []byte, mesh *ImportedMesh, skin [][]BoneWeight, materials map[string]string) ([]byte, error) {
	fresh, err := LoadModel(raw) // edit a copy so the caller's model stays as it was
	if err != nil {
		return nil, err
	}
	used := map[string]float64{}
	for _, bones := range skin {
		for _, b := range bones {
			used[b.Bone] += float64(b.Weight)
		}
	}
	covers := map[*Mesh]float64{}
	for _, target := range fresh.Meshes {
		limit := boneLimit(target)
		for i, name := range target.Bones {
			if i <= limit {
				covers[target] += used[name]
			}
		}
	}
	targets := map[*Mesh]bool{}
	covered := 0
	for bit := 0; bit < 8; bit++ {
		if covered&(1<<bit) != 0 {
			continue
		}
		var best *Mesh
		for _, target := range fresh.Meshes {
			if fresh.lodMask(target)&(1<<bit) == 0 || skinnedDraw(target) < 0 {
				continue
			}
			if best == nil || covers[target] > covers[best] || (covers[target] == covers[best] && vertexCount(target) > vertexCount(best)) {
				best = target
			}
		}
		if best != nil {
			targets[best] = true
			covered |= fresh.lodMask(best)
		}
	}
	if len(targets) == 0 {
		return nil, errors.New("none of the hero's meshes can hold a skinned mesh")
	}
	blocks := make([]Block, len(fresh.Resource.Blocks))
	copy(blocks, fresh.Resource.Blocks)
	for _, target := range fresh.Meshes {
		if !targets[target] {
			continue
		}
		if err := fresh.appendTo(target, mesh, skin, materials, blocks); err != nil {
			return nil, err
		}
		format := [16]byte{}
		copy(format[:], blocks[target.DataBlock].Data[4:20])
		encoded, err := WriteKV3(target.Render, format)
		if err != nil {
			return nil, err
		}
		blocks[target.DataBlock].Data = encoded
	}
	ctrlIndex := -1
	for i, b := range blocks {
		if b.Type == "CTRL" {
			ctrlIndex = i
		}
	}
	if ctrlIndex < 0 {
		return nil, errors.New("the model has no CTRL block")
	}
	format := [16]byte{}
	copy(format[:], blocks[ctrlIndex].Data[4:20])
	ctrl, err := WriteKV3(fresh.Ctrl, format)
	if err != nil {
		return nil, err
	}
	blocks[ctrlIndex].Data = ctrl
	if err := fresh.addReferences(blocks, ImportOptions{Materials: materials}); err != nil {
		return nil, err
	}
	out := &Resource{Version: fresh.Resource.Version, Blocks: blocks, Streaming: fresh.Resource.Streaming}
	return out.Encode(), nil
}

// skinnedDraw is the first draw call of a mesh whose vertices carry positions, normals and bone
// indices, or -1.
func skinnedDraw(mesh *Mesh) int {
	for d, draw := range mesh.DrawCalls {
		if draw.VertexBuffer >= len(mesh.VertexBuffers) || draw.IndexBuffer >= len(mesh.IndexBuffers) {
			continue
		}
		vb := mesh.VertexBuffers[draw.VertexBuffer]
		if vb.Attribute("position", 0) != nil && vb.Attribute("blendindices", 0) != nil && vb.Attribute("normal", 0) != nil {
			return d
		}
	}
	return -1
}

// appendTo adds mesh's vertices and triangles after the target's own, drawn by new draw calls
// beside its first skinned one.
func (m *Model) appendTo(target *Mesh, mesh *ImportedMesh, skin [][]BoneWeight, materials map[string]string, blocks []Block) error {
	d := skinnedDraw(target)
	draw := target.DrawCalls[d]
	vb := target.VertexBuffers[draw.VertexBuffer]
	ib := target.IndexBuffers[draw.IndexBuffer]
	index := m.boneIndex(target)
	positions, normals := mesh.Positions, mesh.Normals
	if sk, err := m.Skeleton(); err == nil {
		positions, normals = rootUnturn(sk, positions, normals, skin)
	}
	data := VertexData{Positions: positions, Normals: normals, UVs: mesh.UVs, Skin: make([][]Influence, len(skin))}
	for i, bones := range skin {
		for _, b := range bones {
			data.Skin[i] = append(data.Skin[i], Influence{index(b.Bone), b.Weight})
		}
	}
	added, err := vb.Encode(data)
	if err != nil {
		return fmt.Errorf("%s: %v", target.Name, err)
	}
	base := vb.Count
	total := base + len(mesh.Positions)
	vertices := append(append(make([]byte, 0, len(vb.Data)+len(added)), vb.Data...), added...)

	size := ib.Size
	indices := ib.Data
	if size == 2 && total > 65535 {
		// The hero's 16-bit indices cannot reach the new vertices: widen them all.
		wide := make([]byte, 0, ib.Count*4)
		for i := 0; i < ib.Count; i++ {
			wide = append(wide, ib.Data[2*i], ib.Data[2*i+1], 0, 0)
		}
		indices, size = wide, 4
	}
	indices = append([]byte{}, indices...)
	type rangeOf struct{ start, count int }
	var ranges []rangeOf
	for _, part := range mesh.Parts {
		ranges = append(ranges, rangeOf{len(indices) / size, len(part.Indices)})
		for _, i := range part.Indices {
			v := uint32(base) + i
			if size == 2 {
				indices = append(indices, byte(v), byte(v>>8))
			} else {
				indices = append(indices, byte(v), byte(v>>8), byte(v>>16), byte(v>>24))
			}
		}
	}
	plain := func(desc *Value, count, size int) {
		setNumber(desc, "m_nElementCount", count)
		setNumber(desc, "m_nElementSizeInBytes", size)
		setBool(desc, "m_bMeshoptCompressed", false)
		setBool(desc, "m_bMeshoptIndexSequence", false)
		setBool(desc, "m_bCompressedZSTD", false)
		setBool(desc, "m_bCompressedZ3", false)
	}
	if vb.Block < 0 || vb.Block >= len(blocks) || ib.Block < 0 || ib.Block >= len(blocks) {
		return fmt.Errorf("%s: its buffers are missing", target.Name)
	}
	plain(vb.Desc, total, vb.Stride)
	plain(ib.Desc, len(indices)/size, size)
	blocks[vb.Block].Data = vertices
	blocks[ib.Block].Data = indices

	objects := target.Render.Get("m_sceneObjects")
	if objects == nil {
		return fmt.Errorf("%s has no draw calls to copy", target.Name)
	}
	for _, object := range objects.Items {
		calls := object.Get("m_drawCalls")
		if calls == nil || !containsValue(calls.Items, draw.Desc) {
			continue
		}
		for p, part := range mesh.Parts {
			call := cloneValue(draw.Desc)
			setNumber(call, "m_nBaseVertex", 0)
			setNumber(call, "m_nVertexCount", total)
			setNumber(call, "m_nStartIndex", ranges[p].start)
			setNumber(call, "m_nIndexCount", ranges[p].count)
			if material := materials[part.Name]; material != "" {
				call.Get("m_material").S = material
			}
			calls.Items = append(calls.Items, call)
		}
		lo, hi := object.Get("m_vMinBounds"), object.Get("m_vMaxBounds")
		if lo != nil && hi != nil && len(lo.Items) == 3 && len(hi.Items) == 3 {
			for _, p := range mesh.Positions {
				for k := 0; k < 3; k++ {
					lo.Items[k].F = math.Min(lo.Items[k].F, float64(p[k]))
					hi.Items[k].F = math.Max(hi.Items[k].F, float64(p[k]))
				}
			}
		}
		return nil
	}
	return fmt.Errorf("%s: its draw call is in no scene object", target.Name)
}

func containsValue(items []*Value, v *Value) bool {
	for _, item := range items {
		if item == v {
			return true
		}
	}
	return false
}
