package main

import (
	"math"
	"slices"
)

// What is written for displacements: their points, who their neighbours are, which triangle each light sample lies in, and
// the shape around them that the game's physics uses.

// dispPart is a displacement on its way into the file. poly holds its corners in the order the file keeps them, clockwise
// from the front.
type dispPart struct {
	disp     *disp
	poly     []vec
	contents int32
	step     float64 // world units between two light samples
	face     int
}

// vbsp and the game stop above this many light samples along a side.
const mostSamples = 125

// cornersOf starts at the corner the displacement starts at. The rows of points run from the first towards the second, and
// each row towards the fourth.
func (d *disp) cornersOf(poly []vec) (c [4]vec) {
	k := 0
	for i := range poly {
		if poly[i].dist(d.start) < poly[k].dist(d.start) {
			k = i
		}
	}
	for i := range c {
		c[i] = poly[(k+i)%4]
	}
	return c
}

// dispSize is the light samples along each row and down the rows, less one. They follow the length of the sides, not the
// texture.
func dispSize(d *disp, poly []vec, step float64) (int, int) {
	c := d.cornersOf(poly)
	n := func(a, b, e, f int) int {
		return int(math.Trunc(max(c[a].sub(c[b]).len(), c[e].sub(c[f]).len())/step+0.002)) + 1
	}
	return n(3, 0, 2, 1), n(1, 0, 2, 3)
}

// lightStep is a whole number, which is how the game's own tools count them.
func lightStep(s *side) float64 {
	a := s.u.axis.each(func(x float64) float64 { return float64(float32(x / s.lightmap)) })
	l := float32(math.Sqrt(float64(float32(a.dot(a)))))
	return max(1, math.Trunc(float64(1/l)))
}

type move struct {
	way  vec
	dist float64
}

// moves tells where the points went. vbsp takes no notice of the elevation.
func (d *disp) moves() []move {
	o := make([]move, len(d.normals))
	for i, n := range d.normals {
		v := n.mul(d.distances[i]).add(d.offsets[i])
		if l := v.len(); l != 0 {
			o[i] = move{v.mul(1 / l), l}
		}
	}
	return o
}

// Neighbours. Sides are left, top, right and bottom, and side i runs from corner i to corner i + 1. A span is a whole side,
// or its lower or upper half.
type subNear struct {
	ok                    bool
	to, turn, span, there int
}

type dispNear struct {
	edges   [4][2]subNear
	corners [4][]int
}

func meet(a, b *vec) bool { return a.dist(*b) < 0.1 }

// nearOf finds them. raised holds the corners after they were moved: two that only touch at a corner have to touch there.
func nearOf(list, raised [][4]vec) []dispNear {
	out, at, mids := make([]dispNear, len(list)), map[[3]int][]int{}, make([][4]vec, len(list))
	cell := func(p vec) (k [3]int) {
		for i := range k {
			k[i] = int(math.Floor(p[i] / 16))
		}
		return k
	}
	for i := range list {
		for k := range mids[i] {
			mids[i][k] = list[i][k].lerp(list[i][(k+1)%4], 0.5)
		}
		for _, l := range [2]*[4]vec{&list[i], &mids[i]} {
			for _, p := range l {
				if k := cell(p); len(at[k]) == 0 || at[k][len(at[k])-1] != i {
					at[k] = append(at[k], i)
				}
			}
		}
	}
	around := func(i int) (s []int) {
		for _, p := range list[i] {
			for x := -1.0; x < 2; x++ {
				for y := -1.0; y < 2; y++ {
					for z := -1.0; z < 2; z++ {
						for _, j := range at[cell(vec{p[0] + x, p[1] + y, p[2] + z})] {
							if j > i {
								s = append(s, j)
							}
						}
					}
				}
			}
		}
		slices.Sort(s)
		return slices.Compact(s)
	}
	// Along sides 2 and 3 the points run the other way than the corners do.
	half := func(side int, first bool) int {
		if first == (side < 2) {
			return 1
		}
		return 2
	}
	join := func(i, e, span, j, f, there int) {
		k := 0
		if span == 2 {
			k = 1
		}
		if s := &out[i].edges[e][k]; !s.ok {
			*s = subNear{true, j, (f - e + 2) & 3, span, there}
		}
	}
	for i := range list {
		a := &list[i]
		for _, j := range around(i) {
			b, any := &list[j], false
			for e := 0; e < 4 && !any; e++ {
				for f := 0; f < 4 && !any; f++ {
					a0, a1, b0, b1, am, bm := &a[e], &a[(e+1)%4], &b[f], &b[(f+1)%4], &mids[i][e], &mids[j][f]
					head, tail, mine, his := meet(a0, b1), meet(a1, b0), 0, 0
					any = true
					switch {
					case head && tail:
					case head && meet(am, b0):
						mine = half(e, true)
					case meet(am, b1) && tail:
						mine = half(e, false)
					case tail && meet(a0, bm):
						his = half(f, true)
					case head && meet(a1, bm):
						his = half(f, false)
					default:
						any = false
					}
					if any {
						join(i, e, mine, j, f, his)
						join(j, f, his, i, e, mine)
					}
				}
			}
			for e := 0; e < 4 && !any; e++ {
				for f := 0; f < 4 && !any; f++ {
					if any = meet(&a[e], &b[f]) && meet(&raised[i][e], &raised[j][f]); any {
						if l := &out[i].corners[e]; len(*l) < 4 {
							*l = append(*l, j)
						}
						if l := &out[j].corners[f]; len(*l) < 4 {
							*l = append(*l, i)
						}
					}
				}
			}
		}
	}
	return out
}

