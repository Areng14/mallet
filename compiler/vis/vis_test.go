package main

import (
	"bytes"
	"fmt"
	"math"
	"os"
	"path/filepath"
	"runtime/debug"
	"slices"
	"strings"
	"testing"
)

// quad is an axis-aligned hole across axis a at height h, in the other two axes from (x0,y0) to (x1,y1).
func quad(a int, h, x0, y0, x1, y1 float64) []vec {
	at := func(x, y float64) vec {
		switch a {
		case 0:
			return vec{h, x, y}
		case 1:
			return vec{y, h, x}
		}
		return vec{x, y, h}
	}
	return []vec{at(x0, y0), at(x1, y0), at(x1, y1), at(x0, y1)} // turns toward plus a
}

func world(t testing.TB, n int) *graph { return &graph{nc: n, out: make([][]int32, n)} }

func (g *graph) hole(t testing.TB, pts []vec, a, b int) {
	if err := g.add(pts, a, b); err != nil {
		t.Fatal(err)
	}
}

func solve(g *graph, fast bool, threads int) (*vis, *matrix) {
	v := &vis{g: g, threads: threads, fast: fast, quiet: true}
	return v, v.solve()
}

func expect(t *testing.T, m *matrix, rows ...string) {
	t.Helper()
	for i, r := range rows {
		for j, c := range r {
			if m.has(i, j) != (c == '1') {
				t.Errorf("%d sees %d: got %v", i, j, m.has(i, j))
			}
		}
	}
}

func TestStraight(t *testing.T) {
	g := world(t, 4)
	for i := 0; i < 3; i++ {
		g.hole(t, quad(0, float64(i+1)*100, 0, 0, 100, 100), i, i+1)
	}
	_, m := solve(g, false, 2)
	expect(t, m, "1111", "1111", "1111", "1111")
}

// Room 0 opens up into 1, which opens sideways into 2, which opens back down into 3. From 0 no line gets to 3.
func TestAroundCorners(t *testing.T) {
	g := world(t, 4)
	g.hole(t, quad(2, 100, 0, 0, 100, 100), 0, 1)
	g.hole(t, quad(0, 100, 0, 100, 100, 200), 1, 2)
	down := quad(2, 100, 100, 0, 200, 100)
	g.hole(t, []vec{down[3], down[2], down[1], down[0]}, 2, 3)
	_, m := solve(g, false, 2)
	expect(t, m, "1110", "1111", "1111", "0111")
}

// Three walls with a door each. The third door is seen through the first two only when it is close enough to their line.
func TestDoors(t *testing.T) {
	for _, c := range []struct {
		y    float64
		want bool
	}{{0, true}, {29, true}, {29.99, true}, {30.01, false}, {40, false}} {
		// Doors 10 wide at x 0 and 100. The steepest line rises 10 per 100, so at x 300 it tops out at 30.
		g := world(t, 4)
		g.hole(t, quad(0, 0, 0, 0, 10, 100), 0, 1)
		g.hole(t, quad(0, 100, 0, 0, 10, 100), 1, 2)
		g.hole(t, quad(0, 300, c.y, 0, c.y+10, 100), 2, 3)
		_, m := solve(g, false, 1)
		if m.has(0, 3) != c.want || m.has(3, 0) != c.want {
			t.Errorf("door at %g: got %v", c.y, m.has(0, 3))
		}
	}
}

// maze is a block of rooms with random doors in the walls, some walls with two.
func maze(t testing.TB, n int, seed uint64) *graph {
	r := rng(seed)
	g := world(t, n*n*n)
	for i := 0; i < n*n*n; i++ {
		at := [3]int{i % n, i / n % n, i / n / n}
		for a, step := range [3]int{1, n, n * n} {
			if at[a] == n-1 || r.unit() < 0.25 {
				continue
			}
			b, c := float64(at[(a+1)%3])*100, float64(at[(a+2)%3])*100
			h := float64(at[a]+1) * 100
			cut := func(x0, x1 float64) {
				w, d := (x1-x0)*(0.05+0.95*r.unit()), 100*(0.05+0.95*r.unit())
				x, y := x0+(x1-x0-w)*r.unit(), (100-d)*r.unit()
				g.hole(t, quad(a, h, b+x, c+y, b+x+w, c+y+d), i, i+step)
			}
			if r.unit() < 0.3 {
				cut(0, 50)
				cut(50, 100)
			} else {
				cut(0, 100)
			}
		}
	}
	return g
}

