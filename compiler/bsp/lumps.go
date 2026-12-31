package main

import (
	"errors"
	"hash/crc32"
	"math"
	"slices"
	"strconv"
	"strings"
	"sync"
)

// Turns everything into the bytes of the file.

const (
	lEntities = iota
	lPlanes
	lTexdata
	lVertexes
	lVisibility
	lNodes
	lTexinfo
	lFaces
	lLighting
	lOcclusion
	lLeafs
	lFaceIDs
	lEdges
	lSurfedges
	lModels
	lWorldLights
	lLeafFaces
	lLeafBrushes
	lBrushes
	lBrushSides
	lAreas
	lAreaPortals
	lFaceBrushes
	lFaceBrushList
	_
	_
	lDispInfo
	lOriginalFaces
	lPhysDisp
	lPhysCollide
	lVertNormals
	lVertNormalIndices
	_
	lDispVerts
	lDispSamples
	lGame
	lLeafWaterData
	lPrimitives
	_
	lPrimIndices
	lPakfile
	lClipPortalVerts
	lCubemaps
	lTexdataStrings
	lTexdataStringTable
	lOverlays
	lLeafMinDistToWater
	lFaceMacro
	lDispTris
	lShore         = 50
	lMapFlags      = 59
	lOverlayFades  = 60
	lOverlayLevels = 61
)

var errFull = unfit{errors.New("This map has too many entries for its format")}

// buf is a lump on its way.
type buf []byte

func (b *buf) i32(l ...int32) {
	for _, x := range l {
		*b = le.AppendUint32(*b, uint32(x))
	}
}
func (b *buf) i16(l ...int32) {
	for _, x := range l {
		*b = le.AppendUint16(*b, uint16(x))
	}
}
func (b *buf) f32(l ...float64) {
	for _, x := range l {
		*b = le.AppendUint32(*b, math.Float32bits(float32(x)))
	}
}

func indexes[T int32 | int](l []T) buf {
	b := make(buf, 0, len(l)*2)
	for _, x := range l {
		if x > 65535 {
			panic(errFull)
		}
		b.i16(int32(x))
	}
	return b
}

func packFaces(l []face) buf {
	b := make(buf, 0, len(l)*56)
	for i := range l {
		f := &l[i]
		b.i16(f.plane)
		b = append(b, byte(f.side), byte(f.onNode))
		b.i32(f.firstEdge)
		b.i16(f.numEdges, f.texinfo, f.disp, -1)
		b.i32(-1, -1)
		b.f32(f.area)
		for _, x := range [4]float64{f.mins[0], f.mins[1], f.size[0], f.size[1]} {
			b.i32(int32of(x))
		}
		b.i32(f.orig)
		b.i16(f.prims, f.firstPrim)
		b.i32(int32of(f.smoothing))
	}
	return b
}

func (b *buf) box16(lo, hi *vec) {
	for _, p := range [2]*vec{lo, hi} {
		for _, x := range p {
			b.i16(int32of(x))
		}
	}
}

// leafOf is the leaf of the world a point lies in.
func (b *builder) leafOf(p *vec) int {
	n := b.outModel[0].headnode
	for n >= 0 {
		k := 1
		if b.planes.list[b.nodes[n].plane].at(p) > 0 {
			k = 0
		}
		n = b.nodes[n].kids[k]
	}
	return int(-n - 1)
}

// narrow is true for a side at most 16 units across.
func narrow(p []vec, n *vec) bool {
	for i := range p {
		e := p[(i+1)%len(p)].sub(p[i])
		l := e.len()
		if l < 1e-3 {
			continue
		}
		m := n.cross(e.mul(1 / l))
		lo, hi := inf, -inf
		for k := range p {
			q := m.dot(p[k])
			lo, hi = min(lo, q), max(hi, q)
		}
		if hi-lo <= 16.01 {
			return true
		}
	}
	return false
}

// slopes gives planes that close a brush off for boxes: one along each axis, then one along each sloping edge.
func (w *work) slopes(planes []facing) []plane {
	var out []plane
	g := w.shape
	for a := range 3 {
		var n vec
		n[a] = 1
		out = append(out, plane{n, g.box.max[a]})
		n[a] = -1
		out = append(out, plane{n, -g.box.min[a]})
	}
	if !slices.ContainsFunc(w.sides, func(x wside) bool { return planes[x.plane].kind > 2 }) {
		return out
	}
	for _, k := range g.edges {
		e := g.verts[k[1]].sub(g.verts[k[0]]).norm()
		if math.Abs(e[0]) > 1-1e-6 || math.Abs(e[1]) > 1-1e-6 || math.Abs(e[2]) > 1-1e-6 {
			continue
		}
		for a := range 3 {
			for s := 1.0; s > -2; s -= 2 {
				var axis vec
				axis[a] = s
				c := e.cross(axis)
				if c.len() < 0.5 {
					continue
				}
				n := c.norm()
				d := n.dot(g.verts[k[0]])
				if slices.ContainsFunc(g.verts, func(v vec) bool { return !(n.dot(v) <= d+0.1) }) || slices.ContainsFunc(w.sides, func(x wside) bool { return planes[x.plane].n.dot(n) > 0.9999 }) {
					continue
				}
				out = append(out, plane{n, d})
			}
		}
	}
	return out
}

