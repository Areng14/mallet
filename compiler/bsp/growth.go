package main

import (
	"fmt"
	"math"
	"slices"
	"strings"
)

// Detail props: small models and sprites strewn over a surface, by a list that comes with the game.

type sprite struct {
	box                                [8]float64
	kind, spread, sway, angle, corners float64
}

// sprout is something that grows: a model, or a picture and its shape.
type sprout struct {
	model      string
	sprite     *sprite
	amount     float64 // its share, counted up
	upright    bool
	rare, none float64 // cosines of the slopes from where it gets rarer, and where it stops
	orient     float64
}

type growthGroup struct {
	alpha   float64
	sprouts []sprout
}

type growthKind struct {
	density float64
	groups  []growthGroup
}

type growthList struct {
	ordered[string, *growthKind]
}

// numOr reads what a text starts with, or gives d.
func numOr(s string, d float64) float64 {
	if x := startNumber(s); finite(x) {
		return x
	}
	return d
}

// commaNums reads numbers with spaces or commas between them.
func commaNums(s string) []float64 {
	var out []float64
	for _, w := range words(strings.ReplaceAll(s, ",", " ")) {
		out = append(out, number(w))
	}
	return out
}

func clamp(x, lo, hi float64) float64 { return min(hi, max(lo, x)) }

func valueOr(l []kv, k string) string { v, _ := valueOf(l, k); return v }

// readGrowth reads a detail.vbsp.
func readGrowth(s string) (*growthList, error) {
	out := &growthList{}
	root, _ := parseKV(s)
	i := slices.IndexFunc(root, func(k kv) bool { return k.block })
	if i < 0 {
		return out, nil
	}
	for _, t := range root[i].kids {
		if !t.block || out.has(lower(t.key)) {
			continue
		}
		g := &growthKind{}
		// Here even a block with this name counts, and holds nothing.
		if i := slices.IndexFunc(t.kids, func(k kv) bool { return same(k.key, "density") }); i >= 0 {
			g.density = numOr(t.kids[i].value, 0)
		}
		*out.of(lower(t.key)) = g
		for _, p := range t.kids {
			if !p.block {
				continue
			}
			q := growthGroup{alpha: numOr(valueOr(p.kids, "alpha"), 1)}
			total := 0.0
			for _, k := range p.kids {
				if !k.block {
					continue
				}
				v := func(n string) string { return valueOr(k.kids, n) }
				slope := func(n string) float64 { return cos(numOr(v(n), 180) * math.Pi / 180) }
				model, isModel := valueOf(k.kids, "model")
				pic, isPic := valueOf(k.kids, "sprite")
				if !isModel && !isPic {
					continue
				}
				s := sprout{model: model, none: slope("maxangle")}
				if !isModel {
					n := commaNums(pic)
					if len(n) < 5 || !(n[4] > 0) {
						return nil, fmt.Errorf("The detail type %s has a sprite without a place in its picture.", t.key)
					}
					x, y, w, h, all := n[0], n[1], n[2], n[3], n[4]
					b := [8]float64{-10, 20, 10, 0, (x + 0.5) / all, (y + 0.5) / all, (x + w - 0.5) / all, (y + h - 0.5) / all}
					if z := commaNums(v("spritesize")); len(z) > 3 {
						b[0], b[1], b[2], b[3] = float64(-z[0]*z[2]), z[3]-float64(z[1]*z[3]), z[2]-float64(z[0]*z[2]), float64(-z[1]*z[3])
					}
					s.sprite = &sprite{box: b, kind: 1, spread: numOr(v("spriterandomscale"), 0), sway: math.Trunc(255 * clamp(numOr(v("sway"), 0), 0, 1)), angle: math.Trunc(numOr(v("shape_angle"), 0)), corners: math.Trunc(255 * clamp(numOr(v("shape_size"), 0), 0, 1))}
					switch lower(v("sprite_shape")) {
					case "cross":
						s.sprite.kind = 2
					case "tri":
						s.sprite.kind = 3
					}
				}
				total += numOr(v("amount"), 1)
				s.amount, s.upright, s.rare, s.orient = total, numOr(v("upright"), 0) != 0, max(slope("minangle"), s.none), numOr(v("detailorientation"), 0)
				q.sprouts = append(q.sprouts, s)
			}
			if total > 1 {
				for i := range q.sprouts {
					q.sprouts[i].amount /= total
				}
			}
			i := slices.IndexFunc(g.groups, func(o growthGroup) bool { return o.alpha >= q.alpha })
			if i < 0 {
				i = len(g.groups)
			}
			g.groups = slices.Insert(g.groups, i, q)
		}
	}
	return out, nil
}

