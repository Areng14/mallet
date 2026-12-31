package main

import (
	"math"
	"slices"
	"strings"
)

// portals writes the openings between clusters, which mvis works with.
func (m *modeler) portals() {
	lines := make([][]byte, len(m.open))
	counts := make([]int, len(m.open))
	parallel(m.threads, len(m.open), func(_, i int) {
		r := m.open[i]
		var b []byte
		for _, p := range r.gates {
			if p.front != r || p.back.group < 0 || p.back.group == r.group || tiny(p.poly) {
				continue
			}
			counts[i]++
			b = appendNum(b, float64(len(p.poly)))
			b = appendNum(append(b, ' '), float64(r.group))
			b = appendNum(append(b, ' '), float64(p.back.group))
			for k := len(p.poly) - 1; k >= 0; k-- {
				b = append(b, " ("...)
				for a, x := range p.poly[k] {
					if a > 0 {
						b = append(b, ' ')
					}
					b = appendNum4(b, x)
				}
				b = append(b, " )"...)
			}
			b = append(b, " \n"...)
		}
		lines[i] = b
	})
	m.rep.portals = 0
	for _, n := range counts {
		m.rep.portals += n
	}
	m.prt = appendNum(append(m.prt[:0], "PRT1\n"...), float64(m.rep.clusters))
	m.prt = append(appendNum(append(m.prt, '\n'), float64(m.rep.portals)), '\n')
	for _, l := range lines {
		m.prt = append(m.prt, l...)
	}
}

// appendNum4 writes a number with at most four places.
func appendNum4(b []byte, x float64) []byte {
	from := len(b)
	b = appendFixed(b, x, 4)
	if math.Abs(x) >= 1e9 || x != x {
		return appendNum(b[:from], plus0(number(string(b[from:]))))
	}
	n := len(b)
	for b[n-1] == '0' {
		n--
	}
	if b[n-1] == '.' {
		n--
	}
	if b = b[:n]; string(b[from:]) == "-0" {
		b = append(b[:from], '0')
	}
	return b
}

func firm(c int32, world bool) int {
	switch {
	case c&cSolid != 0:
		return 0
	case c&cWindow != 0:
		return 1
	case c&cGrate != 0:
		if world {
			return 2
		}
		return 1
	case c&wet != 0:
		return 3
	}
	return 4
}

// cutUp tells in how many pieces a brush is left when another one is cut out of it.
func (m *modeler) cutUp(w, by *work) int {
	var l [][]vec
	for i := range w.sides {
		if p := w.sides[i].poly; len(p) > 2 {
			l = append(l, p)
		}
	}
	k := 0
	for i := range by.sides {
		p := &m.planes[by.sides[i].plane].plane
		if slices.ContainsFunc(l, func(g []vec) bool {
			for i := range g {
				if p.at(&g[i]) > 0.1 {
					return true
				}
			}
			return false
		}) {
			k++
		}
		left := l[:0:0]
		for _, g := range l {
			if _, b := halves(g, p, 0.01); b != nil {
				left = append(left, b)
			}
		}
		l = left
	}
	return k
}

// before tells which of two alike brushes shows its side. vbsp cuts the one that falls into fewer pieces, and the later one
// if that is the same. It goes through the brushes of an entity backwards. Two that would both fall apart stay whole.
func (m *modeler) before(known map[[2]int]bool, v, w *work) bool {
	if a, b := firm(v.contents, m.world), firm(w.contents, m.world); a != b {
		return a < b
	}
	if v.index > w.index {
		return !m.before(known, w, v)
	}
	k := [2]int{v.index, w.index}
	r, ok := known[k]
	if !ok {
		a, b := m.cutUp(v, w), m.cutUp(w, v)
		r = a > 1 && b > 1 || (a > b)
		if a == b {
			r = a > 1 || m.world
		}
		known[k] = r
	}
	return r
}