type brushSide struct {
	plane, texinfo int
	bevel, thin    byte
}

// brushLumps: collision needs brushes with their slopes closed off, so that a box sliding past an edge does not catch on
// it. ways gets the direction of the last side of each brush.
func (b *builder) brushLumps() (brushes, sides buf, ways []int) {
	more, thin := make([][]plane, len(b.works)), make([][]bool, len(b.works))
	parallel(b.threads, len(b.works), func(_, i int) {
		w := b.works[i]
		more[i], thin[i] = w.slopes(b.planes.list), make([]bool, len(w.sides))
		for k := range w.sides {
			thin[i][k] = narrow(w.sides[k].poly, &b.planes.list[w.sides[k].plane].n)
		}
	})
	first := 0
	for i, w := range b.works {
		l := make([]brushSide, 0, len(w.sides)+len(more[i]))
		has := func(p int) bool { return slices.ContainsFunc(l, func(s brushSide) bool { return s.plane == p }) }
		for k := range w.sides {
			s := brushSide{plane: w.sides[k].plane, texinfo: w.sides[k].texinfo}
			if thin[i][k] {
				s.thin = 1
			}
			l = append(l, s)
		}
		for _, p := range more[i] {
			if k := b.planes.find(p.n, p.d, nil); !has(k) {
				l = append(l, brushSide{plane: k, texinfo: w.sides[0].texinfo, bevel: 1})
			}
		}
		// The game expects the sides along the axes first, in this order.
		place := func(s brushSide) int {
			p := &b.planes.list[s.plane]
			if p.kind > 2 {
				return 6
			}
			if p.n[p.kind] > 0 {
				return int(p.kind)*2 + 1
			}
			return int(p.kind) * 2
		}
		slices.SortStableFunc(l, func(p, q brushSide) int { return place(p) - place(q) })
		for _, s := range l {
			sides.i16(int32(s.plane), int32(s.texinfo), 0)
			sides = append(sides, s.bevel, s.thin)
		}
		brushes.i32(int32(first), int32(len(l)), w.contents)
		first += len(l)
		ways = append(ways, l[len(l)-1].plane)
	}
	return
}

type hider struct {
	name  string
	polys []hiderPoly
}
type hiderPoly struct {
	plane int
	verts []int32
}

// occluders are not drawn and stop nothing. The game only needs their sides.
func (b *builder) occluders() (out []hider, of map[*object]int) {
	of = map[*object]int{}
	for _, e := range b.ents {
		if !e.is("func_occluder") {
			continue
		}
		of[e] = len(out)
		h, mine := hider{name: e.get("targetname")}, b.of[e.uid]
		for _, w := range mine {
			for i := range w.sides {
				x := &w.sides[i]
				if len(x.poly) < 3 || x.flags&sNodraw != 0 && x.flags&sTrigger == 0 {
					continue
				}
				n, bits := b.planes.list[x.plane].n, [][]vec{x.poly}
				for _, v := range mine {
					if v == w || !v.shape.box.meets(&w.shape.box, 0.1) {
						continue
					}
					var left [][]vec
					j := slices.IndexFunc(v.sides, func(q wside) bool { return q.plane&^1 == x.plane&^1 })
					for _, p := range bits {
						if j < 0 {
							left = append(left, beyond(p, v.planes(b.planes.list))...)
							continue
						}
						h := v.sides[j].poly
						if v.sides[j].plane != x.plane {
							h = reversed(h)
						}
						if (v.sides[j].plane != x.plane || v.index < w.index) && len(h) > 2 && shares(p, h, &n) {
							left = append(left, without(p, h, &n)...)
						} else {
							left = append(left, p)
						}
					}
					bits = left
				}
				for _, p := range bits {
					l := make([]int32, len(p))
					for k := range p {
						l[k] = b.vert(&p[k])
					}
					if l = tidy(l); len(l) > 2 {
						h.polys = append(h.polys, hiderPoly{x.plane, reversed(l)})
					}
				}
			}
		}
		out = append(out, h)
	}
	return
}

