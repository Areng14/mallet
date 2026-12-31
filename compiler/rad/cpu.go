//go:build windows

package main

import (
	"math"
	"runtime"
	"sort"
	"sync"
	"sync/atomic"
)

// The same light worked out on the processor in double precision, slowly and plainly, for checking a card against. It shares no code with the shaders.

type v3 [3]float64

func wide(a vec3) v3          { return v3{float64(a[0]), float64(a[1]), float64(a[2])} }
func (a v3) add(b v3) v3      { return v3{a[0] + b[0], a[1] + b[1], a[2] + b[2]} }
func (a v3) sub(b v3) v3      { return v3{a[0] - b[0], a[1] - b[1], a[2] - b[2]} }
func (a v3) mul(k float64) v3 { return v3{a[0] * k, a[1] * k, a[2] * k} }
func (a v3) times(b v3) v3    { return v3{a[0] * b[0], a[1] * b[1], a[2] * b[2]} }
func (a v3) dot(b v3) float64 { return a[0]*b[0] + a[1]*b[1] + a[2]*b[2] }
func (a v3) len() float64     { return math.Sqrt(a.dot(a)) }
func (a v3) norm() v3         { return a.mul(1 / a.len()) }
func (a v3) most() float64    { return max(a[0], a[1], a[2]) }
func (a v3) cross(b v3) v3 {
	return v3{a[1]*b[2] - a[2]*b[1], a[2]*b[0] - a[0]*b[2], a[0]*b[1] - a[1]*b[0]}
}

type treeNode struct {
	lo, hi   v3
	from, to int // Triangles of a leaf.
	left     int // The first of two children, or 0 in a leaf.
}
type cpuTree struct {
	s     *scene
	nodes []treeNode
	order []int
}

func newTree(s *scene, parts ...int) *cpuTree {
	t := &cpuTree{s: s}
	for _, p := range parts {
		for i := 0; i < s.parts[p].count; i++ {
			t.order = append(t.order, s.parts[p].first+i)
		}
	}
	t.split(0, len(t.order), 0)
	return t
}

func (t *cpuTree) split(from, to, at int) {
	if at == 0 {
		t.nodes = []treeNode{{}}
	}
	n := treeNode{lo: v3{1e30, 1e30, 1e30}, hi: v3{-1e30, -1e30, -1e30}, from: from, to: to}
	cl, ch := n.lo, n.hi
	mid := func(i, a int) float64 {
		x := &t.s.tris[i]
		return float64(x.A[a])*3 + float64(x.U[a]) + float64(x.V[a])
	}
	for _, i := range t.order[from:to] {
		x := &t.s.tris[i]
		for a := 0; a < 3; a++ {
			p, u, v := float64(x.A[a]), float64(x.U[a]), float64(x.V[a])
			n.lo[a], n.hi[a] = min(n.lo[a], p, p+u, p+v), max(n.hi[a], p, p+u, p+v)
			cl[a], ch[a] = min(cl[a], mid(i, a)), max(ch[a], mid(i, a))
		}
	}
	for a := 0; a < 3; a++ {
		n.lo[a] -= 1e-3
		n.hi[a] += 1e-3
	}
	ax := 0
	for a := 1; a < 3; a++ {
		if ch[a]-cl[a] > ch[ax]-cl[ax] {
			ax = a
		}
	}
	if to-from > 4 && ch[ax] > cl[ax] {
		o := t.order[from:to]
		sort.Slice(o, func(i, j int) bool { return mid(o[i], ax) < mid(o[j], ax) })
		n.left = len(t.nodes)
		t.nodes = append(t.nodes, treeNode{}, treeNode{})
		t.nodes[at] = n
		m := (from + to) / 2
		t.split(from, m, n.left)
		t.split(m, to, n.left+1)
		return
	}
	t.nodes[at] = n
}

// hits offers every triangle a ray meets before `far`, in no order. `see` may shorten the ray by what it gives back, or end it with 0.
func (t *cpuTree) hits(p, d v3, far float64, see func(i int, x, u, v float64) float64) {
	if len(t.order) == 0 || !(far > 0) {
		return
	}
	var stack [128]int
	top := 1
	inv := v3{1 / d[0], 1 / d[1], 1 / d[2]}
	for top > 0 {
		top--
		n := &t.nodes[stack[top]]
		lo, hi := 0.0, far
		for a := 0; a < 3; a++ {
			if d[a] == 0 {
				if p[a] < n.lo[a] || p[a] > n.hi[a] {
					hi = -1
				}
				continue
			}
			x, y := (n.lo[a]-p[a])*inv[a], (n.hi[a]-p[a])*inv[a]
			lo, hi = max(lo, min(x, y)), min(hi, max(x, y))
		}
		if lo > hi {
			continue
		}
		if n.left > 0 {
			stack[top], stack[top+1] = n.left, n.left+1
			top += 2
			continue
		}
		for _, i := range t.order[n.from:n.to] {
			q := &t.s.tris[i]
			u, v := wide(q.U), wide(q.V)
			h := d.cross(v)
			det := u.dot(h)
			if det == 0 {
				continue
			}
			s := p.sub(wide(q.A))
			x := s.dot(h) / det
			if x < -1e-9 || x > 1+1e-9 {
				continue
			}
			r := s.cross(u)
			y := d.dot(r) / det
			if y < -1e-9 || x+y > 1+1e-9 {
				continue
			}
			if k := v.dot(r) / det; k > 1e-3 && k < far {
				if far = see(i, k, x, y); far <= 0 {
					return
				}
			}
		}
	}
}

