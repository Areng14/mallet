//go:build windows

package main

import (
	"embed"
	"fmt"
	"math"
	"slices"
	"strings"
	"unsafe"
)

//go:embed shaders/*.dxil
var blobs embed.FS

const (
	itemsMost = 1 << 20    // Points of one batch.
	groupsMax = 65535 * 64 // Points one dispatch can cover.
	unitsMost = 256        // Lights or rays each point does in one dispatch.
)

// tracer runs passes of one scene on one card.
type tracer struct {
	g       *gpu
	s       *scene
	a       *accel
	target  float64 // Milliseconds one dispatch should take.
	counted bool    // Count rays. Slower, so never while timing.
	pipes   map[string]*com
	paces   map[string]*pace
	held    map[string]*buffer
	batch   *kept
	stop    func() bool
	on      func(part float64)
}

// pace learns how fast a card is at one kind of work and decides how much to send at once. It only cuts work up: the answer is the same for any pace.
type pace struct {
	rate  float64 // Points times units a millisecond. 0 until the first piece has come back.
	units int
}

// kept is the last batch of a part that leaves its results on the card. Bounces ask for the same points again and again.
type kept struct {
	points []point
	runs   []gpuRun
	bufs   [3]*buffer
}

func (t *tracer) forget() {
	if t.batch != nil {
		for _, b := range t.batch.bufs {
			t.g.give(b)
		}
		t.batch = nil
	}
}

func newTracer(g *gpu, s *scene) (*tracer, error) {
	a, err := g.build(s)
	t := &tracer{g: g, s: s, a: a, target: 10, pipes: map[string]*com{}, paces: map[string]*pace{}, held: map[string]*buffer{}}
	if err != nil {
		t.close()
		return nil, err
	}
	for _, x := range []struct {
		name string
		data []byte
	}{{"tris", bytesOf(s.tris)}, {"extra", bytesOf(s.extra)}} {
		if err := t.hold(x.name, x.data); err != nil {
			t.close()
			return nil, err
		}
	}
	return t, nil
}

func (t *tracer) close() {
	t.forget()
	for _, p := range t.pipes {
		p.release()
	}
	for _, b := range t.held {
		t.g.free(b)
	}
	t.g.freeAccel(t.a)
}

func (t *tracer) hold(name string, data []byte) error {
	if t.held[name] != nil {
		return nil
	}
	b, err := t.g.upload(name, data)
	if err == nil {
		t.held[name] = b
	}
	return err
}

func (t *tracer) drop(name string) {
	t.g.free(t.held[name])
	delete(t.held, name)
}

// early is a program that is made before anything asks for it.
type early struct {
	done chan struct{}
	pipe *com
}

// prepare starts making programs while other work goes on. One that fails is made again when it is needed, so that the error comes up there.
func (g *gpu) prepare(names ...string) {
	if g.info != nil || g.rootFrom(names[0]) != nil {
		return
	}
	g.early = map[string]*early{}
	next := make(chan string, len(names))
	for _, n := range names {
		g.early[n] = &early{done: make(chan struct{})}
		next <- n
	}
	close(next)
	list := g.early
	for range 3 {
		go func() {
			for n := range next {
				list[n].pipe, _ = g.program(n)
				close(list[n].done)
			}
		}()
	}
}

// rootFrom reads the root signature, which all shaders carry.
func (g *gpu) rootFrom(name string) error {
	if g.root != nil {
		return nil
	}
	code, err := blobs.ReadFile("shaders/" + name + ".dxil")
	if err != nil {
		return fmt.Errorf("the shader %s was not built in", name)
	}
	return g.fail("root signature", g.dev.call(16, 0, uintptr(unsafe.Pointer(&code[0])), uintptr(len(code)), uintptr(unsafe.Pointer(&iidRoot)), uintptr(unsafe.Pointer(&g.root))))
}

