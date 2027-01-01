package main

import (
	"fmt"
	"math"
	"slices"
	"strconv"
	"strings"
)

const (
	cSolid       = 1
	cWindow      = 2
	cGrate       = 8
	cSlime       = 0x10
	cWater       = 0x20
	cBlocklos    = 0x40
	cOpaque      = 0x80
	cAreaportal  = 0x8000
	cPlayerclip  = 0x10000
	cMonsterclip = 0x20000
	cOrigin      = 0x1000000
	cDetail      = 0x8000000
	cTranslucent = 0x10000000
	cLadder      = 0x20000000

	// See-through wherever a brush has them, water of any kind, and what counts on any of a brush's sides.
	seenThrough = cWindow | cGrate | cWater | cSlime
	wet         = cWater | cSlime
	united      = seenThrough | cLadder

	sSky     = 4
	sTrigger = 0x40
	sNodraw  = 0x80
	sHint    = 0x100
	sSkip    = 0x200
	sNolight = 0x400
)

// material is what the compiler has to know about one. density and thickness are NaN when nobody knows them.
type material struct {
	contents, flags    int32
	width, height      float64
	reflectivity       vec
	surfaceprop        string
	density, thickness float64
	mirror             []layer // reflects the nearest cubemap: its files, from its own down to the one that is not a patch
	bottom             string  // water: what its surface looks like from below
	grows              string  // what grows on it
	flat               string  // made for terrain: the file of what brushes wear in its place
}

type layer struct{ name, text string }

// model is what static props are made of.
type model struct {
	hulls [][]vec
	fixed bool
	list  string
}

// facing is a plane of the map. They come in pairs: the even one points along its longest axis, the odd one the other way.
type facing struct {
	plane
	kind int32
}

type planeList struct {
	list []facing
	at   map[int64][]int
}

func (l *planeList) find(n vec, d float64, on *vec) int {
	a := n.each(math.Abs)
	axis := 2
	if a[0] >= a[1] && a[0] >= a[2] {
		axis = 0
	} else if a[1] >= a[2] {
		axis = 1
	}
	m, e, kind := n.each(plus0), d, int32(axis+3)
	if a[axis] > 1-1e-6 {
		kind = int32(axis)
		m = vec{}
		m[axis] = sign(n[axis])
		if on != nil {
			e = m.dot(*on)
		}
	}
	if math.Abs(e-round(e)) < 0.01 {
		e = round(e)
	}
	back := 0
	if m[axis] < 0 {
		back = 1
		m, e = vec{0 - m[0], 0 - m[1], 0 - m[2]}, 0-e
	}
	// The closest plane that is the same but for rounding, as strict as vbsp: slopes that differ by more would open a slit between their brushes. One may sit just across the edge of its bucket.
	k, best, off := int64(round(e*50)), -1, math.Inf(1)
	for _, k := range [3]int64{k, k - 1, k + 1} {
		for _, i := range l.at[k] {
			p := &l.list[i]
			x, y, z, far := math.Abs(p.n[0]-m[0]), math.Abs(p.n[1]-m[1]), math.Abs(p.n[2]-m[2]), math.Abs(p.d-e)
			if by := (x+y+z)*1000 + far; x < 1e-5 && y < 1e-5 && z < 1e-5 && far < 0.01 && by < off {
				best, off = i, by
			}
		}
	}
	if best >= 0 {
		return best + back
	}
	i := len(l.list)
	l.list = append(l.list, facing{plane{m, e}, kind}, facing{plane{vec{0 - m[0], 0 - m[1], 0 - m[2]}, 0 - e}, kind})
	l.at[k] = append(l.at[k], i)
	return i + back
}

type texinfo struct {
	tex, light [8]float64
	flags      int32
	data       int
}

func (t *texinfo) dark() bool { return t.flags&(sNolight|sSky) != 0 }

type texdata struct {
	reflectivity  vec
	width, height float64
}

// work is a brush on its way into the file.
type work struct {
	o        *object
	index    int
	owner    int // the entity it belongs to, or 0
	door     int // an opening between areas, by its entity
	group    bool
	detail   bool
	contents int32
	shape    *shape
	sides    []wside
}

type wside struct {
	side    *side
	m       *material
	plane   int
	texinfo int
	under   int // water: its look from below, or -1
	flags   int32
	poly    []vec
}

func (w *work) holds(l []facing, p *vec, by float64) bool {
	for i := range w.sides {
		if !(l[w.sides[i].plane].at(p) <= by) {
			return false
		}
	}
	return true
}