func (t *cpuTree) front(i int, d v3) bool {
	q := &t.s.tris[i]
	return wide(q.U).cross(wide(q.V)).dot(d) < 0
}

type refHit struct {
	i       int
	x, u, v float64
}

// first finds the nearest triangle that `ok` agrees to.
func (t *cpuTree) first(p, d v3, far float64, ok func(i int) bool) (refHit, bool) {
	b := refHit{i: -1, x: far}
	t.hits(p, d, far, func(i int, x, u, v float64) float64 {
		if ok != nil && !ok(i) {
			return b.x
		}
		b = refHit{i, x, u, v}
		return x
	})
	return b, b.i >= 0
}

type reference struct {
	s                                        *scene
	solid, sky, stop, lit, world, veil, prop *cpuTree
}

func newReference(s *scene) *reference {
	r := &reference{s: s, solid: newTree(s, partSolid), sky: newTree(s, partSky), stop: newTree(s, partSolid, partSky), lit: newTree(s, partLit), world: newTree(s, partWorld, partDetail), veil: newTree(s, partVeil)}
	r.prop = &cpuTree{s: s}
	for i := s.props; i < s.parts[partSolid].count; i++ {
		r.prop.order = append(r.prop.order, i)
	}
	r.prop.split(0, len(r.prop.order), 0)
	return r
}

func byteAt(e [][4]uint32, at, i int) v3 {
	w := e[at+i/4][i%4]
	return v3{float64(w&255) / 255, float64(w>>8&255) / 255, float64(w>>16&255) / 255}
}
func fract(x float64) float64 { return x - math.Floor(x) }

func (r *reference) veils(p, d v3, far float64) v3 {
	left := v3{1, 1, 1}
	r.veil.hits(p, d, far, func(i int, _, u, v float64) float64 {
		k := r.s.tris[i].What
		a, b := r.s.extra[k], r.s.extra[k+1]
		f := func(x uint32) float64 { return float64(math.Float32frombits(x)) }
		x := fract(f(a[0]) + (f(a[2])-f(a[0]))*u + (f(b[0])-f(a[0]))*v)
		y := fract(f(a[1]) + (f(a[3])-f(a[1]))*u + (f(b[1])-f(a[1]))*v)
		w, h := int(b[3]&0xffff), int(b[3]>>16)
		left = left.times(byteAt(r.s.extra, int(b[2]), min(int(y*float64(h)), h-1)*w+min(int(x*float64(w)), w-1)))
		return far
	})
	if left.most() < 0.004 {
		return v3{}
	}
	return left
}

func (r *reference) pass(p, d v3, far float64, veils bool) v3 {
	hit := false
	r.solid.hits(p, d, far, func(int, float64, float64, float64) float64 { hit = true; return 0 })
	if hit {
		return v3{}
	}
	if !veils {
		return v3{1, 1, 1}
	}
	return r.veils(p, d, far)
}

const farAway = 1e6

func (r *reference) day(p, d v3, veils bool) v3 {
	h, ok := r.stop.first(p, d, farAway, nil)
	if !ok || r.s.tris[h.i].What&3 != 1 {
		return v3{}
	}
	if !veils {
		return v3{1, 1, 1}
	}
	return r.veils(p, d, h.x)
}

func liftOf(f *face, q *point) v3 {
	if f.Bent > 0 {
		return wide(q.Normal)
	}
	return wide(f.Normal)
}
func bumpsOf(f *face, n v3) [3]v3 {
	y := n.cross(wide(f.S)).norm()
	x := y.cross(n).norm()
	y = y.mul(float64(f.Flip))
	a, b, c, z := math.Sqrt(2.0/3), 1/math.Sqrt(6), 1/math.Sqrt2, n.mul(1/math.Sqrt(3))
	return [3]v3{x.mul(a).add(z), x.mul(-b).add(y.mul(c)).add(z), x.mul(-b).sub(y.mul(c)).add(z)}
}
func sideOfN(n v3) v3 {
	if math.Abs(n[2]) > 0.7 {
		return n.cross(v3{1, 0, 0}).norm()
	}
	return n.cross(v3{0, 0, 1}).norm()
}
func bendOf(c float64, strata bool) float64 {
	if c = max(c, 0); strata {
		return (c + c*c) / 2
	}
	return c
}