func (g *gpu) program(name string) (*com, error) {
	code, err := blobs.ReadFile("shaders/" + name + ".dxil")
	if err != nil {
		return nil, fmt.Errorf("the shader %s was not built in", name)
	}
	d := &struct {
		root   *com
		code   *byte
		size   uintptr
		node   uint32
		cached uintptr
		clen   uintptr
		flags  uint32
	}{root: g.root, code: &code[0], size: uintptr(len(code))}
	var p *com
	err = g.fail("the program "+name, g.dev.call(11, uintptr(unsafe.Pointer(d)), uintptr(unsafe.Pointer(&iidPipeline)), uintptr(unsafe.Pointer(&p))))
	return p, err
}

// pipeline makes the program for a shader, or takes the one that was made early.
func (t *tracer) pipeline(name string) (*com, error) {
	if p := t.pipes[name]; p != nil {
		return p, nil
	}
	if e := t.g.early[name]; e != nil {
		<-e.done
		if e.pipe != nil {
			t.pipes[name], e.pipe = e.pipe, nil
			return t.pipes[name], nil
		}
	}
	if err := t.g.rootFrom(name); err != nil {
		return nil, err
	}
	p, err := t.g.program(name)
	if err != nil {
		return nil, err
	}
	t.pipes[name] = p
	return p, nil
}

// job is the constants of a dispatch, in the order of `Job` in common.hlsl.
type job struct {
	item0, items, first, count, fresh, strata, sun0, suns, glow, seed uint32
	spare                                                             [6]uint32
}

// gpuRun matches `Run` in common.hlsl.
type gpuRun struct{ first, place, face, out, light, lights, sets, stride uint32 }

// bindings are what a dispatch reads, by the number of the register, and what it writes.
type bindings struct {
	read    [17]*buffer
	out     *buffer
	counter *buffer
}

func (t *tracer) dispatch(name string, pipe *com, b *bindings, j job, points int) (float64, error) {
	return t.g.run(name, func(l *com) {
		l.call(29, uintptr(unsafe.Pointer(t.g.root)))
		l.call(25, uintptr(unsafe.Pointer(pipe)))
		l.call(35, 0, 16, uintptr(unsafe.Pointer(&j)), 0)
		for i, x := range b.read {
			if x != nil {
				l.call(39, uintptr(i+1), uintptr(x.addr))
			}
		}
		l.call(41, 18, uintptr(b.out.addr))
		if b.counter != nil {
			l.call(41, 19, uintptr(b.counter.addr))
		}
		l.call(14, uintptr((points+63)/64), 1, 1)
		settle(l, nil)
	})
}

// sweep does units `from` to `to` of every point, in pieces that take about as long as they should. `live` says how many points still have work at a unit.
func (t *tracer) sweep(name string, pipe *com, b *bindings, j job, fresh bool, from, to int, live func(unit int) int, on func(done float64)) error {
	p := t.paces[name]
	if p == nil {
		p = &pace{units: 1}
		t.paces[name] = p
	}
	for f := from; f < to; {
		n := live(f)
		if n == 0 {
			break
		}
		budget := func() float64 {
			if p.rate == 0 {
				return 4096
			}
			return p.rate * t.target
		}
		// More units at once while the points alone do not fill a piece, fewer when only few points fit.
		if w := budget(); float64(n*p.units*2) <= w && p.units < unitsMost {
			p.units *= 2
		} else if w/float64(p.units) < 16384 && float64(n) > w/float64(p.units) && p.units > 1 {
			p.units /= 2
		}
		units := min(p.units, to-f)
		for at := 0; at < n; {
			if t.stop != nil && t.stop() {
				return errStopped
			}
			many := min(max(64, int(budget()/float64(units))&^63), n-at, groupsMax)
			j.item0, j.items, j.first, j.count, j.fresh = uint32(at), uint32(at+many), uint32(f), uint32(units), 0
			if fresh {
				j.fresh = 1
			}
			ms, err := t.dispatch(name, pipe, b, j, many)
			if err != nil {
				return err
			}
			// Grow slowly, shrink at once. Pieces too short to time say little.
			rate := float64(many*units) / max(ms, 0.01)
			switch {
			case p.rate == 0:
				p.rate = rate / 4
			case rate > p.rate:
				p.rate = min(rate, p.rate*1.6)
			case ms > 0.5:
				p.rate = rate
			}
			at += many
		}
		f, fresh = f+units, false
		if on != nil {
			on(float64(f-from) / float64(to-from))
		}
	}
	return nil
}

