package main

import (
	"math"
	"slices"
)

// One model: the world, or what one entity is made of. First its tree and its surfaces are worked out, which needs nothing
// of the other models. Then its parts get their numbers in the file, one model after the other.

// The longest a room may be, with walls around it and without. Nothing gets through less than a slit, as in vbsp.
const (
	indoors  = 448
	outdoors = 1024
	slit     = 0.2
)

type out struct {
	below  bool // the surface of water from below
	plane  int
	poly   []vec
	work   *work
	from   int
	orig   int
	leaves []*room
	node   *room // the cut of the tree it lies on. Without one it belongs to its rooms alone, as details do
	more   []int // other brushes that show the same surface
}

type pool struct {
	z, low   float64
	texinfo  int
	material string
	works    []*work
}

type door struct {
	key   int
	areas [2]int
	plane int
	verts []vec
}

type besides struct {
	w  *work
	i  int
	at sheet
}

type modeler struct {
	*builder
	world  bool
	list   []*work
	planes []facing // those there were at the start
	box    box
	wide   box
	frame  []*work
	hard   []*work
	soft   []*work
	hardAt *bins
	tree   *grown
	root   *room
	open   []*room

	details  []*work
	detailAt *bins
	beside   map[int][]besides
	outs     []*out
	pieces   []pieces
}

// pieces is what is left to see of one side of a brush.
type pieces struct {
	w    *work
	from int
	used bool
	outs []*out
}

func (m *modeler) prepare() {
	m.box = emptyBox()
	for _, w := range m.list {
		m.box.grow(&w.shape.box.min)
		m.box.grow(&w.shape.box.max)
	}
	if len(m.list) == 0 {
		m.box = box{}
	}
	list := m.list
	m.list = nil
	var boxes []box
	for _, w := range list {
		if w.group {
			continue
		}
		m.list = append(m.list, w)
		if m.world && w.detail {
			continue
		}
		m.frame = append(m.frame, w)
		if w.contents&cSolid != 0 {
			m.hard = append(m.hard, w)
			boxes = append(boxes, w.shape.box)
		} else {
			m.soft = append(m.soft, w)
		}
	}
	for i := range 3 {
		m.wide.min[i], m.wide.max[i] = math.Floor(m.box.min[i])-8, math.Ceil(m.box.max[i])+8
	}
	m.hardAt = binsOf(boxes, 1)
	if m.world {
		m.inside()
	} else {
		m.tree = grow(m.threads, m.all(m.frame), m.wide, m.planes, func(r *room) *plane {
			r.shut = m.inHard(&r.mid)
			m.fill(r)
			return nil
		}, false)
		for _, r := range m.tree.rooms {
			if !r.shut {
				m.open = append(m.open, r)
			}
		}
	}
	m.root = m.tree.root
	m.root.mark()
	if m.world {
		m.findPools()
	}
	m.surfaces()
	m.sink()
}

func (m *modeler) inHard(p *vec) bool {
	return m.hardAt.some(p, func(i int) bool { return m.hard[i].holds(m.planes, p, 0) })
}

// fill notes which brushes that are not solid a room lies in.
func (m *modeler) fill(r *room) {
	r.in = nil
	for _, w := range m.soft {
		if w.holds(m.planes, &r.mid, 0) {
			r.in = append(r.in, w.index)
		}
	}
}

// buried is true for a side that lies inside another solid brush, or against one.
func (m *modeler) buried(w *work, x *wside) bool {
	b := sheetOf(x.poly, 0, 0)
	mid := vec{b.x, b.y, b.z}
	return m.hardAt.some(&mid, func(i int) bool {
		v := m.hard[i]
		if v == w {
			return false
		}
		for k := range x.poly {
			if !v.holds(m.planes, &x.poly[k], 0.01) {
				return false
			}
		}
		for k := range v.sides {
			if v.sides[k].plane == x.plane {
				return false
			}
		}
		return true
	})
}

func (m *modeler) sheets(l []*work, cut func(*work, *wside) [][]vec) []sheet {
	found := make([][]sheet, len(l))
	parallel(m.threads, len(l), func(_, i int) {
		w := l[i]
		for k := range w.sides {
			x := &w.sides[k]
			if len(x.poly) < 3 || w.contents&cSolid == 0 && x.flags&sSkip != 0 {
				continue
			}
			rank := 0
			if x.flags&sHint != 0 {
				rank = 2
			} else if w.contents&wet != 0 {
				rank = 1
			}
			for _, p := range cut(w, x) {
				found[i] = append(found[i], sheetOf(p, x.plane&^1, rank))
			}
		}
	})
	return slices.Concat(found...)
}

