package main

import (
	"math"
	"slices"
	"sync"
)

// Space is cut along sheets, which are pieces of brush sides, until no sheet lies inside a room any more. Only sheets
// that can be seen have to be given, and then a room is either all open or all shut.

const (
	thin    = 0.11 // closer than this to a wall of a room, a sheet does not cut it: what would be left is too thin to be a place
	touch   = 0.02
	opening = 0.001 // as in vbsp. An opening that runs along a second wall must not be given to one side as a whole while the other end is on the other
	weighs  = 40    // at most this many planes are weighed for each cut
	// As vbsp does, the whole of space is first cut into columns this wide, but only where there is something to cut around.
	column = 1024
	busy   = 40
	// So many sheets are worth another thread.
	apart = 48
)

type sheet struct {
	poly                []vec
	pair                int // its plane, by the even number of the pair
	rank                int // cuts before those with a lower number: hints, then liquids
	x, y, z, ex, ey, ez float64
}

func sheetOf(poly []vec, pair, rank int) sheet {
	x0, y0, z0, x1, y1, z1 := inf, inf, inf, -inf, -inf, -inf
	for i := range poly {
		v := &poly[i]
		x0, x1 = min(x0, v[0]), max(x1, v[0])
		y0, y1 = min(y0, v[1]), max(y1, v[1])
		z0, z1 = min(z0, v[2]), max(z1, v[2])
	}
	return sheet{poly, pair, rank, (x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2, (x1 - x0) / 2, (y1 - y0) / 2, (z1 - z0) / 2}
}

func (a *sheet) meets(b *sheet) bool {
	return math.Abs(a.x-b.x) <= a.ex+b.ex+0.01 && math.Abs(a.y-b.y) <= a.ey+b.ey+0.01 && math.Abs(a.z-b.z) <= a.ez+b.ez+0.01
}

type wall struct {
	poly  []vec
	plane *plane
}

// room is a convex piece of space. The first of its kids is where the normal of its plane points.
type room struct {
	kids  *[2]room
	plane *plane
	pair  int
	box   box
	walls []wall
	cap   []vec // the cut itself
	mid   vec
	shut  bool
	open  bool // something in it is open
	gates []*gate
	in    []int // the brushes that are not solid it lies in

	n     int // its place among the rooms
	group int // its cluster, or -1
	area  int // 0 is none
	pool  int // the water it lies in, or -1

	// How it was reached from an entity.
	reached bool
	from    *room
	start   *object
	slits   []*gate

	outs  []int // surfaces on its cut
	deep  []int // the brushes that reach into it
	drawn []int32
}

// gate is the opening between two rooms. The normal points into front.
type gate struct {
	poly        []vec
	plane       *plane
	front, back *room
}

func (g *gate) beyond(r *room) *room {
	if g.front == r {
		return g.back
	}
	return g.front
}

func (r *room) set(walls []wall) {
	b := emptyBox()
	x, y, z, n := 0.0, 0.0, 0.0, 0
	for i := range walls {
		p := walls[i].poly
		for k := range p {
			v := &p[k]
			x += v[0]
			y += v[1]
			z += v[2]
			b.grow(v)
		}
		n += len(p)
	}
	*r = room{pair: -1, box: b, walls: walls, mid: vec{x / float64(n), y / float64(n), z / float64(n)}, group: -1, pool: -1}
}

func (r *room) section(p *plane) []vec {
	var a, b [40]vec
	poly, spare := a[:0], b[:0]
	for k := range 3 {
		if p.n[k] != 1 {
			continue
		}
		u, v := (k+1)%3, (k+2)%3
		poly = poly[:4]
		for i := range poly {
			q := &poly[i]
			q[k], q[u], q[v] = p.d, r.box.min[u], r.box.min[v]
			if i == 1 || i == 2 {
				q[u] = r.box.max[u]
			}
			if i > 1 {
				q[v] = r.box.max[v]
			}
		}
	}
	cut := func(w *plane) { poly, spare = clipTo(spare[:0], poly, w, 1e-5), poly }
	if len(poly) == 0 {
		q := p.quad()
		poly = append(poly, q[:]...)
		for k := range 3 {
			w := plane{d: r.box.max[k]}
			w.n[k] = 1
			cut(&w)
			w.n[k], w.d = -1, -r.box.min[k]
			cut(&w)
		}
	}
	// The box already stands for the walls along the axes.
	for i := range r.walls {
		if m := &r.walls[i].plane.n; math.Abs(m[0])+math.Abs(m[1])+math.Abs(m[2]) != 1 {
			cut(r.walls[i].plane)
		}
	}
	return slices.Clone(poly)
}

// part cuts a room in two.
func (r *room) part(p *plane, pair int) {
	f, b := make([]wall, 0, len(r.walls)+1), make([]wall, 0, len(r.walls)+1)
	c := r.section(p)
	for _, w := range r.walls {
		x, y := halves(w.poly, p, touch)
		if x != nil {
			f = append(f, wall{x, w.plane})
		}
		if y != nil {
			b = append(b, wall{y, w.plane})
		}
	}
	if len(c) > 2 {
		f = append(f, wall{c, &plane{vec{0 - p.n[0], 0 - p.n[1], 0 - p.n[2]}, 0 - p.d}})
		b = append(b, wall{c, p})
		r.cap = c
	}
	r.plane, r.pair, r.kids, r.walls = p, pair, new([2]room), nil
	r.kids[0].set(f)
	r.kids[1].set(b)
}

// crosses is true where a plane passes through the room, and not only along a wall.
func (r *room) crosses(p *plane, by float64) bool {
	lo, hi := inf, -inf
	for i := range r.walls {
		w := r.walls[i].poly
		for k := range w {
			q := p.at(&w[k])
			lo, hi = min(lo, q), max(hi, q)
			if lo < -by && hi > by {
				return true
			}
		}
	}
	return false
}

// middleCut is the multiple of size nearest the middle of a box along one of its first axes, or nothing if none lies
// inside.
func middleCut(b *box, size float64, axes int) *plane {
	for a := range axes {
		lo, hi := math.Floor((b.min[a]+1)/size)+1, math.Ceil((b.max[a]-1)/size)-1
		if hi >= lo {
			p := &plane{d: size * math.Floor((lo+hi)/2)}
			p.n[a] = 1
			return p
		}
	}
	return nil
}

type grown struct {
	root, outside *room
	rooms         []*room
}

// grower cuts space. ready is told of every finished room, from any thread, and says whether to cut it further.
type grower struct {
	threads int
	planes  []facing
	ready   func(*room) *plane
	columns bool
	free    chan struct{}
	wg      sync.WaitGroup
}

func grow(threads int, sheets []sheet, b box, planes []facing, ready func(*room) *plane, columns bool) *grown {
	walls := make([]wall, 0, 6)
	for a := range 3 {
		for s := 1.0; s > -2; s -= 2 {
			p := &plane{d: b.max[a]}
			if s < 0 {
				p.d = -b.min[a]
			}
			p.n[a] = s
			u, v := (a+1)%3, (a+2)%3
			poly := make([]vec, 4)
			for i := range poly {
				q := &poly[i]
				q[a], q[u], q[v] = b.max[a], b.min[u], b.min[v]
				if s < 0 {
					q[a] = b.min[a]
				}
				if i == 1 || i == 2 {
					q[u] = b.max[u]
				}
				if i > 1 {
					q[v] = b.max[v]
				}
			}
			if s < 0 {
				slices.Reverse(poly)
			}
			walls = append(walls, wall{poly, p})
		}
	}
	t := &grown{root: new(room), outside: new(room)}
	t.root.set(walls)
	t.outside.set(walls)
	t.outside.shut = true
	g := &grower{threads: threads, planes: planes, ready: ready, columns: columns, free: make(chan struct{}, max(0, threads-1))}
	g.cut(t.root, sheets)
	g.wg.Wait()
	var list func(*room)
	list = func(r *room) {
		if r.kids != nil {
			list(&r.kids[0])
			list(&r.kids[1])
			return
		}
		r.n = len(t.rooms)
		t.rooms = append(t.rooms, r)
	}
	list(t.root)
	return t
}

// spare runs something on another thread, if one has nothing to do.
func (g *grower) spare(f func()) bool {
	select {
	case g.free <- struct{}{}:
		g.wg.Go(func() {
			f()
			<-g.free
		})
		return true
	default:
		return false
	}
}

func (g *grower) cut(r *room, all []sheet) {
	for {
		var p *plane
		best, dead := -1, []int(nil)
		if g.columns && len(all) > busy {
			p = middleCut(&r.box, column, 2)
		}
		if p == nil {
			if len(all) > 0 {
				best, dead = g.choose(r, all)
			}
			if best >= 0 {
				p = &g.planes[best].plane
			} else if p = g.ready(r); p == nil {
				return
			} else {
				all = nil
			}
		}
		r.part(p, best)
		var fl, bl []sheet
		if len(all) > 0 {
			fl, bl = make([]sheet, 0, len(all)*2/3), make([]sheet, 0, len(all)*2/3)
		}
		nx, ny, nz := p.n[0], p.n[1], p.n[2]
		ax, ay, az := math.Abs(nx), math.Abs(ny), math.Abs(nz)
		for i := range all {
			s := &all[i]
			if s.pair == best || len(dead) > 0 && slices.Contains(dead, s.pair) {
				continue
			}
			q := float64(nx*s.x) + float64(ny*s.y) + float64(nz*s.z) - p.d
			e := float64(ax*s.ex) + float64(ay*s.ey) + float64(az*s.ez)
			if q >= e-0.01 {
				if q+e > touch {
					fl = append(fl, *s)
				}
				continue
			}
			if q <= 0.01-e {
				if q-e < -touch {
					bl = append(bl, *s)
				}
				continue
			}
			x, y := halves(s.poly, p, 0.01)
			if x != nil {
				if samePoly(x, s.poly) {
					fl = append(fl, *s)
				} else {
					fl = append(fl, sheetOf(x, s.pair, s.rank))
				}
			}
			if y != nil {
				if samePoly(y, s.poly) {
					bl = append(bl, *s)
				} else {
					bl = append(bl, sheetOf(y, s.pair, s.rank))
				}
			}
		}
		f, b := &r.kids[0], &r.kids[1]
		if len(fl) < apart || len(bl) < apart || !g.spare(func() { g.cut(b, bl) }) {
			g.cut(b, bl)
		}
		r, all = f, fl
	}
}

type tally struct{ pair, n int }

func count(l []sheet, rank int) []tally {
	var out []tally
	var at map[int]int
	if len(l) > 64 {
		at = make(map[int]int, len(l)/2)
	}
	for i := range l {
		if l[i].rank != rank {
			continue
		}
		k, p := -1, l[i].pair
		if at != nil {
			if q, ok := at[p]; ok {
				k = q
			}
		} else {
			k = slices.IndexFunc(out, func(t tally) bool { return t.pair == p })
		}
		if k < 0 {
			if at != nil {
				at[p] = len(out)
			}
			out = append(out, tally{p, 1})
		} else {
			out[k].n++
		}
	}
	return out
}

// choose finds the plane that cuts the fewest sheets and lies along the most. It also gives the planes that cut neither
// this room nor any part of it.
func (g *grower) choose(r *room, l []sheet) (int, []int) {
	rank := 0
	for i := range l {
		rank = max(rank, l[i].rank)
	}
	on := count(l, rank)
	pairs := on
	if len(on) > weighs {
		step := float64(len(on)) / (weighs / 2)
		pairs = make([]tally, 0, weighs)
		used := make(map[int]bool, weighs)
		add := func(t tally) {
			if !used[t.pair] {
				used[t.pair] = true
				pairs = append(pairs, t)
			}
		}
		for i := range weighs / 2 {
			add(on[int(float64(i)*step)])
		}
		most := slices.Clone(on)
		slices.SortFunc(most, func(a, b tally) int {
			if a.n != b.n {
				return b.n - a.n
			}
			return a.pair - b.pair
		})
		for _, t := range most {
			if len(pairs) >= weighs {
				break
			}
			add(t)
		}
	}
	// A plane is weighed once: its score does not change while others drop out.
	scores := g.weigh(pairs, l)
	var dead []int
	for {
		best := -1
		top := -inf
		for i := range pairs {
			if scores[i] > top {
				top, best = scores[i], i
			}
		}
		if best >= 0 {
			p := pairs[best].pair
			if r.crosses(&g.planes[p].plane, thin) {
				return p, dead
			}
			// It only runs along a wall, so it cuts nothing.
			dead = append(dead, p)
			is := func(t tally) bool { return t.pair == p }
			if len(on) > len(pairs) || &on[0] != &pairs[0] {
				on = slices.DeleteFunc(slices.Clone(on), is)
				pairs = slices.Delete(slices.Clone(pairs), best, best+1)
			} else {
				on = slices.Delete(slices.Clone(on), best, best+1)
				pairs = on
			}
			scores = slices.Delete(scores, best, best+1)
		}
		if len(pairs) == 0 {
			if len(on) == 0 {
				if rank == 0 {
					return -1, dead
				}
				rank--
				if on = count(l, rank); len(on) == 0 && rank == 0 {
					return -1, dead
				}
			}
			pairs = on
			scores = g.weigh(pairs, l)
		}
	}
}

func (g *grower) weigh(pairs []tally, l []sheet) []float64 {
	out := make([]float64, len(pairs))
	if len(pairs)*len(l) > 1<<15 && g.threads > 1 {
		parallel(min(g.threads, 8), len(pairs), func(_, i int) { out[i] = g.score(pairs[i], l) })
		return out
	}
	for i := range pairs {
		out[i] = g.score(pairs[i], l)
	}
	return out
}

func (g *grower) score(t tally, l []sheet) float64 {
	p := &g.planes[t.pair].plane
	nx, ny, nz, d := p.n[0], p.n[1], p.n[2], p.d
	ax, ay, az := math.Abs(nx), math.Abs(ny), math.Abs(nz)
	flat := ax+ay+az == 1
	f, k, cut := 0, 0, 0
	for i := range l {
		s := &l[i]
		if s.pair == t.pair {
			continue
		}
		q := float64(nx*s.x) + float64(ny*s.y) + float64(nz*s.z) - d
		e := float64(ax*s.ex) + float64(ay*s.ey) + float64(az*s.ez)
		switch {
		case q >= e-touch:
			f++
		case q <= touch-e:
			k++
		case flat:
			cut++
		default:
			lo, hi := inf, -inf
			for i := range s.poly {
				t := p.at(&s.poly[i])
				lo, hi = min(lo, t), max(hi, t)
			}
			if lo >= -touch {
				f++
			} else if hi <= touch {
				k++
			} else {
				cut++
			}
		}
	}
	v := float64(5*t.n-8*cut) - float64(0.2*math.Abs(float64(f-k)))
	if flat {
		v += 5
	}
	return v
}

// mark notes which parts of the tree have anything open in them.
func (r *room) mark() bool {
	if r.kids == nil {
		r.open = !r.shut
	} else {
		a, b := r.kids[0].mark(), r.kids[1].mark()
		r.open = a || b
	}
	return r.open
}

func sift(poly []vec, r *room, put func([]vec, *room)) {
	for r.kids != nil {
		if !r.open {
			return
		}
		f, b := halves(poly, r.plane, opening)
		switch {
		case f != nil && b != nil:
			sift(f, &r.kids[0], put)
			poly, r = b, &r.kids[1]
		case f != nil:
			r = &r.kids[0]
		case b != nil:
			r = &r.kids[1]
		default:
			return
		}
	}
	if r.open {
		put(poly, r)
	}
}

// join finds the openings between rooms that are not shut. rim also makes those to the outside.
func (g *grown) join(threads int, rim bool) {
	g.root.mark()
	var cuts []*room
	var list func(*room)
	list = func(r *room) {
		if r.kids == nil {
			return
		}
		if r.cap != nil && r.kids[0].open && r.kids[1].open {
			cuts = append(cuts, r)
		}
		list(&r.kids[0])
		list(&r.kids[1])
	}
	list(g.root)
	found := make([][]*gate, len(cuts))
	parallel(threads, len(cuts), func(_, i int) {
		r := cuts[i]
		sift(r.cap, &r.kids[0], func(p []vec, front *room) {
			sift(p, &r.kids[1], func(q []vec, back *room) { found[i] = append(found[i], &gate{q, r.plane, front, back}) })
		})
	})
	link := func(p *gate) {
		p.front.gates = append(p.front.gates, p)
		p.back.gates = append(p.back.gates, p)
	}
	if rim {
		for _, w := range g.outside.walls {
			sift(w.poly, g.root, func(p []vec, r *room) { link(&gate{p, w.plane, g.outside, r}) })
		}
	}
	for _, l := range found {
		for _, p := range l {
			link(p)
		}
	}
}

func (r *room) at(p *vec) *room {
	for r.kids != nil {
		n := &r.plane.n
		if float64(n[0]*p[0])+float64(n[1]*p[1])+float64(n[2]*p[2]) >= r.plane.d {
			r = &r.kids[0]
		} else {
			r = &r.kids[1]
		}
	}
	return r
}

func (r *room) volume() float64 {
	s := 0.0
	for i := range r.walls {
		w := &r.walls[i]
		n := &w.plane.n
		h := w.plane.d - float64(n[0]*r.mid[0]) - float64(n[1]*r.mid[1]) - float64(n[2]*r.mid[2])
		x, y, z := spread(w.poly)
		s += float64(h*math.Sqrt(float64(x*x)+float64(y*y)+float64(z*z))) / 6
	}
	return s
}

// tiny openings do not count, as in vbsp.
func tiny(p []vec) bool {
	n := 0
	for i := range p {
		if p[i].dist(p[(i+1)%len(p)]) > 0.2 {
			if n++; n == 3 {
				return false
			}
		}
	}
	return true
}