// part is one kind of work a pass is made of.
type part struct {
	shader   string
	runs     []run
	units    int  // How many each point has at most.
	byLights bool // Units are the run's own lights: runs with the most come first.
	from     int
	stride   func(r *run) int // Numbers a point needs on the card.
	job      job
	read     [17]*buffer
	list     []uint32
	per      int                                // How many places in the list of points one point of a run takes: 1, or 2 for vertices of props.
	direct   *buffer                            // Results are added to this buffer of the card and stay there.
	again    bool                               // The same points come back soon, so they are left on the card.
	finish   func(r *run, k int, got []float32) // Takes the results of the run's point `k`.
}

func (t *tracer) name(base string, v, b, p bool, order string, skip ...bool) string {
	n := base
	for _, c := range order {
		on := map[rune]bool{'v': v, 'b': b, 'p': p, 'c': t.counted, 's': len(skip) > 0 && skip[0]}[c]
		n += fmt.Sprintf("_%c%d", c, map[bool]int{true: 1}[on])
	}
	return n
}

// batchRun is a piece of a run that fits a batch.
type batchRun struct {
	r    *run
	from int
	n    int
}

// do runs one part in batches that fit the card's memory.
func (t *tracer) do(p *part, points []point, done func(part float64)) (rays uint64, err error) {
	g := t.g
	runs, per := p.runs, max(1, p.per)
	if p.byLights {
		runs = slices.Clone(runs)
		slices.SortStableFunc(runs, func(a, b run) int { return int(b.Lights) - int(a.Lights) })
	}
	total, before := 0, 0
	for i := range runs {
		total += int(runs[i].Count)
	}
	if total == 0 {
		return 0, nil
	}
	pipe, err := t.pipeline(p.shader)
	if err != nil {
		return 0, err
	}
	widest := 1
	for i := range runs {
		widest = max(widest, p.stride(&runs[i]))
	}
	// A quarter of what is free, so that a small card works through smaller batches.
	window := min(g.room()/4, 256<<20)
	most := min(itemsMost, int(window/uint64(widest*4+32*per+8)), total)
	if most < min(64, total) {
		return 0, fmt.Errorf("%w: not even a small batch fits", errMemory)
	}
	b := bindings{read: p.read}
	keep := p.again && p.direct != nil && total <= most
	// Other passes may come between two bounces. They leave the kept points alone while there is room for both.
	held := t.batch
	if held != nil && !(keep && &held.points[0] == &points[0] && held.bufs[1].size >= uint64(most)*4) {
		if keep || g.room() < 1<<30 {
			t.forget()
		}
		held = nil
	}
	defer func() {
		if b.out == p.direct {
			b.out = nil
		}
		for _, x := range []*buffer{b.read[6], b.read[7], b.read[8]} {
			if t.batch == nil || !slices.Contains(t.batch.bufs[:], x) {
				g.give(x)
			}
		}
		for _, x := range []*buffer{b.read[11], b.out, b.counter} {
			g.give(x)
		}
	}()
	if held != nil {
		b.read[6], b.read[7], b.read[8] = held.bufs[0], held.bufs[1], held.bufs[2]
	}
	for _, x := range []struct {
		to   **buffer
		what string
		size int
		flag uint32
	}{{&b.read[6], "points", most * 32 * per, 0}, {&b.read[7], "owners", most * 4, 0}, {&b.out, "results", most * widest * 4, flagUAV}, {&b.counter, "counter", 256, flagUAV}} {
		if x.what == "results" && p.direct != nil {
			b.out = p.direct
			continue
		}
		if *x.to != nil {
			continue
		}
		if *x.to, err = g.borrow(x.what, uint64(x.size), x.flag); err != nil {
			return 0, err
		}
	}
	if len(p.list) > 0 {
		if b.read[11], err = g.lend("list of lights", bytesOf(p.list)); err != nil {
			return 0, err
		}
	}
	if err = g.write("counter", b.counter, 0, make([]byte, 256)); err != nil {
		return 0, err
	}
	pts, own, out := []point(nil), make([]uint32, 0, most), []float32(nil)
	for i, skip := 0, 0; i < len(runs); {
		own = own[:0]
		row := true // Whether the points follow each other, so that they need no copy.
		var gr []gpuRun
		var br []batchRun
		size := 0
		for i < len(runs) && len(own) < most {
			r := &runs[i]
			n, w := min(int(r.Count)-skip, most-len(own)), p.stride(r)
			if n > 0 {
				at := size
				if p.direct != nil {
					at = int(r.Out) + skip*w
				}
				gr = append(gr, gpuRun{uint32(len(own)), r.Point + uint32(skip), r.Face, uint32(at), r.Light, r.Lights, r.Sets, uint32(w)})
				br = append(br, batchRun{r, skip, n})
				row = row && gr[len(gr)-1].place-gr[0].place == uint32(len(own))
				for k := 0; k < n; k++ {
					own = append(own, uint32(len(gr)-1))
				}
				size += n * w
			}
			if skip += n; skip >= int(r.Count) {
				i, skip = i+1, 0
			}
		}
		if held == nil || !slices.Equal(held.runs, gr) {
			if row {
				pts = points[int(gr[0].place)*per:][:len(own)*per]
			} else {
				pts = make([]point, 0, len(own)*per)
				for x := range br {
					pts = append(pts, points[int(gr[x].place)*per:][:br[x].n*per]...)
				}
			}
			if err = g.write("points", b.read[6], 0, bytesOf(pts)); err != nil {
				return 0, err
			}
			if err = g.write("owners", b.read[7], 0, bytesOf(own)); err != nil {
				return 0, err
			}
			old := b.read[8]
			if held != nil {
				held.bufs[2] = nil
			}
			g.give(old)
			b.read[8] = nil
			if b.read[8], err = g.lend("runs", bytesOf(gr)); err != nil {
				return 0, err
			}
			if keep {
				t.batch = &kept{points, gr, [3]*buffer(b.read[6:9])}
			}
		}
		to, live := p.from+p.units, func(int) int { return len(own) }
		if p.byLights {
			to = p.from + int(br[0].r.Lights)
			live = func(u int) int {
				k := 0
				for x := range br {
					if int(br[x].r.Lights) > u-p.from {
						k += br[x].n
					}
				}
				return k
			}
		}
		if err = t.sweep(p.shader, pipe, &b, p.job, p.direct == nil, p.from, to, live, func(x float64) {
			if done != nil {
				done((float64(before) + x*float64(len(own))) / float64(total))
			}
		}); err != nil {
			return 0, err
		}
		before += len(own)
		if p.direct != nil {
			continue
		}
		if cap(out) < size {
			out = make([]float32, size)
		}
		out = out[:size]
		if err = g.read("results", b.out, bytesOf(out)); err != nil {
			return 0, err
		}
		for x := range br {
			w, o := int(gr[x].stride), int(gr[x].out)
			for k := 0; k < br[x].n; k++ {
				p.finish(br[x].r, br[x].from+k, out[o+k*w:o+k*w+w])
			}
		}
	}
	if t.counted {
		var c [2]uint32
		if err = g.read("counter", b.counter, bytesOf(c[:])); err != nil {
			return 0, err
		}
		rays = uint64(c[1])<<32 | uint64(c[0])
	}
	return rays, nil
}

