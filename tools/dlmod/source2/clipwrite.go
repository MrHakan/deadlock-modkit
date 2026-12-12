package source2

import (
	"encoding/binary"
	"errors"
	"fmt"
	"math"
)

// Writing animation clips: dlmod changes a clip's poses and writes it back in the game's own
// compressed layout, keeping its events, curves, root motion and sync track. Each frame holds, per
// track that moves, a rotation in 48 bits (three components of 15 bits, the largest left out), a
// position in three 16-bit steps of the track's range and a scale in one.

// AllFrames decodes every frame of the clip.
func (c *Clip) AllFrames() ([][]BonePose, error) {
	out := make([][]BonePose, c.Frames)
	for f := range out {
		pose, err := c.Frame(f)
		if err != nil {
			return nil, err
		}
		out[f] = pose
	}
	return out, nil
}

// encodeQuaternion is decodeQuaternion's inverse.
func encodeQuaternion(q [4]float64) [3]uint16 {
	q = normalizeQuaternion(q)
	largest := 0
	for i := 1; i < 4; i++ {
		if math.Abs(q[i]) > math.Abs(q[largest]) {
			largest = i
		}
	}
	if q[largest] < 0 {
		for i := range q {
			q[i] = -q[i]
		}
	}
	var rest [3]float64
	k := 0
	for i := 0; i < 4; i++ {
		if i != largest {
			rest[k] = q[i]
			k++
		}
	}
	lo, length := -1/math.Sqrt2, 2/math.Sqrt2
	var out [3]uint16
	for i, v := range rest {
		out[i] = uint16(math.Max(0, math.Min(0x7fff, math.Round((v-lo)/length*0x7fff))))
	}
	out[0] |= uint16(largest>>1) << 15
	out[1] |= uint16(largest&1) << 15
	return out
}

func normalizeQuaternion(q [4]float64) [4]float64 {
	n := math.Sqrt(q[0]*q[0] + q[1]*q[1] + q[2]*q[2] + q[3]*q[3])
	if n == 0 {
		return [4]float64{0, 0, 0, 1}
	}
	return [4]float64{q[0] / n, q[1] / n, q[2] / n, q[3] / n}
}

// mulQuaternion is a then b: b turns first, in a's frame.
func mulQuaternion(a, b [4]float64) [4]float64 {
	return [4]float64{
		a[3]*b[0] + a[0]*b[3] + a[1]*b[2] - a[2]*b[1],
		a[3]*b[1] - a[0]*b[2] + a[1]*b[3] + a[2]*b[0],
		a[3]*b[2] + a[0]*b[1] - a[1]*b[0] + a[2]*b[3],
		a[3]*b[3] - a[0]*b[0] - a[1]*b[1] - a[2]*b[2],
	}
}

// eulerQuaternion turns x degrees about X, then y about Y, then z about Z.
func eulerQuaternion(degrees [3]float64) [4]float64 {
	q := [4]float64{0, 0, 0, 1}
	for axis := 0; axis < 3; axis++ {
		sin, cos := math.Sincos(degrees[axis] * math.Pi / 360)
		var turn [4]float64
		turn[axis], turn[3] = sin, cos
		q = mulQuaternion(turn, q)
	}
	return q
}

// matrixPose splits a matrix into a rotation, position and uniform scale.
func matrixPose(m mat34) BonePose {
	s := math.Sqrt(m[0]*m[0] + m[4]*m[4] + m[8]*m[8])
	if s == 0 {
		s = 1
	}
	r := func(row, col int) float64 { return m[row*4+col] / s }
	var q [4]float64
	switch trace := r(0, 0) + r(1, 1) + r(2, 2); {
	case trace > 0:
		k := 0.5 / math.Sqrt(trace+1)
		q = [4]float64{(r(2, 1) - r(1, 2)) * k, (r(0, 2) - r(2, 0)) * k, (r(1, 0) - r(0, 1)) * k, 0.25 / k}
	case r(0, 0) > r(1, 1) && r(0, 0) > r(2, 2):
		k := 2 * math.Sqrt(1+r(0, 0)-r(1, 1)-r(2, 2))
		q = [4]float64{0.25 * k, (r(0, 1) + r(1, 0)) / k, (r(0, 2) + r(2, 0)) / k, (r(2, 1) - r(1, 2)) / k}
	case r(1, 1) > r(2, 2):
		k := 2 * math.Sqrt(1+r(1, 1)-r(0, 0)-r(2, 2))
		q = [4]float64{(r(0, 1) + r(1, 0)) / k, 0.25 * k, (r(1, 2) + r(2, 1)) / k, (r(0, 2) - r(2, 0)) / k}
	default:
		k := 2 * math.Sqrt(1+r(2, 2)-r(0, 0)-r(1, 1))
		q = [4]float64{(r(0, 2) + r(2, 0)) / k, (r(1, 2) + r(2, 1)) / k, 0.25 * k, (r(1, 0) - r(0, 1)) / k}
	}
	return BonePose{Rotation: normalizeQuaternion(q), Position: [3]float64{m[3], m[7], m[11]}, Scale: s}
}