func (r *reference) past(p *passData, l *lamp, at uint32, q, d v3) bool {
	if at>>31 != 0 {
		return true
	}
	for c := 0; c < int(l.Linear); c++ {
		s := &p.lights[int(l.Constant)+c]
		if r.day(wide(s.Pos).add(q.mul(float64(s.Spread))), d, p.Veils).most() == 0 {
			return false
		}
	}
	return true
}

func (r *reference) beam(l *lamp, n v3, far, foot float64) v3 {
	f := func(x uint32) float64 { return float64(math.Float32frombits(x)) }
	a, b := r.s.extra[l.Kind-16], r.s.extra[l.Kind-15]
	right, up, z := v3{f(a[0]), f(a[1]), f(a[2])}, v3{f(b[0]), f(b[1]), f(b[2])}, -n.dot(wide(l.Dir))
	if z <= 1e-3 {
		return v3{}
	}
	x, y := 0.5-0.5*n.dot(right)/z, 0.5+0.5*n.dot(up)/z
	if math.Abs(x-0.5) > 4 || math.Abs(y-0.5) > 4 {
		return v3{}
	}
	w, h, at := int(b[3]&0xffff), int(b[3]>>16), int(a[3])
	lod := min(max(math.Log2(max(1, foot*0.5/(z*far)*max(float64(w)*right.len(), float64(h)*up.len()))), 0), math.Floor(math.Log2(float64(max(w, h)))))
	look := func(at, w, h int) v3 {
		s, t := x*float64(w)-0.5, y*float64(h)-0.5
		c, g := math.Floor(s), math.Floor(t)
		spot := func(x, y int) v3 {
			if x < 0 || y < 0 || x >= w || y >= h {
				return v3{}
			}
			v := byteAt(r.s.extra, at, y*w+x)
			return v3{math.Pow(v[0], 2.2), math.Pow(v[1], 2.2), math.Pow(v[2], 2.2)}
		}
		fx, fy, i, j := s-c, t-g, int(c), int(g)
		return spot(i, j).mul((1 - fx) * (1 - fy)).add(spot(i+1, j).mul(fx * (1 - fy))).add(spot(i, j+1).mul((1 - fx) * fy)).add(spot(i+1, j+1).mul(fx * fy))
	}
	for k := 0; k < int(lod); k++ {
		at += (w*h + 3) / 4
		w, h = max(1, w/2), max(1, h/2)
	}
	near := look(at, w, h)
	if fract(lod) == 0 {
		return near
	}
	return near.mul(1 - fract(lod)).add(look(at+(w*h+3)/4, max(1, w/2), max(1, h/2)).mul(fract(lod)))
}

// strength is how bright a lamp is along `e` at a distance, and the colour of the picture it throws there.
func (r *reference) strength(l *lamp, e v3, d, foot float64) (float64, v3) {
	c, one := -e.dot(wide(l.Dir)), v3{1, 1, 1}
	if l.Kind == 0 {
		return max(0, c) / max(1, d*d), one
	}
	x := min(float64(l.Cap), max(1, d))
	g := 1 / (float64(l.Constant) + float64(l.Linear)*x + float64(l.Quadratic)*x*x)
	if l.FadeEnd > l.FadeStart {
		k := 1 - min(1, max(0, (d-float64(l.FadeStart))/float64(l.FadeEnd-l.FadeStart)))
		g *= k * k * k * (k*(k*6-15) + 10)
	}
	if in, edge := float64(l.Stopdot), float64(l.Stopdot2); l.Kind == 2 {
		switch {
		case c <= edge:
			g = 0
		case c > in:
			g *= c
		case l.Exponent == 0:
			g *= c * (c - edge) / (in - edge)
		default:
			g *= c * math.Pow((c-edge)/(in-edge), float64(l.Exponent))
		}
	}
	if l.Kind >= 16 {
		return g * max(0, c), r.beam(l, e, d, foot)
	}
	return g, one
}

