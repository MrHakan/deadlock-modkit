package source2

import (
	"math"
	"strings"
	"testing"
)

func testSkeleton(t *testing.T) *AnimSkeleton {
	t.Helper()
	s, err := LoadAnimSkeleton(SampleSkeleton())
	if err != nil {
		t.Fatal(err)
	}
	return s
}

func testClip(t *testing.T, _ *AnimSkeleton, additive bool) []byte {
	t.Helper()
	raw := SampleClip(additive)
	if _, err := LoadClip(raw); err != nil {
		t.Fatal(err)
	}
	return raw
}

func TestEncodeQuaternion(t *testing.T) {
	for _, q := range [][4]float64{{0, 0, 0, 1}, {0.5, -0.5, 0.5, -0.5}, {0.9, 0.1, -0.3, 0.2}, {-0.1, 0.95, 0.2, 0.1}, {0.2, 0.3, -0.92, 0.1}} {
		q = normalizeQuaternion(q)
		d := encodeQuaternion(q)
		back := decodeQuaternion(d[:])
		dot := math.Abs(q[0]*back[0] + q[1]*back[1] + q[2]*back[2] + q[3]*back[3])
		if dot < 1-1e-8 {
			t.Errorf("%v came back as %v", q, back)
		}
		if again := encodeQuaternion(back); again != d {
			t.Errorf("%v encodes as %04x, then as %04x", q, d, again)
		}
	}
}

func TestEditClipSpeed(t *testing.T) {
	s := testSkeleton(t)
	raw := testClip(t, s, false)
	before, _ := LoadClip(raw)
	frames, _ := before.AllFrames()
	out, err := EditClip(raw, nil, ClipEdit{Speed: 2})
	if err != nil {
		t.Fatal(err)
	}
	clip, err := LoadClip(out)
	if err != nil {
		t.Fatal(err)
	}
	if clip.Frames != 3 || math.Abs(clip.Duration-0.5) > 1e-6 {
		t.Fatalf("%d frames over %v s, want 3 over 0.5", clip.Frames, clip.Duration)
	}
	after, _ := clip.AllFrames()
	for f := range frames {
		for b := range frames[f] {
			if frames[f][b] != after[f][b] {
				t.Fatalf("frame %d bone %d changed: %v to %v", f, b, frames[f][b], after[f][b])
			}
		}
	}
	v, _ := resourceData(out)
	root := v.Get("m_rootMotion")
	if numberOf(root.Get("m_flAverageLinearVelocity")) != 200 || numberOf(root.Get("m_flAverageAngularVelocityRadians")) != 1 {
		t.Errorf("root motion speeds did not double: %v", root)
	}
	if got := numberOf(v.Get("m_events").Items[0].Get("m_flStartTime").Get("m_flValue")); got != 0.5 {
		t.Errorf("the event moved to %v of the clip", got)
	}
}

func TestEditClipTurn(t *testing.T) {
	s := testSkeleton(t)
	raw := testClip(t, s, false)
	before, _ := LoadClip(raw)
	old, _ := before.AllFrames()
	out, err := EditClip(raw, s, ClipEdit{Turns: []BoneTurn{{"spine", [3]float64{0, 0, 90}}}})
	if err != nil {
		t.Fatal(err)
	}
	clip, err := LoadClip(out)
	if err != nil {
		t.Fatal(err)
	}
	now, _ := clip.AllFrames()
	near := func(a, b [3]float64) bool {
		return math.Abs(a[0]-b[0]) < 0.05 && math.Abs(a[1]-b[1]) < 0.05 && math.Abs(a[2]-b[2]) < 0.05
	}
	for f := range old {
		was, is := s.ModelSpace(old[f]), s.ModelSpace(now[f])
		pivot := position(was[1])
		// A quarter turn about Z, up, through the spine's joint.
		rel := position(was[3])
		rel = [3]float64{rel[0] - pivot[0], rel[1] - pivot[1], rel[2] - pivot[2]}
		want := [3]float64{pivot[0] - rel[1], pivot[1] + rel[0], pivot[2] + rel[2]}
		if hand := position(is[3]); !near(hand, want) {
			t.Errorf("frame %d: the hand is at %v, want %v", f, hand, want)
		}
		if target := position(is[4]); !near(target, position(is[3])) {
			t.Errorf("frame %d: the weapon hand's target is at %v, the hand at %v", f, target, position(is[3]))
		}
		if foot := position(is[6]); !near(foot, position(was[6])) {
			t.Errorf("frame %d: the foot's target moved from %v to %v", f, position(was[6]), foot)
		}
		if !near(position(is[1]), pivot) {
			t.Errorf("frame %d: the spine's joint moved", f)
		}
	}
	if _, err := EditClip(raw, s, ClipEdit{Turns: []BoneTurn{{"tail", [3]float64{10, 0, 0}}}}); err == nil || !strings.Contains(err.Error(), "tail") {
		t.Errorf("a missing bone gave %v", err)
	}
	if _, err := EditClip(testClip(t, s, true), s, ClipEdit{Turns: []BoneTurn{{"spine", [3]float64{10, 0, 0}}}}); err == nil {
		t.Error("an additive clip's bones turned")
	}
}