// models are those a list can place.
func (l *growthList) models(add func(string)) {
	for _, g := range l.list {
		for _, q := range g.v.groups {
			for _, s := range q.sprouts {
				if s.sprite == nil {
					add(s.model)
				}
			}
		}
	}
}

// dice are the number makers vbsp uses, so that a surface gets the same props as from vbsp, build after build.
type dice struct {
	s     uint32
	id, y int64
	v     [32]int64
	spare float64
	left  bool
}

func (d *dice) seed(n int64) { d.s, d.id, d.y = uint32(n), -max(n, -n), 0 }

// roll gives 0 to 1, like C's rand.
func (d *dice) roll() float64 {
	d.s = d.s*214013 + 2531011
	return float64(d.s>>16&0x7fff) / 0x7fff
}

func (d *dice) next() float64 {
	step := func() {
		k := d.id / 127773
		if d.id = 16807*(d.id-k*127773) - 2836*k; d.id < 0 {
			d.id += 2147483647
		}
	}
	if d.id <= 0 || d.y == 0 {
		d.id = max(1, -d.id)
		for j := 39; j >= 0; j-- {
			if step(); j < 32 {
				d.v[j] = d.id
			}
		}
		d.y = d.v[0]
	}
	step()
	j := d.y / 67108864 & 31
	d.y = d.v[j]
	d.v[j] = d.id
	return min(float64(d.y)/2147483647, 1-1.2e-7)
}

// bell gives numbers around mid, most of them within spread.
func (d *dice) bell(mid, spread float64) float64 {
	if d.left {
		d.left = false
		return float64(spread*d.spare) + mid
	}
	for {
		a := 2*d.next() - 1
		b := 2*d.next() - 1
		r := float64(a*a) + float64(b*b)
		if r > 1 || r == 0 {
			continue
		}
		k := math.Sqrt(float64(-2*logOf(r)) / r)
		d.spare, d.left = a*k, true
		return float64(spread*float64(b*k)) + mid
	}
}

type spot struct {
	at, normal vec
	alpha      float64
}

// spotOn tells where on a piece of terrain a place is, given as how far along it is both ways. c are its corners, from the
// one it starts at.
func (d *disp) spotOn(c [4]vec) func(u, v float64) spot {
	w := int(round(math.Sqrt(float64(len(d.normals)))))
	at := make([]vec, len(d.normals))
	for i, n := range d.normals {
		v, u := float64(i/w)/float64(w-1), float64(i%w)/float64(w-1)
		for k, x := range n {
			at[i][k] = float64((float64(c[0][k]*(1-v))+float64(c[1][k]*v))*(1-u)) + float64((float64(c[3][k]*(1-v))+float64(c[2][k]*v))*u) + float64(x*d.distances[i]) + d.offsets[i][k]
		}
	}
	last := float64(float32(float64(w) - 1.000001))
	return func(u, v float64) spot {
		x, y := float64(float32(u*last)), float64(float32(v*last))
		i, j := int(x), int(y)
		a, b, o := x-float64(i), y-float64(j), j*w+i
		// Squares are split one way and the other in turn.
		var p [3]int
		var h [3]float64
		switch {
		case o&1 != 0 && a+b >= 1:
			p, h = [3]int{o + w, o + w + 1, o + 1}, [3]float64{1 - a, a + b - 1, 1 - b}
		case o&1 != 0:
			p, h = [3]int{o, o + w, o + 1}, [3]float64{1 - a - b, b, a}
		case a < b:
			p, h = [3]int{o, o + w, o + w + 1}, [3]float64{1 - b, b - a, a}
		default:
			p, h = [3]int{o, o + w + 1, o + 1}, [3]float64{1 - a, b, a - b}
		}
		var s spot
		for i := range p {
			s.at = s.at.add(at[p[i]].mul(h[i]))
			s.alpha += float64(d.alphas[p[i]] * h[i])
		}
		s.alpha /= 255
		s.normal = at[p[2]].sub(at[p[0]]).cross(at[p[1]].sub(at[p[0]])).norm()
		return s
	}
}