// passData is a pass with its arrays found and checked.
type passData struct {
	passSpec
	points []point
	runs   []run
	faces  []face
	lights []lamp
	list   []uint32
	dirs   [][4]float32
	lit    []litRecord
	seen   []seenRecord
	light  [][4]float32
	lamps  [][4]float32
	size   int // Numbers in the result.
	texels int // Light on luxels and props, where that is on the card alone.
	// Where the results go: numbers to add to, or a buffer of the card.
	into   []float32
	onCard *buffer
}

// vertices says that points are vertices of props, which take two places each.
func (p *passData) vertices() bool { return strings.HasPrefix(p.Kind, "prop") || p.Kind == "shadeprop" }

func (s *scene) load(p passSpec) (*passData, error) {
	d := &passData{passSpec: p}
	var err error
	get := func(e error) {
		if err == nil {
			err = e
		}
	}
	var e error
	d.points, e = arrayOf[point](s, p.Points)
	get(e)
	d.runs, e = arrayOf[run](s, p.Runs)
	get(e)
	d.faces, e = arrayOf[face](s, p.Faces)
	get(e)
	d.lights, e = arrayOf[lamp](s, p.Lights)
	get(e)
	d.list, e = arrayOf[uint32](s, p.List)
	get(e)
	d.dirs, e = arrayOf[[4]float32](s, p.Dirs)
	get(e)
	d.lit, e = arrayOf[litRecord](s, p.Lit)
	get(e)
	d.seen, e = arrayOf[seenRecord](s, p.Seen)
	get(e)
	d.light, e = arrayOf[[4]float32](s, p.Light)
	get(e)
	d.lamps, e = arrayOf[[4]float32](s, p.Lamps)
	get(e)
	if err != nil {
		return nil, err
	}
	return d, d.check(s)
}

