package source2

import "testing"

// MaterialMeshes keeps the full-detail triangles of each material, with only the vertices they
// use, numbered from 0, and their UVs.
func TestMaterialMeshes(t *testing.T) {
	model, err := LoadModel(SampleHero())
	if err != nil {
		t.Fatal(err)
	}
	meshes, err := model.MaterialMeshes()
	if err != nil {
		t.Fatal(err)
	}
	if len(meshes) != 2 || meshes[0].Material != "models/sample/body.vmat" || meshes[1].Material != "models/sample/gun.vmat" {
		t.Fatalf("got %d meshes", len(meshes))
	}
	for _, m := range meshes {
		if len(m.Positions) == 0 || len(m.UVs) != len(m.Positions) || len(m.Indices) == 0 || len(m.Indices)%3 != 0 {
			t.Fatalf("%s: %d positions, %d UVs, %d indices", m.Material, len(m.Positions), len(m.UVs), len(m.Indices))
		}
		used := make([]bool, len(m.Positions))
		for _, i := range m.Indices {
			if int(i) >= len(m.Positions) {
				t.Fatalf("%s: index %d of %d vertices", m.Material, i, len(m.Positions))
			}
			used[i] = true
		}
		for i, u := range used {
			if !u {
				t.Fatalf("%s: vertex %d is kept but no triangle uses it", m.Material, i)
			}
		}
	}
}