// pointOn is point t of side e, counted along the rows or down them.
func pointOn(e, t, w int) int {
	switch e {
	case 0:
		return t * w
	case 1:
		return (w-1)*w + t
	case 2:
		return t*w + w - 1
	}
	return t
}

// allowed gives the points that stay. Where a neighbour has none, or cannot keep it, ours has to go too, and so does
// everything that builds on it, or cracks would open.
func allowed(list []disc, near []dispNear) [][]bool {
	on := make([][]bool, len(list))
	for i := range on {
		n := 1<<list[i].part.disp.power + 1
		on[i] = slices.Repeat([]bool{true}, n*n)
	}
	// A square is split in four around its middle. The middle of a small square needs the two sides it touches of the big
	// one split, and a split side needs the middles on both sides of it.
	settle := func(i int) {
		n, a := 1<<list[i].part.disp.power, on[i]
		has := func(x, y int) bool { return x < 0 || y < 0 || x > n || y > n || a[y*(n+1)+x] }
		for h := n / 2; h >= 1; h /= 2 {
			if h < n/2 {
				for y := h; y < n; y += 2 * h {
					for x := h; x < n; x += 2 * h {
						sx, sy := h, h
						if (x-h)%(4*h) == 0 {
							sx = -h
						}
						if (y-h)%(4*h) == 0 {
							sy = -h
						}
						if !has(x+sx, y-sy) || !has(x-sx, y+sy) {
							a[y*(n+1)+x] = false
						}
					}
				}
			}
			for y := 0; y <= n; y += h {
				level := y/h%2 == 0
				x := 0
				if level {
					x = h
				}
				for ; x <= n; x += 2 * h {
					if level && !(has(x, y-h) && has(x, y+h)) || !level && !(has(x-h, y) && has(x+h, y)) {
						a[y*(n+1)+x] = false
					}
				}
			}
		}
	}
	for again := true; again; {
		again = false
		for i := range list {
			n, lost := 1<<list[i].part.disp.power, false
			for e := range near[i].edges {
				for _, q := range near[i].edges[e] {
					if !q.ok {
						continue
					}
					f, m := (q.turn+e+2)&3, 1<<list[q.to].part.disp.power
					from, long, his, size := 0, n, 0, m
					if q.span != 0 {
						long = n / 2
					}
					if q.span == 2 {
						from = n / 2
					}
					if q.there != 0 {
						size = m / 2
					}
					if q.there == 2 {
						his = m / 2
					}
					for t := 1; t < long; t++ {
						k := pointOn(e, from+t, n+1)
						if !on[i][k] {
							continue
						}
						// Neighbours count against each other, unless one of them is a right or bottom side.
						r := t
						if (e < 2) == (f < 2) {
							r = long - t
						}
						if r*size%long != 0 || !on[q.to][pointOn(f, his+r*size/long, m+1)] {
							on[i][k] = false
							lost = true
						}
					}
				}
			}
			if lost {
				settle(i)
				again = true
			}
		}
	}
	return on
}