// seen is how much of a lamp shows, with prop `skip` left out. `worth` is the most the lamp could add: where that is next to nothing, few rays do.
func (r *reference) seen(p *passData, l *lamp, q, n v3, d float64, skip uint32, worth float64) v3 {
	pass := func(q, d v3, far float64) v3 {
		if skip == 0 {
			return r.pass(q, d, far, p.Veils)
		}
		if !r.open(q, d, far, skip) {
			return v3{}
		}
		if p.Veils {
			return r.veils(q, d, far)
		}
		return v3{1, 1, 1}
	}
	cut := 0.0
	if l.Kind == 0 {
		cut = 1
	}
	if l.Spread <= 0 {
		return pass(q, n, d-cut)
	}
	side := sideOfN(n)
	up := n.cross(side)
	a, b := v3{float64(l.Stopdot), float64(l.Stopdot2), float64(l.Exponent)}, v3{float64(l.Constant), float64(l.Linear), float64(l.Quadratic)}
	var sum v3
	most := 64
	if worth < 0.1 {
		most = 4
	}
	for k := range most {
		if k == 16 && (sum == v3{} || sum == v3{16, 16, 16}) {
			return sum.mul(1.0 / 16)
		}
		// The card works these out in single precision, and they decide which rays are cast.
		x, y := float64(0.5+float32(k)*0.7548776662), float64(0.5+float32(k)*0.5698402910)
		x, y = fract(x), fract(y)
		to := side.mul(math.Cos(y * 2 * math.Pi)).add(up.mul(math.Sin(y * 2 * math.Pi))).mul(math.Sqrt(x) * float64(l.Spread))
		if l.Kind == 0 {
			to = a.mul(x*2 - 1).add(b.mul(y*2 - 1))
		}
		v := wide(l.Pos).add(to).sub(q)
		sum = sum.add(pass(q, v.norm(), v.len()-cut))
	}
	return sum.mul(1.0 / float64(most))
}

func (r *reference) lamps(p *passData, w *run, k int, out []float64) {
	f, q := &p.faces[w.Face], &p.points[int(w.Point)+k]
	n := wide(q.Normal)
	at, m := wide(q.Pos).add(liftOf(f, q)), bumpsOf(f, n)
	give := func(d v3, hue v3) {
		c := []float64{bendOf(n.dot(d), p.Strata), max(m[0].dot(d), 0), max(m[1].dot(d), 0), max(m[2].dot(d), 0)}
		for s := 0; s < int(w.Sets); s++ {
			for a := 0; a < 3; a++ {
				out[s*3+a] += hue[a] * c[s]
			}
		}
	}
	for _, x := range p.list[w.Light : w.Light+w.Lights] {
		l := &p.lights[x&0x7fffffff]
		hue := wide(l.Color)
		if l.Kind == 5 {
			continue
		}
		if l.Kind == 3 {
			d := wide(l.Dir).mul(-1)
			if n.dot(d) <= 0 {
				continue
			}
			var got v3
			many := 1
			if l.Spread > 0 {
				many = p.Suns
			}
			for i := 0; i < many; i++ {
				e := d
				if l.Spread > 0 {
					o := p.dirs[p.Sun+i]
					e = d.add(v3{float64(o[0]), float64(o[1]), float64(o[2])}.mul(float64(l.Spread))).norm()
				}
				if c := r.day(at, e, p.Veils); c.most() > 0 && r.past(p, l, x, at, e) {
					got = got.add(c)
				}
			}
			give(d, hue.times(got).mul(1/float64(many)))
			continue
		}
		v := wide(l.Pos).sub(at)
		d := v.len()
		e := v.mul(1 / max(d, 1e-9))
		if n.dot(e) <= 0 {
			continue
		}
		g, tint := r.strength(l, e, d, float64(q.A))
		hue = hue.times(tint)
		if g == 0 || hue.most() <= 0 {
			continue
		}
		worth := g * hue.most() * max(bendOf(n.dot(e), p.Strata), m[0].dot(e), m[1].dot(e), m[2].dot(e))
		give(e, hue.times(r.seen(p, l, at, e, d, 0, worth)).mul(g))
	}
}

func (r *reference) skyAt(p *passData, w *run, k int, out []float64) {
	f, q := &p.faces[w.Face], &p.points[int(w.Point)+k]
	n := wide(q.Normal)
	at, m := wide(q.Pos).add(liftOf(f, q)), bumpsOf(f, n)
	var total, all float64
	var front [4]float64
	sum := make([]float64, 12)
	for i := 0; i < p.Rays; i++ {
		d := v3{float64(p.dirs[i][0]), float64(p.dirs[i][1]), float64(p.dirs[i][2])}
		if n.dot(d) <= 1e-6 {
			continue
		}
		c := [4]float64{bendOf(n.dot(d), p.Strata), bendOf(m[0].dot(d), p.Strata), bendOf(m[1].dot(d), p.Strata), bendOf(m[2].dot(d), p.Strata)}
		all++
		total += c[0]
		for s := range c {
			if c[s] > 0 {
				front[s]++
			}
		}
		v := r.day(at, d, p.Veils)
		if v.most() == 0 {
			continue
		}
		for _, x := range p.list[w.Light : w.Light+w.Lights] {
			l := &p.lights[x&0x7fffffff]
			if r.past(p, l, x, at, d) {
				for s := 0; s < int(w.Sets); s++ {
					for a := 0; a < 3; a++ {
						sum[s*3+a] += float64(l.Color[a]) * v[a] * c[s]
					}
				}
			}
		}
	}
	for s := 0; s < int(w.Sets); s++ {
		for a := 0; a < 3 && front[s] > 0; a++ {
			out[s*3+a] += sum[s*3+a] / total * all / front[s]
		}
	}
}

