//go:build windows

package main

import (
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"os"
	"slices"
)

var errWrong = errors.New("the results are wrong")

// writeResults writes one array for each pass, in a file like the scene's.
func writeResults(name string, results [][]float32) error {
	type place struct{ Off, Len int }
	h := struct {
		Arrays []place `json:"arrays"`
	}{}
	at := 0
	for _, r := range results {
		h.Arrays = append(h.Arrays, place{at, len(r) * 4})
		at += (len(r)*4 + 15) &^ 15
	}
	j, err := json.Marshal(h)
	if err != nil {
		return err
	}
	start := (16 + len(j) + 15) &^ 15
	b := make([]byte, start+at)
	copy(b, "MRAYOUT1")
	binary.LittleEndian.PutUint32(b[8:], uint32(len(j)))
	copy(b[16:], j)
	for i, r := range results {
		copy(b[start+h.Arrays[i].Off:], bytesOf(r))
	}
	tmp := name + ".tmp"
	if err := os.WriteFile(tmp, b, 0o644); err != nil {
		return err
	}
	return os.Rename(tmp, name)
}

// apart says how far results are from what they should be: the total difference over the total light, the bias, and how many points are clearly off.
type apart struct {
	points, off  int
	error, bias  float64
	worst        float64
	median, high float64 // Of the points that have light.
}

func (a apart) String() string {
	return fmt.Sprintf("error %.4f%%, bias %+.4f%%, median %.5f%%, 99th %.3f%%, %d of %d points more than 1%% off", a.error*100, a.bias*100, a.median*100, a.high*100, a.off, a.points)
}

func measure(n int, both func(i int) (got, want []float64)) apart {
	a := apart{points: n}
	var sum, diff, lean float64
	var each []float64
	type one struct{ d, w float64 }
	list := make([]one, n)
	for i := 0; i < n; i++ {
		g, w := both(i)
		for k := range w {
			list[i].d += math.Abs(g[k] - w[k])
			list[i].w += math.Abs(w[k])
			lean += g[k] - w[k]
		}
		sum += list[i].w
		diff += list[i].d
	}
	// Light far below the average of the map cannot be seen, so there it does not count as off.
	floor := sum / float64(max(1, n)) * 0.01
	for _, x := range list {
		e := x.d / max(x.w, floor, 1e-12)
		if x.d != x.d {
			e = math.Inf(1)
		}
		if x.w > 0 {
			each = append(each, e)
		}
		if e > 0.01 {
			a.off++
		}
		a.worst = max(a.worst, e)
	}
	slices.Sort(each)
	if len(each) > 0 {
		a.median, a.high = each[len(each)/2], each[len(each)*99/100]
	}
	a.error, a.bias = diff/max(sum, 1e-12), lean/max(sum, 1e-12)
	return a
}

// ready turns the sums of a pass into plain light where it holds more than that, so that errors mean the same in every pass.
func ready(p *passData, v []float64) []float64 {
	if p.Kind != "gather" {
		return v
	}
	n := len(v) - 3
	k := 1 / (float64(max(1, p.Rays)) * max(1, v[n]/max(v[n+1], 1e-9)))
	o := make([]float64, n)
	for i := range o {
		o[i] = v[i] * k
	}
	return o
}

func compare(s *scene, ref *reference, p *passData, got []float32, most int, log func(string, ...any)) error {
	row := func(a []float32, at place) []float64 {
		w := p.width(at.run)
		o := make([]float64, w)
		for i, v := range a[int(at.run.Out)+at.k*w:][:w] {
			o[i] = float64(v)
		}
		return ready(p, o)
	}
	for _, v := range got {
		if v != v || math.IsInf(float64(v), 0) {
			return fmt.Errorf("%w: a number in the pass %s is not one", errWrong, p.Kind)
		}
	}
	at := p.pick(most)
	want := ref.light(p, at)
	log("         against the processor: %v", measure(len(at), func(i int) ([]float64, []float64) { return row(got, at[i]), ready(p, want[i]) }))
	if p.Expect != "" {
		web, err := arrayOf[float32](s, p.Expect)
		if err != nil {
			return err
		}
		if len(web) < p.size {
			return badScene("the results to compare with are cut off")
		}
		all := p.pick(math.MaxInt32)
		log("         against WebGPU:        %v", measure(len(all), func(i int) ([]float64, []float64) { return row(got, all[i]), row(web, all[i]) }))
		log("         WebGPU, processor:     %v", measure(len(at), func(i int) ([]float64, []float64) { return row(web, at[i]), ready(p, want[i]) }))
	}
	return nil
}

