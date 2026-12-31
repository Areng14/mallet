package main

import (
	"encoding/binary"
	"math"
	"slices"
	"sync"
)

// Writes the collision shapes the game's physics uses, in its own compact format: convex pieces made of triangles, under a
// tree of boxes.

var le = binary.LittleEndian

func putF(b []byte, x float64) { le.PutUint32(b, math.Float32bits(float32(x))) }
func putI(b []byte, x int)     { le.PutUint32(b, uint32(int32(x))) }

type tri struct {
	v        [3]int32
	material uint32
}

// piece is convex. Its triangles are counter-clockwise from outside.
type piece struct {
	verts []vec
	tris  []tri
	owner int
}

// pieceOf is the shape some planes enclose, each moved in by by. Nothing when nothing is left.
func pieceOf(planes []plane, mats []uint32, owner int, by float64) *piece {
	l := slices.Clone(planes)
	for i := range l {
		l[i].d -= by
	}
	p := &piece{owner: owner}
	type edge struct{ a, b int32 }
	var edges []edge
	var one, two [64]vec
	var room [64]int32
	faces := 0
	for i := range l {
		f := &l[i]
		q := f.quad()
		poly, spare := append(one[:0], q[:]...), two[:0]
		for j := 0; j < len(l) && len(poly) > 2; j++ {
			if j == i {
				continue
			}
			o := &l[j]
			if o.n.dot(f.n) > 0.999999 && math.Abs(o.d-f.d) < 0.01 {
				if j < i {
					poly = poly[:0]
				}
				continue
			}
			poly, spare = clipTo(spare[:0], poly, o, 1e-5), poly
		}
		idx := room[:0]
		for k := range poly {
			n := nearest(p.verts, &poly[k])
			if n < 0 {
				n = len(p.verts)
				p.verts = append(p.verts, poly[k])
			}
			if len(idx) == 0 || idx[len(idx)-1] != int32(n) {
				idx = append(idx, int32(n))
			}
		}
		for len(idx) > 1 && idx[0] == idx[len(idx)-1] {
			idx = idx[:len(idx)-1]
		}
		if len(idx) < 3 {
			continue
		}
		faces++
		for k, a := range idx {
			edges = append(edges, edge{a, idx[(k+1)%len(idx)]})
			if k > 1 {
				p.tris = append(p.tris, tri{[3]int32{idx[0], idx[k-1], a}, mats[i]})
			}
		}
	}
	// Every edge must be shared by exactly two faces, or the game walks off the shape.
	for _, e := range edges {
		n, back := 0, 0
		for _, o := range edges {
			if o == e {
				n++
			}
			if o.a == e.b && o.b == e.a {
				back++
			}
		}
		if n != 1 || back != 1 {
			return nil
		}
	}
	if faces < 4 || len(p.verts) < 4 {
		return nil
	}
	return p
}

type measured struct {
	volume, area float64
	center       vec
}

func measure(list []*piece) (m measured) {
	var c vec
	for _, p := range list {
		o := p.verts[0]
		for _, t := range p.tris {
			a, b, d := p.verts[t.v[0]], p.verts[t.v[1]], p.verts[t.v[2]]
			x := b.sub(a).cross(d.sub(a))
			q := a.sub(o).dot(x) / 6
			m.area += x.len() / 2
			m.volume += q
			for k := range c {
				c[k] += float64(q*(a[k]+b[k]+d[k]+o[k])) / 4
			}
		}
	}
	if m.volume > 0 {
		m.center = c.each(func(x float64) float64 { return x / m.volume })
	}
	return m
}

const metre = 0.0254

