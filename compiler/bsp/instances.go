package main

import (
	"math"
	"slices"
	"strconv"
	"strings"
)

// Puts the instances of a map in place, as vbsp does: one after the other, with those inside others looked up from the
// main map as well.

// ofWorld are the brush entities whose brushes become part of the world.
var ofWorld = []string{"func_detail", "func_areaportal", "func_areaportalwindow", "func_viscluster"}

// call is an instance as others call it. relays is what goes in and out through its proxy, in its order.
type call struct {
	fix    func(string) string
	relays []string
	proxy  string
}

func (c *call) relay(s string) int {
	c.relays = append(c.relays, s)
	return len(c.relays)
}

// mostInstances is where to stop. An instance that holds itself would never end.
const mostInstances = 20000

func near6(x float64) float64 {
	if r := round(x); math.Abs(x-r) < 1e-4 {
		return plus0(r)
	}
	return plus0(number(fixed(x, 6)))
}

// variable is a name that an instance has filled in.
type variable struct{ name, low, to string }

func swapAll(vars []variable, s string) string {
	for i := range vars {
		v := &vars[i]
		if !strings.Contains(lower(s), v.low) {
			continue
		}
		l := lower(s)
		var b strings.Builder
		for {
			k := strings.Index(l, v.low)
			if k < 0 {
				break
			}
			b.WriteString(s[:k] + v.to)
			s, l = s[k+len(v.low):], l[k+len(v.low):]
		}
		s = b.String() + s
	}
	return s
}

// wordThen splits a text into its first words and the rest of its line.
func wordThen(s string, n int) (first, rest string, ok bool) {
	s = trim(s)
	for i := range n {
		k := 0
		for k < len(s) && !isSpace(s[k]) {
			k++
		}
		if k == 0 || k == len(s) {
			return "", "", false
		}
		if i == 0 {
			first = s[:k]
		}
		s = trim(s[k:])
	}
	return first, s, !strings.ContainsAny(s, "\r\n")
}

func numbered(k, name string) bool {
	return len(k) > len(name) && startsWith(k, name) && !strings.ContainsFunc(k[len(name):], func(c rune) bool { return c < '0' || c > '9' })
}

// instanceCall splits "instance:name;input".
func instanceCall(s string) (name, what string, ok bool) {
	if !startsWith(s, "instance:") {
		return
	}
	name, what, ok = strings.Cut(s[9:], ";")
	return name, what, ok && name != "" && what != "" && !strings.ContainsAny(what, "\r\n")
}

func turnedBy(turn *mat, v string) string {
	m := compose(*turn, turnOf(parseVec(v)))
	return m.angles().each(func(x float64) float64 {
		if x = near6(x); x > 180 {
			return x - 360
		} else if x < -180 {
			return x + 360
		}
		return x
	}).String()
}