// inGlass: where a grate and glass fill the same place, only the glass is there.
func inGlass(v, w int32) bool {
	return v&(cSolid|cWindow) == cWindow && w&(cSolid|cWindow|cGrate) == cGrate
}

// surfaces finds what there is to see. Each side goes down the tree: it belongs to the first node on its plane, and is cut
// only by those above.
func (m *modeler) surfaces() {
	var boxes []box
	m.beside = map[int][]besides{}
	for _, w := range m.list {
		if w.detail {
			m.details = append(m.details, w)
			boxes = append(boxes, w.shape.box)
		}
		for i := range w.sides {
			if x := &w.sides[i]; len(x.poly) > 2 {
				m.beside[x.plane] = append(m.beside[x.plane], besides{w, i, sheetOf(x.poly, 0, 0)})
			}
			if x := &w.sides[i]; w.door == 0 && w.contents != 0 && x.flags&(sNodraw|sSkip|sHint) == 0 && len(x.poly) > 2 {
				m.pieces = append(m.pieces, pieces{w: w, from: i})
			}
		}
	}
	m.detailAt = binsOf(boxes, 0.1)
	known := make([]map[[2]int]bool, m.threads)
	parallel(m.threads, len(m.pieces), func(t, i int) {
		if known[t] == nil {
			known[t] = map[[2]int]bool{}
		}
		m.pieces[i].find(m, known[t])
	})
}

func (q *pieces) find(m *modeler, known map[[2]int]bool) {
	w, x := q.w, &q.w.sides[q.from]
	n, here := &m.planes[x.plane].n, sheetOf(x.poly, 0, 0)
	bits := [][]vec{x.poly}
	// cutBy takes a flat piece out of all bits it covers.
	cutBy := func(l [][]vec, h []vec) (out [][]vec) {
		for _, b := range l {
			if shares(b, h, n) {
				out = append(out, without(b, h, n)...)
			} else {
				out = append(out, b)
			}
		}
		return out
	}
	// Where two brushes share a surface, what is solid wins over glass, and glass over grates and water. Structure wins over
	// detail. What is not drawn, such as a hint or a clip, hides nothing.
	l := m.beside[x.plane]
	for i := range l {
		v := l[i].w
		if v == w || !here.meets(&l[i].at) || v.door != 0 {
			continue
		}
		if v.contents&cSolid == 0 && (w.contents&cSolid != 0 || v.contents&seenThrough == 0 || v.sides[l[i].i].flags&sNodraw != 0) {
			continue
		}
		if v.detail == w.detail && m.before(known, v, w) || v.detail != w.detail && !v.detail {
			bits = cutBy(bits, v.sides[l[i].i].poly)
		}
	}
	for _, whole := range bits {
		left := [][]vec{whole}
		// Details do not shape the tree, so theirs are cut by hand where they are buried in another detail or stand against one.
		if w.detail {
			at := sheetOf(whole, 0, 0)
			for _, i := range m.detailAt.near(&box{vec{at.x - at.ex, at.y - at.ey, at.z - at.ez}, vec{at.x + at.ex, at.y + at.ey, at.z + at.ez}}) {
				v := m.details[i]
				if v == w || v.contents&cSolid == 0 && v.contents != w.contents && !inGlass(v.contents, w.contents) {
					continue
				}
				if j := slices.IndexFunc(v.sides, func(q wside) bool { return q.plane^1 == x.plane }); j >= 0 {
					if h := reversed(v.sides[j].poly); len(h) > 2 {
						left = cutBy(left, h)
					}
				} else if !slices.ContainsFunc(v.sides, func(q wside) bool { return q.plane == x.plane }) {
					shape := v.planes(m.planes)
					var out [][]vec
					for _, b := range left {
						out = append(out, beyond(b, shape)...)
					}
					left = out
				}
			}
		}
		q.show(m, whole, left, n)
	}
}