// ikTargets are bones the hero graph's IK pulls a hand or foot to, each with that hand or foot.
var ikTargets = [][2]string{
	{"weaponHand_L", "hand_L"}, {"weaponHand_R", "hand_R"},
	{"arm_L_IKTARGET", "hand_L"}, {"arm_R_IKTARGET", "hand_R"},
	{"leg_L_IKTARGET", "ankle_L"}, {"leg_R_IKTARGET", "ankle_R"},
}

// ClipEdit is a change to a clip: how many times as fast it plays (0 or 1 keeps its speed), and
// bones turned through all of it.
type ClipEdit struct {
	Speed float64
	Turns []BoneTurn
}

// BoneTurn turns a bone by X, Y and Z degrees about the model's axes (Z is up), in that order,
// about the bone's own joint. What hangs from the bone turns with it.
type BoneTurn struct {
	Bone    string
	Degrees [3]float64
}

// EditClip changes a compiled clip. The clip's events and sync marks are placed in fractions of
// it, so they keep their place at another speed; its root motion keeps its path and its average
// speeds follow the clip's. Turning bones needs the clip's skeleton, and a clip of whole poses:
// an additive clip only adds to another.
func EditClip(raw []byte, skeleton *AnimSkeleton, edit ClipEdit) ([]byte, error) {
	clip, err := LoadClip(raw)
	if err != nil {
		return nil, err
	}
	frames, err := clip.AllFrames()
	if err != nil {
		return nil, err
	}
	if len(edit.Turns) > 0 {
		if clip.Additive {
			return nil, errors.New("this clip is added over other clips; turn the bone in those instead")
		}
		if skeleton == nil || clip.Tracks() != len(skeleton.Bones) {
			return nil, errors.New("the clip does not fit the hero's skeleton")
		}
		for _, turn := range edit.Turns {
			if frames, err = skeleton.TurnBone(frames, turn.Bone, turn.Degrees); err != nil {
				return nil, err
			}
		}
	}
	return encodeClip(raw, frames, edit.Speed)
}

// TurnBone turns a bone in every frame by x, y and z degrees about the model's axes, in that
// order. The IK targets of the hands and feet it moves move with them, or the game's IK would
// pull them back.
func (s *AnimSkeleton) TurnBone(frames [][]BonePose, bone string, degrees [3]float64) ([][]BonePose, error) {
	b := s.bone(bone)
	if b < 0 {
		return nil, fmt.Errorf("the skeleton has no bone %q", bone)
	}
	turn := eulerQuaternion(degrees)
	out := make([][]BonePose, len(frames))
	for f, pose := range frames {
		if b >= len(pose) {
			return nil, fmt.Errorf("the clip does not animate %s", bone)
		}
		before := s.fullPose(pose)
		after := append([]BonePose{}, before...)
		parent := [4]float64{0, 0, 0, 1}
		if p := s.Parent[b]; p >= 0 {
			parent = matrixPose(s.ModelSpace(before)[p]).Rotation
		}
		// In the parent's space: undo the parent's turn, turn, and turn back.
		inverse := [4]float64{-parent[0], -parent[1], -parent[2], parent[3]}
		local := mulQuaternion(mulQuaternion(inverse, mulQuaternion(turn, parent)), before[b].Rotation)
		after[b].Rotation = normalizeQuaternion(local)
		s.followIK(before, after)
		out[f] = after[:len(pose)]
	}
	return out, nil
}

// fullPose fills in the bones a clip leaves out with their rest.
func (s *AnimSkeleton) fullPose(pose []BonePose) []BonePose {
	out := make([]BonePose, len(s.Bones))
	for i := range out {
		out[i] = s.Rest[i]
		if i < len(pose) {
			out[i] = pose[i]
		}
	}
	return out
}