func (b *builder) occluderLump(l []hider) (out buf) {
	var head, polys, index buf
	n, count := int32(0), int32(0)
	for _, o := range l {
		x := emptyBox()
		var seen ordered[int32, int]
		head.i32(0, count, int32(len(o.polys)))
		for _, p := range o.polys {
			polys.i32(n, int32(len(p.verts)), int32(p.plane))
			count++
			index.i32(p.verts...)
			n += int32(len(p.verts))
			for _, v := range p.verts {
				q := &b.verts[v]
				if a := b.leafs[b.leafOf(q)].area & 511; a != 0 {
					*seen.of(a)++
				}
				x.join(&box{*q, *q})
			}
		}
		if len(seen.list) > 1 {
			name := o.name
			if name == "" {
				name = "without a name"
			}
			b.warn("The occluder %s reaches into %d areas. It only works from the one most of it is in.", name, len(seen.list))
		}
		// Corners on a wall may count as in the rock.
		slices.SortStableFunc(seen.list, func(p, q entry[int32, int]) int {
			if p.v != q.v {
				return q.v - p.v
			}
			return int(p.k - q.k)
		})
		head.f32(x.min[:]...)
		head.f32(x.max[:]...)
		if len(seen.list) > 0 {
			head.i32(seen.list[0].k)
		} else {
			head.i32(0)
		}
	}
	out.i32(int32(len(l)))
	out = append(out, head...)
	out.i32(count)
	out = append(out, polys...)
	out.i32(n)
	return append(out, index...)
}

func (b *builder) decal(name string) int32 {
	k := "overlay " + lower(name)
	t, ok := b.blank[k]
	if !ok {
		far := [8]float64{0, 0, 0, -99999, 0, 0, 0, -99999}
		t = len(b.texinfo)
		b.blank[k] = t
		b.texinfo = append(b.texinfo, texinfo{tex: far, light: far, data: b.dataOf(name, b.known(name))})
	}
	return int32(t)
}

// skew tells how the picture of an overlay lies in it.
func skew(u, w, normal vec) [4]float64 {
	o := [4]float64{u[0], u[1], u[2], 0}
	if normal.cross(u).dot(w) < 0 {
		o[3] = 1
	}
	return o
}

func (b *builder) overlays() (out, fades, levels, shore buf, named map[*object]int) {
	named = map[*object]int{}
	at := map[float64][]int32{}
	for i := range b.faces {
		at[b.ids[i]] = append(at[b.ids[i]], int32(i))
	}
	i := 0
	for _, e := range b.ents {
		if !e.is("info_overlay") {
			continue
		}
		t := b.decal(e.get("material"))
		var on []int32
		for _, s := range numbersIn(e.get("sides")) {
			on = append(on, at[s]...)
		}
		if len(on) > 64 {
			b.warn("Overlay %s lies on %d faces. Only 64 can show it.", text(e.id), len(on))
		}
		n := min(64, len(on))
		normal := e.vec("basisnormal")
		out.i32(int32(i))
		out.i16(t, int32(n)|int32of(e.num("renderorder", 0))&3<<14)
		list := make([]int32, 64)
		copy(list, on)
		out.i32(list...)
		out.f32(e.num("startu", 0), e.num("endu", 0), e.num("startv", 0), e.num("endv", 0))
		for q, x := range skew(e.vec("basisu"), e.vec("basisv"), normal) {
			p := e.vec("uv" + strconv.Itoa(q))
			out.f32(p[0], p[1], x)
		}
		o := e.vec("basisorigin")
		out.f32(o[:]...)
		out.f32(normal[:]...)
		for _, d := range [2]float64{e.num("fademindist", -1), e.num("fademaxdist", 0)} {
			if d > 0 {
				d *= d
			}
			fades.f32(d)
		}
		if e.get("targetname") != "" {
			named[e] = i
		}
		i++
	}
	levels = make(buf, i*4)
	const most = 256
	for k, l := range shoreOverlays(b.ents) {
		var on []int32
		for _, s := range commaNums(shoreValue(l, "sides")) {
			for _, f := range at[s] {
				if !slices.Contains(on, f) {
					on = append(on, f)
				}
			}
		}
		v := func(n string) vec { return parseVec(shoreValue(l, n)) }
		m, normal := shoreValue(l, "material"), v("basisnormal")
		if len(on) > most {
			b.warn("An overlay on the shore, %s, lies on %d faces. Only %d can show it.", m, len(on), most)
		}
		// The numbers go on from the 512 that vbsp has room for.
		shore.i32(int32(max(512, i) + 1 + k))
		shore.i16(b.decal(m), int32(min(most, len(on))))
		list := make([]int32, most)
		copy(list, on)
		shore.i32(list...)
		for _, n := range [4]string{"startu", "endu", "startv", "endv"} {
			shore.f32(numOr(shoreValue(l, n), 0))
		}
		for q, x := range skew(v("basisu"), v("basisv"), normal) {
			p := v("uv" + strconv.Itoa(q))
			shore.f32(p[0], p[1], x)
		}
		o := v("basisorigin")
		shore.f32(o[:]...)
		shore.f32(normal[:]...)
	}
	return
}

// shoreOverlays are pictures along a shore, on land and on water. The editor that made them keeps them inside the entity.
func shoreOverlays(ents []*object) (out [][]kv) {
	for _, e := range ents {
		if !e.is("info_overlay_transition") {
			continue
		}
		i := slices.IndexFunc(e.extra, func(k kv) bool { return k.block && same(k.key, "overlaytransition") })
		if i < 0 {
			continue
		}
		for _, k := range e.extra[i].kids {
			if k.block && same(k.key, "overlaydata") {
				out = append(out, k.kids)
			}
		}
	}
	return out
}