func (m *modeler) all(l []*work) []sheet {
	return m.sheets(l, func(w *work, x *wside) [][]vec {
		if m.buried(w, x) {
			return nil
		}
		return [][]vec{x.poly}
	})
}

// near tells on which side of a cut something on this plane lies, or 0 when it is not along it.
func near(planes []facing, i int, c *room) int {
	if c.pair == i&^1 {
		return 1 - i&1*2
	}
	a, b := &planes[i], c.plane
	if math.Abs(a.d-b.d) < 0.02 && a.n.dot(b.n) > 0.99999 {
		return 1
	}
	if math.Abs(a.d+b.d) < 0.02 && a.n.dot(b.n) < -0.99999 {
		return -1
	}
	return 0
}

// kid picks one of the two parts of a room.
func (r *room) kid(front bool) *room {
	if front {
		return &r.kids[0]
	}
	return &r.kids[1]
}

// ahead is the room just in front of a flat piece, past any wall that stands for its plane.
func ahead(root *room, poly []vec, n *vec) *room {
	p := middle(poly).add(n.mul(thin + 0.05))
	return root.at(&p)
}

// baked starts the names of what leaves nothing in the game, so it shows no inside.
var baked = []string{"prop_static", "prop_detail", "info_overlay", "env_cubemap", "func_instance", "info_no_dynamic_shadow"}

// flood finds everything that can be reached from an entity. If that takes in the outside, the map leaks.
func (m *modeler) flood(first *grown) (started bool) {
	type way struct {
		by   []vec
		wall *plane
	}
	var todo []*room
	var ways []way
	outside, root := first.outside, first.root
	along := func(g []vec, p *plane) bool {
		for i := range g {
			if !(math.Abs(p.n.dot(g[i])-p.d) < 0.02) {
				return false
			}
		}
		return true
	}
	// A slit too thin to get through can still be wide, and reach past a wall. So it is only crossed: what is entered
	// through one opening is left through one right across from it.
	enter := func(c *room, g *gate, o *room) {
		if c.reached && c.slits == nil {
			return
		}
		var wall *plane
		if c != outside {
			for i := range c.walls {
				w := c.walls[i].plane
				if along(g.poly, w) && c.thinner(w, slit) {
					wall = w
					break
				}
			}
		}
		if c.reached && (wall == nil || slices.Contains(c.slits, g)) {
			return
		}
		if !c.reached {
			c.reached, c.from = true, o
		}
		var by []vec
		if wall != nil {
			c.slits = append(c.slits, g)
			if by = g.poly; !(by[1].sub(by[0]).cross(by[2].sub(by[0])).dot(wall.n) > 0) {
				by = reversed(by)
			}
		}
		todo, ways = append(todo, c), append(ways, way{by, wall})
	}
	begin := func(by vec, from []*object) {
		for _, e := range from {
			p := e.vec("origin").add(by)
			if c := root.at(&p); !c.shut && !c.reached {
				c.reached, c.start = true, e
				todo, ways = append(todo, c), append(ways, way{})
			}
		}
	}
	var points, props []*object
	for _, e := range m.ents {
		if !e.vec("origin").zero() && !e.is("func_detail", "func_viscluster") && !slices.ContainsFunc(baked, func(n string) bool { return startsWith(e.class, n) }) {
			points = append(points, e)
		}
		if e.is("prop_static", "info_overlay") && e.get("origin") != "" {
			props = append(props, e)
		}
	}
	begin(vec{0, 0, 1}, points)
	// One that touches a wall can count as in it. That matters only when no other is inside.
	for i := 0; i < 4 && len(todo) == 0; i++ {
		begin(vec{float64(i&1)*0.4 - 0.2, float64(i>>1)*0.4 - 0.2, 1}, points)
	}
	// Without any other, a prop shows where the inside is.
	if len(todo) == 0 {
		begin(vec{0, 0, 1}, props)
	}
	started = len(todo) > 0
	for i := 0; i < len(todo); i++ {
		at, w := todo[i], ways[i]
		for _, p := range at.gates {
			if tiny(p.poly) || w.wall != nil && (along(p.poly, w.wall) || !shares(p.poly, w.by, &w.wall.n)) {
				continue
			}
			n := p.beyond(at)
			if enter(n, p, at); n != outside {
				continue
			}
			path, c := []vec{middle(p.poly)}, at
			for ; c.from != nil; c = c.from {
				for _, q := range c.gates {
					if q.beyond(c) == c.from {
						path = append(path, middle(q.poly))
						break
					}
				}
			}
			m.rep.leakFrom, m.rep.leak = c.start.class, reversed(append(path, c.start.vec("origin")))
			return true
		}
	}
	return started
}

