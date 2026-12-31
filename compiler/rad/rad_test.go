//go:build windows

package main

import (
	"errors"
	"math"
	"os"
	"slices"
	"testing"
)

// The tests use Windows' software adapter, so that they never load the card that draws the screen. MRAY_TEST_CARD=1 tests the real card.
func open(t *testing.T, o options) (*gpu, *scene, []*passData, []checkRay, *tracer) {
	t.Helper()
	o.adapter, o.software = -1, os.Getenv("MRAY_TEST_CARD") == ""
	g, err := openGPU(o)
	if errors.Is(err, errUnfit) {
		t.Skip(err)
	}
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(g.close)
	s, passes, rays := testScene(12)
	tr, err := newTracer(g, s)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(tr.close)
	return g, s, passes, rays, tr
}

func TestAgainstProcessor(t *testing.T) {
	_, s, passes, rays, tr := open(t, options{debug: true})
	ref := newReference(s)
	rays = rays[:20000]
	hits, err := tr.rays(rays)
	if err != nil {
		t.Fatal(err)
	}
	if c := ref.compareRays(rays, hits); float64(max(c.hit, c.lit, c.pass)) > raysOff*float64(c.rays) {
		t.Error(c)
	}
	for _, p := range passes {
		got, _, err := tr.trace(p)
		if err != nil {
			t.Fatal(p.Kind, err)
		}
		at := p.pick(400)
		want := ref.light(p, at)
		a := measure(len(at), func(i int) ([]float64, []float64) {
			w := p.width(at[i].run)
			o := make([]float64, w)
			for k, v := range got[int(at[i].run.Out)+at[i].k*w:][:w] {
				o[k] = float64(v)
			}
			return ready(p, o), ready(p, want[i])
		})
		if a.error > lightOff {
			t.Error(p.Kind, a)
		}
	}
}

// However the work is cut, by time or by memory, the answer is the same to the last bit.
func TestCutsDoNotShow(t *testing.T) {
	_, _, passes, _, a := open(t, options{})
	_, _, _, _, b := open(t, options{budget: 48 << 20})
	a.target, b.target = 20, 0.5
	b.g.rest = 0.05
	for i, p := range passes {
		if p.Kind == "gather" || p.Kind == "sky" {
			p.Rays = 64
		}
		x, _, err := a.trace(p)
		if err != nil {
			t.Fatal(err)
		}
		y, _, err := b.trace(passes[i])
		if err != nil {
			t.Fatal(err)
		}
		for k := range x {
			if math.Float32bits(x[k]) != math.Float32bits(y[k]) {
				t.Errorf("%s: number %d is %v in large pieces and %v in small ones", p.Kind, k, x[k], y[k])
				break
			}
		}
	}
	if b.g.rested == 0 || a.g.rested != 0 {
		t.Errorf("rested %v ms, and %v ms without being asked to", b.g.rested, a.g.rested)
	}
}

// A map without anything in it still gets answers.
func TestEmptyScene(t *testing.T) {
	g, err := openGPU(options{adapter: -1, software: true, debug: true})
	if err != nil {
		t.Skip(err)
	}
	defer g.close()
	s, err := readScene(append([]byte("MRAYSCN1\x02\x00\x00\x00\x00\x00\x00\x00{}"), make([]byte, 6)...))
	if err != nil {
		t.Fatal(err)
	}
	tr, err := newTracer(g, s)
	if err != nil {
		t.Fatal(err)
	}
	defer tr.close()
	h, err := tr.rays([]checkRay{{dir: vec3{0, 0, 1}, far: 10}})
	if err != nil || h[0].hit != 0xffffffff || h[0].pass != (vec3{1, 1, 1}) {
		t.Error(h, err)
	}
}

func TestStop(t *testing.T) {
	_, _, passes, _, tr := open(t, options{})
	tr.stop = func() bool { return true }
	if _, _, err := tr.trace(passes[1]); codeOf(err) != exitStopped {
		t.Error(err)
	}
}

func TestLostCard(t *testing.T) {
	if os.Getenv("MRAY_TEST_CARD") != "" {
		t.Skip("only on the software adapter")
	}
	g, _, passes, _, tr := open(t, options{})
	g.dev.call(58) // RemoveDevice
	if _, _, err := tr.trace(passes[1]); codeOf(err) != exitLost {
		t.Error(err)
	}
}

func TestTooLittleMemory(t *testing.T) {
	if g, err := openGPU(options{adapter: -1, software: true, budget: 1 << 20}); err == nil {
		g.close()
		t.Error("it opened")
	} else if !errors.Is(err, errUnfit) && codeOf(err) != exitMemory {
		t.Error(err)
	}
}

func TestRefusals(t *testing.T) {
	for name, o := range map[string]options{"no card": {adapter: -1, none: true}, "no dll": {adapter: -1, dll: "mray-missing.dll"}, "old tier": {adapter: -1, software: true, tier: 10}, "old model": {adapter: -1, software: true, model: 0x60}} {
		if a := look(o); a.OK || a.Why == "" {
			t.Errorf("%s: %+v", name, a)
		}
	}
}

func TestDamagedScenes(t *testing.T) {
	for _, b := range [][]byte{nil, []byte("MRAYSCN1"), append([]byte("MRAYSCN1\xff\xff\xff\xff"), make([]byte, 64)...)} {
		if _, err := readScene(b); err == nil {
			t.Errorf("%q was taken", b)
		}
	}
	s, passes, _ := testScene(4)
	for name, hurt := range map[string]func(p *passData){
		"points":     func(p *passData) { p.runs[0].Count = 1 << 30 },
		"face":       func(p *passData) { p.runs[0].Face = 1 << 20 },
		"sets":       func(p *passData) { p.runs[0].Sets = 40 },
		"lights":     func(p *passData) { p.runs[0].Lights = 1 << 20 },
		"light":      func(p *passData) { p.list = []uint32{99, 99, 99, 99, 99, 99} },
		"directions": func(p *passData) { p.dirs = p.dirs[:10] },
	} {
		p := *passes[1]
		p.runs = slices.Clone(p.runs)
		hurt(&p)
		if p.check(s) == nil {
			t.Errorf("wrong %s were taken", name)
		}
	}
}
