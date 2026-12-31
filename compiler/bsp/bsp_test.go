package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"math"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

// tests/mbspgo.test.ts compares whole maps with the TypeScript version. Here are the parts that are easy to get wrong.

func TestNumbers(t *testing.T) {
	for _, c := range []struct{ got, want string }{
		{text(0.1), "0.1"}, {text(1e21), "1e+21"}, {text(1e-7), "1e-7"}, {text(123456789012345680000), "123456789012345680000"}, {text(math.Copysign(0, -1)), "0"}, {text(-1.5), "-1.5"}, {text(math.Inf(-1)), "-Infinity"},
		{fixed(0.5, 0), "1"}, {fixed(-2.5, 0), "-3"}, {fixed(1.005, 2), "1.00"}, {fixed(0.000001, 6), "0.000001"}, {fixed(-1e-9, 6), "-0.000000"}, {fixed(math.Copysign(0, -1), 6), "0.000000"},
		{num6(1.23456789), "1.234568"}, {num6(-1e-9), "0"},
		{text(round(2.5)), "3"}, {text(round(-2.5)), "-2"}, {text(round(0.49999999999999994)), "0"},
		{text(number(" 0x10 ")), "16"}, {text(number("1e3")), "1000"}, {text(number("")), "0"}, {text(number("1 2")), "NaN"}, {text(number(".5")), "0.5"}, {text(number("5.")), "5"}, {text(number("1_0")), "NaN"}, {text(number("inf")), "NaN"},
		{text(startNumber("12px")), "12"}, {text(startNumber("-.5e1x")), "-5"}, {text(startNumber("x")), "NaN"},
		{fmt.Sprint(int32of(4294967297)), "1"}, {fmt.Sprint(int32of(-1.9)), "-1"}, {fmt.Sprint(int32of(2147483648)), "-2147483648"}, {fmt.Sprint(int32of(math.NaN())), "0"},
	} {
		if c.got != c.want {
			t.Errorf("got %s, want %s", c.got, c.want)
		}
	}
}

func TestSort(t *testing.T) {
	s := uint32(1)
	next := func(n int) int { s = s*1103515245 + 12345; return int(s>>16) % n }
	for range 300 {
		l := make([][2]int, next(400))
		for i := range l {
			l[i] = [2]int{next(30), i}
		}
		want := slices.Clone(l)
		slices.SortStableFunc(want, func(a, b [2]int) int { return a[0] - b[0] })
		if timsort(l, func(a, b [2]int) float64 { return float64(a[0] - b[0]) }); !slices.Equal(l, want) {
			t.Fatal("not in order")
		}
	}
}

func TestIncluding(t *testing.T) {
	for _, c := range [][2]string{
		{`"include" "materials/a.vmt" x`, `"include" "materials/b.vmt" x`},
		{"INCLUDE materials/a.vmt\nx", "INCLUDE \"materials/b.vmt\"\nx"},
		{"nothing", "nothing"},
	} {
		if got := including(c[0], "materials/b.vmt"); got != c[1] {
			t.Errorf("%q gave %q", c[0], got)
		}
	}
	if got := swapWord("$envmap ENV_cubemap env_cubemap", "env_cubemap", "maps/x$$y"); got != "$envmap maps/x$y maps/x$y" {
		t.Error(got)
	}
}

// hall writes a room with some things in it. open leaves out its ceiling.
func hall(open bool) string {
	var b strings.Builder
	id := 1
	box := func(lo, hi [3]int) {
		x, y, z, X, Y, Z := lo[0], lo[1], lo[2], hi[0], hi[1], hi[2]
		fmt.Fprintf(&b, "solid\n{\n\"id\" \"%d\"\n", id)
		id++
		for i, p := range [][9]int{{x, Y, Z, X, Y, Z, X, y, Z}, {x, y, z, X, y, z, X, Y, z}, {x, Y, Z, x, y, Z, x, y, z}, {X, Y, z, X, y, z, X, y, Z}, {X, Y, Z, x, Y, Z, x, Y, z}, {X, y, z, x, y, z, x, y, Z}} {
			u, v := "[1 0 0 0] 0.25", "[0 -1 0 0] 0.25"
			if i > 1 {
				v = "[0 0 -1 0] 0.25"
				if i < 4 {
					u = "[0 1 0 0] 0.25"
				}
			}
			fmt.Fprintf(&b, "side\n{\n\"id\" \"%d\"\n\"plane\" \"(%d %d %d) (%d %d %d) (%d %d %d)\"\n\"material\" \"WALL\"\n\"uaxis\" \"%s\"\n\"vaxis\" \"%s\"\n\"lightmapscale\" \"16\"\n}\n", id*10+i, p[0], p[1], p[2], p[3], p[4], p[5], p[6], p[7], p[8], u, v)
		}
		b.WriteString("}\n")
	}
	b.WriteString("world\n{\n\"id\" \"1\"\n\"mapversion\" \"7\"\n\"classname\" \"worldspawn\"\n")
	for a := range 3 {
		for s := range 2 {
			if open && a == 2 && s == 1 {
				continue
			}
			lo, hi := [3]int{-16, -16, -16}, [3]int{1040, 1040, 272}
			if s == 1 {
				lo[a] = hi[a] - 16
			} else {
				hi[a] = 0
			}
			box(lo, hi)
		}
	}
	for i := range 40 {
		x, y := i%8*128+16, i/8*200+40
		box([3]int{x, y, 0}, [3]int{x + 16 + i, y + 50, 40 + i*5})
	}
	b.WriteString("}\nentity\n{\n\"id\" \"900\"\n\"classname\" \"info_player_start\"\n\"origin\" \"8 8 8\"\n}\nentity\n{\n\"id\" \"901\"\n\"classname\" \"func_door\"\n\"origin\" \"500 20 100\"\n")
	box([3]int{490, 10, 90}, [3]int{510, 30, 110})
	b.WriteString("}\n")
	return b.String()
}