func shoreValue(l []kv, n string) string {
	if i := slices.IndexFunc(l, func(k kv) bool { return same(k.key, n) }); i >= 0 {
		return trim(strings.NewReplacer("[", " ", "]", " ").Replace(l[i].value))
	}
	return ""
}

// propLump holds the static props, with the open leaves each of them reaches into.
func (b *builder) propLump() []byte {
	lamps := map[string]vec{}
	type row struct {
		e      *object
		name   string
		m      *model
		leaves []int
	}
	var rows []row
	for _, e := range b.ents {
		switch {
		case e.is("info_lighting"):
			lamps[lower(e.get("targetname"))] = e.vec("origin")
		case e.is("prop_static"):
			n := slashes(e.get("model"))
			rows = append(rows, row{e: e, name: n, m: b.models[lower(n)]})
		}
	}
	parallel(b.threads, len(rows), func(_, i int) {
		r := &rows[i]
		if r.m == nil || !r.m.fixed {
			return
		}
		m := compose(translation(r.e.vec("origin")), turnOf(r.e.vec("angles")))
		seen := map[int]bool{}
		for _, h := range r.m.hulls {
			pts := make([]vec, len(h))
			for k := range h {
				pts[k] = m.point(h[k])
			}
			at := sheetOf(pts, 0, 0)
			var walk func(int32)
			walk = func(n int32) {
				for n >= 0 {
					d := &b.nodes[n]
					q := &b.planes.list[d.plane]
					far := float64(q.n[0]*at.x) + float64(q.n[1]*at.y) + float64(q.n[2]*at.z) - q.d
					by := float64(math.Abs(q.n[0])*at.ex) + float64(math.Abs(q.n[1])*at.ey) + float64(math.Abs(q.n[2])*at.ez) + 0.01
					if far >= by {
						n = d.kids[0]
						continue
					}
					if far <= -by {
						n = d.kids[1]
						continue
					}
					front, back := false, false
					for k := range pts {
						x := q.at(&pts[k])
						front, back = front || x > 0, back || x < 0
						if front && back {
							break
						}
					}
					if !back {
						n = d.kids[0]
					} else if !front {
						n = d.kids[1]
					} else {
						walk(d.kids[0])
						n = d.kids[1]
					}
				}
				k := int(-n - 1)
				if l := &b.leafs[k]; l.cluster >= 0 && l.contents&cSolid == 0 && !seen[k] {
					seen[k] = true
					r.leaves = append(r.leaves, k)
				}
			}
			walk(b.outModel[0].headnode)
		}
	})
	var names []string
	var reached, props buf
	count, first := 0, 0
	bad, ids := map[string]bool{}, map[string]int{}
	for i := range rows {
		r, e := &rows[i], rows[i].e
		if r.m == nil || !r.m.fixed {
			if !bad[r.name] {
				bad[r.name] = true
				if r.m != nil {
					b.warn("The model %s was not made for prop_static, so it was left out.", r.name)
				} else {
					b.warn("The model %s was not found.", r.name)
				}
			}
			continue
		}
		if len(r.leaves) == 0 {
			b.warn("The static prop %s at %s is outside the map.", r.name, e.getOr("origin", "undefined"))
			continue
		}
		for _, l := range r.leaves {
			reached.i16(int32(l))
		}
		k, ok := ids[lower(r.name)]
		if !ok {
			k = len(names)
			ids[lower(r.name)] = k
			names = append(names, r.name)
		}
		at, turn, color := e.vec("origin"), e.vec("angles"), parseVec(e.getOr("rendercolor", "255 255 255"))
		props.f32(at[:]...)
		props.f32(turn[:]...)
		props.i16(int32(k), int32(first), int32(len(r.leaves)))
		first += len(r.leaves)
		lamp, lit := lamps[lower(e.get("lightingorigin"))]
		flags := byte(0)
		for i, on := range [8]bool{e.num("fademaxdist", 0) > 0, lit, e.num("disableflashlight", 0) != 0, e.num("ignorenormals", 0) != 0, e.num("disableshadows", 0) != 0, e.num("drawinfastreflection", 0) != 0, e.num("disablevertexlighting", 0) != 0, e.num("disableselfshadowing", 0) != 0} {
			if on {
				flags |= 1 << i
			}
		}
		props = append(props, byteOf(e.num("solid", 6)), flags)
		props.i32(int32of(e.num("skin", 0)))
		props.f32(max(0, e.num("fademindist", 0)), max(0, e.num("fademaxdist", 0)), lamp[0], lamp[1], lamp[2], e.num("fadescale", 1))
		props = append(props, byteOf(e.num("mincpulevel", 0)), byteOf(e.num("maxcpulevel", 0)), byteOf(e.num("mingpulevel", 0)), byteOf(e.num("maxgpulevel", 0)))
		props = append(props, byteOf(color[0]), byteOf(color[1]), byteOf(color[2]), byteOf(e.num("renderamt", 255)))
		props.i32(0)
		count++
	}
	var out buf
	out.i32(int32(len(names)))
	for _, n := range names {
		var c [128]byte
		copy(c[:127], n)
		out = append(out, c[:]...)
	}
	out.i32(int32(first))
	out = append(out, reached...)
	out.i32(int32(count))
	return append(out, props...)
}

