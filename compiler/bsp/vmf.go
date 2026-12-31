package main

import (
	"cmp"
	"errors"
	"math"
	"slices"
	"strings"
)

// mapData is a map as the compiler gets it: hidden parts gone, and of a key written twice only the last.
type mapData struct {
	objects      []*object
	world        []pair
	worldID      float64
	worldOutputs []output
}

func (d *mapData) entities() (out []*object) {
	for _, o := range d.objects {
		if !o.solid {
			out = append(out, o)
		}
	}
	return out
}

func readMap(threads int, s string) (*mapData, error) {
	root, cut := parseKV(s)
	if hides(s) {
		if cut = false; !dropHidden(&root) {
			var b strings.Builder
			writeKV(&b, root, 0)
			root, cut = parseKV(b.String())
		}
	}
	return build(threads, root, cut)
}

// hides tells whether a map may have something hidden in it: the word itself, or "visgroupshown" "0".
func hides(s string) bool {
	word := func(i int) bool {
		return i >= 0 && i < len(s) && (isDigit(s[i]) || s[i] == '_' || s[i]|32 >= 'a' && s[i]|32 <= 'z')
	}
	for i := 0; i < len(s); i++ {
		switch s[i] {
		case 'h', 'H':
			if startsWith(s[i:], "hidden") && !word(i-1) && !word(i+6) {
				return true
			}
		case '"':
			if startsWith(s[i:], `"visgroupshown"`) {
				k := i + 15
				for k < len(s) && isSpace(s[k]) {
					k++
				}
				if k > i+15 && strings.HasPrefix(s[k:], `"0"`) {
					return true
				}
			}
		}
	}
	return false
}

// dropHidden takes out hidden blocks. The TypeScript version then writes the text out and reads it again. That changes
// nothing as long as the name of every block is a plain word. If not it answers false, and the same is done here.
func dropHidden(root *[]kv) bool {
	gone := func(k kv) bool { return k.key == "hidden" }
	*root = slices.DeleteFunc(*root, gone)
	for i := range *root {
		if k := &(*root)[i]; k.block {
			k.kids = slices.DeleteFunc(k.kids, gone)
		}
	}
	return plain(*root)
}

func plain(l []kv) bool {
	for i := range l {
		k := &l[i]
		if !k.block {
			continue
		}
		if strings.HasPrefix(k.key, "//") || strings.HasPrefix(k.key, "[") || strings.ContainsFunc(k.key, func(c rune) bool { return c <= 32 || c == '{' || c == '}' }) || !plain(k.kids) {
			return false
		}
	}
	return true
}