// Around the middle of a square, clockwise from the lower right. -1 is a side, the others the small square in that corner.
var ring = [9][3]int{{1, -1, 3}, {0, -1, -1}, {-1, -1, 2}, {-1, 0, -1}, {-1, 1, 1}, {0, 1, -1}, {1, 1, 0}, {1, 0, -1}, {1, -1, 3}}
var quarters = [4][2]int{{1, 1}, {-1, 1}, {-1, -1}, {1, -1}}

// dispMesh gives the triangles left with some points gone, in the order the game's own tools walk them.
func dispMesh(power int, on []bool) []int {
	w := 1<<power + 1
	var out []int
	var walk func(x, y, h int)
	walk = func(x, y, h int) {
		var kid [4]bool
		for i, q := range quarters {
			kid[i] = h > 1 && (on == nil || on[(y+q[1]*h/2)*w+x+q[0]*h/2])
		}
		for i, q := range quarters {
			if kid[i] {
				walk(x+q[0]*h/2, y+q[1]*h/2, h/2)
			}
		}
		last := -1
		for _, r := range ring {
			if r[2] >= 0 && kid[r[2]] {
				last = -1
				continue
			}
			v := (y+r[1]*h)*w + x + r[0]*h
			if on != nil && !on[v] {
				continue
			}
			if last >= 0 {
				out = append(out, last, v, y*w+x)
			}
			last = v
		}
	}
	walk((w-1)/2, (w-1)/2, (w-1)/2)
	return out
}

func twice(ax, ay, bx, by, cx, cy float32) float32 {
	return float32(float32(bx-ax)*float32(cy-ay)) - float32(float32(by-ay)*float32(cx-ax))
}

// share is how much of each corner of a triangle makes up a point, in the plane.
func share(ax, ay, bx, by, cx, cy, x, y float32) [3]float32 {
	k := 1 / twice(ax, ay, bx, by, cx, cy)
	return [3]float32{twice(bx, by, cx, cy, x, y) * k, twice(cx, cy, ax, ay, x, y) * k, twice(ax, ay, bx, by, x, y) * k}
}

// The shape around a displacement. The game keeps things from falling through by it. Its corners are points of the grid,
// and it is stored in bytes, so it has at most 87 corners.
const (
	hullCorners = 87
	slack       = 0.01
)

type hullFace struct {
	v    [3]int
	p    plane
	far  float64
	best int
}