func (q *pieces) show(m *modeler, whole []vec, bits [][]vec, n *vec) {
	w, x := q.w, &q.w.sides[q.from]
	var seen []part
	hidden := len(bits) != 1 || !samePoly(bits[0], whole)
	blind := func(c *room) bool {
		if !c.open {
			return true
		}
		for _, b := range c.in {
			if v := m.works[b].contents; b == w.index || v == w.contents || inGlass(v, w.contents) {
				return true
			}
		}
		return false
	}
	var down func(*room, []vec, *room)
	down = func(c *room, poly []vec, node *room) {
		for c.kids != nil {
			if !c.open {
				hidden = true
				if node != nil {
					return
				}
				break
			}
			if s := near(m.planes, x.plane, c); s != 0 {
				if node == nil {
					node = c
				}
				c = c.kid(s > 0)
				continue
			}
			f, b := halves(poly, c.plane, 0.01)
			fa, ba := f != nil && area(f) > 0.05, b != nil && area(b) > 0.05
			if !fa && !ba {
				return
			}
			if fa && ba {
				down(&c.kids[0], f, node)
				c, poly = &c.kids[1], b
			} else {
				c = c.kid(fa)
			}
		}
		// The tree has no cut just here when a wall of the room is as good as in the same place.
		if node == nil && blind(c) {
			c = ahead(m.root, poly, n)
		}
		if blind(c) {
			hidden = true
		} else {
			seen = append(seen, part{poly, c, []*room{c}, []*room{node}})
		}
	}
	for _, b := range bits {
		down(m.root, b, nil)
	}
	if len(seen) == 0 {
		return
	}
	q.used = true
	// Surfaces are put back together over the cuts, but not over a door between areas or the edge of a pool.
	type place struct {
		area, pool int
		node       *room
	}
	t := &m.texinfo[x.texinfo]
	fixed := x.under >= 0 || t.flags&sSky != 0
	var by ordered[place, []part]
	for _, s := range seen {
		k := place{area: s.cell.area, pool: s.cell.pool}
		if fixed {
			k.node = s.nodes[0]
		}
		l := by.of(k)
		*l = append(*l, s)
	}
	all := func(l []part) []part {
		p := part{poly: whole}
		for _, s := range l {
			p.leaves, p.nodes = union(p.leaves, s.leaves), union(p.nodes, s.nodes)
		}
		return []part{p}
	}
	for _, e := range by.list {
		l := e.v
		var list []part
		if hidden || len(by.list) > 1 {
			list = join(l, n)
		} else {
			list = all(l)
		}
		// Parts nobody sees are only worth cutting out if that saves a light sample for each surface it adds.
		if len(by.list) < 2 && !fixed && hidden && len(list) > 1 && w.contents&cSolid != 0 {
			more, left := -len(luxels(whole, t)), 0.0
			for _, p := range list {
				more += len(luxels(p.poly, t))
				left += area(p.poly)
			}
			square := 1 / max(1e-9, float64(vec(t.light[:3]).len()*vec(t.light[4:7]).len()))
			if more > 0 && (t.dark() || area(whole)-left <= float64(float64(more)*square)) {
				list = all(l)
			}
		}
		for _, p := range list {
			var node *room
			if !w.detail && len(p.nodes) == 1 {
				node = p.nodes[0]
			}
			bits := luxels(p.poly, t)
			var spots []sheet
			if len(bits) > 1 && len(p.leaves) > 1 {
				spots = make([]sheet, len(l))
				for i := range l {
					spots[i] = sheetOf(l[i].poly, 0, 0)
				}
			}
			for _, piece := range bits {
				// Each piece is only in the rooms it reaches. A wide floor would fill the lists of all of them otherwise.
				var own []*room
				if spots != nil {
					at := sheetOf(piece, 0, 0)
					for i := range spots {
						if spots[i].meets(&at) && !slices.Contains(own, l[i].cell) {
							own = append(own, l[i].cell)
						}
					}
				}
				if len(own) == 0 {
					own = p.leaves
				}
				q.outs = append(q.outs, &out{plane: x.plane, poly: piece, work: w, from: q.from, leaves: own, node: node})
				if x.under >= 0 {
					q.outs = append(q.outs, &out{below: true, plane: x.plane ^ 1, poly: reversed(piece), work: w, from: q.from, leaves: m.dive(w, x, piece), node: node})
				}
			}
		}
	}
}

