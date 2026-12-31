//go:build windows

package main

import (
	"fmt"
	"math"
	"math/rand/v2"
	"time"
)

// A small made-up scene that uses everything the passes know: walls, boxes, uneven ground, props, sky, a fence and coloured glass, every kind of lamp.
// It is the same on every PC, so reports can be compared.

type maker struct {
	s                    *scene
	r                    *rand.Rand
	solid, lit, all, see []tri
	faces                []face
	records              []litRecord
	seen                 []seenRecord
	light                [][4]float32
	points, corners      []point
	props                int
	runs                 []run // One a face, with nothing but its points filled in.
}

func single(a v3) vec3 { return vec3{float32(a[0]), float32(a[1]), float32(a[2])} }

func (m *maker) tri(a, b, c v3, what uint32) tri {
	return tri{A: single(a), U: single(b.sub(a)), V: single(c.sub(a)), What: what}
}

const patchSize = 9

// quad adds a wall that faces the way `u` cross `v` points: it stops light, takes light at some points, and gives light back from a small lightmap.
func (m *maker) quad(at, u, v v3, kind uint32, behind bool, points int) {
	n := u.cross(v).norm()
	b, c, d := at.add(u), at.add(u).add(v), at.add(v)
	// Brushes list their corners the other way round on the card, but the edges are already turned in the file. Only the kind matters here.
	m.solid = append(m.solid, m.tri(at, b, c, kind), m.tri(at, c, d, kind))
	hide := float32(0)
	if behind {
		hide = 1
	}
	if kind == 1 {
		for range 2 {
			m.seen = append(m.seen, seenRecord{Kind: 2, Tint: vec3{0.5, 0.5, 0.5}})
		}
		m.all = append(m.all, m.tri(at, b, c, uint32(len(m.seen)-2)), m.tri(at, c, d, uint32(len(m.seen)-1)))
		return
	}
	first, size := math.Float32frombits(uint32(len(m.light))), math.Float32frombits(patchSize|patchSize<<16)
	hue := v3{0.2 + 0.8*m.r.Float64(), 0.2 + 0.8*m.r.Float64(), 0.2 + 0.8*m.r.Float64()}
	var mean vec3
	for y := range patchSize {
		for x := range patchSize {
			k := 20 + 80*(1+math.Sin(float64(x)*0.9+hue[0]*9)*math.Cos(float64(y)*0.7+hue[1]*9))
			p := [4]float32{float32(k * hue[0]), float32(k * hue[1]), float32(k * hue[2])}
			m.light = append(m.light, p)
			for a := range mean {
				mean[a] += p[a] / (patchSize * patchSize)
			}
		}
	}
	const e = patchSize - 1
	back := v3{0.1 + 0.7*m.r.Float64(), 0.1 + 0.7*m.r.Float64(), 0.1 + 0.7*m.r.Float64()}
	for _, w := range [][6]float32{{0, 0, e, 0, e, e}, {0, 0, e, e, 0, e}} {
		m.records = append(m.records, litRecord{A: [4]float32{w[0], w[1], w[2], w[3]}, B: [4]float32{w[4], w[5], float32(back[0]), float32(back[1])}, C: [4]float32{float32(back[2]), first, size, float32(len(m.seen) / 2 % 3 / 2)}})
		m.seen = append(m.seen, seenRecord{A: [4]float32{w[0], w[1], w[2], w[3]}, B: [4]float32{w[4], w[5], first, size}, Tint: single(back), Kind: 1, Average: mean, Behind: hide})
	}
	m.lit = append(m.lit, m.tri(at, b, c, uint32(len(m.records)-2)), m.tri(at, c, d, uint32(len(m.records)-1)))
	m.all = append(m.all, m.tri(at, b, c, uint32(len(m.seen)-2)), m.tri(at, c, d, uint32(len(m.seen)-1)))
	if points == 0 {
		return
	}
	m.faces = append(m.faces, face{Normal: single(n), Bump: 1, S: single(u.norm()), Flip: 1, T: single(v.norm())})
	m.runs = append(m.runs, run{Point: uint32(len(m.points)), Count: uint32(points), Face: uint32(len(m.faces) - 1)})
	for range points {
		p := at.add(u.mul(0.01 + 0.98*m.r.Float64())).add(v.mul(0.01 + 0.98*m.r.Float64()))
		// Normals lean a little, as on smoothed faces.
		q := n.add(u.norm().mul(0.2 * (m.r.Float64() - 0.5))).add(v.norm().mul(0.2 * (m.r.Float64() - 0.5))).norm()
		m.points = append(m.points, point{Pos: single(p), A: 8, Normal: single(q), B: float32(len(m.points)%5) / 4})
	}
}

