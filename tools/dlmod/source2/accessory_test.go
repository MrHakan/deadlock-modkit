package source2

import (
	"bytes"
	"math"
	"strings"
	"testing"
)

// hatOBJ is a 20 cm box with its origin at the middle of its bottom, in metres, Y up.
const hatOBJ = `o hat
v -0.1 0 -0.1
v 0.1 0 -0.1
v 0.1 0 0.1
v -0.1 0 0.1
v -0.1 0.2 -0.1
v 0.1 0.2 -0.1
v 0.1 0.2 0.1
v -0.1 0.2 0.1
usemtl felt
f 1 2 3
f 1 3 4
f 5 6 7
f 5 7 8
f 1 2 6
f 1 6 5
f 4 3 7
f 4 7 8
`

// beltOBJ is a ring at the sample hero's waist, in the hero's own space: Y up, metres.
const beltOBJ = `o belt
v 0.12 1.0 0
v 0 1.0 0.12
v -0.12 1.0 0
v 0 1.0 -0.12
v 0.12 1.06 0
v 0 1.06 0.12
v -0.12 1.06 0
v 0 1.06 -0.12
f 1 2 6
f 1 6 5
f 2 3 7
f 2 7 6
f 3 4 8
f 3 8 7
f 4 1 5
f 4 5 8
`

func loadTestMesh(t *testing.T, name, text string) *ImportedMesh {
	t.Helper()
	mesh, err := LoadMesh(name, []byte(text), nil)
	if err != nil {
		t.Fatal(err)
	}
	return mesh
}

// Accessories are added after the hero's own vertices, which stay byte for byte; a hat on the
// head bone sits on it and follows only it, and a belt in the hero's space follows the body
// around it.
func TestAddAccessories(t *testing.T) {
	raw := SampleHero()
	before, err := LoadModel(raw)
	if err != nil {
		t.Fatal(err)
	}
	hat := Accessory{Name: "Hat", Mesh: loadTestMesh(t, "hat.obj", hatOBJ), Bone: "HEAD", Offset: [3]float64{0, 0, 2}}
	belt := Accessory{Name: "Belt", Mesh: loadTestMesh(t, "belt.obj", beltOBJ)}
	result, err := AddAccessories(raw, "models/sample/hero.vmdl", []Accessory{hat, belt})
	if err != nil {
		t.Fatal(err)
	}
	if result.Vertices != 16 {
		t.Fatalf("%d vertices added, want 16", result.Vertices)
	}
	for _, file := range []string{"models/dlmod/hero/accessories/hat_felt.vmat_c", "models/dlmod/hero/accessories/hat_felt_color.vtex_c"} {
		if result.Files[file] == nil {
			var names []string
			for name := range result.Files {
				names = append(names, name)
			}
			t.Fatalf("no %s among %v", file, names)
		}
	}
	after, err := LoadModel(result.Files["models/sample/hero.vmdl_c"])
	if err != nil {
		t.Fatal(err)
	}
	if len(after.Meshes) != len(before.Meshes) {
		t.Fatalf("%d meshes, want %d", len(after.Meshes), len(before.Meshes))
	}
	var target *Mesh
	for i, mesh := range after.Meshes {
		old := before.Meshes[i]
		if mesh.VertexBuffers[0].Count == old.VertexBuffers[0].Count {
			continue
		}
		if target != nil {
			t.Fatal("two meshes of one level of detail got the accessories")
		}
		target = mesh
		vb, oldVB := mesh.VertexBuffers[0], old.VertexBuffers[0]
		if vb.Count != oldVB.Count+16 || !bytes.Equal(vb.Data[:len(oldVB.Data)], oldVB.Data) {
			t.Fatalf("%s: %d vertices, want %d with the hero's unchanged", mesh.Name, vb.Count, oldVB.Count+16)
		}
		if !bytes.Equal(mesh.IndexBuffers[0].Data[:len(old.IndexBuffers[0].Data)], old.IndexBuffers[0].Data) {
			t.Fatalf("%s: the hero's triangles changed", mesh.Name)
		}
		var materials []string
		for _, d := range mesh.DrawCalls {
			materials = append(materials, d.Material)
		}
		if len(mesh.DrawCalls) != len(old.DrawCalls)+2 || !strings.HasSuffix(materials[len(materials)-2], "/hat_felt.vmat") ||
			!strings.Contains(materials[len(materials)-1], "/belt_") {
			t.Fatalf("draw calls: %v", materials)
		}
		hatCall := mesh.DrawCalls[len(mesh.DrawCalls)-2]
		if hatCall.StartIndex != old.IndexBuffers[0].Count || hatCall.IndexCount != 24 {
			t.Fatalf("the hat draws %d indices from %d", hatCall.IndexCount, hatCall.StartIndex)
		}
	}
	if target == nil {
		t.Fatal("no mesh got the accessories")
	}
	vb := target.VertexBuffers[0]
	positions, err := vb.Floats(vb.Attribute("position", 0))
	if err != nil {
		t.Fatal(err)
	}
	skin, err := vb.Skin()
	if err != nil {
		t.Fatal(err)
	}
	base := vb.Count - 16
	// The hat: the head bone stands at (0, 0, 72); the box's bottom is 2 units above it and it is
	// 0.2 m = 7.9 units tall.
	for i := base; i < base+8; i++ {
		p := positions[i]
		if math.Abs(float64(p[0])) > 4 || math.Abs(float64(p[1])) > 4 || p[2] < 73.9 || p[2] > 81.9 {
			t.Fatalf("hat vertex at %v", p)
		}
		if len(skin[i]) == 0 || target.Bones[skin[i][0].Bone] != "head" || skin[i][0].Weight < 0.99 {
			t.Fatalf("hat vertex follows %v", skin[i])
		}
	}
	// The belt: 1 m up is 39.4 units, by the pelvis at 40.
	for i := base + 8; i < base+16; i++ {
		if p := positions[i]; p[2] < 39 || p[2] > 42 {
			t.Fatalf("belt vertex at %v", p)
		}
		bones := map[string]bool{}
		for _, in := range skin[i] {
			bones[target.Bones[in.Bone]] = true
		}
		if bones["head"] || len(bones) == 0 {
			t.Fatalf("belt vertex follows %v", skin[i])
		}
	}
	if _, err := after.Geometry(); err != nil {
		t.Fatal(err)
	}
}

func TestAccessoryNeedsAKnownBone(t *testing.T) {
	_, err := AddAccessories(SampleHero(), "models/sample/hero.vmdl", []Accessory{{Name: "Hat", Mesh: loadTestMesh(t, "hat.obj", hatOBJ), Bone: "tail"}})
	if err == nil || !strings.Contains(err.Error(), `no bone "tail"`) || !strings.Contains(err.Error(), "head") {
		t.Fatalf("err = %v", err)
	}
}