// hullOf is the convex shape around count points from base on, by number. Nothing when they are flat.
func hullOf(pts []vec, base, count int) [][3]int {
	at := make([]vec, len(pts))
	left := make([]int, count)
	for k := range left {
		i := base + k
		left[k] = i
		// A little noise, so that points in one line or plane need no care of their own.
		for a, k := range [3]float64{12.9898, 78.233, 37.719} {
			x := float64(sin(float64(i+1)*k) * 43758.5453)
			at[i][a] = pts[i][a] + float64((x-math.Floor(x)-0.5)*1e-3)
		}
	}
	for {
		far := func(f func(*vec) float64) (int, float64) {
			b, m := left[0], -inf
			for _, i := range left {
				if q := f(&at[i]); q > m {
					m, b = q, i
				}
			}
			return b, m
		}
		a, _ := far(func(p *vec) float64 { return -p[0] - float64(p[1]*1e-3) - float64(p[2]*1e-6) })
		A := at[a]
		b, _ := far(func(p *vec) float64 { return p.dist(A) })
		B := at[b]
		c, _ := far(func(p *vec) float64 { return p.sub(A).cross(B.sub(A)).len() })
		x := B.sub(A).cross(at[c].sub(A))
		l := x.len()
		if l == 0 || l != l {
			return nil
		}
		n := x.mul(1 / l)
		h, high := far(func(p *vec) float64 { return math.Abs(n.dot(p.sub(A))) })
		if high < 0.02 {
			return nil
		}
		make1 := func(v [3]int) *hullFace {
			p, q, r := at[v[0]], at[v[1]], at[v[2]]
			u := q.sub(p).cross(r.sub(p))
			if k := u.len(); k != 0 {
				u = u.mul(1 / k)
			}
			f := &hullFace{v, plane{u, u.dot(p)}, slack, -1}
			for _, i := range left {
				if s := f.p.at(&at[i]); s > f.far && i != v[0] && i != v[1] && i != v[2] {
					f.far, f.best = s, i
				}
			}
			return f
		}
		o := [3]int{a, b, c}
		if n.dot(at[h].sub(A)) > 0 {
			o = [3]int{a, c, b}
		}
		faces := []*hullFace{make1(o), make1([3]int{o[1], o[0], h}), make1([3]int{o[2], o[1], h}), make1([3]int{o[0], o[2], h})}
		for count := 4; count < hullCorners; count++ {
			var f *hullFace
			for _, g := range faces {
				if g.best >= 0 && (f == nil || g.far > f.far) {
					f = g
				}
			}
			if f == nil {
				break
			}
			id := f.best
			p := &at[id]
			edge := make(map[[2]int]*hullFace, len(faces)*3)
			for _, g := range faces {
				for i, v := range g.v {
					edge[[2]int{v, g.v[(i+1)%3]}] = g
				}
			}
			seen, todo := []*hullFace{f}, []*hullFace{f}
			for len(todo) > 0 {
				g := todo[len(todo)-1]
				todo = todo[:len(todo)-1]
				for i, v := range g.v {
					o := edge[[2]int{g.v[(i+1)%3], v}]
					if o == nil {
						panic("a displacement's shape is not closed")
					}
					if !slices.Contains(seen, o) && o.p.at(p) > 0 {
						seen, todo = append(seen, o), append(todo, o)
					}
				}
			}
			var rim [][2]int
			for _, g := range seen {
				for i, v := range g.v {
					w := g.v[(i+1)%3]
					if !slices.Contains(seen, edge[[2]int{w, v}]) {
						rim = append(rim, [2]int{v, w})
					}
				}
			}
			faces = slices.DeleteFunc(faces, func(g *hullFace) bool { return slices.Contains(seen, g) })
			for _, e := range rim {
				faces = append(faces, make1([3]int{e[0], e[1], id}))
			}
		}
		// A triangle as thin as a line has no side to speak of: leave out its middle corner and start again.
		drop := -1
		for _, f := range faces {
			q := [3]vec{pts[f.v[0]], pts[f.v[1]], pts[f.v[2]]}
			var e [3]float64
			k := 0
			for i := range e {
				if e[i] = q[(i+1)%3].dist(q[(i+2)%3]); e[i] > e[k] {
					k = i
				}
			}
			if q[1].sub(q[0]).cross(q[2].sub(q[0])).len()/orElse(e[k], 1) < slack {
				drop = f.v[k]
				break
			}
		}
		if drop < 0 {
			out := make([][3]int, len(faces))
			for i, f := range faces {
				out[i] = f.v
			}
			return out
		}
		left = slices.DeleteFunc(slices.Clone(left), func(i int) bool { return i == drop })
	}
}

// physDisp gives the hulls of one displacement as the game stores them. mesh is what dispMesh gives, so it runs clockwise.
// Numbers of points have to fit in a byte, so the finest grid is cut in two.
func physDisp(pts []vec, power int, mesh []int) []byte {
	n := 1 << power
	w := n + 1
	own, sides := map[[3]int]bool{}, map[[2]int]bool{}
	pairOf := func(a, b int) [2]int { return [2]int{min(a, b), max(a, b)} }
	for i := 0; i < len(mesh); i += 3 {
		for k := range 3 {
			a, b, c := mesh[i+(k+2)%3], mesh[i+(k+1)%3], mesh[i+k]
			own[[3]int{a, b, c}] = true
			sides[pairOf(a, b)] = true
		}
	}
	cuts := [][2]int{{0, n}}
	if n > 8 {
		cuts = [][2]int{{0, n / 2}, {n / 2, n}}
	}
	head := []byte{byte(len(cuts)), 0, 0, 0}
	var body []byte
	for _, c := range cuts {
		base, count := c[0]*w, (c[1]-c[0]+1)*w
		last := count - 1
		tris := hullOf(pts, base, count)
		if tris == nil {
			// What is flat gets a flat shape: both of its sides, with one point inside for the back.
			tris = [][3]int{{2 * n, 0, n}, {0, last, n}, {0, last - n, last}, {2 * n, n, last}, {last - n, 0, 2 * n}, {last - n, 2 * n, last}}
		} else {
			for i := range tris {
				for k := range tris[i] {
					tris[i][k] -= base
				}
			}
		}
		// What the hull shares with the surface itself goes last.
		var list, real [][3]int
		for _, t := range tris {
			if own[[3]int{t[0] + base, t[1] + base, t[2] + base}] {
				real = append(real, t)
			} else {
				list = append(list, t)
			}
		}
		bare := len(list)
		list = append(list, real...)
		var edges, shared [][2]int
		seen := map[[2]int]bool{}
		for _, t := range list {
			for i, a := range t {
				b := t[(i+1)%3]
				k := pairOf(a, b)
				if seen[k] {
					continue
				}
				seen[k] = true
				if sides[[2]int{k[0] + base, k[1] + base}] {
					shared = append(shared, [2]int{a, b})
				} else {
					edges = append(edges, [2]int{a, b})
				}
			}
		}
		loose := len(edges)
		edges = append(edges, shared...)
		at := map[[2]int]int{}
		for i, e := range edges {
			at[pairOf(e[0], e[1])] = i
		}
		flat, mid := make([]plane, len(list)), make([]vec, len(list))
		for i, t := range list {
			p, q, r := pts[t[0]+base], pts[t[1]+base], pts[t[2]+base]
			x := q.sub(p).cross(r.sub(p))
			m := x.mul(1 / orElse(x.len(), 1))
			flat[i], mid[i] = plane{m, m.dot(p)}, p.add(q).add(r).mul(1.0/3)
		}
		head = append(head, byte(len(list)), byte(bare), byte(len(edges)), byte(loose), byte(base))
		for i, t := range list {
			for k, a := range t {
				body = append(body, byte(at[pairOf(a, t[(k+1)%3])]))
			}
			body = append(body, byte(behind(flat, i, &mid[i])))
		}
		for _, e := range edges {
			body = append(body, byte(e[0]), byte(e[1]))
		}
	}
	return append(head, body...)
}