// box adds six walls that face outward, turned by `turn` around the upright axis.
func (m *maker) box(mid, half v3, turn float64, kind uint32, tint uint32, behind bool, points int) {
	x, y, z := v3{math.Cos(turn), math.Sin(turn), 0}.mul(half[0]), v3{-math.Sin(turn), math.Cos(turn), 0}.mul(half[1]), v3{0, 0, half[2]}
	from := len(m.solid)
	for _, w := range [][3]v3{{x, y, z}, {y, z, x}, {z, x, y}} {
		m.wall(mid.add(w[0]), w[1], w[2], kind, behind, points)
		m.wall(mid.sub(w[0]), w[2], w[1], kind, behind, points)
	}
	for i := from; i < len(m.solid); i++ {
		m.solid[i].Tint = tint
	}
	if kind == 3 {
		// Every corner of a box is a vertex once for each wall.
		m.props++
		for i := from; i < len(m.solid); i++ {
			t := &m.solid[i]
			t.Owner = uint32(m.props)
			n := wide(t.U).cross(wide(t.V)).norm()
			m.corners = append(m.corners, point{Pos: t.A, A: float32(i % 2), Normal: single(n), B: float32(1 - i/2%2*2)}, point{Pos: single(wide(t.U).norm()), A: float32(i / 12 % 2)})
		}
	}
}

// wall is a quad given by its middle and half sides. Props are not world faces, so theirs only stop light.
func (m *maker) wall(mid, u, v v3, kind uint32, behind bool, points int) {
	at := mid.sub(u).sub(v)
	if kind == 3 {
		m.solid = append(m.solid, m.tri(at, at.add(u.mul(2)), at.add(u.mul(2)).add(v.mul(2)), 3), m.tri(at, at.add(u.mul(2)).add(v.mul(2)), at.add(v.mul(2)), 3))
		return
	}
	m.quad(at, u.mul(2), v.mul(2), kind, behind, points)
}

// veil adds a see-through quad with a texture of `n` by `n` that repeats `times` times.
func (m *maker) veil(at, u, v v3, n int, times float32, look func(x, y int) [3]byte) {
	start := len(m.s.extra)
	m.s.extra = append(m.s.extra, make([][4]uint32, (n*n+3)/4)...)
	for i := range n * n {
		c := look(i%n, i/n)
		m.s.extra[start+i/4][i%4] = uint32(c[0]) | uint32(c[1])<<8 | uint32(c[2])<<16
	}
	b, c, d := at.add(u), at.add(u).add(v), at.add(v)
	f := math.Float32bits
	for _, w := range []struct {
		t  tri
		uv [6]float32
	}{{m.tri(at, b, c, 0), [6]float32{0, 0, times, 0, times, times}}, {m.tri(at, c, d, 0), [6]float32{0, 0, times, times, 0, times}}} {
		w.t.What = uint32(len(m.s.extra))
		m.s.extra = append(m.s.extra, [4]uint32{f(w.uv[0]), f(w.uv[1]), f(w.uv[2]), f(w.uv[3])}, [4]uint32{f(w.uv[4]), f(w.uv[5]), uint32(start), uint32(n | n<<16)})
		m.see = append(m.see, w.t)
	}
}