// solidOf gives the bytes of one solid.
func solidOf(threads int, from []*piece) []byte {
	// Metres, with up along minus y.
	var list []*piece
	for _, p := range from {
		if len(p.tris) >= 4096 {
			continue
		}
		q := &piece{make([]vec, len(p.verts)), p.tris, p.owner}
		for i, v := range p.verts {
			q.verts[i] = vec{v[0] * metre, 0 - float64(v[2]*metre), v[1] * metre}
		}
		list = append(list, q)
	}
	if len(list) == 0 {
		panic("a solid without pieces")
	}
	at, end := make([]int, len(list)), 48
	for i, p := range list {
		at[i] = end
		end += 16 + len(p.tris)*16 + len(p.verts)*16
	}
	root := end
	total := root + (len(list)*2-1)*28
	const S = 28
	v := make([]byte, S+total)
	le.PutUint32(v, 0x59485056)
	le.PutUint16(v[4:], 256)
	putI(v[8:], total)
	for o := 12; o < 24; o += 4 {
		putF(v[o:], 1)
	}
	m := measure(list)
	far := 0.0
	var second vec
	for _, p := range list {
		w := make([]vec, len(p.verts))
		for i, q := range p.verts {
			w[i] = q.sub(m.center)
			far = max(far, w[i].dot(w[i]))
		}
		for _, t := range p.tris {
			a, b, c := w[t.v[0]], w[t.v[1]], w[t.v[2]]
			q := a.dot(b.cross(c)) / 6
			for k := range second {
				second[k] += float64(q*(float64(a[k]*a[k])+float64(b[k]*b[k])+float64(c[k]*c[k])+float64(a[k]*b[k])+float64(b[k]*c[k])+float64(a[k]*c[k]))) / 10
			}
		}
	}
	// Mean square distance from the middle along each axis.
	second = second.each(func(x float64) float64 {
		if m.volume > 0 {
			return x / m.volume
		}
		return 0
	})
	turn := vec{hypot(second[1], second[2]), hypot(second[0], second[2]), hypot(second[0], second[1])}
	for k := range 3 {
		putF(v[S+k*4:], m.center[k])
		putF(v[S+12+k*4:], turn[k])
	}
	// Radius, then how far the surface strays from that ball, in 250ths, below the size.
	putF(v[S+24:], math.Sqrt(far))
	le.PutUint32(v[S+28:], uint32(total)<<8|250)
	putI(v[S+32:], root)
	le.PutUint32(v[S+44:], 0x53505649)
	boxes := make([]box, len(list))
	parallel(threads, len(list), func(_, i int) {
		list[i].write(v[S+at[i]:])
		boxes[i] = emptyBox()
		for k := range list[i].verts {
			boxes[i].join(&box{list[i].verts[k], list[i].verts[k]})
		}
	})
	next := root
	var put func([]int)
	put = func(ids []int) {
		o := S + next
		next += 28
		b := emptyBox()
		for _, i := range ids {
			b.join(&boxes[i])
		}
		var half vec
		for a := range half {
			half[a] = (b.max[a] - b.min[a]) / 2
		}
		r := half.len()
		for a, h := range half {
			putF(v[o+8+a*4:], b.min[a]+h)
			v[o+24+a] = byte(int32of(min(255, math.Ceil(float64(h/r*250)-1e-4))))
		}
		putF(v[o+20:], r)
		if len(ids) == 1 {
			putI(v[o+4:], S+at[ids[0]]-o)
			return
		}
		mid := func(i, k int) float64 { return boxes[i].min[k] + boxes[i].max[k] }
		a, wide := 0, -1.0
		for k := range 3 {
			l, h := inf, -inf
			for _, i := range ids {
				l, h = min(l, mid(i, k)), max(h, mid(i, k))
			}
			if h-l > wide {
				wide, a = h-l, k
			}
		}
		timsort(ids, func(i, j int) float64 {
			if d := mid(i, a) - mid(j, a); d != 0 {
				return d
			}
			return float64(i - j)
		})
		n := len(ids) / 2
		put(ids[:n:n])
		putI(v[o:], S+next-o)
		put(ids[n:])
	}
	ids := make([]int, len(list))
	for i := range ids {
		ids[i] = i
	}
	put(ids)
	return v
}

func (b *box) join(o *box) {
	for i := range b.min {
		b.min[i], b.max[i] = min(b.min[i], o.min[i]), max(b.max[i], o.max[i])
	}
}

