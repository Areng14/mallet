//go:build windows

package main

import (
	"bufio"
	"encoding/binary"
	"encoding/json"
	"io"
	"math"
	"slices"
	"strings"
	"testing"
	"time"
)

// client talks to serve as Mallet does.
type client struct {
	t   *testing.T
	in  *io.PipeWriter
	out *bufio.Reader
	end chan int
	ids int
}

func startServe(t *testing.T) *client {
	o := options{adapter: -1, software: true}
	g, err := openGPU(o)
	if err != nil {
		t.Skip("no software adapter with ray tracing: ", err)
	}
	g.close()
	r, in := io.Pipe()
	from, out := io.Pipe()
	c := &client{t: t, in: in, out: bufio.NewReader(from), end: make(chan int, 1)}
	go func() { c.end <- serve(o, 10, r, out); out.Close() }()
	if a, _ := c.hear(); a.Name == "" {
		t.Fatal("no greeting: ", a.Error)
	}
	return c
}
func (c *client) send(m map[string]any, data []byte) {
	j, _ := json.Marshal(m)
	binary.Write(c.in, binary.LittleEndian, [2]uint32{uint32(len(j)), uint32(len(data))})
	c.in.Write(j)
	c.in.Write(data)
}
func (c *client) hear() (reply, []byte) {
	for {
		var h [2]uint32
		if err := binary.Read(c.out, binary.LittleEndian, &h); err != nil {
			c.t.Fatal(err)
		}
		j, d := make([]byte, h[0]), make([]uint64, (h[1]+7)/8)
		io.ReadFull(c.out, j)
		io.ReadFull(c.out, bytesOf(d)[:h[1]])
		var a reply
		if err := json.Unmarshal(j, &a); err != nil {
			c.t.Fatal(err)
		}
		if a.Part == nil {
			return a, bytesOf(d)[:h[1]]
		}
	}
}
func (c *client) ask(m map[string]any, data []byte) []byte {
	c.t.Helper()
	go c.send(m, data)
	a, d := c.hear()
	if a.Error != "" {
		c.t.Fatal(m["op"], m["prog"], ": ", a.Error)
	}
	return d
}
func (c *client) buffer(data []byte, floats int) int {
	c.ids++
	c.send(map[string]any{"op": "buffer", "id": c.ids, "floats": floats}, data)
	return c.ids
}
func blocksOf(runs []run, width func(r *run) uint32) []byte {
	var b []run
	for _, r := range runs {
		for i := uint32(0); i < r.Count; i += 32 {
			x := r
			x.Point, x.Out, x.Count = r.Point+i, r.Out+i*width(&r), min(32, r.Count-i)
			b = append(b, x)
		}
	}
	return bytesOf(b)
}