// entityLump is the text of all entities, as the game reads it.
func (b *builder) entityLump(named, hiders map[*object]int, ways []int) buf {
	// Named lights can be switched, so each name gets a style of its own. The game has 64, and 32 of them are its own.
	styles, unswitched := map[string]int{}, 0
	lamp := func(e *object) string {
		if startsWith(e.class, "light") && !startsWith(e.class[5:], "_dynamic") {
			return lower(e.get("targetname"))
		}
		return ""
	}
	for _, e := range b.ents {
		n := lamp(e)
		if _, ok := styles[n]; ok || n == "" {
			continue
		}
		if len(styles) < 32 {
			styles[n] = 32 + len(styles)
		} else {
			unswitched++
		}
	}
	if unswitched > 0 {
		b.lights = append(b.lights, "The map has "+strconv.Itoa(32+unswitched)+" differently named lights. The game can only switch 32, so the other "+strconv.Itoa(unswitched)+" stay as they are.")
	}
	water := len(b.pools) > 0
	for _, e := range b.ents {
		water = water && !e.is("water_lod_control")
	}
	modelOf := map[int]int{}
	for i, u := range b.moving {
		modelOf[u] = i + 1
	}
	var o strings.Builder
	whole := func(p vec) string {
		return p.each(func(x float64) float64 { return math.Trunc(number(fixed(x, 2))) }).String()
	}
	keys := []pair{{"world_maxs", whole(b.reach.max)}, {"world_mins", whole(b.reach.min)}}
	for _, k := range b.data.world {
		if !same(k.k, "classname") && !same(k.k, "world_mins") && !same(k.k, "world_maxs") && !same(k.k, "mapversion") {
			keys = append(keys, k)
		}
	}
	keys = append(keys, pair{"classname", "worldspawn"}, pair{"mapversion", text(b.version)}, pair{"hammerid", text(b.data.worldID)})
	entityText(&o, keys, b.data.worldOutputs)
	for _, e := range b.ents {
		overlay, seen := named[e]
		// What only the compiler reads is left out.
		if e.is("func_detail", "func_viscluster", "func_instance_parms", "prop_static", "prop_detail", "detail_prop", "prop_detail_sprite", "env_cubemap", "info_lighting", "info_no_dynamic_shadow", "info_overlay_transition") || e.is("info_overlay") && !seen {
			continue
		}
		keys = keys[:0]
		style := styles[lamp(e)]
		blink := ""
		if e.num("style", 0) != 0 {
			blink = e.get("style")
		}
		if style != 0 && blink != "" {
			keys = append(keys, pair{"defaultstyle", blink})
		}
		// Some entities are written in another way than the map says.
		drop, class := []string{"classname", "portalnumber"}, e.class
		if i, ok := hiders[e]; ok {
			keys = append(keys, pair{"occludernumber", strconv.Itoa(i)}, pair{"model", ""})
			drop = append(drop, "occludernumber", "model")
		} else if e.is("func_ladder") {
			// The game only knows ladders by this name.
			class = "func_simpleladder"
			n := vec{0, 0, 1}
			if l := b.of[e.uid]; len(l) > 0 {
				n = b.planes.list[ways[l[len(l)-1].index]].n
			}
			keys = append(keys, pair{"normal.z", fixed(plus0(n[2]), 6)}, pair{"normal.y", fixed(plus0(n[1]), 6)}, pair{"normal.x", fixed(plus0(n[0]), 6)}, pair{"team", "0"})
			drop = append(drop, "normal.x", "normal.y", "normal.z", "team")
		}
		if i, ok := modelOf[e.uid]; ok {
			keys = append(keys, pair{"model", "*" + strconv.Itoa(i)})
		}
		if i, ok := b.portal[e.uid]; ok {
			keys = append(keys, pair{"portalnumber", strconv.Itoa(i)})
		}
		if seen {
			keys = append(keys, pair{"OverlayID", strconv.Itoa(overlay)})
			class = "info_overlay_accessor"
		}
		if style != 0 {
			if drop = append(drop, "style"); blink != "" {
				drop = append(drop, "defaultstyle")
			}
		}
		for _, k := range e.keys {
			if !slices.ContainsFunc(drop, func(d string) bool { return same(k.k, d) }) {
				keys = append(keys, k)
			}
		}
		if style != 0 {
			keys = append(keys, pair{"style", strconv.Itoa(style)})
		}
		entityText(&o, append(keys, pair{"classname", class}, pair{"hammerid", text(e.id)}), e.outputs)
	}
	if water {
		entityText(&o, []pair{{"cheapwaterenddistance", "2000"}, {"cheapwaterstartdistance", "1000"}, {"classname", "water_lod_control"}}, nil)
	}
	return append([]byte(o.String()), 0)
}