// thinner is true when nothing of a room is as far from one of its walls as by.
func (r *room) thinner(w *plane, by float64) bool {
	for i := range r.walls {
		for _, v := range r.walls[i].poly {
			if !(w.d-w.n.dot(v) < by) {
				return false
			}
		}
	}
	return true
}

// inside makes the tree of the world, and its clusters and areas.
func (m *modeler) inside() {
	// The first tree is only cut along what is solid. It tells what can be reached.
	first := grow(m.threads, m.all(m.hard), m.wide, m.planes, func(r *room) *plane {
		r.shut = m.inHard(&r.mid)
		return nil
	}, false)
	root := first.root
	first.join(m.threads, true)
	if !m.flood(first) {
		m.warn("There is nothing inside the map to start from, so its outside was kept.")
	} else if m.rep.leak == nil {
		for _, r := range first.rooms {
			r.shut = r.shut || !r.reached
		}
	}
	root.mark()
	// Rooms that a mapper marked as one count as one.
	var marks []*work
	for _, w := range m.works {
		if w.group {
			marks = append(marks, w)
		}
	}
	marked := func(p *vec) int {
		return slices.IndexFunc(marks, func(w *work) bool {
			for i := range w.sides {
				if !(m.planes[w.sides[i].plane].at(p) < 0) {
					return false
				}
			}
			return true
		})
	}
	// Most of what surrounds the room is shut.
	walled := func(r *room) bool {
		all, shut := 0.0, 0.0
		for i := range r.walls {
			w := &r.walls[i]
			s, mid, n := area(w.poly)/float64(len(w.poly)), middle(w.poly), &w.plane.n
			for _, v := range w.poly {
				all += s
				p := vec{(v[0]+mid[0])/2 + n[0], (v[1]+mid[1])/2 + n[1], (v[2]+mid[2])/2 + n[2]}
				if root.at(&p).shut {
					shut += s
				}
			}
		}
		return shut > all/2
	}
	// Where all of the inside fits in one block, nothing is far enough away for that to pay.
	in, roomy := emptyBox(), false
	for _, r := range first.rooms {
		if !r.shut {
			in.grow(&r.box.min)
			in.grow(&r.box.max)
		}
	}
	for a := range 3 {
		roomy = roomy || in.max[a]-in.min[a] > column
	}
	finished := func(r *room) *plane {
		if r.shut = root.at(&r.mid).shut; r.shut {
			return nil
		}
		// Large rooms are cut into blocks, so that being in one end does not mean seeing what the other end sees. Open
		// space gains less from it than places with walls around them do.
		lo, hi := &r.box.min, &r.box.max
		if roomy && max(hi[0]-lo[0], hi[1]-lo[1], hi[2]-lo[2]) > indoors+1 && marked(&r.mid) < 0 {
			size, axes := float64(outdoors), 2
			if walled(r) {
				size, axes = indoors, 3
			}
			for a := range axes {
				if hi[a]-lo[a] > size+1 {
					mid := (lo[a] + hi[a]) / 2
					p := &plane{d: round(mid/size) * size}
					p.n[a] = 1
					if p.d <= lo[a]+1 || p.d >= hi[a]-1 {
						p.d = round(mid)
					}
					return p
				}
			}
		}
		m.fill(r)
		return nil
	}
	held := func(g *grown) float64 {
		s := make([]float64, len(g.rooms))
		parallel(m.threads, len(s), func(_, i int) {
			if r := g.rooms[i]; !r.shut {
				s[i] = r.volume()
			}
		})
		n := 0.0
		for _, x := range s {
			n += x
		}
		return n
	}
	// The real tree is only cut along what can be seen from inside, and hints. So nothing outside the map costs anything.
	t := grow(m.threads, m.sheets(m.frame, func(w *work, x *wside) [][]vec { return m.seen(root, w, x) }), m.wide, m.planes, finished, true)
	// Both trees must hold the same open space. If they do not, a surface was missed, and then every side gets its cut.
	if a := held(first); math.Abs(a-held(t)) > 2e-4*a {
		t = grow(m.threads, m.all(m.frame), m.wide, m.planes, finished, true)
	}
	t.join(m.threads, false)
	m.tree = t
	for _, r := range t.rooms {
		if !r.shut {
			r.group = len(m.open)
			m.open = append(m.open, r)
		}
	}
	m.rep.clusters = len(m.open)
	if len(marks) > 0 {
		first, to := map[int]int{}, map[int]int{}
		for _, r := range m.open {
			c := r.box.center()
			if i := marked(&c); i >= 0 {
				if g, ok := first[i]; ok {
					r.group = g
				} else {
					first[i] = r.group
				}
			}
		}
		for _, r := range m.open {
			n, ok := to[r.group]
			if !ok {
				n = len(to)
				to[r.group] = n
			}
			r.group = n
		}
		m.rep.clusters = len(to)
	}
	m.parts()
	m.portals()
}