// dive finds the rooms on the other side of the surface of a liquid.
func (m *modeler) dive(w *work, x *wside, poly []vec) (wet []*room) {
	var down func(*room, []vec)
	down = func(k *room, p []vec) {
		for k.kids != nil {
			if s := near(m.planes, x.plane, k); s != 0 {
				k = k.kid(s < 0)
				continue
			}
			f, b := halves(p, k.plane, 0.01)
			fa, ba := f != nil && area(f) > 0.05, b != nil && area(b) > 0.05
			switch {
			case fa && ba:
				down(&k.kids[0], f)
				k, p = &k.kids[1], b
			case fa || ba:
				k = k.kid(fa)
			default:
				return
			}
		}
		if slices.ContainsFunc(k.in, func(b int) bool { return m.works[b].contents == w.contents }) && !slices.Contains(wet, k) {
			wet = append(wet, k)
		}
	}
	down(m.root, poly)
	return wet
}

// fuse: neighbours on different brushes that look the same become one surface, as long as it still fits one piece of light.
func (m *modeler) fuse() {
	type kind struct {
		plane, texinfo int
		smoothing      float64
		detail         bool
		area, pool     int
	}
	var by ordered[kind, []*out]
	for _, q := range m.outs {
		x := &q.work.sides[q.from]
		if q.below || x.under >= 0 || q.work.contents&cSolid == 0 || m.texinfo[x.texinfo].flags&sSky != 0 || m.picked[x.side.id] {
			continue
		}
		k := kind{q.plane, x.texinfo, x.side.smoothing, q.work.detail, -1, -1}
		if len(q.leaves) > 0 {
			k.area, k.pool = q.leaves[0].area, q.leaves[0].pool
		}
		l := by.of(k)
		*l = append(*l, q)
	}
	groups := slices.DeleteFunc(by.list, func(e entry[kind, []*out]) bool { return len(e.v) < 2 })
	parallel(m.threads, len(groups), func(_, i int) {
		l := groups[i].v
		fuseAll(l, &m.planes[l[0].plane].n, &m.texinfo[groups[i].k.texinfo])
	})
	m.outs = slices.DeleteFunc(m.outs, func(q *out) bool { return q.poly == nil })
}

// fuseAll leaves those that went into another one without corners.
func fuseAll(l []*out, n *vec, t *texinfo) {
	type spot [3]float64
	key := func(v *vec) spot { return spot(v.each(round)) }
	at := map[spot][]*out{}
	put := func(q *out) {
		for i := range q.poly {
			if k := key(&q.poly[i]); !slices.Contains(at[k], q) {
				at[k] = append(at[k], q)
			}
		}
	}
	for _, q := range l {
		put(q)
	}
	one := func(q *out) bool {
		for i := range q.poly {
			for _, o := range at[key(&q.poly[i])] {
				if o == q || o.poly == nil {
					continue
				}
				p := merged(q.poly, o.poly, n)
				if p == nil || len(luxels(p, t)) > 1 {
					continue
				}
				mine := append([]int{q.work.index}, q.more...)
				for _, b := range append([]int{o.work.index}, o.more...) {
					if !slices.Contains(mine, b) {
						q.more = append(slices.Clip(q.more), b)
					}
				}
				q.leaves = union(q.leaves, o.leaves)
				if q.node != o.node {
					q.node = nil
				}
				q.poly, o.poly = p, nil
				put(q)
				return true
			}
		}
		return false
	}
	for _, q := range l {
		for q.poly != nil && one(q) {
		}
	}
}