// width is how many numbers one point of a run has in the result.
func (p *passData) width(r *run) int {
	switch p.Kind {
	case "buried", "shade", "shadeprop":
		return 1
	case "ambient":
		return 18
	case "proplamps", "propsky", "propbounce":
		return 12
	}
	return int(r.Sets) * 3
}

// check follows every number that leads somewhere, since the card does not.
func (p *passData) check(s *scene) error {
	bad := func(f string, a ...any) error { return badScene("the pass "+p.Kind+": "+f, a...) }
	if p.Rays < 0 || p.First < 0 || p.Suns < 0 || p.Sun < 0 || p.Glow < 0 || p.Rays > 1<<20 || p.Suns > 1<<10 {
		return bad("wrong numbers of rays")
	}
	sets := map[string][2]uint32{"buried": {1, 1}, "lamps": {1, 4}, "sky": {1, 4}, "gather": {2, 5}, "ambient": {0, 8}, "shade": {0, 8}, "shadeprop": {0, 8}, "proplamps": {0, 8}, "propsky": {0, 8}, "propbounce": {0, 8}}
	want, ok := sets[p.Kind]
	if !ok {
		return bad("it is not known")
	}
	items := len(p.points)
	if p.vertices() {
		items /= 2
	}
	if p.texels == 0 {
		p.texels = len(p.light)
	}
	lit := map[string]bool{"lamps": true, "sky": true, "proplamps": true, "propsky": true}[p.Kind]
	for i := range p.runs {
		r := &p.runs[i]
		if uint64(r.Point)+uint64(r.Count) > uint64(items) {
			return bad("a row of points runs past the end")
		}
		if p.Kind != "ambient" && !p.vertices() && int(r.Face) >= len(p.faces) {
			return bad("a face is missing")
		}
		if r.Sets < want[0] || r.Sets > want[1] {
			return bad("%d sets", r.Sets)
		}
		if uint64(r.Light)+uint64(r.Lights) > uint64(len(p.list)) && lit {
			return bad("a row of lights runs past the end")
		}
		end := uint64(r.Out) + uint64(r.Count)*uint64(p.width(r))
		if end > 1<<31 {
			return bad("the results are too many")
		}
		p.size = max(p.size, int(end))
	}
	texture := func(first, size uint32) bool {
		w, h := size&0xffff, size>>16
		return w > 0 && h > 0 && uint64(first)+uint64(w)*uint64(h) <= uint64(p.texels)
	}
	switch p.Kind {
	case "lamps", "sky", "proplamps", "propsky":
		for _, x := range p.list {
			i := x & 0x7fffffff
			if int(i) >= len(p.lights) {
				return bad("a light is missing")
			}
			l := &p.lights[i]
			if l.Kind == 3 || l.Kind == 5 {
				if c := l.Constant + l.Linear; !(l.Constant >= 0 && l.Linear >= 0 && l.Linear <= 64 && c <= float32(len(p.lights))) && x>>31 == 0 && l.Linear != 0 {
					return bad("a skybox camera is missing")
				}
			}
			if l.Kind >= 16 {
				if !p.Beams || int(l.Kind)-15 >= len(s.extra) {
					return bad("a thrown picture is missing")
				}
				a, w, h := uint64(s.extra[l.Kind-16][3]), s.extra[l.Kind-15][3]&0xffff, s.extra[l.Kind-15][3]>>16
				for w > 0 && h > 0 {
					a += uint64(w*h+3) / 4
					if w == 1 && h == 1 {
						break
					}
					w, h = max(1, w/2), max(1, h/2)
				}
				if w == 0 || h == 0 || a > uint64(len(s.extra)) {
					return bad("a thrown picture is cut off")
				}
			}
		}
		if p.Sun+p.Suns > len(p.dirs) || strings.HasSuffix(p.Kind, "sky") && p.Rays > len(p.dirs) {
			return bad("directions are missing")
		}
	case "gather":
		for i := 0; i < s.parts[partLit].count; i++ {
			w := s.tris[s.parts[partLit].first+i].What
			if int(w) >= len(p.lit) || !texture(math.Float32bits(p.lit[w].C[1]), math.Float32bits(p.lit[w].C[2])) {
				return bad("the light of a face is cut off")
			}
		}
		if p.Props && p.Glow+s.Occluders > p.texels {
			return bad("the light on props is cut off")
		}
	case "ambient", "propbounce":
		for _, k := range []int{partWorld, partDetail} {
			for i := 0; i < s.parts[k].count; i++ {
				w := s.tris[s.parts[k].first+i].What
				if int(w) >= len(p.seen) || p.seen[w].Kind == 1 && !texture(math.Float32bits(p.seen[w].B[2]), math.Float32bits(p.seen[w].B[3])) {
					return bad("the light of a face is cut off")
				}
			}
		}
		if p.Props && p.Glow+s.Occluders > p.texels || p.Rays > len(p.dirs) || p.Kind == "ambient" && len(p.lamps) < 3 {
			return bad("light or directions are missing")
		}
	}
	return nil
}