func hashOf(v uint32) uint32 {
	x := v*747796405 + 2891336453
	x = ((x >> ((x >> 28) + 4)) ^ x) * 277803737
	return x>>22 ^ x
}

func (r *reference) texel(p *passData, first, size uint32, x, y int) v3 {
	w, h := int(size&0xffff), int(size>>16)
	v := p.light[int(first)+min(max(y, 0), h-1)*w+min(max(x, 0), w-1)]
	return v3{float64(v[0]), float64(v[1]), float64(v[2])}
}
func (r *reference) shine(p *passData, i int) v3 {
	t := &r.s.tris[i]
	v := p.light[p.Glow+int(t.What>>2)]
	return v3{float64(v[0]) * float64(t.Tint&255) / 255, float64(v[1]) * float64(t.Tint>>8&255) / 255, float64(v[2]) * float64(t.Tint>>16&255) / 255}
}

func (r *reference) gather(p *passData, w *run, k int, out []float64) {
	f, q := &p.faces[w.Face], &p.points[int(w.Point)+k]
	n, off := wide(q.Normal), liftOf(f, q)
	if n.dot(n) <= 0.25 {
		return
	}
	at, m, last, bumped := wide(q.Pos).add(off), bumpsOf(f, n), int(w.Sets)-1, w.Sets > 2
	side := sideOfN(n)
	up := n.cross(side)
	me, g := w.Point+uint32(k)+uint32(p.Seed), p.Lattice
	ox, oy := float32(me*3242174889)*2.3283064e-10, float32(me*2447445414)*2.3283064e-10
	move := func(a, b uint32) uint32 {
		return uint32(int32(float32(ox*math.Float32frombits(a)) + float32(oy*math.Float32frombits(b))))
	}
	r0, r1, mixed := move(g[2], g[4]), move(g[3], g[5]), 1.0
	if bumped {
		mixed = 0.5
	}
	for j := uint32(p.First); j < uint32(p.First+p.Rays); j++ {
		x, y := float64(float32(j*g[0]+r0)*2.3283064e-10), float64(float32(j*g[1]+r1)*2.3283064e-10)
		c := math.Sqrt(x)
		if bumped && j&1 == 1 {
			c = x
		}
		c = min(1, max(1e-4, c))
		z := math.Sqrt(1 - c*c)
		d := side.mul(z * math.Cos(y*2*math.Pi)).add(up.mul(z * math.Sin(y*2*math.Pi))).add(n.mul(c))
		wt := 1 / (mixed*c + (1-mixed)*0.5)
		out[last*3+1] += c * wt
		if d.dot(off) <= 1e-3 {
			continue
		}
		h, ok := r.stop.first(at, d, farAway, nil)
		var g v3
		met := 0.0
		r.lit.hits(at, d, h.x*1.00001+0.05, func(i int, _, u, v float64) float64 {
			if r.lit.front(i, d) {
				l := &p.lit[r.s.tris[i].What]
				fl := func(a, b, c float32) float64 { return float64(a) + float64(b)*u + float64(c)*v }
				s, t := fl(l.A[0], l.A[2], l.B[0]), fl(l.A[1], l.A[3], l.B[1])
				i, j, first, size := int(math.Floor(s)), int(math.Floor(t)), math.Float32bits(l.C[1]), math.Float32bits(l.C[2])
				s, t = fract(s), fract(t)
				v := r.texel(p, first, size, i, j).mul((1 - s) * (1 - t)).add(r.texel(p, first, size, i+1, j).mul(s * (1 - t))).add(r.texel(p, first, size, i, j+1).mul((1 - s) * t)).add(r.texel(p, first, size, i+1, j+1).mul(s * t))
				g = g.add(v.times(v3{float64(l.B[2]), float64(l.B[3]), float64(l.C[0])}))
				if l.C[3] > 0 {
					met += float64(q.B)
				} else {
					met++
				}
			}
			return h.x*1.00001 + 0.05
		})
		if ok && p.Props && r.s.tris[h.i].What&3 == 3 {
			met++
			if r.stop.front(h.i, d) {
				g = g.add(r.shine(p, h.i))
			}
		}
		if p.Veils && g.most() > 0 {
			g = g.times(r.veils(at, d, h.x))
		}
		out[last*3] += met * c * wt
		for s := 0; s < last; s++ {
			e := c
			if s > 0 {
				e = max(m[s-1].dot(d), 0)
			}
			for a := 0; a < 3; a++ {
				out[s*3+a] += g[a] * e * wt
			}
		}
	}
}

