//go:build windows

package main

import (
	"fmt"
	"unsafe"
)

// Acceleration structures: a bottom one for each part of the scene, made smaller after it is built, and a top one for each kind of question.

const (
	maskSolid, maskVeil, maskSky = 1, 2, 4

	accelAlign   = 256
	instanceSize = 64
	// A build cannot be cut short, so large parts are built in pieces. Slow cards build about 20 million triangles a second.
	blasMost = 1 << 20

	buildCompact, buildFastTrace = 2, 4
	cullOff                      = 1
	geometryOpaque               = 1
	geometryOnce                 = 2 // Each triangle is offered once at most: a see-through one must not count twice.
)

type trianglesDesc struct {
	kind, flags               uint32
	transform                 uint64
	indexFormat, vertexFormat uint32
	indexes, vertices         uint32
	index, vertex, stride     uint64
}
type inputs struct {
	kind, flags, count, layout uint32
	// The address of instances on the card, or a pointer to a trianglesDesc.
	instances uint64
}
type inputsTri struct {
	kind, flags, count, layout uint32
	geometry                   *trianglesDesc
}
type buildDesc struct {
	to      uint64
	in      inputs
	from    uint64
	scratch uint64
}
type buildDescTri struct {
	to      uint64
	in      inputsTri
	from    uint64
	scratch uint64
}
type sizes struct{ result, scratch, update uint64 }
type instance struct {
	transform [12]float32
	idMask    uint32
	hitFlags  uint32
	blas      uint64
}

type piece struct {
	b     *buffer
	first int // Its first triangle.
}
type accel struct {
	parts                                     [8][]piece
	solid, sky, lit, world, veil, prop, close *buffer
	built, kept                               uint64 // Bytes before and after compaction.
	ms                                        float64
}

const (
	partProp = 6 // Props once more, alone: places in the air ask for them by themselves.
	partBare = 7 // What stops light without props, for shading.
)

// build makes everything rays can meet.
func (g *gpu) build(s *scene) (*accel, error) {
	a := &accel{}
	for p := range s.parts {
		if s.later && (p == partWorld || p == partDetail) {
			continue
		}
		opaque := p != partLit && p != partVeil
		if err := g.buildPart(a, s, p, s.parts[p].first, s.parts[p].count, opaque); err != nil {
			return a, err
		}
	}
	var err error
	top := func(what string, uses ...use) *buffer {
		if err != nil {
			return nil
		}
		var b *buffer
		b, err = g.topOf(a, what, uses...)
		return b
	}
	a.solid = top("solid", use{partSolid, maskSolid, cullOff}, use{partVeil, maskVeil, cullOff}, use{partSky, maskSky, cullOff})
	a.sky = top("sky", use{partSky, 0xff, cullOff})
	a.lit = top("lit faces", use{partLit, 0xff, 0})
	if !s.later {
		a.world = top("world faces", use{partWorld, 0xff, cullOff}, use{partDetail, 0xff, 0})
	}
	a.veil = top("see-through surfaces", use{partVeil, 0xff, cullOff})
	return a, err
}

// use is a part of the scene in a top structure.
type use struct {
	part int
	mask uint32
	flag uint32
}

func (g *gpu) topOf(a *accel, what string, uses ...use) (*buffer, error) {
	var list []instance
	for _, u := range uses {
		for _, p := range a.parts[u.part] {
			list = append(list, instance{transform: [12]float32{0: 1, 5: 1, 10: 1}, idMask: uint32(p.first) | u.mask<<24, hitFlags: u.flag << 24, blas: p.b.addr})
		}
	}
	return g.buildTop(a, what, list)
}

// split sorts the world's faces by whether they are there from behind.
func (s *scene) split(seen []seenRecord) {
	first := s.parts[partWorld].first
	all := s.tris[first : first+s.parts[partWorld].count+s.parts[partDetail].count]
	var back []tri
	n := 0
	for _, t := range all {
		if int(t.What) < len(seen) && seen[t.What].Behind != 0 {
			back = append(back, t)
		} else {
			all[n] = t
			n++
		}
	}
	copy(all[n:], back)
	s.parts[partWorld].count = n
	s.parts[partDetail].first, s.parts[partDetail].count = first+n, len(back)
}