func (w *work) planes(l []facing) []plane {
	o := make([]plane, len(w.sides))
	for i := range w.sides {
		o[i] = l[w.sides[i].plane].plane
	}
	return o
}

type disc struct {
	part dispPart
	work *work
}

type report struct {
	brushes, faces, leaves, clusters, portals int
	leakFrom                                  string
	leak                                      []vec
	warnings                                  []string
}

type cube struct {
	at   vec
	size float64
	spot string
}

type builder struct {
	threads int
	mats    map[string]*material
	models  map[string]*model
	growth  *growthList
	home    string // where the files of the map itself are kept
	real    string // the same with the real name in it, when home only stands in for it
	version float64

	data  *mapData
	ents  []*object
	byID  map[int]*object
	rep   report
	works []*work
	of    map[int][]*work // by owner
	discs []disc

	planes   planeList
	texinfo  []texinfo
	texdata  []texdata
	names    []string
	infoAt   map[[18]uint32]int
	dataAt   map[string]int
	blank    map[string]int
	lost     map[string]*material
	flats    map[string]*material
	files    ordered[string, []byte]
	pinned   map[float64]int
	cubes    []cube
	picked   map[float64]bool // sides that something names
	owners   [][]int
	nodes    []node
	leafs    []leaf
	faces    []face
	orig     []face
	ids      []float64
	outModel []outModel

	corners
	leafFaces, leafBrushes []int32
	prims                  []prim
	primIndex              []int32

	reach  box
	doors  []door
	pools  []*pool
	areas  int
	portal map[int]int
	moving []int    // the brush entities that get a model
	lights []string // a warning that comes before those of the overlays
	prt    []byte
}

func (b *builder) warn(f string, a ...any) {
	b.rep.warnings = append(b.rep.warnings, fmt.Sprintf(f, a...))
}

// ofBrushes are the brush entities whose brushes belong to the world.
func ofBrushes(e *object) bool { return e == nil || e.is(ofWorld...) }

// numbersIn reads a list of sides.
func numbersIn(s string) (out []float64) {
	for _, w := range words(s) {
		out = append(out, number(w))
	}
	return out
}

// setup sorts out what the brushes are made of and gives each side its plane and texture.
func (b *builder) setup() {
	b.hinge()
	b.planes = planeList{at: map[int64][]int{}}
	b.infoAt, b.dataAt, b.blank, b.lost, b.flats = map[[18]uint32]int{}, map[string]int{}, map[string]int{}, map[string]*material{}, map[string]*material{}
	b.pinned, b.of, b.portal, b.byID, b.picked = map[float64]int{}, map[int][]*work{}, map[int]int{}, map[int]*object{}, map[float64]bool{}
	b.ents = b.data.entities()
	fades := map[string]bool{}
	for _, e := range b.ents {
		b.byID[e.uid] = e
		if s := e.get("sides"); s != "" {
			for _, n := range numbersIn(s) {
				b.picked[n] = true
			}
		}
		switch {
		case e.is("env_cubemap"):
			for _, id := range numbersIn(e.get("sides")) {
				b.pinned[id] = len(b.cubes)
			}
			c := cube{at: e.vec("origin").each(math.Trunc), size: or0(number(e.get("cubemapsize")))}
			c.spot = text(c.at[0]) + "_" + text(c.at[1]) + "_" + text(c.at[2])
			b.cubes = append(b.cubes, c)
		case e.is("func_areaportalwindow"):
			if t := e.get("target"); t != "" {
				fades[lower(t)] = true
			}
		}
	}
	// What belongs to the world comes first.
	type job struct {
		o, owner *object
		own      vec
		sides    []side
		g        *shape
	}
	var jobs, others []job
	for _, o := range b.data.objects {
		if !o.solid {
			continue
		}
		j := job{o: o, owner: b.byID[o.parent]}
		if ofBrushes(j.owner) {
			jobs = append(jobs, j)
		} else {
			others = append(others, j)
		}
	}
	jobs = append(jobs, others...)
	parallel(b.threads, len(jobs), func(_, i int) {
		j := &jobs[i]
		j.sides = j.o.sides
		if !ofBrushes(j.owner) && !j.owner.is("func_occluder") {
			// What an entity is made of is kept around the entity's own origin.
			if j.own = j.owner.vec("origin"); !j.own.zero() {
				m := translation(j.own.mul(-1))
				j.sides = moved(j.sides, &m)
			}
		}
		if j.g = shapeOf(j.sides); j.g.valid {
			return
		}
		// A side given twice, or one that cuts nothing away, does not spoil the rest.
		var l []side
		for i, f := range j.g.faces {
			if len(f) > 0 {
				l = append(l, j.sides[i])
			}
		}
		if len(l) < len(j.sides) && len(l) > 3 {
			if h := shapeOf(l); h.valid {
				j.sides, j.g = l, h
			}
		}
	})
	for i := range jobs {
		j := &jobs[i]
		b.brush(j.o, j.owner, j.own, j.sides, j.g, fades)
	}
	for _, w := range b.works {
		b.of[w.owner] = append(b.of[w.owner], w)
	}
}