func (r *reference) ambient(p *passData, w *run, k int, out []float64) {
	at := wide(p.points[int(w.Point)+k].Pos)
	var total [6]float64
	give := func(d, g v3, sum *[6]float64) {
		for a := 0; a < 3; a++ {
			z, c := a*2, math.Abs(d[a])
			if d[a] < 0 {
				z++
			}
			for x := 0; x < 3; x++ {
				out[z*3+x] += g[x] * c
			}
			if sum != nil {
				sum[z] += c
			}
		}
	}
	sky := v3{float64(p.lamps[1][0]), float64(p.lamps[1][1]), float64(p.lamps[1][2])}
	for i := 0; i < p.Rays; i++ {
		d := v3{float64(p.dirs[i][0]), float64(p.dirs[i][1]), float64(p.dirs[i][2])}
		g, sun := r.out(p, at, d, float64(p.dirs[i][3]), 0, 0)
		if sun {
			g = sky
		}
		give(d, g, &total)
	}
	for i := range out {
		out[i] /= max(total[i/3], 1e-9)
	}
	for j := 1; j < len(p.lamps)/3; j++ {
		a, b, c := p.lamps[j*3], p.lamps[j*3+1], p.lamps[j*3+2]
		if b[3] == 0 {
			continue
		}
		v := wide(vec3(a[:3])).sub(at)
		far := v.len()
		d, hue := v.mul(1/max(far, 1e-9)), wide(vec3(b[:3]))
		k := -d.dot(wide(vec3(c[:3]))) / (far*far + float64(c[3]))
		if k <= 0 || k*hue.most() < 1e-5 {
			continue
		}
		give(d, hue.times(r.pass(at, d, far-1, p.Veils)).mul(k), nil)
	}
}

// out is what a ray from the air or from a prop sees of the lit world, and whether that is the sky.
func (r *reference) out(p *passData, at, d v3, spread, off float64, skip uint32) (g v3, sky bool) {
	h, ok := r.world.first(at, d, farAway, func(i int) bool {
		return p.seen[r.s.tris[i].What].Behind == 0 || r.world.front(i, d)
	})
	if ok && !r.world.front(h.i, d) {
		// Of two faces back to back, the one that looks at the ray counts.
		old := h
		r.world.hits(at, d, old.x*1.00001+0.002, func(i int, x, u, v float64) float64 {
			if x > old.x*0.99999-0.002 && r.world.front(i, d) && (h == old || i < h.i) {
				h = refHit{i, old.x, u, v}
			}
			return old.x*1.00001 + 0.002
		})
	}
	far := h.x
	if x, yes := r.prop.first(at.add(d.mul(off)), d, far-off, func(i int) bool {
		return r.prop.front(i, d) && (skip == 0 || r.s.tris[i].Owner != skip)
	}); p.Props && yes {
		g, far = r.shine(p, x.i).mul(1.0/255), x.x+off
	} else if ok {
		s := &p.seen[r.s.tris[h.i].What]
		if s.Kind == 2 {
			return g, true
		}
		if s.Kind == 1 {
			x := math.Floor(float64(s.A[0]) + float64(s.A[2])*h.u + float64(s.B[0])*h.v)
			y := math.Floor(float64(s.A[1]) + float64(s.A[3])*h.u + float64(s.B[1])*h.v)
			t := min(1, max(0, (h.x*spread-20)/20))
			g = r.texel(p, math.Float32bits(s.B[2]), math.Float32bits(s.B[3]), int(x), int(y)).mul(1 - t).add(wide(s.Average).mul(t)).times(wide(s.Tint)).mul(1.0 / 255)
		}
	}
	if p.Veils && g.most() > 0 {
		g = g.times(r.veils(at, d, far))
	}
	return g, false
}

type vertex struct {
	pos, n        v3
	m             [3]v3
	bumped, loose bool
}

func vertexOf(p *passData, i int) vertex {
	a, b := &p.points[i*2], &p.points[i*2+1]
	v := vertex{pos: wide(a.Pos), n: wide(a.Normal), bumped: a.A > 0, loose: b.A > 0}
	if v.bumped {
		v.m = bumpsOf(&face{S: b.Pos, Flip: a.B}, v.n)
	}
	return v
}
func (v *vertex) share(d v3, strata bool) v3 {
	if !v.bumped {
		return v3{1, 1, 1}
	}
	k := v3{bendOf(v.m[0].dot(d), strata), bendOf(v.m[1].dot(d), strata), bendOf(v.m[2].dot(d), strata)}
	if s := k[0] + k[1] + k[2]; s > 1e-9 {
		return k.mul(3 / s)
	}
	return v3{}
}