func (p *piece) write(v []byte) {
	n := len(p.tris)
	putI(v, 16+n*16)
	putI(v[4:], p.owner)
	le.PutUint32(v[8:], uint32(1+n+len(p.verts))<<8|4)
	le.PutUint16(v[12:], uint16(n))
	edge := make(map[[2]int32]int, n*3)
	flat := make([]plane, n)
	for k, t := range p.tris {
		for e, a := range t.v {
			edge[[2]int32{a, t.v[(e+1)%3]}] = k*4 + 1 + e
		}
		a := p.verts[t.v[0]]
		m := p.verts[t.v[1]].sub(a).cross(p.verts[t.v[2]].sub(a)).norm()
		flat[k] = plane{m, m.dot(a)}
	}
	for k, t := range p.tris {
		q := v[16+k*16:]
		var c vec
		for a := range c {
			c[a] = (p.verts[t.v[0]][a] + p.verts[t.v[1]][a] + p.verts[t.v[2]][a]) / 3
		}
		out := behind(flat, k, &c)
		le.PutUint32(q, uint32(k)|uint32(out)<<12|t.material<<24)
		for e, a := range t.v {
			back, ok := edge[[2]int32{t.v[(e+1)%3], a}]
			if !ok {
				panic("a piece that is not closed")
			}
			le.PutUint32(q[4+e*4:], uint32(a)|uint32((back-(k*4+1+e))&0x7fff)<<16)
		}
	}
	for k := range p.verts {
		for a, x := range p.verts[k] {
			putF(v[16+n*16+k*16+a*4:], x)
		}
	}
}

// behind is the side a needle pushed straight in at c from side k comes out of.
func behind(flat []plane, k int, c *vec) int {
	out, near := 0, inf
	if k == 0 {
		out = 1
	}
	n := &flat[k].n
	for j := range flat {
		f := &flat[j]
		s := -f.n.dot(*n)
		if j == k || s < 1e-4 {
			continue
		}
		if w := (f.d - f.n.dot(*c)) / s; w < near-1e-6 {
			near, out = w, j
		}
	}
	return out
}

type solids struct {
	model int
	parts [][]byte
	text  string
}