func build(threads int, root []kv, cut bool) (*mapData, error) {
	d := &mapData{worldID: 1}
	type job struct {
		o    *object
		k    []kv
		drop bool
	}
	var jobs []job
	uid, saw := 1, false
	var groups []float64
	put := func(solid bool, parent int, k []kv) *object {
		o := &object{uid: uid, parent: parent, solid: solid}
		uid++
		jobs = append(jobs, job{o: o, k: k})
		return o
	}
	entity := func(k []kv) {
		e := put(false, 0, nil)
		for i := range k {
			n := &k[i]
			switch {
			case !n.block && n.key == "id":
				e.id = number(n.value)
			case !n.block:
				e.keys = append(e.keys, pair{n.key, n.value})
			case n.key == "solid":
				put(true, e.uid, n.kids)
			case n.key == "hidden":
				for _, h := range n.kids {
					if h.key == "solid" && h.block {
						put(true, e.uid, h.kids)
					}
				}
			case n.key == "connections":
				e.outputs = readOutputs(n.kids)
			case n.key != "editor":
				e.extra = append(e.extra, *n)
			}
		}
		e.keys = lastOf(e.keys)
		e.class = e.get("classname")
	}
	for i := range root {
		n := &root[i]
		switch {
		case n.key == "world" && n.block:
			saw = true
			for i := range n.kids {
				w := &n.kids[i]
				switch {
				case !w.block && w.key == "id":
					d.worldID = number(w.value)
				case !w.block:
					d.world = append(d.world, pair{w.key, w.value})
				case w.key == "solid":
					put(true, 0, w.kids)
				case w.key == "hidden":
					for _, h := range w.kids {
						if h.key == "solid" && h.block {
							put(true, 0, h.kids)
						}
					}
				case w.key == "group":
					if id := find(w.kids, "id"); id != nil && !id.block {
						groups = append(groups, number(id.value))
					}
				case w.key == "connections":
					d.worldOutputs = readOutputs(w.kids)
				}
			}
		case n.key == "entity" && n.block:
			entity(n.kids)
		case n.key == "hidden" && n.block:
			for _, h := range n.kids {
				if h.key == "entity" && h.block {
					entity(h.kids)
				}
			}
		}
	}
	parallel(threads, len(jobs), func(_, i int) {
		if j := &jobs[i]; j.o.solid {
			j.drop = !j.o.readSolid(j.k, cut)
		}
	})
	for i := range jobs {
		if !jobs[i].drop {
			d.objects = append(d.objects, jobs[i].o)
		}
	}
	if !saw && len(d.objects) == 0 {
		return nil, errors.New("This is not a map file: it has no world in it.")
	}
	if len(d.world) == 0 {
		d.world = []pair{{"classname", "worldspawn"}}
	}
	d.world = lastOf(d.world)
	// What has no number gets one that is free.
	free, freeSide := 0.0, 0.0
	for _, g := range groups {
		free = max(free, or0(g))
	}
	for _, o := range d.objects {
		free = max(free, or0(o.id))
		for i := range o.sides {
			freeSide = max(freeSide, or0(o.sides[i].id))
		}
	}
	for _, o := range d.objects {
		if or0(o.id) == 0 {
			free++
			o.id = free
		}
		for i := range o.sides {
			if s := &o.sides[i]; or0(s.id) == 0 {
				freeSide++
				s.id = freeSide
			}
		}
	}
	return d, nil
}

// lastOf keeps the last of each key.
func lastOf(keys []pair) []pair {
	var out []pair
	for i := range keys {
		again := false
		for j := i + 1; j < len(keys) && !again; j++ {
			again = len(keys[i].k) == len(keys[j].k) && lower(keys[i].k) == lower(keys[j].k)
		}
		if again && out == nil {
			out = append(make([]pair, 0, len(keys)), keys[:i]...)
		} else if !again && out != nil {
			out = append(out, keys[i])
		}
	}
	if out == nil {
		return keys
	}
	return out
}

func nums(s string) []float64 {
	w := words(s)
	if len(w) == 0 {
		return []float64{0}
	}
	n := make([]float64, len(w))
	for i := range w {
		n[i] = number(w[i])
	}
	return n
}

// numsTo reads at most len(to) numbers, and leaves the others as they are. Some characters count as spaces.
func numsTo(to []float64, s, skip string) {
	n := 0
	for i := 0; i < len(s) && n < len(to); {
		if isSpace(s[i]) || strings.IndexByte(skip, s[i]) >= 0 {
			i++
			continue
		}
		from := i
		for i < len(s) && !isSpace(s[i]) && strings.IndexByte(skip, s[i]) < 0 {
			i++
		}
		to[n] = number(s[from:i])
		n++
	}
	if n == 0 {
		to[0] = 0
	}
}

func readAxis(s string) axis {
	var m [5]float64
	numsTo(m[:], s, "[]")
	return axis{vec{or0(m[0]), or0(m[1]), or0(m[2])}, or0(m[3]), orElse(m[4], 0.25)}
}

func readSide(k []kv) side {
	s := side{u: axis{vec{1, 0, 0}, 0, 0.25}, v: axis{vec{0, -1, 0}, 0, 0.25}, lightmap: 16}
	for i := range k {
		n := &k[i]
		v := n.value
		switch n.key {
		case "id":
			s.id = number(v)
		case "plane":
			nan := math.NaN()
			p := [9]float64{nan, nan, nan, nan, nan, nan, nan, nan, nan}
			numsTo(p[:], v, "()")
			s.plane = [3]vec{{p[0], p[1], p[2]}, {p[3], p[4], p[5]}, {p[6], p[7], p[8]}}
		case "material":
			s.material = v
		case "uaxis":
			s.u = readAxis(v)
		case "vaxis":
			s.v = readAxis(v)
		case "lightmapscale":
			if s.lightmap = number(v); !finite(s.lightmap) {
				s.lightmap = 16
			}
		case "smoothing_groups":
			s.smoothing = or0(number(v))
		case "dispinfo":
			if n.block {
				s.disp = readDisp(n.kids)
			}
		}
	}
	return s
}