// open says whether only prop `skip` is in the way, and sunny whether a ray gets out to the sky like that.
func (r *reference) open(p, d v3, far float64, skip uint32) bool {
	_, hit := r.solid.first(p, d, far, func(i int) bool { return skip == 0 || r.s.tris[i].Owner != skip })
	return !hit
}
func (r *reference) sunny(p, d v3, skip uint32) bool {
	h, ok := r.stop.first(p, d, farAway, func(i int) bool { return skip == 0 || r.s.tris[i].Owner != skip })
	return ok && r.s.tris[h.i].What&3 == 1
}
func (r *reference) sunnyAll(p *passData, l *lamp, at uint32, q, d v3, skip uint32) bool {
	if !r.sunny(q, d, skip) {
		return false
	}
	for c := 0; c < int(l.Linear) && at>>31 == 0; c++ {
		s := &p.lights[int(l.Constant)+c]
		if !r.sunny(wide(s.Pos).add(q.mul(float64(s.Spread))), d, skip) {
			return false
		}
	}
	return true
}

func (r *reference) vertex(p *passData, w *run, k int, out []float64) {
	v, skip := vertexOf(p, int(w.Point)+k), w.Face
	give := func(hue, g v3) {
		for s := 0; s < 3; s++ {
			for a := 0; a < 3; a++ {
				out[s*3+a] += hue[a] * g[s]
			}
		}
	}
	if p.Kind == "propsky" || p.Kind == "propbounce" {
		total := 0.0
		for i := 0; i < p.Rays; i++ {
			d := v3{float64(p.dirs[i][0]), float64(p.dirs[i][1]), float64(p.dirs[i][2])}
			c := v.n.dot(d)
			if p.Kind == "propsky" {
				c = bendOf(c, p.Strata)
			}
			if c <= 0 {
				continue
			}
			total += c
			if p.Kind == "propsky" {
				for _, x := range p.list[w.Light : w.Light+w.Lights] {
					if l := &p.lights[x&0x7fffffff]; r.sunnyAll(p, l, x, v.pos.add(v.n.mul(4)), d, skip) {
						give(wide(l.Color), v.share(d, p.Strata).mul(c))
					}
				}
				continue
			}
			g, _ := r.out(p, v.pos, d, 0, 1, skip)
			g = g.mul(255)
			m := v3{1, 1, 1}
			if !p.Strata {
				give(g, v3{1, 0, 0})
				continue
			}
			if v.bumped {
				m = v3{max(0, v.m[0].dot(d)), max(0, v.m[1].dot(d)), max(0, v.m[2].dot(d))}
				m = m.mul(3 / max(1e-9, m[0]+m[1]+m[2]))
			}
			give(g, m.mul(c))
		}
		for i := range out {
			out[i] /= max(total, 1e-9)
		}
		return
	}
	for _, x := range p.list[w.Light : w.Light+w.Lights] {
		l := &p.lights[x&0x7fffffff]
		hue := wide(l.Color)
		if l.Kind == 3 {
			d := wide(l.Dir).mul(-1)
			c, many, got := v.n.dot(d), 1, 0.0
			if v.loose {
				c = 0.3535534
			}
			if c = bendOf(c, p.Strata); c <= 0 {
				continue
			}
			if l.Spread > 0 {
				many = p.Suns
			}
			for i := 0; i < many; i++ {
				e := d
				if l.Spread > 0 {
					o := p.dirs[p.Sun+i]
					e = d.add(v3{float64(o[0]), float64(o[1]), float64(o[2])}.mul(float64(l.Spread))).norm()
				}
				if r.sunnyAll(p, l, x, v.pos.add(d.mul(4)), e, skip) {
					got++
				}
			}
			g := v.share(d, p.Strata).mul(c * got / float64(many))
			if p.Strata {
				for s := range g {
					out[9+s] += g[s] / 3
				}
				continue
			}
			give(hue, g)
			continue
		}
		q := v.pos.add(wide(l.Pos).sub(v.pos).norm().mul(4))
		far := wide(l.Pos).sub(q).len()
		d := wide(l.Pos).sub(q).mul(1 / max(far, 1e-9))
		c := v.n.dot(d)
		if v.loose {
			c = 0.3535534
		}
		c = bendOf(c, p.Strata)
		g, tint := r.strength(l, d, far, 4)
		if c <= 0 || g <= 0 {
			continue
		}
		away := far
		if l.Kind != 0 {
			away--
		}
		give(hue.times(tint).times(r.seen(p, l, q, d, away, skip, c*g*hue.times(tint).most())), v.share(d, p.Strata).mul(c*g))
	}
}