// seen gives the parts of a side that can be seen from inside.
func (m *modeler) seen(root *room, w *work, x *wside) [][]vec {
	var got [][]vec
	both, hidden, n := w.contents&cSolid == 0, false, &m.planes[x.plane].n
	var down func(*room, []vec, bool)
	down = func(c *room, poly []vec, on bool) {
		for c.kids != nil && c.open {
			if s := near(m.planes, x.plane, c); s != 0 {
				on = true
				front := s > 0
				if both && !c.kid(front).open {
					front = !front
				}
				c = c.kid(front)
				continue
			}
			f, b := halves(poly, c.plane, 0.01)
			if f != nil && b != nil {
				down(&c.kids[0], f, on)
				c, poly = &c.kids[1], b
			} else {
				c = c.kid(f != nil)
			}
		}
		if !c.open && (on || !ahead(root, poly, n).open) {
			hidden = true
		} else {
			got = append(got, poly)
		}
	}
	down(root, x.poly, false)
	switch {
	case !hidden || both && len(got) > 0:
		return [][]vec{x.poly}
	case both:
		return nil
	case len(got) < 2:
		return got
	}
	l := make([]part, len(got))
	for i, p := range got {
		l[i].poly = p
	}
	got = nil
	for _, p := range join(l, n) {
		got = append(got, p.poly)
	}
	return got
}

// doorOf is the areaportal a room lies in, or 0.
func (m *modeler) doorOf(r *room) int {
	for _, i := range r.in {
		if d := m.works[i].door; d != 0 {
			return d
		}
	}
	return 0
}

