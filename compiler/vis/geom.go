package main

import "math"

// onEps: points this close to a plane count as on it. goneEps: a winding that reaches less than this past a plane is
// dropped. Valve's vvis uses 0.01 for both, which loses some views through real slits; doubles allow far less.
const (
	onEps   = 1e-7
	goneEps = 1e-6
	maxPts  = 72
)

type vec struct{ x, y, z float64 }

func (a vec) sub(b vec) vec     { return vec{a.x - b.x, a.y - b.y, a.z - b.z} }
func (a vec) add(b vec) vec     { return vec{a.x + b.x, a.y + b.y, a.z + b.z} }
func (a vec) mul(s float64) vec { return vec{a.x * s, a.y * s, a.z * s} }
func (a vec) dot(b vec) float64 { return a.x*b.x + a.y*b.y + a.z*b.z }
func (a vec) len() float64      { return math.Sqrt(a.dot(a)) }
func (a vec) neg() vec          { return vec{-a.x, -a.y, -a.z} }
func (a vec) cross(b vec) vec {
	return vec{a.y*b.z - a.z*b.y, a.z*b.x - a.x*b.z, a.x*b.y - a.y*b.x}
}

type plane struct {
	n vec
	d float64
}

func (p *plane) at(v *vec) float64 { return v.x*p.n.x + v.y*p.n.y + v.z*p.n.z - p.d }

// winding is a convex polygon; in[i] points into the polygon from the edge i to i+1, once edges() has run. Only the first
// n of p and in count. A large map has millions of them, so each holds no more than it needs.
type winding struct {
	n     int
	edged bool
	p, in []vec
	d     []float64 // room for chop, which writes the distances of what it cuts here
}

// room makes space for n points. What w held is lost.
func (w *winding) room(n int) {
	if n = max(n, 12); len(w.d) < n {
		v := make([]vec, 2*n)
		w.p, w.in, w.d = v[:n:n], v[n:], make([]float64, n)
	}
}

func (w *winding) middle() (c vec) {
	for i := 0; i < w.n; i++ {
		c = c.add(w.p[i])
	}
	return c.mul(1 / float64(w.n))
}

// edges fills in[] for a winding in a plane with normal n. A too short edge gets a zero vector.
func (w *winding) edges(n *vec) {
	if w.edged {
		return
	}
	w.edged = true
	var c vec
	for i := 0; i < w.n; i++ {
		c = c.add(w.p[i])
	}
	c = c.mul(1 / float64(w.n))
	for i := 0; i < w.n; i++ {
		a, b := &w.p[i], &w.p[0]
		if i+1 < w.n {
			b = &w.p[i+1]
		}
		e := n.cross(b.sub(*a))
		l := e.dot(e)
		if l < 1e-8 {
			w.in[i] = vec{}
			continue
		}
		l = 1 / math.Sqrt(l)
		if e.dot(c.sub(*a)) < 0 {
			l = -l
		}
		w.in[i] = e.mul(l)
	}
}

const (
	gone = iota
	whole
	cut
)

// chop keeps the part of w in front of pl. The part is in out only when the answer is cut.
func chop(w *winding, pl *plane, out *winding) int {
	pts := w.p[:w.n]
	out.room(len(pts) + 2)
	d := out.d[:len(pts)]
	lo, hi := math.Inf(1), math.Inf(-1)
	nx, ny, nz, pd := pl.n.x, pl.n.y, pl.n.z, pl.d
	for i := range pts {
		p := &pts[i]
		x := p.x*nx + p.y*ny + p.z*nz - pd
		d[i] = x
		if x < lo {
			lo = x
		}
		if x > hi {
			hi = x
		}
	}
	if hi <= goneEps {
		return gone
	}
	if lo >= -onEps || len(pts)+2 > maxPts {
		return whole
	}
	k := 0
	b := d[0]
	for i := range pts {
		j := i + 1
		if j == len(pts) {
			j = 0
		}
		a := b
		b = d[j]
		if a >= -onEps {
			out.p[k] = pts[i]
			k++
		}
		if a > onEps && b < -onEps || a < -onEps && b > onEps {
			t := a / (a - b)
			p, q := &pts[i], &pts[j]
			out.p[k] = vec{p.x + t*(q.x-p.x), p.y + t*(q.y-p.y), p.z + t*(q.z-p.z)}
			k++
		}
	}
	out.n, out.edged = k, false
	if k < 3 {
		return gone
	}
	return cut
}

// separators lists the planes that bound everything seen from a point of src through pass. sn and pn are the
// normals of the two windings, both along the view. src lies behind pass, pass in front of src. What can be
// seen is in front of every plane, which lies slack farther out than it has to.
func separators(src *winding, sn *vec, pass *winding, pn *vec, slack float64, out []plane) []plane {
	src.edges(sn)
	pass.edges(pn)
	// Through an edge of src and a corner of pass: src on one side, pass on the other.
next:
	for i := 0; i < src.n; i++ {
		in, a := &src.in[i], &src.p[i]
		if *in == (vec{}) {
			continue
		}
		r := math.Inf(-1)
		for j := 0; j < pass.n; j++ {
			v := pass.p[j].sub(*a)
			x, h := in.dot(v), sn.dot(v)
			if h < onEps {
				if x < onEps && h > -goneEps {
					continue
				}
				continue next
			}
			if q := x / h; q > r {
				r = q
			}
		}
		if math.IsInf(r, -1) {
			continue
		}
		l := -1 / math.Sqrt(1+r*r)
		m := vec{(in.x - r*sn.x) * l, (in.y - r*sn.y) * l, (in.z - r*sn.z) * l}
		out = append(out, plane{m, m.dot(*a) - slack})
	}
	// Through an edge of pass and a corner of src.
next2:
	for i := 0; i < pass.n; i++ {
		in, a := &pass.in[i], &pass.p[i]
		if *in == (vec{}) {
			continue
		}
		r := math.Inf(1)
		for j := 0; j < src.n; j++ {
			v := src.p[j].sub(*a)
			x, h := in.dot(v), pn.dot(v)
			if h > -onEps {
				if x < onEps && h < goneEps {
					continue
				}
				continue next2
			}
			if q := x / h; q < r {
				r = q
			}
		}
		if math.IsInf(r, 1) {
			continue
		}
		l := 1 / math.Sqrt(1+r*r)
		m := vec{(in.x - r*pn.x) * l, (in.y - r*pn.y) * l, (in.z - r*pn.z) * l}
		out = append(out, plane{m, m.dot(*a) - slack})
	}
	return out
}