type dispLumps struct{ info, verts, tris, samples, phys []byte }

func (b *builder) displacements() (l dispLumps) {
	n := len(b.discs)
	corners, raised, moved := make([][4]vec, n), make([][4]vec, n), make([][]move, n)
	parallel(b.threads, n, func(_, i int) {
		p := &b.discs[i].part
		s := 1 << p.disp.power
		corners[i], moved[i] = p.disp.cornersOf(p.poly), p.disp.moves()
		for k, at := range [4]int{0, s * (s + 1), s * (s + 2), s} {
			raised[i][k] = corners[i][k].add(moved[i][at].way.mul(moved[i][at].dist))
		}
	})
	near := nearOf(corners, raised)
	on := allowed(b.discs, near)
	parts := make([]dispLumps, n)
	parallel(b.threads, n, func(_, i int) { parts[i] = b.discs[i].part.write(corners[i], moved[i], &near[i], on[i]) })
	verts, tris, samples := 0, 0, 0
	l.phys = make([]byte, 2+n*2)
	le.PutUint16(l.phys, uint16(n))
	for i := range parts {
		p := &parts[i]
		putI(p.info[12:], verts)
		putI(p.info[16:], tris)
		putI(p.info[44:], samples)
		verts, tris, samples = verts+len(p.verts)/20, tris+len(p.tris)/2, samples+len(p.samples)
		l.info, l.verts, l.tris, l.samples = append(l.info, p.info...), append(l.verts, p.verts...), append(l.tris, p.tris...), append(l.samples, p.samples...)
		size := len(p.phys)
		if size == 0 {
			size = 0xffff
		}
		le.PutUint16(l.phys[2+i*2:], uint16(size))
		l.phys = append(l.phys, p.phys...)
	}
	return l
}