// sphereOf spreads directions evenly.
func sphereOf(n int) [][4]float32 {
	o := make([][4]float32, n)
	for i := range o {
		z := 1 - (2*float64(i)+1)/float64(n)
		s, a := math.Sqrt(1-z*z), float64(i)*2.399963229728653
		o[i] = [4]float32{float32(s * math.Cos(a)), float32(s * math.Sin(a)), float32(z), 0.13}
	}
	return o
}

// testScene makes the scene and its passes. `perFace` is how many points each wall gets.
func testScene(perFace int) (*scene, []*passData, []checkRay) {
	m := &maker{s: &scene{}, r: rand.New(rand.NewPCG(1, 2))}
	const R, H = 512.0, 384.0
	x, y, z := v3{1, 0, 0}, v3{0, 1, 0}, v3{0, 0, 1}
	// A room seen from inside, with a hole in its ceiling and sky above that.
	m.wall(v3{0, 0, 0}, x.mul(R), y.mul(R), 0, false, perFace*4)
	m.wall(v3{-R, 0, H / 2}, y.mul(R), z.mul(H/2), 0, false, perFace*2)
	m.wall(v3{R, 0, H / 2}, z.mul(H/2), y.mul(R), 0, false, perFace*2)
	m.wall(v3{0, -R, H / 2}, z.mul(H/2), x.mul(R), 0, false, perFace*2)
	m.wall(v3{0, R, H / 2}, x.mul(R), z.mul(H/2), 0, false, perFace*2)
	m.wall(v3{-R / 2, 0, H}, y.mul(R), x.mul(R/2), 0, false, perFace)
	m.wall(v3{R / 2, -R / 2, H}, y.mul(R/2), x.mul(R/2), 0, false, perFace)
	m.wall(v3{R / 2, R / 2, H + 64}, y.mul(R/2+64), x.mul(R/2+64), 1, false, 0)
	for i := range 40 {
		at := v3{(m.r.Float64() - 0.5) * 1.8 * R, (m.r.Float64() - 0.5) * 1.8 * R, 0}
		half := v3{8 + 40*m.r.Float64(), 8 + 40*m.r.Float64(), 8 + 70*m.r.Float64()}
		at[2] = half[2] + 0.5
		if i%4 == 0 {
			at[2] += 150
		}
		m.box(at, half, m.r.Float64()*3, 0, 0, i%3 == 0, perFace/4)
	}
	for range 60 {
		at := v3{(m.r.Float64() - 0.5) * 1.8 * R, (m.r.Float64() - 0.5) * 1.8 * R, 20 + 300*m.r.Float64()}
		m.box(at, v3{2 + 14*m.r.Float64(), 2 + 14*m.r.Float64(), 2 + 14*m.r.Float64()}, m.r.Float64()*3, 3, m.r.Uint32()&0xffffff, false, 0)
	}
	// Uneven ground.
	ground := func(i, j int) v3 {
		a, b := float64(i)*8-R/2, float64(j)*8-R/2
		return v3{a, b, 10 + 9*math.Sin(a*0.05)*math.Cos(b*0.04) + 3*math.Sin(a*0.31+b*0.17)}
	}
	for i := range 128 {
		for j := range 128 {
			a, b, c, d := ground(i, j), ground(i+1, j), ground(i+1, j+1), ground(i, j+1)
			m.solid = append(m.solid, m.tri(a, b, c, 2), m.tri(a, c, d, 2))
		}
	}
	m.veil(v3{-300, -200, 1}, v3{500, 90, 0}, v3{0, 0, 250}, 64, 8, func(x, y int) [3]byte {
		if x%16 < 4 || y%16 < 4 {
			return [3]byte{}
		}
		return [3]byte{255, 255, 255}
	})
	m.veil(v3{-100, 250, 1}, v3{420, -60, 0}, v3{0, 0, 200}, 32, 2, func(x, y int) [3]byte { return [3]byte{byte(60 + x*4), 200, byte(90 + y*3)} })
	picture := len(m.s.extra) + 2
	n, tan := 64, 1/math.Tan(35*math.Pi/180)
	f := math.Float32bits
	m.s.extra = append(m.s.extra, [4]uint32{f(float32(tan)), 0, 0, uint32(picture)}, [4]uint32{0, f(float32(tan)), 0, uint32(n | n<<16)})
	for w := n; w > 0; w /= 2 {
		at := len(m.s.extra)
		m.s.extra = append(m.s.extra, make([][4]uint32, (w*w+3)/4)...)
		for i := range w * w {
			k := n / w
			m.s.extra[at+i/4][i%4] = uint32(100+i%w*k*2) | uint32(60+i/w*k*3)<<8 | uint32((i%w/max(1, 8/k)+i/w/max(1, 8/k))%2*255)<<16
		}
	}
	s := m.s
	s.Map, s.Occluders, s.Emitters, s.World, s.Veils = "selftest", len(m.solid), len(m.lit), len(m.all), len(m.see)
	// Light on props follows that on faces, one place for each solid triangle.
	glow := len(m.light)
	for range m.solid {
		m.light = append(m.light, [4]float32{float32(100 * m.r.Float64()), float32(100 * m.r.Float64()), float32(100 * m.r.Float64())})
	}
	raw := append(append(append(append([]tri{}, m.solid...), m.lit...), m.all...), m.see...)
	s.Tris, s.Extra = "tris", "extra"
	s.data = append(s.data, bytesOf(raw)...)
	s.Arrays = map[string]struct{ Off, Len int }{"tris": {0, len(raw) * 48}, "extra": {len(s.data), len(s.extra) * 16}, "seen": {len(s.data) + len(s.extra)*16, len(m.seen) * 64}}
	s.data = append(append(s.data, bytesOf(s.extra)...), bytesOf(m.seen)...)
	s.Passes = []passSpec{{Kind: "ambient", Seen: "seen", Props: true}}
	if err := s.prepare(); err != nil {
		panic(err)
	}
	down := single(v3{0.2, 0.1, -1}.norm())
	lights := []lamp{
		{Pos: vec3{-200, -300, 300}, Kind: 1, Color: vec3{9e5, 8e5, 6e5}, Quadratic: 1, Cap: 1e9, Spread: 6},
		{Pos: vec3{150, 200, 350}, Kind: 2, Color: vec3{3e5, 9e5, 5e5}, Dir: down, Stopdot: 0.9, Stopdot2: 0.6, Exponent: 2.5, Constant: 10, Linear: 1, Quadratic: 1, Cap: 1e9, Spread: 1},
		{Pos: vec3{-400, 400, 200}, Kind: 1, Color: vec3{3000, 1000, 1000}, Linear: 1, Cap: 200, FadeStart: 200, FadeEnd: 600},
		{Pos: vec3{0, -510, 200}, Kind: 0, Color: vec3{4e5, 4e5, 9e5}, Dir: vec3{0, 1, 0}, Spread: 1, Stopdot: 30, Quadratic: 20},
		{Pos: vec3{-50, 0, 370}, Kind: uint32(16 + picture - 2), Color: vec3{2e6, 2e6, 2e6}, Dir: vec3{0, 0, -1}, Quadratic: 1, Cap: 1e9},
		{Kind: 3, Color: vec3{200, 190, 150}, Dir: single(v3{-0.35, -0.4, -1}.norm()), Spread: 0.03},
		{Kind: 5, Color: vec3{40, 60, 90}},
	}
	const sky, sun = 512, 32
	dirs := append(sphereOf(sky), sphereOf(sun)...)
	base := passData{points: m.points, faces: m.faces, lights: lights, dirs: dirs, passSpec: passSpec{Faces: "test faces", Lights: "test lights", Dirs: "test dirs", Lit: "test lit", Light: "test light", Seen: "test seen", Lamps: "test lamps", Sun: sky, Suns: sun, Veils: true, Beams: true, Props: true, Glow: glow}}
	base.lit, base.light, base.seen = m.records, m.light, m.seen
	var passes []*passData
	add := func(kind string, sets uint32, rays int, list []uint32) *passData {
		p := base
		p.Kind, p.Rays, p.list = kind, rays, list
		out := uint32(0)
		for _, r := range m.runs {
			r.Out, r.Sets, r.Light, r.Lights = out, sets, 0, uint32(len(list))
			out += r.Count * uint32(p.width(&r))
			p.runs = append(p.runs, r)
		}
		p.size = int(out)
		passes = append(passes, &p)
		return &p
	}
	add("buried", 1, 3, nil)
	add("lamps", 4, 0, []uint32{0, 1, 2, 3, 4, 5})
	add("sky", 4, sky, []uint32{6})
	add("gather", 5, 256, nil).Lattice = [6]uint32{1 << 24, 99 << 24, math.Float32bits(5 << 24), math.Float32bits(-17 << 24), math.Float32bits(13 << 24), math.Float32bits(7 << 24)}
	air := add("ambient", 6, 162, nil)
	air.dirs, air.Dirs = sphereOf(162), "test ways"
	air.points, air.runs, air.size = nil, []run{{Count: 2000, Sets: 6}}, 2000*18
	for range 2000 {
		air.points = append(air.points, point{Pos: single(v3{(m.r.Float64() - 0.5) * 1.9 * R, (m.r.Float64() - 0.5) * 1.9 * R, 30 + 340*m.r.Float64()})})
	}
	air.lamps = [][4]float32{{}, {0.1, 0.2, 0.3}, {}, {100, -100, 300}, {900, 800, 700, 1}, {0, 0, -1, 20}, {-300, 100, 200}, {500, 900, 300, 1}, {1, 0, 0, 40}}
	// Every third prop casts no shadow on itself.
	corners := func(kind string, rays int, list []uint32, bent bool) *passData {
		p := add(kind, 4, rays, list)
		p.points, p.runs, p.size, p.Strata = m.corners, nil, len(m.corners)/2*12, bent
		for i := range m.props {
			r := run{Point: uint32(i * 12), Count: 12, Out: uint32(i * 144), Sets: 4, Lights: uint32(len(list))}
			if i%3 == 0 {
				r.Face = uint32(i + 1)
			}
			if kind == "shadeprop" {
				r.Out, r.Light = uint32(i*12), math.Float32bits(48)
			}
			p.runs = append(p.runs, r)
		}
		return p
	}
	corners("proplamps", 0, []uint32{0, 1, 2, 3, 4, 5}, false)
	corners("proplamps", 0, []uint32{0, 1, 2, 3, 4, 5}, true)
	corners("propsky", sky, []uint32{6}, false)
	for _, bent := range []bool{false, true} {
		b := corners("propbounce", 162, nil, bent)
		b.dirs, b.Dirs = air.dirs, air.Dirs
	}
	corners("shadeprop", 64, nil, false)
	dark := add("shade", 1, 64, nil)
	for i := range dark.runs {
		dark.runs[i].Light = math.Float32bits(48)
	}
	for _, p := range passes {
		if err := p.check(s); err != nil {
			panic(p.Kind + err.Error())
		}
	}
	rays := make([]checkRay, 100000)
	for i := range rays {
		p := m.points[i*len(m.points)/len(rays)]
		z, a := 2*m.r.Float64()-1, m.r.Float64()*2*math.Pi
		d := v3{math.Sqrt(1-z*z) * math.Cos(a), math.Sqrt(1-z*z) * math.Sin(a), z}
		if d.dot(wide(p.Normal)) < 0 {
			d = d.mul(-1)
		}
		rays[i] = checkRay{pos: single(wide(p.Pos).add(wide(p.Normal))), dir: single(d), far: float32(32 + 1000*m.r.Float64())}
	}
	return s, passes, rays
}

