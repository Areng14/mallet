package main

import (
	"math"
	"slices"
)

type axis struct {
	axis         vec
	shift, scale float64
}

type disp struct {
	// odd: of a size the game does not know.
	odd              bool
	power            int
	start            vec
	flags            string
	normals, offsets []vec
	distances        []float64
	alphas, tags     []float64
}

type side struct {
	id        float64
	plane     [3]vec
	material  string
	u, v      axis
	lightmap  float64
	smoothing float64
	disp      *disp
}

// object is a brush or an entity. uid is its place in the file, and parent that of the entity a brush belongs to.
type object struct {
	uid, parent int
	id          float64
	solid       bool
	sides       []side
	keys        []pair
	outputs     []output
	extra       []kv
	class       string // in the case the map has it
	block       int    // the instance it came from
}

type pair struct{ k, v string }

type output struct{ name, target, input, param, delay, times string }

func (e *object) key(l string) (string, bool) {
	for i := range e.keys {
		if same(e.keys[i].k, l) {
			return e.keys[i].v, true
		}
	}
	return "", false
}
func (e *object) get(l string) string { v, _ := e.key(l); return v }

// getOr gives d when the key is missing. An empty one stays empty.
func (e *object) getOr(l, d string) string {
	if v, ok := e.key(l); ok {
		return v
	}
	return d
}
func (e *object) vec(l string) vec { return parseVec(e.get(l)) }

// num is the number under a key, or d when it holds none.
func (e *object) num(l string, d float64) float64 {
	if v := e.get(l); v != "" {
		if x := number(v); x == x {
			return x
		}
	}
	return d
}
func (e *object) is(names ...string) bool {
	return slices.ContainsFunc(names, func(n string) bool { return same(e.class, n) })
}

// shape is what the planes of a brush enclose. A face is counter-clockwise from outside, and empty when it is cut away.
type shape struct {
	faces  [][]vec
	planes []plane
	verts  []vec
	edges  [][2]int
	box    box
	valid  bool
}

func planeOf(p *[3]vec) plane {
	n := p[0].sub(p[1]).cross(p[2].sub(p[1])).norm()
	for i := range n {
		if math.Abs(n[i]) > 1-1e-12 {
			var m vec
			m[i] = sign(n[i])
			return plane{m, m[i] * p[1][i]}
		}
	}
	return plane{n, n.dot(p[1])}
}

func shapeOf(sides []side) *shape {
	g := &shape{faces: make([][]vec, len(sides)), planes: make([]plane, len(sides)), box: emptyBox()}
	for i := range sides {
		g.planes[i] = planeOf(&sides[i].plane)
	}
	type edge struct{ a, b, n int }
	var edges []edge
	var one, two [64]vec
	var room [64]int
	for i := range g.planes {
		p := &g.planes[i]
		poly, spare := one[:0], two[:0]
		if !(p.n.len() < 0.5) {
			q := p.quad()
			poly = append(poly, q[:]...)
		}
		for j := 0; j < len(g.planes) && len(poly) > 0; j++ {
			if j == i {
				continue
			}
			o := &g.planes[j]
			// Two sides on one plane: the first keeps the face.
			if o.n.dot(p.n) > 0.999999 && math.Abs(o.d-p.d) < 0.01 {
				if j < i {
					poly = poly[:0]
				}
				continue
			}
			poly, spare = clipTo(spare[:0], poly, o, 1e-5), poly
		}
		idx := room[:0]
		for _, q := range poly {
			for a, x := range q {
				if r := round(x); math.Abs(r-x) < 1e-3 {
					q[a] = plus0(r)
				}
			}
			k := nearest(g.verts, &q)
			if k < 0 {
				k = len(g.verts)
				g.verts = append(g.verts, q)
			}
			if len(idx) == 0 || idx[len(idx)-1] != k {
				idx = append(idx, k)
			}
		}
		for len(idx) > 1 && idx[0] == idx[len(idx)-1] {
			idx = idx[:len(idx)-1]
		}
		if len(idx) < 3 {
			continue
		}
		f := make([]vec, len(idx))
		for m, a := range idx {
			f[m] = g.verts[a]
			b := idx[(m+1)%len(idx)]
			a, b = min(a, b), max(a, b)
			if k := slices.IndexFunc(edges, func(e edge) bool { return e.a == a && e.b == b }); k >= 0 {
				edges[k].n++
			} else {
				edges = append(edges, edge{a, b, 1})
			}
		}
		g.faces[i] = f
	}
	g.valid = len(g.verts) >= 4
	for i := range g.verts {
		g.box.grow(&g.verts[i])
		for _, x := range g.verts[i] {
			g.valid = g.valid && !(math.Abs(x) > huge/2)
		}
	}
	for _, f := range g.faces {
		g.valid = g.valid && len(f) >= 3
	}
	g.edges = make([][2]int, len(edges))
	for i, e := range edges {
		g.edges[i] = [2]int{e.a, e.b}
		g.valid = g.valid && e.n == 2
	}
	return g
}

// nearest finds the first point as good as in the same place, or -1.
func nearest(l []vec, p *vec) int {
	for i := range l {
		if q := &l[i]; math.Abs(q[0]-p[0]) < 0.03 && math.Abs(q[1]-p[1]) < 0.03 && math.Abs(q[2]-p[2]) < 0.03 {
			return i
		}
	}
	return -1
}

// moved places a brush elsewhere, with its textures.
func moved(from []side, m *mat) []side {
	if m.det() < 0 {
		panic("a brush would be turned inside out")
	}
	t := m.shift()
	place := func(a axis) axis {
		w := m.invT(a.axis.mul(1 / a.scale))
		l := orElse(w.len(), 1)
		return axis{w.mul(1 / l).each(func(x float64) float64 { return plus0(round(x*1e6) / 1e6) }), round((a.shift-t.dot(w))*1e4) / 1e4, round(1e6/l) / 1e6}
	}
	out := slices.Clone(from)
	for i := range out {
		s := &out[i]
		for k := range s.plane {
			s.plane[k] = m.point(s.plane[k])
		}
		s.u, s.v = place(s.u), place(s.v)
		if d := s.disp; d != nil {
			c := *d
			n := len(d.normals)
			c.start, c.normals, c.offsets, c.distances = m.point(d.start), make([]vec, n), make([]vec, n), make([]float64, n)
			for k, v := range d.normals {
				w := m.vec(v.mul(d.distances[k]))
				l := w.len()
				c.distances[k], c.offsets[k] = l, m.vec(d.offsets[k])
				if l > 1e-9 {
					c.normals[k] = w.mul(1 / l)
				} else {
					c.normals[k] = m.vec(v).norm()
				}
			}
			s.disp = &c
		}
	}
	return out
}