func (b *builder) brush(o, owner *object, own vec, from []side, g *shape, fades map[string]bool) {
	id := text(o.id)
	if !g.valid {
		b.warn("Brush %s has no proper shape and was left out.", id)
		return
	}
	part := owner != nil && owner.is(ofWorld...)
	detail := owner != nil && owner.is("func_detail")
	var contents int32
	sides := make([]wside, len(from))
	own2 := slices.Clone(from)
	discs := 0
	for i := range own2 {
		s := &own2[i]
		b.flatten(s)
		s.lightmap = max(1, orElse(math.Trunc(s.lightmap), 16))
		m := b.known(s.material)
		if i > 0 {
			contents |= m.contents & united
		} else {
			contents = m.contents
		}
		mid := middle(g.faces[i])
		sides[i] = wside{side: s, m: m, plane: b.planes.find(g.planes[i].n, g.planes[i].d, &mid), under: -1, flags: m.flags, poly: g.faces[i]}
		if s.disp != nil {
			discs++
		}
	}
	// What a brush is made of comes from its first side. Only see-through sides, liquids and ladders count wherever they are.
	if contents&seenThrough != 0 {
		contents = contents&^cSolid | cTranslucent
	}
	if contents&wet != 0 {
		contents &^= cDetail
	}
	if discs > 0 {
		// Of a brush with displacements only those are left. It is not solid itself, and its other sides are never seen.
		four := 0
		for i := range sides {
			if sides[i].side.disp != nil && len(sides[i].poly) == 4 {
				four++
			}
		}
		switch {
		case owner != nil && !detail:
			b.warn("Displacements only work in the world, so those of brush %s in %s were made flat.", id, owner.class)
		case four < discs:
			b.warn("A displacement of brush %s does not have four corners, so the brush was made flat.", id)
		default:
			for _, x := range sides {
				if x.side.disp == nil {
					continue
				}
				poly, step := reversed(x.poly), lightStep(x.side)
				long := func() float64 { u, v := dispSize(x.side.disp, poly, step); return float64(max(u, v) - 1) }
				if long() > mostSamples {
					// The step is cut to a whole number, so a spacing that ought to do can still be one too close. The
					// game then stops with "Bad surface extents".
					x.side.lightmap = math.Ceil(x.side.lightmap * long() / mostSamples)
					for step = lightStep(x.side); long() > mostSamples; step = lightStep(x.side) {
						x.side.lightmap++
					}
					b.warn("The displacement on side %s was given %s units between light samples, since the game takes at most %d of them along it.", text(x.side.id), text(x.side.lightmap), mostSamples)
				}
				x.texinfo = b.texOf(x.side, x.m, x.flags, b.mirrored(x.side, x.m, x.poly, &b.planes.list[x.plane].n, vec{}))
				p := dispPart{disp: x.side.disp, poly: poly, contents: contents, step: step}
				if contents == 0 {
					p.contents = cSolid
				}
				b.discs = append(b.discs, disc{p, &work{o: o, index: -1, sides: []wside{x}}})
			}
			return
		}
	}
	door, grouped := part && owner.is("func_areaportal", "func_areaportalwindow"), part && owner.is("func_viscluster")
	if door {
		contents = cAreaportal
	} else if grouped {
		contents = 0
	}
	// What an areaportal window fades to has to let the area behind it through.
	if owner != nil && len(fades) > 0 && fades[lower(owner.get("targetname"))] {
		contents = contents&^cSolid | cWindow | cTranslucent
	}
	// One that starts with a hint or skip is no detail, as in vbsp.
	switch {
	case detail:
		if sides[0].flags&(sHint|sSkip) == 0 {
			contents |= cDetail
		}
	case owner != nil && owner.is("func_ladder"):
		contents |= cLadder
	case part:
		contents &^= cDetail
	}
	// Clips are clips all over. No side of one is drawn, whatever it wears.
	clips := contents&(cPlayerclip|cMonsterclip) != 0
	if clips {
		for i := range sides {
			x := &sides[i]
			x.side.material, x.m, x.flags = sides[0].side.material, sides[0].m, sides[0].flags
		}
	}
	for i := range sides {
		x := &sides[i]
		if x.flags&sNodraw != 0 {
			x.texinfo = b.plainly(x.side, x.m, x.flags)
		} else {
			x.texinfo = b.texOf(x.side, x.m, x.flags, b.mirrored(x.side, x.m, x.poly, &b.planes.list[x.plane].n, own))
		}
	}
	if contents&(cWater|cWindow|cGrate) == cWater && !detail {
		for i := range sides {
			if x := &sides[i]; x.m.bottom != "" {
				x.under = b.texOf(x.side, b.known(x.m.bottom), x.flags, x.m.bottom)
			}
		}
	}
	// What can be walked into and is neither glass nor water shows its sides from within too.
	if contents&(cSolid|cWindow|cGrate) == 0 && (contents&cSlime != 0 || contents&cWater == 0 && contents&(cBlocklos|cOpaque) != 0) {
		for i := range sides {
			if x := &sides[i]; x.flags&sNodraw == 0 && x.under < 0 {
				x.under = x.texinfo
			}
		}
	}
	w := &work{o: o, index: len(b.works), group: grouped, contents: contents, shape: g, sides: sides}
	if door {
		w.door = owner.uid
	}
	if owner != nil && !part {
		w.owner = owner.uid
	}
	w.detail = contents&cDetail != 0 && (owner == nil || part || clips)
	b.works = append(b.works, w)
}