// readSolid answers false for a brush that is too damaged to keep.
func (o *object) readSolid(k []kv, cut bool) bool {
	var lists []*kv
	for i := range k {
		switch n := &k[i]; {
		case n.key == "id":
			o.id = number(n.value)
		case n.key == "side" && n.block:
			o.sides = append(o.sides, readSide(n.kids))
			lists = append(lists, find(n.kids, "vertices_plus"))
		}
	}
	broken := func(s side) bool {
		return slices.ContainsFunc(s.plane[:], func(p vec) bool { return !finite(p[0]) || !finite(p[1]) || !finite(p[2]) })
	}
	// Garbled numbers: the list of corners tells where the side was, when there is one.
	mended := false
	for i := range o.sides {
		if !broken(o.sides[i]) {
			continue
		}
		mended = true
		if l := lists[i]; l != nil && len(l.kids) >= 3 {
			for n := range 3 {
				o.sides[i].plane[n] = parseVec(l.kids[n].value)
			}
		}
	}
	if !mended {
		return !cut || len(o.sides) >= 4
	}
	o.sides = slices.DeleteFunc(o.sides, broken)
	return shapeOf(o.sides).valid
}

func readDisp(k []kv) *disp {
	val := func(n string) string {
		if e := find(k, n); e != nil {
			return e.value
		}
		return ""
	}
	rows := func(n string) (out []float64) {
		e := find(k, n)
		if e == nil {
			return nil
		}
		type row struct {
			n float64
			v string
		}
		var l []row
		for i := range e.kids {
			if r := &e.kids[i]; strings.HasPrefix(r.key, "row") {
				at := number(r.key[3:])
				if at != at || r.block {
					panic("a displacement has a row without a number")
				}
				l = append(l, row{at, r.value})
			}
		}
		slices.SortStableFunc(l, func(a, b row) int { return cmp.Compare(a.n, b.n) })
		for _, r := range l {
			out = append(out, nums(r.v)...)
		}
		return out
	}
	p := orElse(number(val("power")), 3)
	if p != math.Trunc(p) || p < 1 || p > 4 {
		return &disp{odd: true}
	}
	d := &disp{power: int(p), start: parseVec(strings.NewReplacer("[", " ", "]", " ").Replace(val("startposition"))), flags: "0"}
	if e := find(k, "flags"); e != nil && !e.block {
		d.flags = e.value
	}
	count := (1<<d.power + 1) * (1<<d.power + 1)
	vecs := func(n string) []vec {
		r, out := rows(n), make([]vec, count)
		for i := range min(len(r), count*3) {
			out[i/3][i%3] = or0(r[i])
		}
		return out
	}
	list := func(n string, count int, or float64) []float64 {
		r, out := rows(n), make([]float64, count)
		for i := copy(out, r); i < count; i++ {
			out[i] = or
		}
		return out
	}
	d.normals, d.distances, d.offsets, d.alphas, d.tags = vecs("normals"), list("distances", count, 0), vecs("offsets"), list("alphas", count, 0), list("triangle_tags", 2<<(2*d.power), 9)
	return d
}

func readOutputs(k []kv) (out []output) {
	for i := range k {
		if k[i].block {
			continue
		}
		sep := ","
		if strings.Contains(k[i].value, "\x1b") {
			sep = "\x1b"
		}
		p := strings.Split(k[i].value, sep)
		at := func(i int, d string) string {
			if i < len(p) {
				return p[i]
			}
			return d
		}
		o := output{k[i].key, p[0], at(1, ""), at(2, ""), at(3, "0"), "-1"}
		// A parameter may itself hold commas, so the ends are taken and the middle is joined.
		if n := len(p); n > 4 {
			o.delay, o.times = p[n-2], p[n-1]
			if n > 5 {
				o.param = strings.Join(p[2:n-2], sep)
			}
		}
		out = append(out, o)
	}
	return out
}