func covers(t *testing.T, what string, loose, tight *matrix) {
	t.Helper()
	for i := 0; i < tight.n; i++ {
		each(tight.row(i), func(j int) {
			if !loose.has(i, j) {
				t.Errorf("%s: %d and %d missing", what, i, j)
			}
		})
	}
}

func TestMazes(t *testing.T) {
	total, seen := 0, 0
	for seed := uint64(1); seed <= 25; seed++ {
		g := maze(t, 4, seed)
		v, m := solve(g, false, 8)
		if v.loose != 0 {
			t.Errorf("seed %d: %d pairs hit the work limit", seed, v.loose)
		}
		_, f := solve(g, true, 8)
		covers(t, "fast", f, m)
		h := &vis{g: g, threads: 8}
		miss, _, _ := h.hunt(m, 20000, false, func(a, b int) bool { return true })
		for _, x := range miss {
			t.Errorf("seed %d: %d and %d are visible: %s", seed, x.a, x.b, x.how)
		}
		total, seen = total+(m.count()-m.n)/2, seen+(h.found.count()-m.n)/2
		if _, again := solve(g, false, 1); !bytes.Equal(packVis(m.n, m), packVis(m.n, again)) {
			t.Error("the answer depends on the thread count")
		}
	}
	t.Logf("%d pairs marked visible, rays reached %d", total, seen)
}

// With almost no work allowed the answer must get looser, never lose anything a ray can reach.
func TestLimits(t *testing.T) {
	for seed := uint64(50); seed < 56; seed++ {
		g := maze(t, 4, seed)
		for _, rounds := range [][]int{{0}, {0, 1}, {1}, {30}, {0, 300}, {100000}} {
			v := &vis{g: g, threads: 8, quiet: true, rounds: rounds}
			m := v.solve()
			miss, _, _ := (&vis{g: g, threads: 8}).hunt(m, 10000, false, func(a, b int) bool { return true })
			if len(miss) > 0 {
				t.Errorf("seed %d, rounds %v: %d visible pairs are missing", seed, rounds, len(miss))
			}
		}
	}
}

// Without the memory for its tables, or without the time, the answer must still hold everything a ray can reach.
func TestShortage(t *testing.T) {
	g := maze(t, 6, 77)
	_, tight := solve(g, false, 8)
	for what, v := range map[string]*vis{
		"memory": {memory: 1}, "no time": {limit: 1}, "little time": {limit: 15e6}, "some time": {limit: 60e6}, "neither": {memory: 1, limit: 1},
	} {
		v.g, v.threads, v.quiet = g, 8, true
		m := v.solve()
		covers(t, what, m, tight)
		if v.coarse != (v.memory != 0) {
			t.Error(what, "coarse", v.coarse)
		}
		t.Logf("%s: %d pairs visible, late %v, at best %d", what, m.count(), v.late.Load(), tight.count())
	}
}

// Slanted portals come rounded, here far more than in a real file, so their corners lie a little off their planes. No ray may be lost to that.
func TestRounded(t *testing.T) {
	for seed := uint64(1); seed <= 12; seed++ {
		src := maze(t, 4, seed)
		g := world(t, src.nc)
		sin, cos := math.Sincos(0.4)
		for i := 0; i < len(src.p); i += 2 {
			p := &src.p[i]
			pts := slices.Clone(p.w.p[:p.w.n])
			for k, a := range pts {
				a = vec{a.x*cos - a.y*sin, a.x*sin + a.y*cos, a.z}
				a = vec{a.x, a.y*cos - a.z*sin, a.y*sin + a.z*cos}
				at := func(x float64) float64 { return math.Round(x*5) / 5 }
				pts[k] = vec{at(a.x), at(a.y), at(a.z)}
			}
			g.hole(t, pts, p.from, p.to)
		}
		_, m := solve(g, false, 8)
		miss, _, _ := (&vis{g: g, threads: 8}).hunt(m, 20000, false, func(a, b int) bool { return true })
		for _, x := range miss {
			t.Errorf("seed %d: %d and %d are visible: %s", seed, x.a, x.b, x.how)
		}
	}
}