// wantWorld makes the tree of world faces from records that say which are not there from behind.
func (t *tracer) wantWorld(seen []seenRecord) error {
	s, a := t.s, t.a
	s.split(seen)
	for _, p := range []int{partWorld, partDetail} {
		for _, x := range a.parts[p] {
			t.g.free(x.b)
		}
		a.parts[p] = nil
	}
	t.g.free(a.world)
	a.world = nil
	first, n := s.parts[partWorld].first, s.parts[partWorld].count+s.parts[partDetail].count
	if err := t.g.write("tris", t.held["tris"], uint64(first)*uint64(unsafe.Sizeof(tri{})), bytesOf(s.tris[first:first+n])); err != nil {
		return err
	}
	for _, p := range []int{partWorld, partDetail} {
		if err := t.g.buildPart(a, s, p, s.parts[p].first, s.parts[p].count, true); err != nil {
			return err
		}
	}
	var err error
	a.world, err = t.g.topOf(a, "world faces", use{partWorld, 0xff, cullOff}, use{partDetail, 0xff, 0})
	return err
}

// wantProps makes the tree of props alone, once something asks for it.
func (g *gpu) wantProps(a *accel, s *scene) (err error) {
	if a.prop != nil {
		return nil
	}
	if a.parts[partProp] == nil {
		if err = g.buildPart(a, s, partProp, s.props, s.parts[partSolid].count-s.props, true); err != nil {
			return err
		}
	}
	a.prop, err = g.topOf(a, "props", use{partProp, 0xff, 0})
	return err
}

// wantClose makes the tree for shading: props can only be met from outside there.
func (g *gpu) wantClose(a *accel, s *scene) (err error) {
	if a.close != nil {
		return nil
	}
	if err = g.wantProps(a, s); err != nil {
		return err
	}
	if a.parts[partBare] == nil {
		if err = g.buildPart(a, s, partBare, 0, s.props, true); err != nil {
			return err
		}
	}
	a.close, err = g.topOf(a, "what is close", use{partBare, 0xff, cullOff}, use{partProp, 0xff, 0})
	return err
}

func (g *gpu) freeAccel(a *accel) {
	if a == nil {
		return
	}
	for _, p := range a.parts {
		for _, x := range p {
			g.free(x.b)
		}
	}
	for _, b := range []*buffer{a.solid, a.sky, a.lit, a.world, a.veil, a.prop, a.close} {
		g.free(b)
	}
}

func (g *gpu) buildPart(a *accel, s *scene, part, first, count int, opaque bool) error {
	for count > 0 {
		n := min(count, blasMost)
		b, err := g.buildTriangles(a, s.tris[first:first+n], opaque)
		if err != nil {
			return err
		}
		a.parts[part] = append(a.parts[part], piece{b, first})
		first, count = first+n, count-n
	}
	return nil
}