// hitCounts compares bare rays with the processor. Two surfaces at the same distance are the same hit.
type hitCounts struct{ rays, hit, lit, pass, far int }

func (c hitCounts) String() string {
	return fmt.Sprintf("%d rays: %d differ in what they hit first, %d in which lit face, %d in what light gets past", c.rays, c.hit, c.lit, c.pass)
}

func (r *reference) compareRays(list []checkRay, got []checkHit) hitCounts {
	type miss struct{ hit, lit, pass bool }
	bad := make([]miss, len(list))
	each(len(list), func(i int) {
		p, d := wide(list[i].pos), wide(list[i].dir)
		same := func(a, b float64) bool { return math.Abs(a-b) <= 1e-3+1e-5*max(math.Abs(a), math.Abs(b)) }
		h, ok := r.stop.first(p, d, farAway, nil)
		bad[i].hit = ok != (got[i].hit != 0xffffffff) || ok && !same(h.x, float64(got[i].far))
		l, ok := r.lit.first(p, d, farAway, nil)
		if ok != (got[i].lit != 0xffffffff) {
			bad[i].lit = true
		} else if ok && int(got[i].lit) != l.i {
			// Another face is right too when the ray meets it at the same distance.
			x := farAway
			if int(got[i].lit) < len(r.s.tris) {
				r.lit.hits(p, d, farAway, func(k int, at, _, _ float64) float64 {
					if k == int(got[i].lit) {
						x = at
					}
					return farAway
				})
			}
			bad[i].lit = !same(x, l.x)
		}
		w := r.pass(p, d, float64(list[i].far), true)
		for a := 0; a < 3; a++ {
			bad[i].pass = bad[i].pass || math.Abs(w[a]-float64(got[i].pass[a])) > 0.004
		}
	})
	c := hitCounts{rays: len(list)}
	for _, b := range bad {
		for k, x := range []bool{b.hit, b.lit, b.pass} {
			if x {
				*[]*int{&c.hit, &c.lit, &c.pass}[k]++
			}
		}
	}
	return c
}

// checkRays compares the rays a scene file brings with it: the card with the processor, and with WebGPU's answers.
func (t *tracer) checkRays(log func(string, ...any)) error {
	list, err := arrayOf[checkRay](t.s, t.s.Rays.Rays)
	if err != nil {
		return err
	}
	web, err := arrayOf[[4]float32](t.s, t.s.Rays.Hits)
	if err != nil {
		return err
	}
	for i := range list {
		if !finite(list[i].pos[:]...) || !finite(list[i].dir[:]...) || !finite(list[i].far) {
			return badScene("a ray is no ray")
		}
	}
	got, err := t.rays(list)
	if err != nil {
		return err
	}
	log("rays     against the processor: %v", newReference(t.s).compareRays(list, got))
	if len(web) == len(list) {
		far, blocked := 0, 0
		for i := range list {
			a, b := float64(web[i][0]), float64(got[i].far)
			if math.Abs(a-b) > 1e-3+1e-5*max(a, b) {
				far++
			}
			if web[i][2] != 0 && got[i].pass != (vec3{}) {
				blocked++
			}
		}
		log("         against WebGPU: %d differ in distance, %d are blocked there and free here", far, blocked)
	}
	return nil
}