func TestFog(t *testing.T) {
	g := world(t, 6)
	for i := 0; i < 5; i++ {
		g.hole(t, quad(0, float64(i+1)*100, 0, 0, 10, 10), i, i+1)
	}
	v := &vis{g: g, threads: 2, quiet: true, radius: 250}
	// The first portal is at 100, so whatever begins past 350 is hidden from room 0.
	expect(t, v.solve(), "111100", "111110")
}

func TestPackVis(t *testing.T) {
	m := newMatrix(2100)
	m.set(0, 0)
	m.set(0, 2099)
	for i := 0; i < 2100; i += 3 {
		m.set(5, i)
	}
	d := packVis(2100, m, m)
	at := le.Uint32(d[4:])
	if want := []byte{1, 0, 255, 0, 6, 8}; !bytes.Equal(d[at:int(at)+6], want) { // 1 byte, 261 zero bytes, 1 byte
		t.Errorf("first row is %v", d[at:int(at)+6])
	}
	s, err := unpackVis(d)
	if err != nil || fmt.Sprint(s[0].b) != fmt.Sprint(m.b) || fmt.Sprint(s[1].b) != fmt.Sprint(m.b) {
		t.Error("rows do not come back", err)
	}
	if _, err := unpackVis(d[:len(d)-1]); err == nil {
		t.Error("a cut lump was accepted")
	}
}

// tiny builds the smallest map file that has two leafs, a game lump and a pak lump behind it.
func tiny(version uint32) []byte {
	b := &bsp{version: version, rev: 7}
	stride, lv := 32, uint32(1)
	if version == 25 {
		stride, lv = 56, 2
	}
	b.lumps[lumpLeafs] = lump{ofs: 1036, version: lv, data: make([]byte, 2*stride)}
	for i := 0; i < 2; i++ {
		d := b.lumps[lumpLeafs].data[i*stride:]
		if version == 25 {
			le.PutUint32(d[4:], uint32(i))
			le.PutUint32(d[52:], 0xffffffff)
			le.PutUint32(d[12:], []uint32{0, 0x42c80000}[i]) // from x 0 or 100
			for a := 0; a < 3; a++ {
				le.PutUint32(d[24+4*a:], []uint32{0x42c80000, 0x43480000}[max(i, min(a, 1))]) // to x 100 or 200
			}
		} else {
			le.PutUint16(d[4:], uint16(i))
			le.PutUint16(d[28:], 0xffff)
			le.PutUint16(d[8:], uint16(i*100))
			for a := 0; a < 3; a++ {
				le.PutUint16(d[14+2*a:], []uint16{100, 200}[max(i, min(a, 1))])
			}
		}
	}
	b.lumps[lumpVis].ofs = 1040
	// One plane at x 100 with leaf 1 in front of it and leaf 0 behind.
	b.lumps[lumpPlanes] = lump{ofs: 1050, data: make([]byte, 20)}
	le.PutUint32(b.lumps[lumpPlanes].data, 0x3f800000)
	le.PutUint32(b.lumps[lumpPlanes].data[12:], 0x42c80000)
	b.lumps[lumpNodes] = lump{ofs: 1051, version: lv - 1, data: make([]byte, 32+16*(lv-1))}
	le.PutUint32(b.lumps[lumpNodes].data[4:], 0xfffffffe)
	le.PutUint32(b.lumps[lumpNodes].data[8:], 0xffffffff)
	b.lumps[lumpModels] = lump{ofs: 1052, data: make([]byte, 48)}
	game := make([]byte, 28)
	le.PutUint32(game, 1)
	copy(game[4:], "prps")
	le.PutUint32(game[12:], 1100+20)
	le.PutUint32(game[16:], 8)
	copy(game[20:], "GAMEDATA")
	b.lumps[lumpGame] = lump{ofs: 1100, data: game}
	b.lumps[40] = lump{ofs: 1200, data: []byte("PAK!!")}
	raw, _ := b.bytes()
	return raw
}