// followIK moves each IK target whose hand or foot a change moved, keeping where it was from it.
func (s *AnimSkeleton) followIK(before, after []BonePose) {
	old, now := s.ModelSpace(before), s.ModelSpace(after)
	for _, pair := range ikTargets {
		target, end := s.bone(pair[0]), s.bone(pair[1])
		if target < 0 || end < 0 || s.isUnder(end, target) {
			continue
		}
		inv, ok := old[end].inverse()
		if !ok {
			continue
		}
		moved := now[end].mul(inv).mul(old[target])
		if p := s.Parent[target]; p >= 0 {
			// The target's parent may have moved too.
			parentNow := s.ModelSpace(after)[p]
			pinv, ok := parentNow.inverse()
			if !ok {
				continue
			}
			moved = pinv.mul(moved)
		}
		local := matrixPose(moved)
		local.Scale = after[target].Scale
		after[target] = local
	}
}

// isUnder is true when bone is child or descendant of ancestor, or the same bone.
func (s *AnimSkeleton) isUnder(bone, ancestor int) bool {
	for b := bone; b >= 0; b = s.Parent[b] {
		if b == ancestor {
			return true
		}
	}
	return false
}

// encodeClip writes the compiled clip raw again with new poses, one per frame and track, played
// speed times as fast (0 keeps the speed). Everything else in it stays.
func encodeClip(raw []byte, frames [][]BonePose, speed float64) ([]byte, error) {
	res, err := DecodeResource(raw)
	if err != nil {
		return nil, err
	}
	at := -1
	for i, b := range res.Blocks {
		if b.Type == "DATA" {
			at = i
		}
	}
	if at < 0 {
		return nil, errors.New("no DATA block")
	}
	v, format, err := ReadKV3(res.Blocks[at].Data)
	if err != nil {
		return nil, err
	}
	data, settings, offsets := v.Get("m_compressedPoseData"), v.Get("m_trackCompressionSettings"), v.Get("m_compressedPoseOffsets")
	if data == nil || settings == nil || offsets == nil {
		return nil, errors.New("not an animation clip")
	}
	if n := int(numberOf(v.Get("m_nNumFrames"))); n != len(frames) || len(offsets.Items) != n {
		return nil, fmt.Errorf("the clip has %d frames, not %d", n, len(frames))
	}
	tracks := len(settings.Items)
	for f, pose := range frames {
		if len(pose) != tracks {
			return nil, fmt.Errorf("frame %d has %d bones, the clip %d", f, len(pose), tracks)
		}
	}
	type layout struct {
		staticRot, staticPos, staticScale bool
		start, length                     [3]float64
		scaleStart, scaleLength           float64
	}
	plan := make([]layout, tracks)
	for t := range plan {
		first := frames[0][t]
		l := layout{staticRot: true, staticPos: true, staticScale: true, start: first.Position, scaleStart: first.Scale}
		hi, scaleHi := first.Position, first.Scale
		for _, pose := range frames {
			p := pose[t]
			if !sameRotation(p.Rotation, first.Rotation) {
				l.staticRot = false
			}
			for k := 0; k < 3; k++ {
				l.start[k], hi[k] = math.Min(l.start[k], p.Position[k]), math.Max(hi[k], p.Position[k])
			}
			l.scaleStart, scaleHi = math.Min(l.scaleStart, p.Scale), math.Max(scaleHi, p.Scale)
		}
		for k := 0; k < 3; k++ {
			l.length[k] = hi[k] - l.start[k]
			if l.length[k] > 1e-6 {
				l.staticPos = false
			}
		}
		l.scaleLength = scaleHi - l.scaleStart
		l.staticScale = l.scaleLength <= 1e-6
		// Keep the clip's own ranges while the poses fit in them, so what did not change stays
		// exactly as it was.
		s := settings.Items[t]
		for k, key := range []string{"m_translationRangeX", "m_translationRangeY", "m_translationRangeZ"} {
			if start, length, ok := rangeOf(s.Get(key)); ok && !l.staticPos && within(l.start[k], hi[k], start, length) {
				l.start[k], l.length[k] = start, length
			}
		}
		if start, length, ok := rangeOf(s.Get("m_scaleRange")); ok && !l.staticScale && within(l.scaleStart, scaleHi, start, length) {
			l.scaleStart, l.scaleLength = start, length
		}
		plan[t] = l
	}
	var words []uint16
	for f, pose := range frames {
		setItemNumber(offsets.Items[f], float64(len(words)))
		for t, l := range plan {
			p := pose[t]
			if !l.staticRot {
				q := encodeQuaternion(p.Rotation)
				words = append(words, q[:]...)
			}
			if !l.staticPos {
				for k := 0; k < 3; k++ {
					words = append(words, step(p.Position[k], l.start[k], l.length[k]))
				}
			}
			if !l.staticScale {
				words = append(words, step(p.Scale, l.scaleStart, l.scaleLength))
			}
		}
	}
	bytes := make([]byte, 2*len(words))
	for i, w := range words {
		binary.LittleEndian.PutUint16(bytes[2*i:], w)
	}
	if data.Kind == Array {
		items := make([]*Value, len(bytes))
		kind := Uint32
		if len(data.Items) > 0 {
			kind = data.Items[0].Kind
		}
		for i, b := range bytes {
			items[i] = &Value{Kind: kind}
			setItemNumber(items[i], float64(b))
		}
		data.Items = items
	} else {
		data.Kind, data.Blob = Blob, bytes
	}
	for t, l := range plan {
		s := settings.Items[t]
		axes := []string{"m_translationRangeX", "m_translationRangeY", "m_translationRangeZ"}
		for k, key := range axes {
			setRange(s, key, l.start[k], l.length[k])
		}
		setRange(s, "m_scaleRange", l.scaleStart, l.scaleLength)
		if q := s.Get("m_constantRotation"); q != nil && len(q.Items) == 4 {
			rot := frames[0][t].Rotation
			for k := 0; k < 4; k++ {
				setFloat(q.Items[k], rot[k])
			}
		} else if l.staticRot {
			return nil, fmt.Errorf("track %d has no constant rotation to keep", t)
		}
		setBool(s, "m_bIsRotationStatic", l.staticRot)
		setBool(s, "m_bIsTranslationStatic", l.staticPos)
		setBool(s, "m_bIsScaleStatic", l.staticScale)
	}
	if speed > 0 && speed != 1 {
		d := v.Get("m_flDuration")
		if d == nil || numberOf(d) <= 0 {
			return nil, errors.New("the clip has no length to change")
		}
		setFloat(d, numberOf(d)/speed)
		if root := v.Get("m_rootMotion"); root != nil {
			for _, key := range []string{"m_flAverageLinearVelocity", "m_flAverageAngularVelocityRadians"} {
				if f := root.Get(key); f != nil {
					setFloat(f, numberOf(f)*speed)
				}
			}
		}
	}
	encoded, err := WriteKV3(v, format)
	if err != nil {
		return nil, err
	}
	blocks := append([]Block{}, res.Blocks...)
	blocks[at] = Block{Type: "DATA", Data: encoded}
	out := &Resource{Version: res.Version, Blocks: blocks, Streaming: res.Streaming}
	return out.Encode(), nil
}

