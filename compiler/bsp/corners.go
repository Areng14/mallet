package main

import (
	"math"
	"slices"
)

// The parts of the file, as they are before they are packed.

type node struct {
	plane               int32
	kids                [2]int32
	mins, maxs          vec
	firstFace, numFaces int32
}

type leaf struct {
	contents, cluster, area int32
	mins, maxs              vec
	firstFace, numFaces     int32
	firstBrush, numBrushes  int32
	water                   int32
}

type face struct {
	plane, side, onNode int32
	firstEdge, numEdges int32
	texinfo, disp       int32
	area                float64
	mins, size          [2]float64
	orig                int32
	prims, firstPrim    int32
	smoothing           float64
}

type prim struct{ first, count int32 }

type outModel struct {
	box                           box
	headnode, firstFace, numFaces int32
}

// corners holds the points and edges of the file, each once.
type corners struct {
	verts     []vec
	vertAt    map[int64]int32
	vertNext  []int32
	edges     [][2]int32
	edgeAt    map[uint64][2]int32 // the first and last edge between two points that only one face uses yet
	edgeNext  []int32
	surfedges []int32
}

func cellOf(x float64) int64 { return int64(math.Floor(x/8)) + 16384 }

func snapped(x float64) float64 {
	if r := round(x); math.Abs(r-x) < 0.01 {
		return plus0(r)
	}
	return x
}

func (c *corners) vert(p *vec) int32 {
	q := vec{snapped(p[0]), snapped(p[1]), snapped(p[2])}
	var lo, hi, at [3]int64
	for i, x := range q {
		lo[i], hi[i], at[i] = cellOf(x-0.05), cellOf(x+0.05), cellOf(x)
	}
	best := int32(-1)
	for i := lo[0]; i <= hi[0]; i++ {
		for j := lo[1]; j <= hi[1]; j++ {
			for k := lo[2]; k <= hi[2]; k++ {
				v, ok := c.vertAt[(i*32768+j)*32768+k]
				for ; ok && v >= 0; v = c.vertNext[v] {
					if best >= 0 && v >= best {
						continue
					}
					d := c.verts[v].sub(q)
					if d.dot(d) < 0.0025 {
						best = v
					}
				}
			}
		}
	}
	if best >= 0 {
		return best
	}
	k, n := (at[0]*32768+at[1])*32768+at[2], int32(len(c.verts))
	old, ok := c.vertAt[k]
	if !ok {
		old = -1
	}
	c.vertAt[k] = n
	c.verts = append(c.verts, q)
	c.vertNext = append(c.vertNext, old)
	return n
}

// edge may be shared by two faces that run along it in opposite directions.
func (c *corners) edge(a, b int32) int32 {
	back := uint64(b)<<32 | uint64(a)
	if e, ok := c.edgeAt[back]; ok {
		if e[0] == e[1] {
			delete(c.edgeAt, back)
		} else {
			c.edgeAt[back] = [2]int32{c.edgeNext[e[0]], e[1]}
		}
		return -e[0]
	}
	i, k := int32(len(c.edges)), uint64(a)<<32|uint64(b)
	c.edges = append(c.edges, [2]int32{a, b})
	c.edgeNext = append(c.edgeNext, -1)
	if e, ok := c.edgeAt[k]; ok {
		c.edgeNext[e[1]] = i
		c.edgeAt[k] = [2]int32{e[0], i}
	} else {
		c.edgeAt[k] = [2]int32{i, i}
	}
	return i
}

func (c *corners) points(l []int32) []vec {
	o := make([]vec, len(l))
	for i, v := range l {
		o[i] = c.verts[v]
	}
	return o
}

// shown is a surface ready for the file: everything about it that does not depend on what was written before.
type shown struct {
	loop []int32
	tris []int32
	face face
}