// Bounds a right card stays well inside. Rays that graze an edge may go either way, so a few always differ.
const (
	raysOff  = 0.0005 // The share of bare rays that may differ.
	lightOff = 0.005  // The total difference over the total light.
)

// selftest is for people with other cards: a few seconds of short work and a report to send back.
func selftest(o options, target float64) error {
	fmt.Println("Mallet ray tracing check, version", version)
	start := time.Now()
	l, err := openLibrary(o)
	if err != nil {
		return err
	}
	for _, c := range l.cards(o) {
		fmt.Printf("Adapter %d: %s (%s), driver %s, %d MB, shared memory %v, ray tracing %s, shader model %s, lanes %s\n", c.Index, c.Name, c.Vendor, c.Driver, c.MemoryMB, c.Shared, c.RayTier, c.ShaderModel, c.Lanes)
		if c.Why != "" {
			fmt.Println("  Not used:", c.Why)
		}
		c.adapter.release()
	}
	l.factory.release()
	g, err := openGPU(o)
	if err != nil {
		return err
	}
	defer g.close()
	s, passes, rays := testScene(64)
	t, err := newTracer(g, s)
	if err != nil {
		return err
	}
	defer t.close()
	t.target = target
	fmt.Printf("Checking %s, %d triangles, trees built in %.1f ms\n", g.card.Name, len(s.tris), t.a.ms)
	wrong := 0
	verdict := func(ok bool) string {
		if ok {
			return "good"
		}
		wrong++
		return "WRONG"
	}
	ref := newReference(s)
	hits, err := t.rays(rays)
	if err != nil {
		return err
	}
	c := ref.compareRays(rays, hits)
	fmt.Printf("%-10s %s  %v\n", "rays", verdict(float64(max(c.hit, c.lit, c.pass)) <= raysOff*float64(c.rays)), c)
	for _, p := range passes {
		got, _, err := t.trace(p)
		if err != nil {
			return err
		}
		at := p.pick(1500)
		want := ref.light(p, at)
		a := measure(len(at), func(i int) ([]float64, []float64) {
			w := p.width(at[i].run)
			o := make([]float64, w)
			for k, v := range got[int(at[i].run.Out)+at[i].k*w:][:w] {
				o[k] = float64(v)
			}
			return ready(p, o), ready(p, want[i])
		})
		limit := lightOff
		if p.Kind == "buried" {
			limit = 0.01
		}
		fmt.Printf("%-10s %s  %v\n", p.Kind, verdict(a.error <= limit), a)
	}
	// Speed, on the passes with the most rays.
	for _, p := range passes {
		if g.card.Software || p.Kind != "lamps" && p.Kind != "gather" && p.Kind != "sky" {
			continue
		}
		t.counted = true
		_, n, err := t.trace(p)
		t.counted = false
		if err != nil {
			return err
		}
		busy, turns := g.busy, g.turns
		g.slowest = 0
		from := time.Now()
		many := 0
		for ; many < 50 && time.Since(from) < 400*time.Millisecond; many++ {
			if _, _, err := t.trace(p); err != nil {
				return err
			}
		}
		fmt.Printf("%-8s %.0f million rays a second on the card, %d pieces of work, the slowest %.1f ms\n", p.Kind, float64(n)*float64(many)/1000/max(g.busy-busy, 1e-3), g.turns-turns, g.slowest)
	}
	fmt.Printf("Most memory in use: %d MB of %d MB. Done in %.1f seconds.\n", g.peak>>20, g.limit>>20, time.Since(start).Seconds())
	for _, n := range g.notes {
		fmt.Println("Note:", n)
	}
	if wrong > 0 {
		return fmt.Errorf("%w: %d checks failed", errWrong, wrong)
	}
	fmt.Println("All checks passed.")
	return nil
}