// parts finds the areas: what can be reached without going through a door between them.
func (m *modeler) parts() {
	doors := make([]int, len(m.tree.rooms))
	cracked := make([]bool, len(m.tree.rooms))
	parallel(m.threads, len(m.open), func(_, i int) {
		r := m.open[i]
		doors[r.n], cracked[r.n] = m.doorOf(r), r.crack()
	})
	for _, r := range m.open {
		if r.area != 0 || cracked[r.n] || doors[r.n] != 0 {
			continue
		}
		m.areas++
		r.area = m.areas
		for l := []*room{r}; len(l) > 0; {
			q := l[len(l)-1]
			l = l[:len(l)-1]
			for _, p := range q.gates {
				if v := p.beyond(q); v.group >= 0 && v.area == 0 && !cracked[v.n] && doors[v.n] == 0 && !tiny(p.poly) {
					v.area = m.areas
					l = append(l, v)
				}
			}
		}
	}
	for more := true; more; {
		more = false
		for _, r := range m.open {
			if !cracked[r.n] || r.area != 0 {
				continue
			}
			best := 0.0
			for _, p := range r.gates {
				v := p.beyond(r).area
				if s := area(p.poly); v != 0 && s > best {
					best, r.area = s, v
				}
			}
			more = more || r.area != 0
		}
	}
	type spot struct {
		poly  []vec
		plane int
	}
	touch := map[int]*ordered[int, []spot]{}
	for _, r := range m.open {
		d := doors[r.n]
		if d == 0 {
			continue
		}
		t := touch[d]
		if t == nil {
			t = &ordered[int, []spot]{}
			touch[d] = t
		}
		for _, p := range r.gates {
			v := p.beyond(r)
			if v.area == 0 || tiny(p.poly) || doors[v.n] != 0 {
				continue
			}
			l := t.of(v.area)
			*l = append(*l, spot{p.poly, m.builder.planes.find(p.plane.n, p.plane.d, nil)})
		}
	}
	for _, e := range m.ents {
		if !e.is("func_areaportal", "func_areaportalwindow") {
			continue
		}
		t := touch[e.uid]
		m.portal[e.uid] = len(m.portal) + 1
		give := 1
		if t == nil || len(t.list) != 2 {
			if m.rep.leak == nil {
				if t != nil && len(t.list) > 2 {
					m.warn("%s %s touches more than two areas, so it cannot close.", e.class, text(e.id))
				} else {
					m.warn("%s %s does not separate two areas, so it does nothing.", e.class, text(e.id))
				}
			}
			if t != nil && len(t.list) > 0 {
				give = t.list[0].k
			}
			for _, r := range m.open {
				if doors[r.n] == e.uid && r.area == 0 {
					r.area = give
				}
			}
			continue
		}
		a, b := &t.list[0], &t.list[1]
		if a.k > b.k {
			a, b = b, a
		}
		var by ordered[int, [][]vec]
		for _, p := range b.v {
			l := by.of(p.plane &^ 1)
			*l = append(*l, p.poly)
		}
		best, most := 0, -inf
		for i := range by.list {
			s := 0.0
			for _, p := range by.list[i].v {
				s += area(p)
			}
			if s > most {
				best, most = i, s
			}
		}
		var there []vec
		for _, p := range a.v {
			there = append(there, p.poly...)
		}
		q := by.list[best]
		f := m.builder.planes.list[q.k]
		d := door{key: m.portal[e.uid], areas: [2]int{a.k, b.k}, plane: q.k, verts: around(slices.Concat(q.v...), &f.n)}
		// The door's own rooms belong to the first area, so the opening is where they meet the second. Its plane looks
		// into the area it is listed under.
		if mid := middle(there); !(f.at(&mid) > 0) {
			d.plane ^= 1
		}
		m.doors = append(m.doors, d)
		for _, r := range m.open {
			if doors[r.n] == e.uid {
				r.area = a.k
			}
		}
	}
	// The small copy of the world around the map does not count to its size.
	skies := map[int]bool{}
	for _, e := range m.ents {
		if e.is("sky_camera") {
			p := e.vec("origin")
			skies[m.tree.root.at(&p).area] = true
		}
	}
	m.reach = emptyBox()
	size := func(all bool) (any bool) {
		for _, r := range m.open {
			if all || !skies[r.area] {
				var p, q vec
				for i := range p {
					p[i], q[i] = max(r.box.min[i], m.box.min[i]), min(r.box.max[i], m.box.max[i])
				}
				m.reach.grow(&p)
				m.reach.grow(&q)
				any = true
			}
		}
		return any
	}
	if !size(false) {
		size(true)
	}
}

// crack is a room too flat to get through, and with nothing but wall on one side. Without this a crack over a door would
// join both its sides.
func (r *room) crack() bool {
	for i := range r.walls {
		w := &r.walls[i]
		if !r.thinner(w.plane, 0.3) {
			continue
		}
		s := area(w.poly)
	gates:
		for _, p := range r.gates {
			for _, v := range p.poly {
				if !(math.Abs(w.plane.n.dot(v)-w.plane.d) < 0.02) {
					continue gates
				}
			}
			s -= area(p.poly)
		}
		if s > 0.05 {
			return true
		}
	}
	return false
}

func (m *modeler) findPools() {
	for _, w := range m.list {
		if w.contents&wet == 0 || w.contents&cDetail != 0 {
			continue
		}
		p := &pool{z: w.shape.box.max[2], low: w.shape.box.min[2], texinfo: w.sides[0].texinfo, works: []*work{w}}
		most := 0
		for i := range w.sides {
			if x := &w.sides[i]; x.flags&sNodraw == 0 && m.planes[x.plane].n[2] > 0.99 && len(x.poly) > most {
				most, p.texinfo, p.material = len(x.poly), x.texinfo, x.side.material
			}
		}
		l := lower(p.material)
		m.pools = slices.DeleteFunc(m.pools, func(q *pool) bool {
			if !(math.Abs(q.z-p.z) < 0.1 && lower(q.material) == l) {
				return false
			}
			p.low = min(p.low, q.low)
			p.works = append(slices.Clone(q.works), p.works...)
			p.texinfo, p.material = q.texinfo, q.material
			return true
		})
		m.pools = append(m.pools, p)
	}
	if len(m.pools) == 0 {
		return
	}
	of := map[int]int{}
	for i, p := range m.pools {
		for _, w := range p.works {
			of[w.index] = i
		}
	}
	for _, r := range m.open {
		for _, w := range r.in {
			if i, ok := of[w]; ok && (r.pool < 0 || i < r.pool) {
				r.pool = i
			}
		}
	}
}