func (b *builder) known(n string) *material {
	if m := b.flats[n]; m != nil {
		return m
	}
	if m := b.mats[n]; m != nil {
		return m
	}
	m := b.lost[n]
	if m == nil {
		b.warn("The material %s was not found.", n)
		m = &material{contents: cSolid, flags: sNolight, surfaceprop: "default", density: math.NaN(), thickness: math.NaN()}
		b.lost[n] = m
	}
	return m
}

func (b *builder) dataOf(as string, m *material) int {
	name := slashes(as)
	l := lower(name)
	d, ok := b.dataAt[l]
	if !ok {
		d = len(b.texdata)
		b.dataAt[l] = d
		b.names = append(b.names, name)
		b.texdata = append(b.texdata, texdata{m.reflectivity, m.width, m.height})
	}
	return d
}

func (b *builder) texOf(s *side, m *material, flags int32, as string) int {
	t := texinfo{flags: flags, data: b.dataOf(as, m)}
	for i, a := range [2]*axis{&s.u, &s.v} {
		for k, x := range a.axis {
			t.tex[i*4+k], t.light[i*4+k] = x/a.scale, x/s.lightmap
		}
		t.tex[i*4+3], t.light[i*4+3] = a.shift, float64(a.shift*a.scale)/s.lightmap
	}
	var k [18]uint32
	odd := false
	put := func(i int, x float64) {
		k[i] = math.Float32bits(float32(plus0(x)))
		odd = odd || x != x
	}
	for i := range 8 {
		put(i, t.tex[i])
		put(8+i, t.light[i])
	}
	put(16, float64(t.data))
	put(17, float64(flags))
	if i, ok := b.infoAt[k]; ok && !odd {
		return i
	}
	b.infoAt[k] = len(b.texinfo)
	b.texinfo = append(b.texinfo, t)
	return len(b.texinfo) - 1
}

// plainly is for what nobody sees: how its texture lies does not matter.
func (b *builder) plainly(s *side, m *material, flags int32) int {
	k := lower(s.material) + "," + strconv.Itoa(int(flags))
	i, ok := b.blank[k]
	if !ok {
		i = b.texOf(s, m, flags, s.material)
		b.blank[k] = i
	}
	return i
}

// mirrored gives a surface that reflects a copy of its material for the nearest cubemap in front of it.
func (b *builder) mirrored(s *side, m *material, poly []vec, n *vec, off vec) string {
	if len(m.mirror) == 0 || len(b.cubes) == 0 || len(poly) < 3 {
		return s.material
	}
	c := middle(poly).add(off)
	best, ok := b.pinned[s.id]
	if !ok {
		best = -1
	}
	near := inf
	// With none in front, the nearest one behind has to do.
	for _, back := range [2]bool{false, true} {
		if best >= 0 {
			break
		}
		for i := range b.cubes {
			q := &b.cubes[i].at
			if d := q.dist(c); d < near && (back || n.dot(q.sub(c)) > -0.01) {
				near, best = d, i
			}
		}
	}
	spot := b.cubes[best].spot
	as := func(x string) string { return b.home + "/" + lower(x) + "_" + spot }
	seen := b.home + "/c" + spot
	for i, f := range m.mirror {
		p := "materials/" + as(f.name) + ".vmt"
		if b.files.has(p) {
			continue
		}
		t := "\"patch\"\n{\n\t\"include\"\t\t\"materials/" + f.name + ".vmt\"\n\t\"replace\"\n\t{\n\t\t\"$envmap\"\t\t\"" + seen + "\"\n\t}\n}\n"
		if i+1 < len(m.mirror) {
			t = swapWord(including(f.text, "materials/"+as(m.mirror[i+1].name)+".vmt"), "env_cubemap", seen)
		}
		*b.files.of(p) = []byte(t)
	}
	return as(m.mirror[0].name)
}