// look works out how a surface goes into the file. The game wants its corners clockwise from the front.
func (b *builder) look(planes []facing, loop []int32, x *out, node, real bool) shown {
	s := shown{loop: reversed(loop)}
	pts := b.points(s.loop)
	if real {
		start, tris := turned(pts, &planes[x.plane].n)
		if s.tris = tris; start > 0 {
			s.loop = append(slices.Clone(s.loop[start:]), s.loop[:start]...)
			pts = b.points(s.loop)
		}
	}
	w := &x.work.sides[x.from]
	tex := w.texinfo
	if x.below {
		tex = w.under
	}
	t := &b.texinfo[tex]
	f := &s.face
	*f = face{plane: int32(x.plane), side: int32(x.plane & 1), numEdges: int32(len(pts)), texinfo: int32(tex), disp: -1, area: area(pts), smoothing: w.side.smoothing}
	if node {
		f.onNode = 1
	}
	if !t.dark() {
		for a := range 2 {
			lo, hi := inf, -inf
			g := t.light[a*4 : a*4+4]
			for i := range pts {
				v := &pts[i]
				q := float64(g[0]*v[0]) + float64(g[1]*v[1]) + float64(g[2]*v[2]) + g[3]
				if q < lo {
					lo = q
				}
				if q > hi {
					hi = q
				}
			}
			f.mins[a] = math.Floor(lo + 0.001)
			f.size[a] = math.Ceil(hi-0.001) - f.mins[a]
		}
	}
	return s
}

func (b *builder) emit(s *shown, orig int, real bool) {
	f := s.face
	f.firstEdge, f.orig = int32(len(b.surfedges)), int32(orig)
	for i, v := range s.loop {
		n := i + 1
		if n == len(s.loop) {
			n = 0
		}
		b.surfedges = append(b.surfedges, b.edge(v, s.loop[n]))
	}
	if !real {
		b.orig = append(b.orig, f)
		return
	}
	if s.tris != nil {
		f.prims, f.firstPrim = 1, int32(len(b.prims))
		b.prims = append(b.prims, prim{int32(len(b.primIndex)), int32(len(s.tris))})
		b.primIndex = append(b.primIndex, s.tris...)
	}
	b.faces = append(b.faces, f)
}

// turned: the game fills a face like a fan from its first corner. That misses points in the middle of an edge beside that
// corner, so another corner is picked, or the triangles are listed when none will do.
func turned(p []vec, n *vec) (int, []int32) {
	c := len(p)
	bend := func(a, b, d int) float64 {
		u, v := p[b].sub(p[a]), p[d].sub(p[b])
		return u.cross(v).dot(*n) / orElse(u.len()*v.len(), 1)
	}
	corner, all := make([]bool, c), true
	for i := range p {
		corner[i] = math.Abs(bend((i+c-1)%c, i, (i+1)%c)) > 1e-3
		all = all && corner[i]
	}
	if all {
		return 0, nil
	}
	for i := range p {
		if corner[i] && corner[(i+1)%c] && corner[(i+c-1)%c] {
			return i, nil
		}
	}
	// Cuts off the ear with the widest smallest angle each time.
	left, tris := make([]int, c), []int32{}
	for i := range left {
		left[i] = i
	}
	add := func(a, b, c int) { tris = append(tris, int32(a), int32(b), int32(c)) }
	for len(left) > 3 {
		best, top, k := -1, 1e-4, len(left)
		for i, m := range left {
			l, r := left[(i+k-1)%k], left[(i+1)%k]
			q := min(math.Abs(bend(l, m, r)), math.Abs(bend(m, r, l)), math.Abs(bend(r, l, m)))
			// What stays must not become a line.
			if q > top && slices.ContainsFunc(left, func(k int) bool { return k != l && k != m && k != r && math.Abs(bend(l, r, k)) > 1e-3 }) {
				top, best = q, i
			}
		}
		if best < 0 {
			break
		}
		add(left[(best+k-1)%k], left[best], left[(best+1)%k])
		left = slices.Delete(left, best, best+1)
	}
	for i := 2; i < len(left); i++ {
		add(left[0], left[i-1], left[i])
	}
	return 0, tris
}

// tidy leaves out corners that came out as the same point.
func tidy(l []int32) []int32 {
	o := make([]int32, 0, len(l))
	for i, v := range l {
		if v != l[(i+1)%len(l)] {
			o = append(o, v)
		}
	}
	if len(o) > 2 {
		return o
	}
	return l
}