func flatten(threads int, data *mapData, ask func(string) *mapData, lists func() *fgd) (*mapData, []string) {
	if !slices.ContainsFunc(data.objects, func(o *object) bool { return !o.solid && o.is("func_instance") }) {
		return data, nil
	}
	var missing texts
	var solids, ents []*object
	uid, id, sideID := 1, 1.0, 1.0
	for _, o := range data.objects {
		uid, id = max(uid, o.uid+1), max(id, o.id+1)
		if o.solid {
			for i := range o.sides {
				sideID = max(sideID, o.sides[i].id+1)
			}
			solids = append(solids, o)
		} else {
			ents = append(ents, o)
		}
	}
	types := map[string]map[string]string{}
	typesOf := func(c string) map[string]string {
		c = lower(c)
		t, ok := types[c]
		if !ok {
			t = map[string]string{}
			if f := lists(); f != nil {
				if c := f.class(c); c != nil {
					for _, k := range c.keys {
						t[k.name] = k.kind
					}
				}
			}
			types[c] = t
		}
		return t
	}
	type link struct {
		from string
		call *call
		out  output
	}
	type job struct {
		o    *object
		m    *mat
		vars []variable
		ids  map[float64]float64
	}
	var links []link
	var jobs []job
	byName, done, count := map[string]*call{}, map[*object]bool{}, 0
	for i := 0; i < len(ents) && i < mostInstances; i++ {
		e := ents[i]
		if !e.is("func_instance") {
			continue
		}
		done[e] = true
		file := e.get("file")
		if file == "" {
			continue
		}
		inner := ask(file)
		if inner == nil {
			missing.add(file)
			continue
		}
		count++
		turn := parseVec(e.getOr("angles", "0 0 0"))
		turnM := turnOf(turn)
		at := compose(translation(parseVec(e.getOr("origin", "0 0 0"))), turnM)
		turned := false
		for _, x := range turn {
			turned = turned || math.Mod(x, 360) != 0
		}
		target := e.get("targetname")
		name, style := target, or0(number(e.getOr("fixup_style", "0")))
		if name == "" {
			name = "InstanceAuto" + strconv.Itoa(count)
		}
		fix := func(n string) string {
			switch {
			case n == "" || n[0] == '@' || n[0] == '!' || style == 2:
				return n
			case style == 1:
				return n + "-" + name
			}
			return name + "-" + n
		}
		c := &call{fix: fix}
		byName[lower(name)] = c
		// What the instance itself says to use when nothing is filled in.
		var given, parms, vars []variable
		for _, o := range inner.objects {
			if o.solid || !o.is("func_instance_parms") {
				continue
			}
			for _, k := range o.keys {
				if numbered(k.k, "parm") {
					if n, v, ok := wordThen(k.v, 2); ok {
						parms = append(parms, variable{n, lower(n), v})
					}
				}
			}
		}
		for _, k := range e.keys {
			if numbered(k.k, "replace") {
				if n, v, ok := wordThen(k.v, 1); ok {
					given = append(given, variable{n, lower(n), v})
				}
			}
		}
		has := func(l []variable, n string) bool {
			return slices.ContainsFunc(l, func(v variable) bool { return v.low == n })
		}
		// Of two for one name the last counts. ??? is what Hammer writes for one nobody filled in.
		for i, v := range given {
			if !has(given[i+1:], v.low) && !(v.to == "???" && has(parms, v.low)) {
				vars = append(vars, v)
			}
		}
		for _, p := range parms {
			if !has(vars, p.low) {
				vars = append(vars, p)
			}
		}
		// Longer names first, so that $a does not eat the start of $ab.
		slices.SortStableFunc(vars, func(a, b variable) int { return len(b.name) - len(a.name) })
		swap := func(s string) string { return swapAll(vars, s) }
		block, holder := i+1, map[int]*object{}
		uids, sideIDs := map[int]int{0: 0}, map[float64]float64{}
		for _, o := range inner.objects {
			if !o.solid {
				holder[o.uid] = o
				uids[o.uid] = uid
				uid++
				continue
			}
			for i := range o.sides {
				sideIDs[o.sides[i].id] = sideID
				sideID++
			}
		}
		for _, o := range inner.objects {
			if !o.solid {
				continue
			}
			// The game turns an entity by its angles, so its brushes are only moved.
			m := &at
			if h := holder[o.parent]; h != nil && !h.is(ofWorld...) && turned {
				mid := parseVec(h.getOr("origin", "0 0 0"))
				t := translation(at.point(mid).sub(mid))
				m = &t
			}
			made := &object{uid: uid, id: id, parent: uids[o.parent], solid: true, sides: o.sides, block: block}
			uid++
			id++
			solids = append(solids, made)
			jobs = append(jobs, job{made, m, vars, sideIDs})
		}
		for _, o := range inner.objects {
			if o.solid || o.is("func_instance_parms") {
				continue
			}
			class := swap(o.class)
			t := typesOf(class)
			keys := make([]pair, 0, len(o.keys)+2)
			if _, ok := o.key("origin"); !ok {
				keys = append(keys, pair{"origin", at.shift().String()})
			}
			if _, ok := o.key("angles"); !ok && turned {
				keys = append(keys, pair{"angles", turnedBy(&turnM, "0 0 0")})
			}
			proxyName, named := "", false
			for _, k := range o.keys {
				v, low := swap(k.v), lower(k.k)
				kind := t[low]
				switch low {
				case "origin":
					kind = "origin"
				case "angles":
					kind = "angle"
				case "targetname":
					kind = "target_source"
				}
				point := func(p string) string { return at.point(parseVec(p)).each(near6).String() }
				switch {
				case kind == "target_source" || kind == "target_destination" || kind == "target_name_or_class" || kind == "filterclass" || kind == "pointentityclass":
					if f := lists(); kind != "target_name_or_class" || f == nil || f.class(lower(v)) == nil {
						v = fix(v)
					}
				case kind == "angle_negative_pitch":
					if turned && hasDigit(v) {
						v = text(plus0(-parseVec(turnedBy(&turnM, text(-startNumber(v))+" 0 0"))[0]))
					}
				case kind == "angle":
					if turned {
						v = turnedBy(&turnM, v)
					}
				case low == "basisu" || low == "basisv" || low == "basisnormal":
					v = at.point(parseVec(v)).sub(at.shift()).each(near6).String()
				case kind == "origin" || kind == "vecline" || kind == "axis" || low == "basisorigin":
					l := strings.Split(v, ",")
					for i, p := range l {
						if hasDigit(p) {
							l[i] = point(p)
						}
					}
					v = strings.Join(l, ", ")
				case kind == "sidelist" || low == "sides":
					l := words(v)
					for i, x := range l {
						if n, ok := sideIDs[number(x)]; ok {
							l[i] = text(n)
						}
					}
					v = strings.Join(l, " ")
				}
				if low == "targetname" && !named {
					proxyName, named = v, true
				}
				keys = append(keys, pair{k.k, v})
			}
			made := &object{uid: uids[o.uid], id: id, keys: keys, extra: o.extra, class: class, block: block, outputs: make([]output, len(o.outputs))}
			id++
			proxy := same(class, "func_instance_io_proxy")
			for i, x := range o.outputs {
				if proxy && same(x.name, "onproxyrelay") && target != "" {
					c.proxy = proxyName
					x.name += strconv.Itoa(c.relay(lower(fix(swap(x.target)) + ";" + swap(x.input))))
				}
				x.target, x.input, x.param, x.delay, x.times = fix(swap(x.target)), swap(x.input), swap(x.param), swap(x.delay), swap(x.times)
				made.outputs[i] = x
			}
			ents = append(ents, made)
		}
		for _, x := range e.outputs {
			if n, what, ok := instanceCall(x.name); ok {
				x.name = what
				links = append(links, link{lower(fix(n)), c, x})
			}
		}
	}
	parallel(threads, len(jobs), func(_, i int) {
		j := &jobs[i]
		j.o.sides = moved(j.o.sides, j.m)
		for i := range j.o.sides {
			s := &j.o.sides[i]
			s.id = j.ids[s.id]
			s.material = swapAll(j.vars, s.material)
		}
	})
	// Outputs that reach into an instance, or come out of one, now name what is inside.
	into := func(x output) output {
		n, what, ok := instanceCall(x.input)
		c := byName[lower(x.target)]
		if !ok || c == nil {
			return x
		}
		if k := slices.Index(c.relays, lower(c.fix(n)+";"+what)); k >= 0 && c.proxy != "" {
			x.target, x.input = c.proxy, "OnProxyRelay"+strconv.Itoa(k+1)
		} else {
			x.target, x.input = c.fix(n), what
		}
		return x
	}
	out, routed, named := map[string][]output{}, map[string]*call{}, map[string][]*object{}
	for _, e := range ents {
		n := lower(e.get("targetname"))
		named[n] = append(named[n], e)
	}
	// What an instance sends out goes through its proxy when the entity inside is wired to it, and straight there
	// otherwise.
	for _, l := range links {
		if l.call.proxy == "" {
			l.call.proxy = l.call.fix("proxy")
		}
		wired := slices.ContainsFunc(named[l.from], func(e *object) bool {
			return slices.ContainsFunc(e.outputs, func(x output) bool {
				return lower(x.name) == lower(l.out.name) && lower(x.target) == lower(l.call.proxy) && same(x.input, "proxyrelay")
			})
		})
		if !wired {
			out[l.from] = append(out[l.from], l.out)
			continue
		}
		k := lower(l.from + ";" + l.out.name)
		n := slices.Index(l.call.relays, k) + 1
		if n == 0 {
			n = l.call.relay(k)
		}
		routed[k] = l.call
		p := lower(l.call.proxy)
		l.out.name = "OnProxyRelay" + strconv.Itoa(n)
		out[p] = append(out[p], l.out)
	}
	viaProxy := func(from string, x output) output {
		k := lower(from + ";" + x.name)
		if c := routed[k]; c != nil && lower(x.target) == lower(c.proxy) && same(x.input, "proxyrelay") {
			x.input = "OnProxyRelay" + strconv.Itoa(slices.Index(c.relays, k)+1)
		}
		return x
	}
	// Each instance in one go: its own brushes first, then its entities.
	var objects []*object
	world, kids, shown := map[int][]*object{}, map[int][]*object{}, -1
	for _, s := range solids {
		if s.parent == 0 {
			world[s.block] = append(world[s.block], s)
		} else {
			kids[s.parent] = append(kids[s.parent], s)
		}
	}
	upTo := func(b int) {
		for shown < b {
			shown++
			objects = append(objects, world[shown]...)
		}
	}
	for _, e := range ents {
		upTo(e.block)
		if done[e] {
			continue
		}
		n := e.get("targetname")
		c := *e
		c.outputs = make([]output, 0, len(e.outputs))
		for _, x := range e.outputs {
			c.outputs = append(c.outputs, into(viaProxy(n, x)))
		}
		for _, x := range out[lower(n)] {
			c.outputs = append(c.outputs, into(x))
		}
		objects = append(append(objects, &c), kids[e.uid]...)
	}
	upTo(len(ents))
	flat := *data
	flat.objects = objects
	return &flat, missing.list
}