// loops gives each surface its corners. Those of neighbours that lie along an edge become corners of it too, so that no
// cracks show.
func (m *modeler) loops() [][]int32 {
	loops := make([][]int32, len(m.outs))
	for i, f := range m.outs {
		l := make([]int32, len(f.poly))
		for k := range f.poly {
			l[k] = m.vert(&f.poly[k])
		}
		l = tidy(l)
		n := slices.Clone(l)
		slices.Sort(n)
		if len(slices.Compact(n)) > 2 && area(m.points(l)) > 0.05 {
			loops[i] = l
		}
	}
	const wide = 128
	type spot [3]int32
	cell := func(v *vec, by float64) (o spot) {
		for i := range o {
			o[i] = int32(math.Floor((v[i] + by) / wide))
		}
		return o
	}
	seen, grid := make([]bool, len(m.verts)), map[spot][]int32{}
	for _, l := range loops {
		for _, v := range l {
			if !seen[v] {
				seen[v] = true
				k := cell(&m.verts[v], 0)
				grid[k] = append(grid[k], v)
			}
		}
	}
	parallel(m.threads, len(loops), func(_, i int) {
		l := loops[i]
		if l == nil {
			return
		}
		type stop struct {
			t float64
			v int32
		}
		full := make([]int32, 0, len(l)+4)
		var on []stop
		for i, a := range l {
			b := l[(i+1)%len(l)]
			p, q := &m.verts[a], &m.verts[b]
			e := q.sub(*p)
			long := e.len()
			dir := e.mul(1 / long)
			at := emptyBox()
			at.grow(p)
			at.grow(q)
			lo, hi := cell(&at.min, -0.1), cell(&at.max, 0.1)
			full, on = append(full, a), on[:0]
			for x := lo[0]; x <= hi[0]; x++ {
				for y := lo[1]; y <= hi[1]; y++ {
					for z := lo[2]; z <= hi[2]; z++ {
						for _, v := range grid[spot{x, y, z}] {
							if v == a || v == b {
								continue
							}
							w := m.verts[v].sub(*p)
							t := w.dot(dir)
							if t <= 0.05 || t >= long-0.05 {
								continue
							}
							if u := w.sub(dir.mul(t)); u.dot(u) < 0.0025 {
								on = append(on, stop{t, v})
							}
						}
					}
				}
			}
			slices.SortStableFunc(on, func(a, b stop) int { return int(sign(a.t - b.t)) })
			for _, s := range on {
				if !slices.Contains(full, s.v) && !slices.Contains(l, s.v) {
					full = append(full, s.v)
				}
			}
		}
		var s vec
		o := &m.verts[full[0]]
		for i := 1; i+1 < len(full); i++ {
			s = s.add(m.verts[full[i]].sub(*o).cross(m.verts[full[i+1]].sub(*o)))
		}
		// A sliver whose corners all fell together shows nothing.
		if loops[i] = full; !(s.dot(m.planes[m.outs[i].plane].n) > 0.05) {
			loops[i] = nil
		}
	})
	return loops
}

// drawable cuts a surface with more corners than the game takes on one, so the end of a finely rounded pillar is drawn in
// parts.
func (m *modeler) drawable(l []int32) [][]int32 {
	const most = 32
	big := func(q []int32) bool { return area(m.points(q)) > 0.05 }
	if len(l) > most {
		for i := range l {
			r := append(slices.Clone(l[i:]), l[:i]...)
			a, b := r[:most], append(slices.Clone(r[most-1:]), r[0])
			if big(a) && big(b) {
				return append([][]int32{a}, m.drawable(b)...)
			}
		}
	}
	return [][]int32{l}
}