func (p *dispPart) write(c [4]vec, moves []move, near *dispNear, on []bool) (l dispLumps) {
	d := p.disp
	n := 1 << d.power
	w := n + 1
	mesh := dispMesh(d.power, on)
	flat := func(k int) vec {
		y := float64(k/w) / float64(n)
		return c[0].lerp(c[1], y).lerp(c[3].lerp(c[2], y), float64(k%w)/float64(n))
	}
	pts := make([]vec, len(moves))
	used := make([]bool, len(pts))
	for k, m := range moves {
		pts[k] = flat(k).add(m.way.mul(m.dist))
	}
	for _, k := range mesh {
		used[k] = true
	}
	// A point that the mesh leaves out is put on the triangle that covers it.
	for k := range pts {
		if used[k] {
			continue
		}
	cover:
		for t := 0; t < len(mesh); t += 3 {
			a, b, e := mesh[t], mesh[t+1], mesh[t+2]
			f := func(k int) (float32, float32) { return float32(k % w), float32(k / w) }
			ax, ay := f(a)
			bx, by := f(b)
			ex, ey := f(e)
			x, y := f(k)
			s := share(ax, ay, bx, by, ex, ey, x, y)
			for _, q := range s {
				if q < 0 || q > 1 {
					continue cover
				}
			}
			pts[k] = pts[a].mul(float64(s[0])).add(pts[b].mul(float64(s[1]))).add(pts[e].mul(float64(s[2])))
			moves[k] = move{pts[k].sub(flat(k)), 1}
			break
		}
	}
	info := make([]byte, 176)
	for a, x := range d.start {
		putF(info[a*4:], x)
	}
	putI(info[20:], d.power)
	// The top bit says that these are flags.
	le.PutUint32(info[24:], uint32(int32of(number(d.flags)))|0x80000000)
	putI(info[32:], int(p.contents))
	le.PutUint16(info[36:], uint16(p.face))
	for a, e := range near.edges {
		for b, s := range e {
			q := info[48+a*12+b*6:]
			le.PutUint16(q, 0xffff)
			if s.ok {
				le.PutUint16(q, uint16(s.to))
				q[2], q[3], q[4] = byte(s.turn), byte(s.span), byte(s.there)
			}
		}
	}
	for a, l := range near.corners {
		q := info[96+a*10:]
		for b, x := range l {
			le.PutUint16(q[b*2:], uint16(x))
		}
		q[8] = byte(len(l))
	}
	var bits [10]uint32
	for k := range bits {
		bits[k] = 0xffffffff
	}
	for k, x := range on {
		if !x && k < 320 {
			bits[k>>5] &^= 1 << (k & 31)
		}
	}
	for k, x := range bits {
		le.PutUint32(info[136+k*4:], x)
	}
	l.verts = make([]byte, len(pts)*20)
	for k, m := range moves {
		q := l.verts[k*20:]
		for a, x := range m.way {
			putF(q[a*4:], x)
		}
		putF(q[12:], m.dist)
		putF(q[16:], d.alphas[k])
	}
	// Whether one can walk or build there, as the map says or as it insists.
	for _, x := range d.tags {
		t, v := int32of(x), uint16(0)
		if t&2 != 0 && t&4 != 0 || t&2 == 0 && t&1 != 0 {
			v = 2
		}
		if t&16 != 0 && t&32 != 0 || t&16 == 0 && t&8 != 0 {
			v |= 4
		}
		l.tris = le.AppendUint16(l.tris, v)
	}
	l.info, l.samples = info, p.samples(w)
	if p.contents&(2|1|8|0x10000|0x20000) != 0 {
		l.phys = physDisp(pts, d.power, mesh)
	}
	return l
}

// samples gives each light sample its triangle, in the order they are walked, and its place in it.
func (p *dispPart) samples(w int) []byte {
	U, V := dispSize(p.disp, p.poly, p.step)
	n := float64(w - 1)
	all := dispMesh(p.disp.power, nil)
	at := func(k int) (float32, float32) {
		return float32(float64(k%w*U)/n + 0.5), float32(float64(k/w*V)/n + 0.5)
	}
	wide := U + 1
	off, of, part := make([]float64, wide*(V+1)), make([]uint16, wide*(V+1)), make([][3]float32, wide*(V+1))
	for i := range off {
		off[i] = inf
	}
	for t := 0; t < len(all); t += 3 {
		ax, ay := at(all[t])
		bx, by := at(all[t+1])
		cx, cy := at(all[t+2])
		lo := func(a, b, c float32) int { return max(0, int(math.Floor(float64(min(a, b, c))-1))) }
		hi := func(a, b, c float32, m int) int { return min(m, int(math.Ceil(float64(max(a, b, c))))) }
		for y := lo(ay, by, cy); y <= hi(ay, by, cy, V); y++ {
			for x := lo(ax, bx, cx); x <= hi(ax, bx, cx, U); x++ {
				k := y*wide + x
				if off[k] == 0 {
					continue
				}
				g := share(ax, ay, bx, by, cx, cy, float32(x)+0.5, float32(y)+0.5)
				if out := -float64(min(g[0], g[1], g[2], 0)); out < off[k] {
					off[k], of[k], part[k] = out, uint16(t/3), g
				}
			}
		}
	}
	var out []byte
	for k, t := range of {
		if t >= 255 {
			out = append(out, 255, byte(t-255))
		} else {
			out = append(out, byte(t))
		}
		for _, x := range part[k] {
			out = append(out, byte(int(float64(min(1, max(0, x)))*255.9)))
		}
	}
	return out
}