// collision is the whole collision part of a map: solids and their text for each model.
func (b *builder) collision() []byte {
	var all []solids
	names := map[string]uint32{}
	var props []string
	prop := func(n string) uint32 {
		n = lower(n)
		i, ok := names[n]
		if !ok {
			props = append(props, n)
			i = uint32(len(props))
			names[n] = i
		}
		return min(127, i)
	}
	pieces := func(l []*work, by float64, table bool) []*piece {
		mats := make([][]uint32, len(l))
		for i, w := range l {
			mats[i] = make([]uint32, len(w.sides))
			if table {
				for k := range w.sides {
					mats[i][k] = prop(b.known(w.sides[k].side.material).surfaceprop)
				}
			}
		}
		out := make([]*piece, len(l))
		parallel(b.threads, len(l), func(_, i int) {
			p := l[i].planes(b.planes.list)
			out[i] = pieceOf(p, mats[i], l[i].index, by)
			if out[i] == nil && by != 0 {
				out[i] = pieceOf(p, mats[i], l[i].index, 0)
			}
		})
		return slices.DeleteFunc(out, func(p *piece) bool { return p == nil })
	}
	var world solids
	var todo [][]*piece
	var head []byte
	for _, k := range [][2]int32{{cSolid | cWindow, 33570819}, {cGrate, cGrate}, {cPlayerclip, cPlayerclip}, {cMonsterclip, cMonsterclip}} {
		// What stops everything, then what only stops some things. The numbers are the game's own masks.
		var l []*work
		for _, w := range b.of[0] {
			if w.contents&k[0] != 0 {
				l = append(l, w)
			}
		}
		p := pieces(l, 0, true)
		if len(p) == 0 {
			continue
		}
		head = append(head, "staticsolid {\n\"index\" \""+text(float64(len(todo)))+"\"\n\"contents\" \""+text(float64(k[1]))+"\"\n}\n"...)
		todo = append(todo, p)
	}
	for _, q := range b.pools {
		p := pieces(q.works, 0, false)
		if len(p) == 0 {
			continue
		}
		head = append(head, "fluid {\n\"index\" \""+text(float64(len(todo)))+"\"\n\"surfaceprop\" \"water\"\n\"damping\" \"0.010000\"\n\"contents\" \""+text(float64(q.works[0].contents))+"\"\n\"surfaceplane\" \"0.000000 0.000000 1.000000 "+fixed(q.z, 6)+" \"\n\"currentvelocity\" \"0.000000 0.000000 0.000000 \"\n}\n"...)
		todo = append(todo, p)
	}
	if len(todo) > 0 {
		world.parts = make([][]byte, len(todo))
		var wg sync.WaitGroup
		for i, p := range todo {
			wg.Go(func() { world.parts[i] = solidOf(b.threads, p) })
		}
		wg.Wait()
		t := string(head) + "virtualterrain {}\nmaterialtable {\n"
		for i, n := range props {
			t += `"` + n + `" "` + text(float64(i+1)) + "\"\n"
		}
		world.text = t + "}\n"
		all = append(all, world)
	}
	moving := make([]*solids, len(b.moving))
	parallel(b.threads, len(b.moving), func(_, i int) { moving[i] = b.mover(b.moving[i], i+1) })
	for _, s := range moving {
		if s != nil {
			all = append(all, *s)
		}
	}
	var out []byte
	put := func(l ...int) {
		for _, x := range l {
			out = le.AppendUint32(out, uint32(int32(x)))
		}
	}
	for _, m := range all {
		n := 0
		for _, s := range m.parts {
			n += 4 + len(s)
		}
		put(m.model, n, len(m.text)+1, len(m.parts))
		for _, s := range m.parts {
			put(len(s))
			out = append(out, s...)
		}
		out = append(append(out, m.text...), 0)
	}
	put(-1, -1, 0, 0)
	return out
}

// mover is the collision of a brush entity.
func (b *builder) mover(uid, model int) *solids {
	var mine []*work
	var l []*piece
	for _, w := range b.of[uid] {
		if w.contents&^cDetail == 0 {
			continue
		}
		mine = append(mine, w)
		// Things that move are half a unit smaller, so that they do not scrape along the walls beside them.
		p, m := w.planes(b.planes.list), make([]uint32, len(w.sides))
		s := pieceOf(p, m, w.index, 0.5)
		if s == nil {
			s = pieceOf(p, m, w.index, 0)
		}
		if s != nil {
			l = append(l, s)
		}
	}
	if len(l) == 0 {
		return nil
	}
	m := measure(l)
	var big ordered[string, float64]
	for _, w := range mine {
		for i := range w.sides {
			if x := &w.sides[i]; len(x.poly) > 2 {
				*big.of(x.side.material) += area(x.poly)
			}
		}
	}
	most := 0
	for i := range big.list {
		if big.list[i].v > big.list[most].v {
			most = i
		}
	}
	n := big.list[most].k
	mat := b.flats[n]
	if mat == nil {
		mat = b.mats[n]
	}
	if mat == nil {
		mat = b.lost[n]
	}
	mass := m.volume
	if or0(mat.thickness) != 0 {
		mass = min(mass, float64(m.area*mat.thickness))
	}
	density := mat.density
	if density != density {
		density = 2000
	}
	const cubic = 0.000016387064
	mass = max(1, float64(float64(mass*cubic)*density))
	return &solids{model, [][]byte{solidOf(1, l)}, "solid {\n\"index\" \"0\"\n\"mass\" \"" + fixed(mass, 6) + "\"\n\"surfaceprop\" \"" + mat.surfaceprop + "\"\n\"volume\" \"" + fixed(m.volume, 6) + "\"\n}\n"}
}