func TestWholeRun(t *testing.T) {
	const prt = "PRT1\n2\n1\n4 0 1 (100 0 0 ) (100 100 0 ) (100 100 100 ) (100 0 100 ) \n"
	for _, version := range []uint32{20, 21, 25} {
		base := filepath.Join(t.TempDir(), "map")
		raw := tiny(version)
		os.WriteFile(base+".bsp", raw, 0o644)
		os.WriteFile(base+".prt", []byte(prt), 0o644)
		v := &vis{threads: 2, quiet: true}
		if err := v.run(base); err != nil {
			t.Fatal(err)
		}
		b, err := readBSP(base + ".bsp")
		if err != nil {
			t.Fatal(err)
		}
		s, err := unpackVis(b.lumps[lumpVis].data)
		if err != nil {
			t.Fatal(err)
		}
		expect(t, s[0], "11", "11")
		g := b.lumps[lumpGame]
		out, _ := os.ReadFile(base + ".bsp")
		if o := le.Uint32(g.data[12:]); int(o) != g.ofs+20 || string(out[o:o+8]) != "GAMEDATA" {
			t.Error("the game lump lost its place")
		}
		if string(b.lumps[40].data) != "PAK!!" || b.rev != 7 {
			t.Error("another lump changed")
		}
		if err := (&vis{threads: 2, quiet: true}).run(base); err != nil {
			t.Fatal(err)
		}
		if again, _ := os.ReadFile(base + ".bsp"); !bytes.Equal(again, out) {
			t.Error("a second run changes the file")
		}
		// Anything wrong must leave the map as it was.
		for what, bad := range map[string][2]string{
			"another map's portals": {string(raw), strings.ReplaceAll(prt, "100", "900")},
			"a moved portal":        {string(raw), strings.ReplaceAll(prt, "(100", "(90")},
			"a cluster too many":    {string(raw), strings.Replace(prt, "\n2\n", "\n3\n", 1)},
			"cut portal file":       {string(raw), prt[:40]},
			"unknown version":       {"VBSP\x13" + string(raw[5:]), prt},
			"compressed lump":       {string(raw[:8+16*lumpLeafs+12]) + "\x01" + string(raw[8+16*lumpLeafs+13:]), prt},
		} {
			os.WriteFile(base+".bsp", []byte(bad[0]), 0o644)
			os.WriteFile(base+".prt", []byte(bad[1]), 0o644)
			if (&vis{threads: 2, quiet: true}).run(base) == nil {
				t.Errorf("%s: no error", what)
			}
			if now, _ := os.ReadFile(base + ".bsp"); string(now) != bad[0] {
				t.Errorf("%s: the map changed", what)
			}
		}
	}
}

// vbsp keeps leaves thinner than the distance at which the portal file is compared with the map, and moves a side a
// little. Such a map is fine, one whose portal is somewhere else is not.
func TestThinLeaf(t *testing.T) {
	for _, c := range []struct {
		plane float32
		at    string
		ok    bool
	}{{100, "100", true}, {100.4, "100", true}, {100, "90", false}, {100, "110", false}} {
		b, err := parseBSP(tiny(21))
		if err != nil {
			t.Fatal(err)
		}
		le.PutUint32(b.lumps[lumpPlanes].data[12:], math.Float32bits(c.plane))
		g, err := parsePrt(strings.NewReader(strings.ReplaceAll("PRT1\n2\n1\n4 0 1 (X 0 0 ) (X 100 0 ) (X 100 100 ) (X 0 100 ) \n", "X", c.at)))
		if err != nil {
			t.Fatal(err)
		}
		if err := b.matches(g); (err == nil) != c.ok {
			t.Errorf("map split at %g, portal at %s: %v", c.plane, c.at, err)
		}
	}
}

func TestFogRadius(t *testing.T) {
	ent := func(far string) string { return `{"classname" "env_fog_controller" "farz" "` + far + `"}` }
	for in, want := range map[string]float64{
		`{"classname" "worldspawn"}`: 0, ent("-1"): 0, ent("1500"): 1500, ent("1500") + ent("4000"): 4000, ent("1500") + ent("-1"): 0,
		`{"classname" "logic_auto" "OnMapSpawn" "fog,SetFarZ,9000,0,-1"}` + ent("1500"):                              0,
		`{"classname" "a" "x" "}"}` + ent("1500") + `{"message" "} {" "farz" "-1" "classname" "env_fog_controller"}`: 0,
	} {
		b := &bsp{}
		b.lumps[lumpEntities].data = []byte(in)
		if got := b.fogRadius(); got != want {
			t.Errorf("%s: %g", in, got)
		}
	}
}