func (b *builder) areaLumps() (areas, portals, verts buf) {
	areas.i32(0, 0)
	portals = make(buf, 12)
	rows, points := int32(0), int32(0)
	for a := 1; a <= max(1, b.areas); a++ {
		from := rows
		for _, d := range b.doors {
			i := slices.Index(d.areas[:], a)
			if i < 0 {
				continue
			}
			portals.i16(int32(d.key), int32(d.areas[1-i]), points, int32(len(d.verts)))
			portals.i32(int32(d.plane ^ i))
			for _, v := range d.verts {
				verts.f32(v[:]...)
			}
			points += int32(len(d.verts))
			rows++
		}
		areas.i32(rows-from, from+1)
	}
	return
}

// blankCube is a black cubemap in the format the game expects, to be drawn over once the map is lit.
func blankCube(hdr bool) []byte {
	size := 88
	for m := 32; m > 0; m /= 2 {
		if hdr {
			size += 6 * m * m * 8
		} else {
			size += 6 * max(1, m/4) * max(1, m/4) * 16
		}
	}
	v := make([]byte, size)
	put := func(o, x int) { putI(v[o:], x) }
	put(0, 0x465456)
	put(4, 7)
	put(8, 5)
	put(12, 88)
	v[16], v[18], v[24], v[56], v[63], v[80] = 32, 32, 1, 6, 1, 0x30
	put(20, 0x4000)
	put(52, 15)
	if hdr {
		put(20, 0x6000)
		put(52, 24)
	}
	for _, o := range [4]int{32, 36, 40, 48} {
		putF(v[o:], 1)
	}
	put(57, -1)
	put(68, 1)
	put(84, 88)
	return v
}

// pack writes the files that come with the map, as a plain zip with nothing compressed.
func (b *builder) pack() buf {
	l := b.files.list
	if len(l) > 65535 {
		panic(unfit{errors.New("Too many packed files")})
	}
	var out, dir buf
	type sum struct {
		of  *byte
		crc uint32
	}
	var last []sum
	for i := range l {
		name, d := b.full(l[i].k), l[i].v
		// Most are one of two black cubemaps.
		crc, ok := uint32(0), false
		for _, s := range last {
			if len(d) > 0 && s.of == &d[0] {
				crc, ok = s.crc, true
			}
		}
		if !ok {
			if crc = crc32.ChecksumIEEE(d); len(d) > 4096 {
				last = append(last, sum{&d[0], crc})
			}
		}
		head := func(o *buf) {
			o.i16(10, 0, 0, 0, 0)
			o.i32(int32(crc), int32(len(d)), int32(len(d)))
			o.i16(int32(len(name)), 0)
		}
		dir.i32(0x02014b50)
		dir.i16(20)
		head(&dir)
		dir.i16(0, 0, 0)
		dir.i32(0, int32(len(out)))
		dir = append(dir, name...)
		out.i32(0x04034b50)
		head(&out)
		out = append(append(out, name...), d...)
	}
	at := len(out)
	out = append(out, dir...)
	out.i32(0x06054b50, 0)
	out.i16(int32(len(l)), int32(len(l)))
	out.i32(int32(len(dir)), int32(at))
	out.i16(0)
	return out
}

