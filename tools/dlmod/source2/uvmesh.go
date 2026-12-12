package source2

import "fmt"

// MaterialMesh is what a model draws with one material at full detail: positions, the first UV
// set and triangles, with only the vertices those triangles use.
type MaterialMesh struct {
	Material  string
	Positions [][3]float32
	UVs       [][2]float32
	Indices   []uint32
	// Each vertex's four strongest bones, as indices into the model's Skeleton, and their
	// weights, which add up to one. Nil when the model has no skeleton.
	Bones   [][4]uint16
	Weights [][4]float32
}

// MaterialMeshes collects a model's full-detail draw calls by material, for drawing it with its
// textures and for showing where a texture lies on the model. Draw calls without UVs are left out.
func (m *Model) MaterialMeshes() ([]MaterialMesh, error) {
	skeleton, _ := m.Skeleton()
	byMaterial := map[string]int{}
	var out []MaterialMesh
	for _, mesh := range m.Meshes {
		if m.lodMask(mesh)&1 == 0 {
			continue
		}
		for _, draw := range mesh.DrawCalls {
			if draw.VertexBuffer >= len(mesh.VertexBuffers) || draw.IndexBuffer >= len(mesh.IndexBuffers) {
				continue
			}
			vb := mesh.VertexBuffers[draw.VertexBuffer]
			position, uv := vb.Attribute("position", 0), vb.Attribute("texcoord", 0)
			if position == nil || uv == nil {
				continue
			}
			positions, err := vb.Floats(position)
			if err != nil {
				return nil, fmt.Errorf("%s: %v", mesh.Name, err)
			}
			uvs, err := vb.Floats(uv)
			if err != nil {
				return nil, fmt.Errorf("%s: %v", mesh.Name, err)
			}
			var skin [][]Influence
			if skeleton != nil {
				if skin, err = vb.Skin(); err != nil {
					return nil, fmt.Errorf("%s: %v", mesh.Name, err)
				}
			}
			i, ok := byMaterial[draw.Material]
			if !ok {
				i = len(out)
				byMaterial[draw.Material] = i
				out = append(out, MaterialMesh{Material: draw.Material})
			}
			mm := &out[i]
			remap := map[uint32]uint32{}
			indices := mesh.IndexBuffers[draw.IndexBuffer].Indices()
			end := min(len(indices), draw.StartIndex+draw.IndexCount)
			start := min(draw.StartIndex, end)
			for t := start; t+3 <= end; t += 3 {
				var tri [3]uint32
				valid := true
				for k := 0; k < 3; k++ {
					v := indices[t+k] + uint32(draw.BaseVertex)
					if int(v) >= len(positions) {
						valid = false
						break
					}
					n, seen := remap[v]
					if !seen {
						n = uint32(len(mm.Positions))
						remap[v] = n
						p, u := positions[v], uvs[v]
						mm.Positions = append(mm.Positions, [3]float32{p[0], p[1], p[2]})
						mm.UVs = append(mm.UVs, [2]float32{u[0], u[1]})
						if skin != nil {
							bones, weights := skeleton.strongest(skin[v], mesh.Bones)
							mm.Bones = append(mm.Bones, bones)
							mm.Weights = append(mm.Weights, weights)
						}
					}
					tri[k] = n
				}
				if valid {
					mm.Indices = append(mm.Indices, tri[:]...)
				}
			}
		}
	}
	return out, nil
}

// strongest turns a vertex's influences on a mesh's bones into its four strongest bones of the
// skeleton, with weights that add up to one.
func (s *Skeleton) strongest(influences []Influence, meshBones []string) ([4]uint16, [4]float32) {
	var bones [4]uint16
	var weights [4]float32
	var total float32
	n := 0
	for _, in := range influences { // strongest first
		if n == 4 || in.Bone >= len(meshBones) || in.Weight <= 0 {
			continue
		}
		b, ok := s.index[meshBones[in.Bone]]
		if !ok {
			continue
		}
		bones[n], weights[n] = uint16(b), in.Weight
		total += in.Weight
		n++
	}
	if total == 0 {
		return bones, [4]float32{1}
	}
	for k := range weights {
		weights[k] /= total
	}
	return bones, weights
}

// BoneWeights gives each point's bones as indices into the skeleton, four of them, with their
// weights; unused places have weight zero.
func (s *Skeleton) BoneWeights(skin [][]BoneWeight) ([][4]uint16, [][4]float32) {
	bones := make([][4]uint16, len(skin))
	weights := make([][4]float32, len(skin))
	for i, influences := range skin {
		for k, in := range influences {
			if k == 4 {
				break
			}
			bones[i][k], weights[i][k] = uint16(s.index[in.Bone]), in.Weight
		}
	}
	return bones, weights
}