func rangeOf(r *Value) (start, length float64, ok bool) {
	if r == nil || r.Get("m_flRangeStart") == nil || r.Get("m_flRangeLength") == nil {
		return 0, 0, false
	}
	return numberOf(r.Get("m_flRangeStart")), numberOf(r.Get("m_flRangeLength")), true
}

func within(lo, hi, start, length float64) bool {
	const slack = 1e-5
	return length > 0 && lo >= start-slack && hi <= start+length+slack
}

func step(v, start, length float64) uint16 {
	if length <= 0 {
		return 0
	}
	return uint16(math.Max(0, math.Min(0xffff, math.Round((v-start)/length*0xffff))))
}

// sameRotation compares two rotations, which a clip stores as 32-bit numbers not quite of length 1.
func sameRotation(a, b [4]float64) bool {
	a, b = normalizeQuaternion(a), normalizeQuaternion(b)
	dot := a[0]*b[0] + a[1]*b[1] + a[2]*b[2] + a[3]*b[3]
	return math.Abs(dot) > 1-1e-12
}

func setRange(s *Value, key string, start, length float64) {
	r := s.Get(key)
	if r == nil {
		return
	}
	if v := r.Get("m_flRangeStart"); v != nil {
		setFloat(v, start)
	}
	if v := r.Get("m_flRangeLength"); v != nil {
		setFloat(v, length)
	}
}

// setItemNumber stores a number in a value of any number kind.
func setItemNumber(v *Value, n float64) {
	switch v.Kind {
	case Float32, Float64:
		v.F = n
	case Uint16, Uint32, Uint64:
		v.U = uint64(n)
	default:
		if v.Kind == Null {
			v.Kind = Int32
		}
		v.I = int64(n)
	}
}