// file writes everything into one.
func (b *builder) file() []byte {
	brushes, sides, ways := b.brushLumps()
	hiders, hiderOf := b.occluders()
	// What stands on a surface marked for it casts no moving shadows there.
	still := map[float64]bool{}
	for _, e := range b.ents {
		if e.is("info_no_dynamic_shadow") {
			for _, n := range numbersIn(e.get("sides")) {
				still[n] = true
			}
		}
	}
	if len(still) > 0 {
		for i := range b.faces {
			if still[b.ids[i]] {
				b.faces[i].prims |= 0x8000
			}
		}
	}
	var lumps [64][]byte
	at := len(b.rep.warnings)
	over, fades, levels, shore, named := b.overlays()
	lumps[lEntities] = b.entityLump(named, hiderOf, ways)
	b.rep.warnings = slices.Insert(b.rep.warnings, at, b.lights...)
	grown := b.details()
	lumps[lOverlays], lumps[lOverlayFades], lumps[lOverlayLevels], lumps[lShore] = over, fades, levels, shore

	var f buf
	for i := range b.planes.list {
		p := &b.planes.list[i]
		f.f32(p.n[0], p.n[1], p.n[2], p.d)
		f.i32(p.kind)
	}
	lumps[lPlanes] = f
	f = nil
	for i, t := range b.texdata {
		f.f32(t.reflectivity[:]...)
		w, h := int32of(t.width), int32of(t.height)
		f.i32(int32(i), w, h, w, h)
	}
	lumps[lTexdata] = f
	f = nil
	for i := range b.texinfo {
		t := &b.texinfo[i]
		f.f32(t.tex[:]...)
		f.f32(t.light[:]...)
		f.i32(t.flags, int32(t.data))
	}
	lumps[lTexinfo] = f
	lumps[lOcclusion] = b.occluderLump(hiders)
	f = make(buf, 0, len(b.verts)*12)
	for i := range b.verts {
		f.f32(b.verts[i][:]...)
	}
	lumps[lVertexes] = f
	f = make(buf, 0, len(b.nodes)*32)
	for i := range b.nodes {
		n := &b.nodes[i]
		f.i32(n.plane, n.kids[0], n.kids[1])
		f.box16(&n.mins, &n.maxs)
		f.i16(n.firstFace, n.numFaces, 0, 0)
	}
	lumps[lNodes] = f
	f = make(buf, 0, len(b.leafs)*32)
	for i := range b.leafs {
		l := &b.leafs[i]
		f.i32(l.contents)
		f.i16(l.cluster, l.area)
		f.box16(&l.mins, &l.maxs)
		f.i16(l.firstFace, l.numFaces, l.firstBrush, l.numBrushes, l.water, 0)
	}
	lumps[lLeafs] = f
	lumps[lFaces], lumps[lOriginalFaces] = packFaces(b.faces), packFaces(b.orig)
	f = make(buf, 0, len(b.edges)*4)
	if len(b.verts) > 65536 {
		panic(errFull)
	}
	for _, e := range b.edges {
		f.i16(e[0], e[1])
	}
	lumps[lEdges] = f
	f = make(buf, 0, len(b.surfedges)*4)
	f.i32(b.surfedges...)
	lumps[lSurfedges] = f
	f = nil
	for i := range b.outModel {
		m := &b.outModel[i]
		f.f32(m.box.min[:]...)
		f.f32(m.box.max[:]...)
		f.i32(0, 0, 0, m.headnode, m.firstFace, m.numFaces)
	}
	lumps[lModels] = f
	lumps[lLeafFaces], lumps[lLeafBrushes] = indexes(b.leafFaces), indexes(b.leafBrushes)
	lumps[lBrushes], lumps[lBrushSides] = brushes, sides
	areas, portals, clip := b.areaLumps()
	lumps[lAreas], lumps[lAreaPortals], lumps[lClipPortalVerts] = areas, portals, clip
	if len(b.discs) > 0 {
		l := b.displacements()
		lumps[lDispInfo], lumps[lDispVerts], lumps[lDispTris], lumps[lDispSamples], lumps[lPhysDisp] = l.info, l.verts, l.tris, l.samples, l.phys
	} else {
		lumps[lPhysDisp] = []byte{0, 0}
	}
	lumps[lMapFlags] = make([]byte, 4)
	var ids, list, more, normals buf
	several := int32(0)
	corner := make([]int32, 0, len(b.surfedges))
	for i, w := range b.owners {
		ids.i16(int32of(b.ids[i]))
		if len(w) < 2 {
			list.i16(1, int32(w[0]))
		} else {
			list.i16(int32(len(w)), several)
			for _, x := range w {
				more.i16(int32(x))
			}
			several += int32(len(w))
		}
		normals.f32(b.planes.list[b.faces[i].plane].n[:]...)
		for range b.faces[i].numEdges {
			corner = append(corner, int32(i))
		}
	}
	lumps[lFaceIDs], lumps[lFaceBrushList], lumps[lFaceBrushes], lumps[lVertNormals], lumps[lVertNormalIndices] = ids, list, more, normals, indexes(corner)
	lumps[lLeafMinDistToWater] = make([]byte, len(b.leafs)*2)
	lumps[lFaceMacro] = slices.Repeat([]byte{255}, len(b.faces)*2)
	var names, table buf
	for _, n := range b.names {
		table.i32(int32(len(names)))
		names = append(append(names, b.full(n)...), 0)
	}
	lumps[lTexdataStrings], lumps[lTexdataStringTable] = names, table
	if len(b.prims) > 0 {
		f = nil
		for _, p := range b.prims {
			f.i16(0, p.first, p.count, 0, 0)
		}
		lumps[lPrimitives], lumps[lPrimIndices] = f, indexes(b.primIndex)
	}
	lumps[lPhysCollide] = b.collision()
	f = nil
	for _, p := range b.pools {
		f.f32(p.z, p.low)
		f.i16(int32(p.texinfo), 0)
		if p.material == "" {
			continue
		}
		n, deep := slashes(lower(p.material)), text(round(p.z-p.low))
		*b.files.of("materials/" + b.home + "/" + n + "_depth_" + deep + ".vmt") = []byte("\"patch\"\n{\n\t\"include\"\t\t\"materials/" + n + ".vmt\"\n\t\"insert\"\n\t{\n\t\t\"$waterdepth\"\t\t\"" + deep + "\"\n\t}\n}\n")
	}
	lumps[lLeafWaterData] = f
	f = nil
	low, high := blankCube(false), blankCube(true)
	black := func(n string) {
		*b.files.of("materials/" + b.home + "/" + n + ".vtf") = low
		*b.files.of("materials/" + b.home + "/" + n + ".hdr.vtf") = high
	}
	black("cubemapdefault")
	for _, c := range b.cubes {
		f.i32(int32of(c.at[0]), int32of(c.at[1]), int32of(c.at[2]), int32of(c.size))
		black("c" + c.spot)
	}
	lumps[lCubemaps] = f
	lumps[lPakfile] = b.pack()

	game := [2][]byte{b.propLump(), grown}
	at0 := [2]int{36, 36 + (len(game[0])+3)&^3}
	f = nil
	f.i32(2)
	for i, id := range [2]string{"prps", "prpd"} {
		f = append(f, id...)
		f.i16(0, [2]int32{9, 4}[i])
		f.i32(int32(at0[i]), int32(len(game[i])))
	}
	f = append(append(f, game[0]...), make([]byte, at0[1]-36-len(game[0]))...)
	lumps[lGame] = append(f, game[1]...)

	size := 1036
	var to [64]int
	for i, l := range lumps {
		if len(l) > 0 {
			size = (size + 3) &^ 3
			to[i] = size
			size += len(l)
		}
	}
	// The game lump stores places from the start of the file.
	for i := range game {
		g := lumps[lGame][4+i*16+8:]
		putI(g, int(le.Uint32(g))+to[lGame])
	}
	out := make([]byte, size)
	le.PutUint32(out, 0x50534256)
	putI(out[4:], 21)
	putI(out[1032:], int(int32of(b.version)))
	for i, l := range lumps {
		h := out[8+i*16:]
		putI(h, to[i])
		putI(h[4:], len(l))
		switch i {
		case lFaces, lLeafs:
			h[8] = 1
		case lOcclusion:
			h[8] = 2
		}
		copy(out[to[i]:], l)
	}
	return out
}

