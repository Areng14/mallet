package main

import (
	"bufio"
	"fmt"
	"io"
	"math"
	"os"
	"strconv"
	"strings"
)

// portal looks one way through a hole between two clusters: from cluster from into cluster to, along pl.n.
// Portals i and i^1 are the two sides of one hole.
type portal struct {
	w        winding
	pl       plane
	from, to int
	mid      vec
	r        float64
	off      float64 // how far a corner lies off the plane, as slanted ones do after rounding
	min, max vec
	ax, ay   vec // axes in the plane
}

type graph struct {
	nc  int
	p   []portal
	out [][]int32 // portals leading out of each cluster
	rim []rim
}

// rim is all that a ray needs of a portal, close together in memory.
type rim struct {
	pl   plane
	mid  vec
	r2   float64
	to   int32
	edge []plane // each points inward
}

// rims is for shoot, once all portals are in.
func (g *graph) rims() {
	g.rim = make([]rim, len(g.p))
	for i := range g.p {
		p := &g.p[i]
		m := &g.rim[i]
		*m = rim{p.pl, p.mid, p.r * p.r * 1.0001, int32(p.to), make([]plane, p.w.n)}
		for e := range m.edge {
			m.edge[e] = plane{p.w.in[e], p.w.in[e].dot(p.w.p[e])}
		}
	}
}

func readPrt(path string) (*graph, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	return parsePrt(f)
}

func parsePrt(rd io.Reader) (*graph, error) {
	sc := bufio.NewScanner(rd)
	sc.Buffer(make([]byte, 1<<16), 1<<22)
	line := 0
	next := func() []string {
		for sc.Scan() {
			line++
			if f := strings.Fields(strings.NewReplacer("(", " ", ")", " ").Replace(sc.Text())); len(f) > 0 {
				return f
			}
		}
		return nil
	}
	bad := func(what string) (*graph, error) { return nil, fmt.Errorf("portal file line %d: %s", line, what) }
	if h := next(); len(h) != 1 || h[0] != "PRT1" {
		return bad("not a PRT1 file")
	}
	var nums [2]int
	for i := range nums {
		h := next()
		if len(h) != 1 {
			return bad("bad count")
		}
		n, err := strconv.Atoi(h[0])
		if err != nil || n < 0 || n > 1<<20 {
			return bad("bad count")
		}
		nums[i] = n
	}
	g := &graph{nc: nums[0], out: make([][]int32, nums[0])}
	if g.nc < 1 {
		return bad("no clusters")
	}
	g.p = make([]portal, 0, min(nums[1], 1<<12)*2) // the count may be wrong
	for i := 0; i < nums[1]; i++ {
		f := next()
		if len(f) < 3 {
			return bad("portal missing")
		}
		var h [3]int
		for k := range h {
			v, err := strconv.Atoi(f[k])
			if err != nil {
				return bad("bad number")
			}
			h[k] = v
		}
		n := h[0]
		if n < 3 || n > maxPts-8 || len(f) != 3+3*n {
			return bad("bad portal")
		}
		if h[1] < 0 || h[1] >= g.nc || h[2] < 0 || h[2] >= g.nc {
			return bad("cluster out of range")
		}
		pts := make([]vec, n)
		for k := range pts {
			var c [3]float64
			for a := range c {
				v, err := strconv.ParseFloat(f[3+3*k+a], 64)
				if err != nil || v != v || v > 1e6 || v < -1e6 {
					return bad("bad number")
				}
				c[a] = v
			}
			pts[k] = vec{c[0], c[1], c[2]}
		}
		if err := g.add(pts, h[1], h[2]); err != nil {
			return bad(err.Error())
		}
	}
	if next() != nil {
		return bad("more portals than promised")
	}
	return g, sc.Err()
}

// add puts in both sides of a hole. The normal the points turn around leads from a to b.
func (g *graph) add(pts []vec, a, b int) error {
	var n, mid vec
	for i := range pts {
		mid = mid.add(pts[i])
	}
	mid = mid.mul(1 / float64(len(pts)))
	for i := range pts {
		n = n.add(pts[i].sub(mid).cross(pts[(i+1)%len(pts)].sub(mid)))
	}
	l := n.len()
	if l < 1e-9 {
		return fmt.Errorf("portal without area")
	}
	n = n.mul(1 / l)
	var p portal
	k := len(pts)
	room := make([]vec, 4*k) // of just the right size, for both sides
	p.w = winding{n: k, p: room[:k], in: room[k : 2*k]}
	copy(p.w.p, pts)
	p.mid, p.from, p.to = mid, a, b
	p.pl = plane{n, n.dot(mid)}
	p.min, p.max = pts[0], pts[0]
	for i, c := range pts {
		p.min = vec{min(p.min.x, c.x), min(p.min.y, c.y), min(p.min.z, c.z)}
		p.max = vec{max(p.max.x, c.x), max(p.max.y, c.y), max(p.max.z, c.z)}
		p.r = max(p.r, pts[i].sub(mid).len())
	}
	for i := range pts {
		p.off = max(p.off, math.Abs(p.pl.at(&pts[i])))
	}
	p.w.edges(&n)
	p.ax = p.w.in[0]
	for i := 1; p.ax == (vec{}) && i < p.w.n; i++ {
		p.ax = p.w.in[i]
	}
	p.ay = n.cross(p.ax)
	q := p
	q.pl = plane{n.neg(), -p.pl.d}
	q.from, q.to = b, a
	q.w = winding{n: k, p: room[2*k : 3*k], in: room[3*k:]}
	for i := range pts { // same turning sense seen from the other side
		q.w.p[i] = pts[len(pts)-1-i]
	}
	q.w.edges(&n)
	i := int32(len(g.p))
	g.p = append(g.p, p, q)
	g.out[a] = append(g.out[a], i)
	g.out[b] = append(g.out[b], i+1)
	return nil
}