// sink finds the brushes that reach into each room.
func (m *modeler) sink() {
	var down func(*room, *work)
	down = func(c *room, w *work) {
		for c.kids != nil {
			lo, hi := inf, -inf
			for i := range w.shape.verts {
				q := c.plane.at(&w.shape.verts[i])
				lo, hi = min(lo, q), max(hi, q)
			}
			f, b := hi > 0.02, lo < -0.02
			if f && b {
				down(&c.kids[0], w)
			}
			switch {
			case b:
				c = &c.kids[1]
			case f:
				c = &c.kids[0]
			default:
				return
			}
		}
		c.deep = append(c.deep, w.index)
	}
	for _, w := range m.list {
		if w.door == 0 {
			down(m.root, w)
		}
	}
	parallel(m.threads, len(m.tree.rooms), func(_, i int) {
		c := m.tree.rooms[i]
		c.deep = slices.DeleteFunc(c.deep, func(b int) bool {
			for k := range m.works[b].sides {
				if !c.reaches(&m.planes[m.works[b].sides[k].plane].plane) {
					return true
				}
			}
			return false
		})
	})
}

// reaches is true when part of a room lies behind a plane.
func (r *room) reaches(p *plane) bool {
	for i := range r.walls {
		w := r.walls[i].poly
		for k := range w {
			if p.at(&w[k]) < -0.02 {
				return true
			}
		}
	}
	return false
}

// commit gives everything of the model its number in the file.
func (m *modeler) commit(b *builder) {
	for i := range m.pieces {
		q := &m.pieces[i]
		for _, o := range q.outs {
			o.orig = len(b.orig)
		}
		m.outs = append(m.outs, q.outs...)
		if q.used {
			x := &q.w.sides[q.from]
			l := make([]int32, len(x.poly))
			for k := range x.poly {
				l[k] = b.vert(&x.poly[k])
			}
			s := b.look(m.planes, l, &out{plane: x.plane, work: q.w, from: q.from}, false, false)
			b.emit(&s, -1, false)
		}
	}
	m.fuse()
	loops := m.loops()
	ready := make([][]shown, len(m.outs))
	parallel(m.threads, len(m.outs), func(_, i int) {
		if loops[i] != nil {
			for _, l := range m.drawable(loops[i]) {
				ready[i] = append(ready[i], b.look(m.planes, l, m.outs[i], m.outs[i].node != nil, true))
			}
		}
	})
	firstFace := len(b.faces)
	draw := func(i int) {
		f := m.outs[i]
		for k := range ready[i] {
			id := int32(len(b.faces))
			b.emit(&ready[i][k], f.orig, true)
			b.owners = append(b.owners, append([]int{f.work.index}, f.more...))
			b.ids = append(b.ids, f.work.sides[f.from].side.id)
			for _, l := range f.leaves {
				l.drawn = append(l.drawn, id)
			}
		}
	}
	for i, q := range m.outs {
		if q.node != nil {
			q.node.outs = append(q.node.outs, i)
		}
	}
	type spot struct {
		r *room
		i int
	}
	var order []spot
	var held func(*room, []int) []int
	held = func(c *room, to []int) []int {
		if c.kids != nil {
			return held(&c.kids[1], held(&c.kids[0], to))
		}
		return append(to, c.deep...)
	}
	var write func(*room, vec, vec) int32
	write = func(c *room, lo, hi vec) int32 {
		// A place with nothing open in it needs no nodes.
		if c.kids == nil || !c.open {
			list := held(c, nil)
			slices.Sort(list)
			list = slices.Compact(list)
			l := leaf{contents: cSolid, cluster: -1, area: 512, mins: c.box.min.each(math.Floor), maxs: c.box.max.each(math.Ceil), firstBrush: int32(len(b.leafBrushes)), numBrushes: int32(len(list)), water: -1}
			if c.open {
				l.contents = 0
				for _, i := range c.in {
					l.contents |= m.works[i].contents
				}
				if l.contents&cSolid == 0 {
					l.cluster, l.area, l.water = int32(c.group), int32(512|c.area), int32(c.pool)
				}
			}
			order = append(order, spot{c, len(b.leafs)})
			b.leafs = append(b.leafs, l)
			for _, i := range list {
				b.leafBrushes = append(b.leafBrushes, int32(i))
			}
			return -int32(len(b.leafs))
		}
		i, plane := len(b.nodes), b.planes.find(c.plane.n, c.plane.d, nil)
		b.nodes = append(b.nodes, node{plane: int32(plane &^ 1), mins: lo.each(math.Floor), maxs: hi.each(math.Ceil), firstFace: int32(len(b.faces))})
		for _, k := range c.outs {
			draw(k)
		}
		b.nodes[i].numFaces = int32(len(b.faces)) - b.nodes[i].firstFace
		fl, fh, bl, bh := lo, hi, lo, hi
		for a, x := range c.plane.n {
			if x == 1 {
				fl[a], bh[a] = max(lo[a], c.plane.d), min(hi[a], c.plane.d)
			} else if x == -1 {
				fh[a], bl[a] = min(hi[a], -c.plane.d), max(lo[a], -c.plane.d)
			}
		}
		front := write(&c.kids[0], fl, fh)
		back := write(&c.kids[1], bl, bh)
		if plane&1 != 0 {
			front, back = back, front
		}
		b.nodes[i].kids = [2]int32{front, back}
		return int32(i)
	}
	head := write(m.root, m.wide.min, m.wide.max)
	// Every model starts at a node. The game's tools, HammerAddons among them, do not expect a leaf there.
	if head < 0 {
		l := b.leafs[-head-1]
		l.contents, l.cluster, l.area, l.firstBrush, l.numBrushes, l.water = 0, -1, 512, int32(len(b.leafBrushes)), 0, -1
		b.leafs = append(b.leafs, l)
		n := node{plane: int32(b.planes.find(vec{1, 0, 0}, m.wide.max[0], nil) &^ 1), kids: [2]int32{-int32(len(b.leafs)), head}, mins: m.wide.min, maxs: m.wide.max, firstFace: int32(len(b.faces))}
		head = int32(len(b.nodes))
		b.nodes = append(b.nodes, n)
	}
	for i, q := range m.outs {
		if q.node == nil {
			draw(i)
		}
	}
	if m.world {
		b.hang(m.planes)
	}
	for _, s := range order {
		l := &b.leafs[s.i]
		l.firstFace, l.numFaces = int32(len(b.leafFaces)), int32(len(s.r.drawn))
		b.leafFaces = append(b.leafFaces, s.r.drawn...)
	}
	b.outModel = append(b.outModel, outModel{m.box, head, int32(firstFace), int32(len(b.faces) - firstFace)})
}