// make1 builds a map as Mallet would have it built, and gives the last message.
func make1(t *testing.T, vmf string, threads int, base string) string {
	t.Helper()
	dir := filepath.Dir(base)
	from := filepath.Join(dir, "in.vmf")
	if err := os.WriteFile(from, []byte(vmf), 0o666); err != nil {
		t.Fatal(err)
	}
	var in []byte
	put := func(d []byte) { in = append(le.AppendUint32(in, uint32(len(d))), d...) }
	want, _ := json.Marshal(wanted{Map: from, Base: base, Name: "test", Maps: []string{dir}})
	put(want)
	put([]byte(`{"mats":[{"name":"WALL","contents":1,"flags":0,"surfaceprop":"default"}],"props":[]}`))
	var n []byte
	for _, x := range []float64{512, 512, 0.5, 0.5, 0.5, math.NaN(), math.NaN()} {
		n = le.AppendUint64(n, math.Float64bits(x))
	}
	put(n)
	out, err := os.Create(filepath.Join(dir, "said"))
	if err != nil {
		t.Fatal(err)
	}
	defer out.Close()
	j := &job{threads: threads, wire: wire{bytes.NewReader(in), out}}
	if err := j.run(); err != nil {
		t.Fatal(err)
	}
	d, _ := os.ReadFile(out.Name())
	last := ""
	for len(d) > 4 {
		k := int(le.Uint32(d)) + 4
		last, d = string(d[4:k]), d[k:]
	}
	return last
}

func TestSameEachTime(t *testing.T) {
	var first []byte
	for i := range 12 {
		base := filepath.Join(t.TempDir(), "test")
		said := make1(t, hall(false), []int{1, 8, 3}[i%3], base)
		if !strings.Contains(said, `"leak":null,"warnings":[]`) {
			t.Fatal(said)
		}
		b, err := os.ReadFile(base + ".bsp")
		if err != nil {
			t.Fatal(err)
		}
		if first == nil {
			first = b
		} else if !bytes.Equal(first, b) {
			t.Fatal("another result with other threads")
		}
		if _, err := os.Stat(base + ".prt"); err != nil {
			t.Error(err)
		}
	}
}

func TestLeak(t *testing.T) {
	base := filepath.Join(t.TempDir(), "test")
	os.WriteFile(base+".prt", []byte("old"), 0o666)
	if said := make1(t, hall(true), 4, base); !strings.Contains(said, `"leak":{"from":"info_player_start","path":[[8,8,8],`) {
		t.Fatal(said)
	}
	if exists(base+".prt") || !exists(base+".lin") {
		t.Error("the old openings are still there, or the way out is not")
	}
	if l, _ := filepath.Glob(filepath.Join(filepath.Dir(base), "*.tmp")); len(l) > 0 {
		t.Error("left over", l)
	}
}

func TestNotAMap(t *testing.T) {
	base := filepath.Join(t.TempDir(), "test")
	if said := make1(t, "hello", 1, base); !strings.Contains(said, `"fail":"This is not a map file`) {
		t.Fatal(said)
	}
	if exists(base + ".bsp") {
		t.Error("something was written")
	}
}

func TestLong(t *testing.T) {
	for in, want := range map[string]string{
		`C:\a\b.vmf`: `\\?\C:\a\b.vmf`, `C:\a/b/../c.vmf`: `\\?\C:\a\c.vmf`, `C:/a/b.vmf`: `\\?\C:\a\b.vmf`,
		`\\pc\maps/b.vmf`: `\\?\UNC\pc\maps\b.vmf`, `//pc/maps/b.vmf`: `\\?\UNC\pc\maps\b.vmf`, `\\?\C:\a`: `\\?\C:\a`, `b.vmf`: `b.vmf`,
	} {
		if got := long(in); got != want {
			t.Errorf("%s: %s, not %s", in, got, want)
		}
	}
}

// The second cut runs from just under the first one to well over it, so close that a short opening looks flat against both.
func TestOpeningBesideWedge(t *testing.T) {
	l := math.Hypot(600, 0.21)
	over, cut := &plane{vec{-0.21 / l, 600 / l, 0}, 99.99 * 600 / l}, false
	g := grow(1, nil, box{vec{}, vec{600, 200, 100}}, nil, func(r *room) *plane {
		switch b := &r.box; {
		case b.min[1] == 0 && b.max[1] == 200:
			return &plane{vec{0, 1, 0}, 100}
		case b.max[1] <= 100.001:
			if b.min[0] < 50 && b.max[0] > 50 {
				return &plane{vec{1, 0, 0}, 50}
			}
		case !cut:
			cut = true
			return over
		}
		return nil
	}, false)
	g.join(1, false)
	if len(g.rooms) != 4 {
		t.Fatal(len(g.rooms), "rooms")
	}
	for x := 2.0; x < 600; x += 4 {
		a, b := g.root.at(&vec{x, 99.999, 50}), g.root.at(&vec{x, 100.0005, 50})
		if !slices.ContainsFunc(a.gates, func(q *gate) bool { return q.front == b || q.back == b }) {
			t.Fatal("no opening at", x)
		}
	}
}