// serveScene sends the test room and gives back what passes need.
func serveScene(c *client) (*scene, []*passData, func(p *passData) []float32, map[string]int) {
	s, passes, _ := testScene(12)
	raw, _ := arrayOf[tri](s, s.Tris)
	at := map[string]int{}
	extra, tris := c.buffer(bytesOf(s.extra), 0), 0
	tris = c.buffer(bytesOf(raw), 0)
	o, e, w := s.Occluders, s.Emitters, s.World
	c.ask(map[string]any{"op": "scene", "bufs": []int{extra, tris}, "parts": [][2]int{{0, o}, {o, e}, {0, 0}, {o + e, w}, {o + e + w, s.Veils}}}, nil)
	put := func(name string, data []byte) int {
		if name == "" || len(data) == 0 {
			return extra
		}
		if at[name] == 0 {
			at[name] = c.buffer(data, 0)
		}
		return at[name]
	}
	return s, passes, func(p *passData) []float32 {
		out := c.buffer(nil, p.size)
		pts := c.buffer(bytesOf(p.points), 0)
		b := []int{extra, tris, 0, pts, extra, out}
		if p.Faces != "" {
			b[4] = put(p.Faces, bytesOf(p.faces))
		}
		flag := func(v bool) string {
			if v {
				return "1"
			}
			return "0"
		}
		strata := 0
		if p.Strata {
			strata = 1
		}
		set := []int64{int64(p.Rays), int64(p.First), 0, 0, int64(p.Seed), int64(strata), int64(p.Suns), 0, 0, 0}
		sets := [][]int64{set}
		light := 0
		if len(p.light) > 0 {
			light = put(p.Light, bytesOf(p.light))
		}
		prog := ""
		switch p.Kind {
		case "buried":
			prog = "buried00"
		case "lamps", "sky", "proplamps", "propsky":
			prog = "direct" + flag(p.Veils) + flag(p.Beams)
			if p.vertices() {
				prog = "prop" + prog[6:]
			}
			b = append(b, put(p.Lights, bytesOf(p.lights)), c.buffer(bytesOf(p.list), 0), put(p.Dirs, bytesOf(p.dirs)))
			set[setDirs] = int64(p.Sun)
			if strings.HasSuffix(p.Kind, "sky") {
				set[setDirs] = int64(p.Rays)
				set[setSeed] = 128
				sets = nil
				for k := 0; k < p.Rays; k += 128 {
					x := append([]int64(nil), set...)
					x[setFirst] = int64(k)
					sets = append(sets, x)
				}
			}
		case "gather":
			prog = "gather" + flag(p.Veils) + flag(p.Props)
			b = append(b, put(p.Lit, bytesOf(p.lit)), light)
			set[setDirs], set[setSun] = 32, int64(p.Glow)
			set = append(set, 1)
			for _, v := range p.Lattice {
				set = append(set, int64(v))
			}
			sets = nil
			for k := 0; k < p.Rays; k += 32 {
				x := append([]int64(nil), set...)
				x[setFirst] = int64(k)
				sets = append(sets, x)
			}
		case "ambient", "propbounce":
			prog = map[string]string{"ambient": "air", "propbounce": "bounce"}[p.Kind] + flag(p.Veils) + flag(p.Props)
			b = append(b, put(p.Seen, bytesOf(p.seen)), light, put(p.Dirs, bytesOf(p.dirs)))
			set[setSun], set[setSeed] = int64(p.Glow), int64(p.Rays)
			if p.Kind == "ambient" {
				b = append(b, put(p.Lamps, bytesOf(p.lamps)))
			}
		case "shade", "shadeprop":
			prog = p.Kind + "00"
		}
		c.ask(map[string]any{"op": "run", "prog": prog, "sets": sets, "bufs": b}, blocksOf(p.runs, func(r *run) uint32 { return uint32(p.width(r)) }))
		return viewOf[float32](c.ask(map[string]any{"op": "read", "id": out, "floats": p.size}, nil))
	}, map[string]int{"extra": extra, "tris": tris}
}

func TestServe(t *testing.T) {
	c := startServe(t)
	_, passes, trace, _ := serveScene(c)
	g, err := openGPU(options{adapter: -1, software: true})
	if err != nil {
		t.Fatal(err)
	}
	defer g.close()
	s, again, _ := testScene(12)
	tr, err := newTracer(g, s)
	if err != nil {
		t.Fatal(err)
	}
	defer tr.close()
	for i, p := range passes {
		got := trace(p)
		want, _, err := tr.trace(again[i])
		if err != nil {
			t.Fatal(err)
		}
		sum, off := 0.0, 0.0
		for k := range want {
			sum += math.Abs(float64(want[k]))
			off += math.Abs(float64(want[k] - got[k]))
		}
		if sum == 0 || off > sum*1e-6 {
			t.Errorf("%s: served results differ by %g of %g", p.Kind, off, sum)
		}
	}
	// Spreading, adding up and leaping against plain sums.
	const n = 10000
	row, part, flat := make([]uint32, n+1), make([][2]uint32, n), make([]float32, n*6)
	direct := make([][4]float32, n)
	for i := range n {
		row[i+1], part[i] = uint32(i+1), [2]uint32{uint32(n - 1 - i), math.Float32bits(0.5)}
		flat[i*6], flat[i*6+3], flat[i*6+4], direct[i] = float32(i), 1, 1, [4]float32{1, 2, 3}
	}
	rb, pb, fb, db, now, was, sums := c.buffer(bytesOf(row), 0), c.buffer(bytesOf(part), 0), c.buffer(bytesOf(flat), 0), c.buffer(bytesOf(direct), 0), c.buffer(nil, n*4), c.buffer(bytesOf(direct), 0), c.buffer(nil, 12)
	c.ask(map[string]any{"op": "once", "prog": "spread", "sets": [][]int64{{n, int64(math.Float32bits(2))}}, "bufs": []int{rb, pb, fb, db, now}}, nil)
	c.ask(map[string]any{"op": "once", "prog": "tally", "sets": [][]int64{{n, 0}}, "bufs": []int{now, was, sums}}, nil)
	total := viewOf[[4]float32](c.ask(map[string]any{"op": "read", "id": sums, "floats": 12}, nil))
	if d := total[0][1] + total[1][1] + total[2][1]; math.Abs(float64(d)-n*(n-1)/2) > 100 {
		t.Error("the change adds up to ", d)
	}
	c.ask(map[string]any{"op": "once", "prog": "leap", "sets": [][]int64{{n, int64(math.Float32bits(1))}}, "bufs": []int{now, was}}, nil)
	if x := viewOf[[4]float32](c.ask(map[string]any{"op": "read", "id": now, "floats": n * 4}, nil)); x[0][0] != 1+2*(n-1) || x[0][1] != 2 {
		t.Error("a leap gives ", x[0])
	}
	// Reading only the first of each few numbers, and averages without hidden places.
	gb, hb := c.buffer(bytesOf([]float32{1, 2, 3, 5, 7, 9, 100, 200, 300, 10, 20, 30}), 0), c.buffer(bytesOf([]float32{0, 0, 1, 0}), 0)
	if x := viewOf[float32](c.ask(map[string]any{"op": "read", "id": gb, "floats": 12, "of": 3, "keep": 1}, nil)); !slices.Equal(x, []float32{1, 5, 100, 10}) {
		t.Error("the first of each three are ", x)
	}
	if x := viewOf[float32](c.ask(map[string]any{"op": "fold", "id": gb, "to": hb}, bytesOf([]uint32{3, 0, 3, 0, 3, 1, 9, 3, 0, 2, 0, 2, 1, 6}))); !slices.Equal(x[:5], []float32{0, 13, 24.5, 36, -1}) {
		t.Error("the averages are ", x)
	}
	c.in.Close()
	select {
	case code := <-c.end:
		if code != 0 {
			t.Error("it ended with ", code)
		}
	case <-time.After(20 * time.Second):
		t.Error("it did not end when its caller went away")
	}
}