// hang adds the displacements. They hang in no node and no leaf: the game finds their places by itself.
func (b *builder) hang(planes []facing) {
	for i := range b.discs {
		d := &b.discs[i]
		x, p := &d.work.sides[0], &d.part
		l := make([]int32, len(x.poly))
		for k := range x.poly {
			l[k] = b.vert(&x.poly[k])
		}
		o := &out{plane: x.plane, work: d.work}
		s := b.look(planes, l, o, false, false)
		s.face.disp, s.face.smoothing = int32(i), 0
		b.emit(&s, -1, false)
		p.poly, p.face = reversed(b.points(l)), len(b.faces)
		s = b.look(planes, l, o, false, true)
		s.face.disp, s.face.smoothing = int32(i), 0
		u, v := dispSize(p.disp, p.poly, p.step)
		s.face.size = [2]float64{float64(u), float64(v)}
		b.emit(&s, len(b.orig)-1, true)
		f := &b.faces[p.face]
		f.prims, f.firstPrim = 0, 0
		b.owners = append(b.owners, []int{0xffff})
		b.ids = append(b.ids, x.side.id)
	}
}

// entityText writes one entity as the game reads it.
func entityText(b *strings.Builder, keys []pair, outs []output) {
	b.WriteString("{\n")
	for _, k := range keys {
		b.WriteString(`"` + k.k + `" "` + k.v + "\"\n")
	}
	for _, x := range outs {
		b.WriteString(`"` + x.name + `" "` + x.target + "\x1b" + x.input + "\x1b" + x.param + "\x1b" + x.delay + "\x1b" + x.times + "\"\n")
	}
	b.WriteString("}\n")
}