// including changes the file that a patch includes.
func including(s, to string) string {
	for i := range len(s) {
		if !startsWith(s[i:], "include") {
			continue
		}
		k := i + 7
		if k < len(s) && s[k] == '"' {
			k++
		}
		from := k
		for k < len(s) && isSpace(s[k]) {
			k++
		}
		if k == from || k == len(s) {
			continue
		}
		if s[k] == '"' {
			if q := strings.IndexByte(s[k+1:], '"'); q >= 0 {
				return s[:k] + `"` + to + s[k+1+q:]
			}
		}
		e := k
		for e < len(s) && !isSpace(s[e]) {
			e++
		}
		return s[:k] + `"` + to + `"` + s[e:]
	}
	return s
}

// swapWord puts to in place of every word, which is in small letters. As in JavaScript, $ in it can have a meaning.
func swapWord(s, word, to string) string {
	var o strings.Builder
	at := 0
	for i := 0; i+len(word) <= len(s); {
		if !startsWith(s[i:], word) {
			i++
			continue
		}
		o.WriteString(s[at:i])
		for k := 0; k < len(to); k++ {
			if to[k] == '$' && k+1 < len(to) {
				switch to[k+1] {
				case '$':
					o.WriteByte('$')
				case '&':
					o.WriteString(s[i : i+len(word)])
				case '`':
					o.WriteString(s[:i])
				case '\'':
					o.WriteString(s[i+len(word):])
				default:
					o.WriteByte('$')
					continue
				}
				k++
				continue
			}
			o.WriteByte(to[k])
		}
		i += len(word)
		at = i
	}
	return o.String() + s[at:]
}

// flatten: blends of two textures are for terrain. On a brush there is nothing to blend by, so it wears the first of them.
func (b *builder) flatten(s *side) {
	if s.disp != nil {
		return
	}
	m := b.mats[s.material]
	if m == nil || m.flat == "" {
		return
	}
	n := b.home + "/" + slashes(lower(s.material)) + "_wvt_patch"
	if b.flats[n] == nil {
		c := *m
		c.flat = ""
		if m.mirror != nil {
			c.mirror = []layer{{n, m.flat}}
		}
		b.flats[n] = &c
		*b.files.of("materials/" + n + ".vmt") = []byte(m.flat)
	}
	s.material = n
}

// hinge takes out the brushes that only mark what an entity turns around, and puts the entity's origin there.
func (b *builder) hinge() {
	marks := func(o *object) bool {
		if !o.solid || len(o.sides) == 0 {
			return false
		}
		m := b.mats[o.sides[0].material]
		return m != nil && m.contents&cOrigin != 0
	}
	if !slices.ContainsFunc(b.data.objects, marks) {
		return
	}
	by, at := map[int]*object{}, map[int]vec{}
	for _, o := range b.data.objects {
		if !o.solid {
			by[o.uid] = o
		}
	}
	var out []*object
	for _, o := range b.data.objects {
		if !marks(o) {
			out = append(out, o)
		} else if ofBrushes(by[o.parent]) {
			b.warn("Brush %s marks an origin, but belongs to no entity that has one, so it was left out.", text(o.id))
		} else {
			x := shapeOf(o.sides).box
			at[o.parent] = vec{(x.min[0] + x.max[0]) / 2, (x.min[1] + x.max[1]) / 2, (x.min[2] + x.max[2]) / 2}
		}
	}
	for i, o := range out {
		p, ok := at[o.uid]
		if o.solid || !ok {
			continue
		}
		c := *o
		c.keys = []pair{{"origin", p.String()}}
		for _, k := range o.keys {
			if !same(k.k, "origin") {
				c.keys = append(c.keys, k)
			}
		}
		out[i] = &c
	}
	d := *b.data
	d.objects = out
	b.data = &d
}