// mostDetails is the most the game has numbers for.
const mostDetails = 65535

type detailProp struct {
	at, turn                           vec
	what, leaf                         int
	orient, kind, sway, angle, corners float64
	scale                              float64
}

// details is the game lump with every detail prop, in the order of the leaves they stand in. Things that move grow nothing:
// vbsp leaves theirs at the middle of the map.
func (b *builder) details() []byte {
	var bars [][]plane
	for _, w := range b.works {
		if w.owner == 0 || !b.byID[w.owner].is("func_detail_blocker") {
			continue
		}
		c, l := b.byID[w.owner].vec("origin"), w.planes(b.planes.list)
		for i := range l {
			l[i].d += l[i].n.dot(c)
		}
		bars = append(bars, l)
	}
	barred := func(p *vec) bool {
		return slices.ContainsFunc(bars, func(l []plane) bool {
			for i := range l {
				if !(l[i].n.dot(*p) <= l[i].d) {
					return false
				}
			}
			return true
		})
	}
	var models []string
	var pics [][8]float64
	var props []detailProp
	picAt, said, left := map[[8]float32]int{}, map[string]bool{}, 0
	var d dice
	once := func(s string) {
		if !said[s] {
			said[s] = true
			b.rep.warnings = append(b.rep.warnings, s)
		}
	}
	put := func(at, turn vec, s *sprout, scale float64) {
		if barred(&at) {
			return
		}
		p := detailProp{at: at, turn: turn, orient: s.orient, scale: scale}
		if x := s.sprite; x != nil {
			var k [8]float32
			odd := false
			for i, q := range x.box {
				k[i] = float32(q)
				if odd = odd || q != q; q != q {
					k[i] = 0
				}
			}
			i, ok := picAt[k]
			if odd {
				// Text is what tells pictures apart, and there one that is no number equals another.
				i = slices.IndexFunc(pics, func(o [8]float64) bool {
					for i := range o {
						if a, b := float32(o[i]), float32(x.box[i]); a != b && (a == a || b == b) {
							return false
						}
					}
					return true
				})
				ok = i >= 0
			}
			if !ok {
				i = len(pics)
				pics = append(pics, x.box)
				if !odd {
					picAt[k] = i
				}
			}
			p.what, p.kind, p.sway, p.angle, p.corners = i, x.kind, x.sway, x.angle, x.corners
		} else {
			n := slashes(s.model)
			m := b.models[lower(n)]
			if m == nil {
				once("The model " + n + " was not found.")
				return
			}
			if !m.fixed {
				once("The model " + n + " was not made to stand still, so it cannot be a detail prop.")
				return
			}
			if p.what = slices.IndexFunc(models, func(x string) bool { return lower(x) == lower(n) }); p.what < 0 {
				p.what = len(models)
				models = append(models, n)
			}
		}
		if len(props) >= mostDetails {
			left++
			return
		}
		p.leaf = b.leafOf(&at)
		props = append(props, p)
	}
	grow := func(s *sprout, at, n vec) {
		if n[2] < s.none || n[2] < s.rare && d.roll() > (n[2]-s.none)/(s.rare-s.none) {
			return
		}
		spin := 360 * d.roll()
		turn := vec{0, spin, 0}
		if !s.upright {
			// Any way round, as long as it stands straight on the surface.
			z, other := n.norm(), vec{1, 0, 0}
			if math.Abs(z[0])-1 > -1e-3 {
				other = vec{0, 1, 0}
			}
			y := z.cross(other).norm()
			x := y.cross(z).norm()
			a := float64(spin*math.Pi) / 180
			c, i := cos(a), sin(a)
			var X, Y vec
			for k := range x {
				X[k], Y[k] = float64(x[k]*c)+float64(y[k]*i), float64(y[k]*c)-float64(x[k]*i)
			}
			flat := hypot(X[0], X[1])
			if flat > 0.001 {
				turn = vec{atan2(-X[2], flat), atan2(X[1], X[0]), atan2(Y[2], z[2])}
			} else {
				turn = vec{atan2(-X[2], flat), atan2(-Y[0], Y[1]), 0}
			}
			turn = turn.each(func(q float64) float64 { return float64(q*180) / math.Pi })
		}
		scale := 0.0
		if s.sprite != nil {
			if scale = 1; s.sprite.spread != 0 {
				scale = math.Abs(d.bell(1, s.sprite.spread))
			}
		}
		put(at, turn, s, scale)
	}
	pick := func(g *growthKind, alpha float64) *sprout {
		a := 0
		for a < len(g.groups)-1 && alpha >= g.groups[a+1].alpha {
			a++
		}
		if a < len(g.groups)-1 {
			from := g.groups[a].alpha
			all, part := g.groups[a+1].alpha-from, 0.0
			if all != 0 {
				part = (alpha - from) / all
			}
			if d.roll() <= part {
				a++
			}
		}
		r := d.roll()
		for i := range g.groups[a].sprouts {
			if s := &g.groups[a].sprouts[i]; r <= s.amount {
				return s
			}
		}
		return nil
	}
	cut := map[float64]int64{}
	grows := make([]*material, len(b.texinfo))
	for i := range grows {
		n := b.names[b.texinfo[i].data]
		if grows[i] = b.flats[n]; grows[i] == nil {
			grows[i] = b.mats[n]
		}
	}
	for i := range b.outModel[0].numFaces {
		f := &b.faces[i]
		m := grows[f.texinfo]
		if m == nil || m.grows == "" {
			continue
		}
		var g *growthKind
		if b.growth != nil {
			if i, ok := b.growth.at[lower(m.grows)]; ok {
				g = b.growth.list[i].v
			}
		}
		if g == nil {
			why := "needs a detail.vbsp that was not found"
			if b.growth != nil && len(b.growth.list) > 0 {
				why = "is not in the list of detail types"
			}
			once("The material " + ownName(b.names[b.texinfo[f.texinfo].data]) + " should grow " + m.grows + ", which " + why + ", so nothing grows on it.")
			continue
		}
		if len(g.groups) == 0 {
			continue
		}
		// Pieces of one side start from different numbers, or all of them would look the same. vbsp's do.
		id := b.ids[i]
		d.seed(int64(int32of(id)&0xffff) + cut[id]*65536)
		cut[id]++
		poly := make([]vec, f.numEdges)
		for k := range poly {
			if s := b.surfedges[int(f.firstEdge)+k]; s >= 0 {
				poly[k] = b.verts[b.edges[s][0]]
			} else {
				poly[k] = b.verts[b.edges[-s][1]]
			}
		}
		e := make([]vec, len(poly))
		for k := range e {
			e[k] = poly[k].sub(poly[0])
		}
		count := func(area float64) int {
			x := float64(float64(float32(area))*float64(float32(g.density))) * float64(float32(0.000001))
			return int(float32(x))
		}
		if f.disp >= 0 {
			p := &b.discs[f.disp].part
			on, all := p.disp.spotOn(p.disp.cornersOf(p.poly)), 0.0
			for i := 1; i < len(e)-1; i++ {
				all += e[i].cross(e[i+1]).len() / 2
			}
			for k := count(all); k > 0; k-- {
				u := d.roll()
				q := on(u, d.roll())
				if s := pick(g, q.alpha); s != nil {
					grow(s, q.at, q.normal)
				}
			}
			continue
		}
		n := b.planes.list[f.plane].n
		for i := 1; i < len(e)-1; i++ {
			for k := count(e[i].cross(e[i+1]).len() / 2); k > 0; k-- {
				u := d.roll()
				v := d.roll()
				if v > 1-u {
					u, v = 1-u, 1-v
				}
				if s := pick(g, 1); s != nil {
					grow(s, poly[0].add(e[i].mul(u)).add(e[i+1].mul(v)), n)
				}
			}
		}
	}
	for _, e := range b.ents {
		if !e.is("prop_detail", "detail_prop", "prop_detail_sprite") {
			continue
		}
		s := &sprout{model: e.get("model"), orient: numOr(e.get("detailorientation"), 0)}
		if !e.is("prop_detail_sprite") {
			put(e.vec("origin"), e.vec("angles"), s, 0)
			continue
		}
		two := func(k string) (float64, float64) {
			l := append(commaNums(e.get(k)), 0, 0)
			return or0(l[0]), or0(l[1])
		}
		x, y := two("position_ul")
		x2, y2 := two("position_lr")
		u, v := two("tex_ul")
		w, h := two("tex_size")
		all := orElse(numOr(e.get("tex_total_size"), 0), 1)
		s.sprite = &sprite{box: [8]float64{x, y, x2, y2, (u + 0.5) / all, (v + 0.5) / all, (u + w - 0.5) / all, (v + h - 0.5) / all}, kind: 1}
		put(e.vec("origin"), e.vec("angles"), s, 1)
	}
	if left > 0 {
		b.warn("The map has %d detail props. The game can only show %d, so %d were left out.", len(props)+left, mostDetails, left)
	}
	slices.SortStableFunc(props, func(a, b detailProp) int { return a.leaf - b.leaf })
	out := make([]byte, 12+len(models)*128+len(pics)*32+len(props)*52)
	putI(out, len(models))
	p := out[4:]
	for _, m := range models {
		copy(p[:127], m)
		p = p[128:]
	}
	putI(p, len(pics))
	p = p[4:]
	for _, x := range pics {
		for i := range x {
			putF(p[i*4:], x[i])
		}
		p = p[32:]
	}
	putI(p, len(props))
	p = p[4:]
	for i := range props {
		q := &props[i]
		for i := range 3 {
			putF(p[i*4:], q.at[i])
			putF(p[12+i*4:], q.turn[i])
		}
		le.PutUint16(p[24:], uint16(q.what))
		le.PutUint16(p[26:], uint16(q.leaf))
		// White until the light is worked out.
		p[28], p[29], p[30] = 255, 255, 255
		p[37], p[38], p[39], p[40], p[44] = byteOf(q.sway), byteOf(q.angle), byteOf(q.corners), byteOf(q.orient), byteOf(q.kind)
		putF(p[48:], q.scale)
		p = p[52:]
	}
	return out
}

func byteOf(x float64) byte { return byte(int32of(x)) }

// ownName is what a material was called before it got a copy for brushes.
func ownName(n string) string {
	if !strings.HasPrefix(n, "maps/") || !strings.HasSuffix(n, "_wvt_patch") || strings.ContainsAny(n, "\r\n") {
		return n
	}
	if i := strings.IndexByte(n[5:], '/'); i > 0 && 6+i <= len(n)-10 {
		return n[6+i : len(n)-10]
	}
	return n
}