// A portal file that leaves a hole out altogether would hide one side of it from the other, so it must not be taken.
func TestLostHole(t *testing.T) {
	b, err := parseBSP(tiny(21))
	if err != nil {
		t.Fatal(err)
	}
	g, err := parsePrt(strings.NewReader("PRT1\n2\n0\n"))
	if err != nil {
		t.Fatal(err)
	}
	if b.matches(g) == nil {
		t.Error("two rooms that meet were taken without a hole between them")
	}
	// A solid wall between the two is fine.
	d := b.lumps[lumpLeafs].data
	wall := append([]byte(nil), d[:32]...)
	le.PutUint32(wall, contentsSolid)
	le.PutUint16(wall[4:], 0xffff)
	b.lumps[lumpLeafs].data = append(d, wall...)
	b.lumps[lumpPlanes].data = append(b.lumps[lumpPlanes].data, b.lumps[lumpPlanes].data...)
	le.PutUint32(b.lumps[lumpPlanes].data[32:], math.Float32bits(92))
	n := append(b.lumps[lumpNodes].data, b.lumps[lumpNodes].data...)
	le.PutUint32(n[8:], 1) // behind x 100 a second cut at x 92, the wall before it
	le.PutUint32(n[32:], 1)
	le.PutUint32(n[36:], 0xfffffffd)
	b.lumps[lumpNodes].data = n
	if err := b.matches(g); err != nil {
		t.Error("two rooms with a wall between them:", err)
	}
}

// A round is cut into portions so that what waits to be stored stays small. Together they must cover every pair once.
func TestPortions(t *testing.T) {
	v := &vis{open: newMatrix(200)}
	r, order, total := rng(3), []int32{}, 0
	for i := 0; i < 200; i += 3 {
		order = append(order, int32(i))
		for j := 0; j < 200; j++ {
			if r.unit() < 0.4 {
				v.open.set(i, j)
				total++
			}
		}
	}
	for _, c := range [][2]int{{1 << 20, 1 << 24}, {7, 1 << 24}, {1 << 20, 100}, {1000, 8 * 64}, {1, 1}} {
		for _, single := range []bool{false, true} {
			v.portion = c[1]
			q, seen, did := &queue{v: v, order: order, single: single, most: c[0]}, newMatrix(200), 0
			for part := q.next(); len(part) > 0; part = q.next() {
				if len(part) > c[0] || single && len(part)*8 > c[1]+8 {
					t.Fatalf("%v: a portion of %d", c, len(part))
				}
				for _, j := range part {
					k := 0
					if single {
						k = int(j.only)
						did++
					}
					if single && !v.open.has(int(j.base), k) || seen.has(int(j.base), k) {
						t.Fatalf("%v: %v twice or not open", c, j)
					}
					seen.set(int(j.base), k)
				}
			}
			if single && did != total || !single && seen.count() != len(order) {
				t.Errorf("%v single %v: %d of %d pairs", c, single, did, total)
			}
		}
	}
}

// Memory must stay near what was allowed: fewer threads and smaller portions first, the looser pass only when the tables
// themselves do not fit.
func TestBudget(t *testing.T) {
	g := maze(t, 12, 5)
	_, tight := solve(g, false, 8)
	need := (&vis{g: g, to: make([]int32, len(g.p)), portion: 1 << 18}).needs(1)
	for _, c := range []struct {
		memory uint64
		coarse bool
	}{{need + 1, false}, {need - 1, true}} {
		v := &vis{g: g, threads: 16, quiet: true, memory: c.memory}
		m := v.solve()
		// Smaller portions settle borderline pairs in another order, so what differs has to be judged by rays.
		miss, _, _ := (&vis{g: g, threads: 8}).hunt(m, 3000, true, func(a, b int) bool { return tight.has(a, b) })
		for _, x := range miss {
			t.Errorf("with %d bytes %d and %d are visible: %s", c.memory, x.a, x.b, x.how)
		}
		if v.coarse != c.coarse {
			t.Errorf("with %d of %d bytes: coarse %v", c.memory, need, v.coarse)
		}
	}
	old := debug.SetMemoryLimit(1 << 30)
	defer debug.SetMemoryLimit(old)
	v := &vis{g: g, threads: 16, quiet: true}
	v.ready()
	if a, b := v.needs(16), v.needs(1); a <= b {
		t.Error("more threads must count")
	}
}