// trace does a whole pass. The result has the layout src/light expects.
func (t *tracer) trace(p *passData) ([]float32, uint64, error) {
	out := p.into
	if len(out) < p.size && p.onCard == nil {
		out = make([]float32, p.size)
	}
	var rays uint64
	veils, props := p.Veils && t.s.parts[partVeil].count > 0, p.Props
	add := func(r *run, k int, got []float32) {
		w := p.width(r)
		o := out[int(r.Out)+k*w:]
		for i := 0; i < w; i++ {
			o[i] += got[i]
		}
	}
	strata := uint32(0)
	if p.Strata {
		strata = 1
	}
	base := job{strata: strata, sun0: uint32(p.Sun), suns: uint32(p.Suns), glow: uint32(p.Glow), seed: uint32(p.Seed)}
	var parts []*part
	hold := func(name string, data []byte, at int, pt *part) error {
		if name == "" {
			return nil
		}
		err := t.hold(name, data)
		pt.read[at] = t.held[name]
		return err
	}
	common := func(pt *part) *part {
		pt.job = base
		pt.read[0], pt.read[1], pt.read[3], pt.read[4], pt.read[5], pt.read[13] = t.a.solid, t.a.sky, t.a.veil, t.a.prop, t.held["tris"], t.held["extra"]
		parts = append(parts, pt)
		return pt
	}
	// some splits off the lights of some kinds, and the runs that have any.
	some := func(pt *part, keep func(kind uint32) bool) *part {
		for _, r := range p.runs {
			from := uint32(len(pt.list))
			for _, x := range p.list[r.Light : r.Light+r.Lights] {
				if keep(p.lights[x&0x7fffffff].Kind) {
					pt.list = append(pt.list, x)
				}
			}
			if r.Light, r.Lights = from, uint32(len(pt.list))-from; r.Lights > 0 {
				pt.runs = append(pt.runs, r)
			}
		}
		return pt
	}
	// Props that cast no shadow on themselves need a slower program. Few do.
	loose := func(pt *part, name func(skip bool) string) {
		all := pt.runs
		for _, skip := range []bool{false, true} {
			q := *pt
			q.runs, q.shader, q.per = nil, name(skip), 2
			for _, r := range all {
				if (r.Face != 0) == skip {
					q.runs = append(q.runs, r)
				}
			}
			if len(q.runs) > 0 {
				common(&q)
			}
		}
	}
	over := func(r *run, k int, got []float32) {
		o := out[int(r.Out)+k*12:]
		for i := 0; i < 9; i++ {
			o[i] += got[i] / max(got[9], 1e-9)
		}
	}
	plain := func(r *run) int { return p.width(r) }
	switch p.Kind {
	case "buried":
		common(&part{shader: t.name("buried", false, false, false, "c"), runs: p.runs, units: 1, stride: plain, finish: add, direct: p.onCard})
	case "lamps":
		// Suns look for the sky and lamps for a clear way: each gets a program of its own.
		for _, sun := range []bool{false, true} {
			pt := &part{byLights: true, stride: plain, finish: add, direct: p.onCard, shader: t.name("lamps", veils, p.Beams, false, "vbc")}
			if sun {
				pt.shader = t.name("sun", veils, false, false, "vc")
			}
			some(pt, func(k uint32) bool { return k != 5 && (k == 3) == sun })
			common(pt)
		}
	case "sky":
		common(some(&part{shader: t.name("sky", veils, false, false, "vc"), units: p.Rays, stride: func(r *run) int { return int(r.Sets)*3 + 6 }, finish: func(r *run, k int, got []float32) {
			w := int(r.Sets) * 3
			total, all, o := got[w], got[w+1], out[int(r.Out)+k*w:]
			if !(all > 0) {
				return
			}
			for i := 0; i < w; i++ {
				front := all
				if i >= 3 {
					front = got[w+1+i/3]
				}
				if front > 0 {
					o[i] += got[i] / total * all / front
				}
			}
		}}, func(k uint32) bool { return k == 5 }))
	case "gather":
		pt := common(&part{shader: t.name("gather", veils, false, props, "pvc"), runs: p.runs, units: p.Rays, from: p.First, stride: plain, finish: add, direct: p.onCard, again: true})
		pt.job.spare = p.Lattice
		pt.read[2] = t.a.lit
		if err := hold(p.Lit, bytesOf(p.lit), 14, pt); err != nil {
			return nil, 0, err
		}
		if err := hold(p.Light, bytesOf(p.light), 16, pt); err != nil {
			return nil, 0, err
		}
	case "shade", "shadeprop":
		if err := t.g.wantClose(t.a, t.s); err != nil {
			return nil, 0, err
		}
		pt := &part{runs: p.runs, units: p.Rays, from: p.First, stride: plain, finish: add, direct: p.onCard}
		if p.Kind == "shade" {
			pt.shader = t.name("shade_face", false, false, false, "c")
			common(pt)
		} else {
			loose(pt, func(skip bool) string { return t.name("shade_prop", false, false, false, "sc", skip) })
		}
		for _, x := range parts {
			x.read[2] = t.a.close
		}
	case "proplamps":
		loose(some(&part{byLights: true, stride: plain, finish: add, direct: p.onCard}, func(k uint32) bool { return k != 3 && k != 5 }), func(skip bool) string { return t.name("prop_lamps", veils, p.Beams, false, "vbsc", skip) })
		loose(some(&part{byLights: true, stride: plain, finish: add, direct: p.onCard}, func(k uint32) bool { return k == 3 }), func(skip bool) string { return t.name("prop_sun", false, false, false, "sc", skip) })
	case "propsky":
		loose(some(&part{units: p.Rays, stride: plain, finish: over}, func(k uint32) bool { return k == 5 }), func(skip bool) string { return t.name("prop_sky", false, false, false, "sc", skip) })
	case "propbounce":
		if props {
			if err := t.g.wantProps(t.a, t.s); err != nil {
				return nil, 0, err
			}
		}
		loose(&part{runs: p.runs, units: p.Rays, stride: plain, finish: over}, func(skip bool) string { return t.name("prop_bounce", veils, false, props, "pvsc", skip && props) })
		for _, x := range parts {
			x.read[2] = t.a.world
			for _, h := range []struct {
				name string
				data []byte
				at   int
			}{{p.Dirs, bytesOf(p.dirs), 12}, {p.Seen, bytesOf(p.seen), 15}, {p.Light, bytesOf(p.light), 16}} {
				if err := hold(h.name, h.data, h.at, x); err != nil {
					return nil, 0, err
				}
			}
		}
	case "ambient":
		if props {
			if err := t.g.wantProps(t.a, t.s); err != nil {
				return nil, 0, err
			}
		}
		wide := func(*run) int { return 24 }
		rows := slices.Clone(p.runs)
		for i := range rows {
			rows[i].Sets, rows[i].Face, rows[i].Lights = 8, 0, 0
		}
		pt := common(&part{shader: t.name("ambient", veils, false, props, "pvc"), runs: rows, units: p.Rays, stride: wide, finish: func(r *run, k int, got []float32) {
			o := out[int(r.Out)+k*18:]
			for i := 0; i < 18; i++ {
				o[i] += got[i] / max(got[18+i/3], 1e-9)
			}
		}})
		for i := 0; i < 3; i++ {
			pt.job.spare[i] = math.Float32bits(p.lamps[1][i])
		}
		pt.read[2] = t.a.world
		if err := hold(p.Dirs, bytesOf(p.dirs), 12, pt); err != nil {
			return nil, 0, err
		}
		if err := hold(p.Seen, bytesOf(p.seen), 15, pt); err != nil {
			return nil, 0, err
		}
		if err := hold(p.Light, bytesOf(p.light), 16, pt); err != nil {
			return nil, 0, err
		}
		if n := len(p.lamps)/3 - 1; n > 0 {
			w := common(&part{shader: t.name("weak", veils, false, false, "vc"), runs: rows, units: n, from: 1, stride: wide, finish: add})
			if err := hold(p.Lamps, bytesOf(p.lamps), 12, w); err != nil {
				return nil, 0, err
			}
		}
	}
	for i, pt := range parts {
		if p.Faces != "" {
			if err := hold(p.Faces, bytesOf(p.faces), 9, pt); err != nil {
				return nil, 0, err
			}
		}
		if len(p.list) > 0 {
			if err := hold(p.Lights, bytesOf(p.lights), 10, pt); err != nil {
				return nil, 0, err
			}
			if err := hold(p.Dirs, bytesOf(p.dirs), 12, pt); err != nil {
				return nil, 0, err
			}
		}
		if pt.read[4] == nil {
			pt.read[4] = t.a.prop
		}
		n, err := t.do(pt, p.points, func(x float64) {
			if t.on != nil {
				t.on((float64(i) + x) / float64(len(parts)))
			}
		})
		if err != nil {
			return nil, 0, err
		}
		rays += n
	}
	return out, rays, nil
}

// checkRay is a bare ray for comparing hits.
type checkRay struct {
	pos vec3
	far float32
	dir vec3
	pad float32
}
type checkHit struct {
	far      float32
	hit, lit uint32 // Triangles in this program's order, or all ones.
	pass     vec3
}

func (t *tracer) rays(list []checkRay) ([]checkHit, error) {
	out := make([]checkHit, len(list))
	pts := viewOf[point](bytesOf(list))
	veils := t.s.parts[partVeil].count > 0
	p := &part{shader: fmt.Sprintf("rays_v%d", map[bool]int{true: 1}[veils]), runs: []run{{Count: uint32(len(list))}}, units: 1, stride: func(*run) int { return 6 }, finish: func(_ *run, k int, got []float32) {
		out[k] = checkHit{got[0], math.Float32bits(got[1]), math.Float32bits(got[2]), vec3{got[3], got[4], got[5]}}
	}}
	p.read[0], p.read[1], p.read[2], p.read[5], p.read[13] = t.a.solid, t.a.sky, t.a.lit, t.held["tris"], t.held["extra"]
	_, err := t.do(p, pts, nil)
	return out, err
}