func (g *gpu) buildTriangles(a *accel, t []tri, opaque bool) (*buffer, error) {
	what := fmt.Sprintf("a tree of %d triangles", len(t))
	v := make([]vec3, len(t)*3)
	spread(len(t), func(from, to int) {
		for i := from; i < to; i++ {
			v[i*3] = t[i].A
			for k := 0; k < 3; k++ {
				v[i*3+1][k], v[i*3+2][k] = t[i].A[k]+t[i].U[k], t[i].A[k]+t[i].V[k]
			}
		}
	})
	vb, err := g.upload(what, bytesOf(v))
	if err != nil {
		return nil, err
	}
	defer g.free(vb)
	geo := &trianglesDesc{vertexFormat: 6, vertices: uint32(len(v)), vertex: vb.addr, stride: 12, flags: geometryOnce}
	if opaque {
		geo.flags = geometryOpaque
	}
	d := &buildDescTri{in: inputsTri{kind: 1, flags: buildCompact | buildFastTrace, count: 1, geometry: geo}}
	var z sizes
	g.dev.call(63, uintptr(unsafe.Pointer(&d.in)), uintptr(unsafe.Pointer(&z)))
	if z.result == 0 {
		return nil, g.failBuild(what)
	}
	big, err := g.buffer(what, z.result, heapDefault, flagUAV, stateAccel)
	if err != nil {
		return nil, err
	}
	defer func() { g.free(big) }()
	scratch, err := g.buffer(what, max(z.scratch, 1), heapDefault, flagUAV)
	if err != nil {
		return nil, err
	}
	defer g.free(scratch)
	size, err := g.buffer(what, 256, heapDefault, flagUAV)
	if err != nil {
		return nil, err
	}
	defer g.free(size)
	d.to, d.scratch = big.addr, scratch.addr
	after := &struct {
		to   uint64
		kind uint32
	}{to: size.addr}
	ms, err := g.run(what, func(l *com) {
		change(l, vb, stateCommon, stateRead)
		change(l, scratch, stateCommon, stateUAV)
		change(l, size, stateCommon, stateUAV)
		l.call(72, uintptr(unsafe.Pointer(d)), 0, 0)
		settle(l, big)
		l.call(73, uintptr(unsafe.Pointer(after)), 1, uintptr(unsafe.Pointer(&big.addr)))
		change(l, size, stateUAV, stateCopySource)
		l.call(15, uintptr(unsafe.Pointer(g.down.res)), 0, uintptr(unsafe.Pointer(size.res)), 0, 8)
	})
	if err != nil {
		return nil, err
	}
	a.ms += ms
	small := viewOf[uint64](g.down.mem)[0]
	a.built += big.size
	if small == 0 || small >= z.result {
		a.kept += big.size
		out := big
		big = nil
		return out, nil
	}
	out, err := g.buffer(what, small, heapDefault, flagUAV, stateAccel)
	if err != nil {
		return nil, err
	}
	ms, err = g.run(what, func(l *com) {
		l.call(74, uintptr(out.addr), uintptr(big.addr), 1)
		settle(l, out)
	})
	if err != nil {
		g.free(out)
		return nil, err
	}
	a.ms += ms
	a.kept += out.size
	return out, nil
}

func (g *gpu) failBuild(what string) error {
	if err := g.complaints(what); err != nil {
		return err
	}
	return fmt.Errorf("Direct3D will not build %s", what)
}

// buildTop makes a top structure. One without instances is fine: nothing in it is ever met.
func (g *gpu) buildTop(a *accel, what string, list []instance) (*buffer, error) {
	what = "the top tree of " + what
	if len(list) == 0 {
		list = make([]instance, 0, 1)
	}
	up, err := g.buffer(what, uint64(max(1, len(list))*instanceSize), heapUpload, 0)
	if err != nil {
		return nil, err
	}
	defer g.free(up)
	copy(up.mem, bytesOf(list))
	d := &buildDesc{in: inputs{kind: 0, flags: buildFastTrace, count: uint32(len(list)), instances: up.addr}}
	var z sizes
	g.dev.call(63, uintptr(unsafe.Pointer(&d.in)), uintptr(unsafe.Pointer(&z)))
	if z.result == 0 {
		return nil, g.failBuild(what)
	}
	out, err := g.buffer(what, z.result, heapDefault, flagUAV, stateAccel)
	if err != nil {
		return nil, err
	}
	scratch, err := g.buffer(what, max(z.scratch, 1), heapDefault, flagUAV)
	if err != nil {
		g.free(out)
		return nil, err
	}
	defer g.free(scratch)
	d.to, d.scratch = out.addr, scratch.addr
	ms, err := g.run(what, func(l *com) {
		change(l, scratch, stateCommon, stateUAV)
		l.call(72, uintptr(unsafe.Pointer(d)), 0, 0)
		settle(l, out)
	})
	if err != nil {
		g.free(out)
		return nil, err
	}
	a.ms += ms
	return out, nil
}