// limits are what the game itself can load, read out of its engine.dll. coarser says whether a coarser grid of light makes
// it less.
var limits = []struct {
	name            string
	lump, size, max int
	coarser         bool
}{
	{"brushes", lBrushes, 12, 8192, false}, {"brush sides", lBrushSides, 8, 65536, false}, {"brush entities", lModels, 48, 1024, false}, {"planes", lPlanes, 20, 65536, false},
	{"tree nodes", lNodes, 32, 65536, false}, {"leaves", lLeafs, 32, 65536, false}, {"faces", lFaces, 56, 65536, true}, {"corners", lVertexes, 12, 65536, true},
	{"edges of faces", lSurfedges, 4, 511999, true}, {"faces in leaves", lLeafFaces, 2, 65536, true}, {"brushes in leaves", lLeafBrushes, 2, 65536, false},
	{"texture placements", lTexinfo, 72, 12288, false}, {"textures", lTexdata, 32, 2048, false}, {"areas", lAreas, 8, 256, false}, {"area portals", lAreaPortals, 12, 1024, false}, {"displacements", lDispInfo, 176, 2048, false},
}

// tooMuch names the first thing there is too much of for the game.
func tooMuch(file []byte) (why string, coarser bool) {
	for _, l := range limits {
		if n := int(le.Uint32(file[12+l.lump*16:])) / l.size; n > l.max {
			return "it has too many " + l.name + " for the game, " + strconv.Itoa(n) + " of " + strconv.Itoa(l.max), l.coarser
		}
	}
	return "", false
}

// run builds the whole map.
func (b *builder) run() []byte {
	b.vertAt, b.edgeAt = map[int64]int32{}, map[uint64][2]int32{}
	b.edges, b.edgeNext = [][2]int32{{}}, []int32{-1}
	b.setup()
	b.vert(&vec{})
	// The one solid leaf that every shut place shares.
	b.leafs = []leaf{{contents: cSolid, water: -1}}
	for _, e := range b.ents {
		if len(b.of[e.uid]) > 0 && !e.is("func_occluder") {
			b.moving = append(b.moving, e.uid)
		}
	}
	planes := slices.Clip(b.planes.list)
	models := make([]*modeler, 1+len(b.moving))
	for i := range models {
		models[i] = &modeler{builder: b, planes: planes, world: i == 0}
		if i == 0 {
			models[i].list = b.of[0]
		} else {
			models[i].list = b.of[b.moving[i-1]]
		}
	}
	var rest sync.WaitGroup
	rest.Go(func() { parallel(b.threads, len(models)-1, func(_, i int) { models[i+1].prepare() }) })
	models[0].prepare()
	rest.Wait()
	for _, m := range models {
		m.commit(b)
	}
	out := b.file()
	b.rep.brushes, b.rep.faces, b.rep.leaves = len(b.works), len(b.faces), len(b.leafs)
	return out
}