func (r *reference) shade(p *passData, w *run, k int, out []float64) {
	var n, flat, at v3
	var skip uint32
	if p.Kind == "shade" {
		q := &p.points[int(w.Point)+k]
		n, flat = wide(q.Normal), liftOf(&p.faces[w.Face], q)
		at = wide(q.Pos).add(flat)
	} else {
		v := vertexOf(p, int(w.Point)+k)
		n, flat, skip = v.n, v.n, w.Face
		at = v.pos.add(n.mul(0.5))
	}
	if n.dot(n) <= 0.25 {
		return
	}
	far := float64(math.Float32frombits(w.Light))
	side := sideOfN(n)
	up := n.cross(side)
	r0 := hashOf(w.Point + uint32(k))
	r1 := hashOf(r0)
	for j := uint32(p.First); j < uint32(p.First+p.Rays); j++ {
		x, y := float64(float32(j*3242174889+r0)*2.3283064e-10), float64(float32(j*2447445414+r1)*2.3283064e-10)
		c := min(1, max(1e-4, math.Sqrt(x)))
		z := math.Sqrt(1 - c*c)
		d := side.mul(z * math.Cos(y*2*math.Pi)).add(up.mul(z * math.Sin(y*2*math.Pi))).add(n.mul(c))
		if d.dot(flat) <= 1e-3 {
			continue
		}
		if h, ok := r.solid.first(at, d, far, func(i int) bool {
			q := &r.s.tris[i]
			return q.What&3 != 3 || (skip == 0 || q.Owner != skip) && r.solid.front(i, d)
		}); ok {
			out[0] += 1 - h.x/far
		}
	}
}

func (r *reference) buried(p *passData, w *run, k int, out []float64) {
	q := &p.points[int(w.Point)+k]
	n := liftOf(&p.faces[w.Face], q)
	side, back := sideOfN(n), 0
	for i := 0; i < 3; i++ {
		a := float64(i)*2.0943951 + 0.4
		d := n.add(side.mul(math.Cos(a)).add(n.cross(side).mul(math.Sin(a))).mul(0.31)).norm()
		o := wide(q.Pos).add(n)
		if h, ok := r.stop.first(o, d, farAway, nil); ok {
			// Where two solids touch, any far side at that distance counts.
			inside := false
			r.stop.hits(o, d, h.x*1.00001+0.002, func(i int, x, _, _ float64) float64 {
				inside = inside || x > h.x*0.99999-0.002 && r.s.tris[i].What&3 == 0 && !r.stop.front(i, d)
				return h.x*1.00001 + 0.002
			})
			if inside {
				back++
			}
		}
	}
	if back > 1 {
		out[0] = 1
	}
}

// place names one point of a pass.
type place struct {
	run *run
	k   int
}

// pick takes points spread evenly over a whole pass.
func (p *passData) pick(most int) []place {
	total := 0
	for i := range p.runs {
		total += int(p.runs[i].Count)
	}
	var out []place
	step, next, at := max(1, float64(total)/float64(max(1, most))), 0.0, 0
	for i := range p.runs {
		for ; next < float64(at+int(p.runs[i].Count)); next += step {
			out = append(out, place{&p.runs[i], int(next) - at})
		}
		at += int(p.runs[i].Count)
	}
	return out
}

// light works out some points of a pass. Each gives as many numbers as the pass has for it.
func (r *reference) light(p *passData, at []place) [][]float64 {
	out := make([][]float64, len(at))
	each(len(at), func(i int) {
		w := at[i].run
		o := make([]float64, p.width(w))
		switch p.Kind {
		case "buried":
			r.buried(p, w, at[i].k, o)
		case "lamps":
			r.lamps(p, w, at[i].k, o)
		case "sky":
			r.skyAt(p, w, at[i].k, o)
		case "gather":
			r.gather(p, w, at[i].k, o)
		case "ambient":
			r.ambient(p, w, at[i].k, o)
		case "shade", "shadeprop":
			r.shade(p, w, at[i].k, o)
		default:
			r.vertex(p, w, at[i].k, o)
		}
		out[i] = o
	})
	return out
}

// spread does a long row of small things in pieces, each on some core.
func spread(n int, f func(from, to int)) {
	const some = 1 << 14
	each((n+some-1)/some, func(i int) { f(i*some, min(n, (i+1)*some)) })
}

// each runs a function for 0 to n over the processor's cores, 16 of them at most.
func each(n int, f func(i int)) {
	var next atomic.Int64
	var wg sync.WaitGroup
	for range min(runtime.NumCPU(), 16) {
		wg.Go(func() {
			for i := int(next.Add(1)) - 1; i < n; i = int(next.Add(1)) - 1 {
				f(i)
			}
		})
	}
	wg.Wait()
}