// Whatever a caller sends, wrong numbers must never reach the card.
func TestServeRefuses(t *testing.T) {
	for name, spoil := range map[string]func(c *client, ids map[string]int, p *passData) map[string]any{
		"no such buffer": func(c *client, ids map[string]int, p *passData) map[string]any {
			return map[string]any{"op": "read", "id": 999, "floats": 1}
		},
		"past the end": func(c *client, ids map[string]int, p *passData) map[string]any {
			return map[string]any{"op": "read", "id": ids["tris"], "floats": 1 << 28}
		},
		"averages past the end": func(c *client, ids map[string]int, p *passData) map[string]any {
			// The rows are the blocks this test sends along, which are no rows.
			return map[string]any{"op": "fold", "id": c.buffer(nil, 4)}
		},
		"no such program": func(c *client, ids map[string]int, p *passData) map[string]any {
			return map[string]any{"op": "run", "prog": "x", "sets": [][]int64{{1}}, "bufs": []int{}}
		},
		"results too small": func(c *client, ids map[string]int, p *passData) map[string]any {
			return map[string]any{"op": "run", "prog": "buried00", "sets": [][]int64{{0, 0, 0, 0, 0, 0, 0, 0, 0}}, "bufs": []int{ids["extra"], ids["tris"], 0, c.buffer(bytesOf(p.points), 0), c.buffer(bytesOf(p.faces), 0), c.buffer(nil, 4)}}
		},
		"reads what it writes": func(c *client, ids map[string]int, p *passData) map[string]any {
			b := c.buffer(nil, 64)
			return map[string]any{"op": "once", "prog": "leap", "sets": [][]int64{{4, 0}}, "bufs": []int{b, b}}
		},
		"stopped": func(c *client, ids map[string]int, p *passData) map[string]any {
			c.send(map[string]any{"op": "stop"}, nil)
			time.Sleep(50 * time.Millisecond)
			return map[string]any{"op": "read", "id": ids["tris"], "floats": 4}
		},
	} {
		t.Run(name, func(t *testing.T) {
			c := startServe(t)
			_, passes, _, ids := serveScene(c)
			go c.send(spoil(c, ids, passes[0]), blocksOf(passes[0].runs, func(*run) uint32 { return 1 }))
			a, _ := c.hear()
			want := exitBad
			if name == "stopped" {
				want = exitStopped
			}
			if a.Error == "" || a.Code != want {
				t.Errorf("answered %+v", a)
			}
			if code := <-c.end; code != want {
				t.Error("ended with ", code)
			}
		})
	}
}
