package main

import "math"

// A duel settles one portal pair that the funnel left open. Every line between the two runs inside their shaft, the
// hull around both, so portals count only as far as they reach into it. When the chains through what remains are too
// many, one of the two is cut in half and each half gets its own, thinner shaft. That ends soon: the thinner the
// shaft, the fewer the ways through it.

type verdict int

const (
	hidden verdict = iota
	visible
	theory // chains reach it from both ends, but no ray does
	unsure // the work limit was hit
)

type duel struct {
	stamp []int32 // the last flood that came to each portal
	slot  []int32 // its window, or -1
	flood int32
	wins  []winding
	room  []vec // where their points are
	cut   [2]winding
	todo  []int32
	shaft []plane
	left  int // steps until the limit
	pool  []*winding
	held  int
}

func (d *duel) take() *winding {
	if d.held == len(d.pool) {
		d.pool = append(d.pool, &winding{})
	}
	d.held++
	return d.pool[d.held-1]
}

// keep stores a copy of w as the next window.
func (d *duel) keep(w *winding) {
	at := len(d.room)
	if at+2*w.n > cap(d.room) { // the windows so far stay where they are
		d.room, at = make([]vec, 0, max(1024, 2*cap(d.room))), 0
	}
	d.room = d.room[:at+2*w.n]
	r := d.room[at:]
	c := winding{n: w.n, edged: w.edged, p: r[:w.n], in: r[w.n:]}
	copy(c.p, w.p[:w.n])
	if w.edged {
		copy(c.in, w.in[:w.n])
	}
	d.wins = append(d.wins, c)
}

// around lists the planes that bound the hull of src and tgt between the two, slack farther out than they have to.
func around(src *winding, sn *vec, tgt *winding, tn *vec, slack float64, out []plane) []plane {
	src.edges(sn)
	tgt.edges(tn)
	for side, w := range [2]*winding{src, tgt} {
		o, n := tgt, *sn
		if side == 1 {
			o, n = src, tn.neg()
		}
	next:
		for i := 0; i < w.n; i++ {
			in, a := &w.in[i], &w.p[i]
			if *in == (vec{}) {
				continue
			}
			r := math.Inf(1)
			for j := 0; j < o.n; j++ {
				v := o.p[j].sub(*a)
				x, h := in.dot(v), n.dot(v)
				if h < onEps {
					if x < 0 || h < -goneEps {
						continue next
					}
					continue
				}
				if q := x / h; q < r {
					r = q
				}
			}
			if math.IsInf(r, 1) {
				continue
			}
			l := 1 / math.Sqrt(1+r*r)
			m := vec{(in.x - r*n.x) * l, (in.y - r*n.y) * l, (in.z - r*n.z) * l}
			out = append(out, plane{m, m.dot(*a) - slack})
		}
	}
	return out
}

// settle answers whether the base portal sees target t.
func (f *flower) settle(t int32, steps int) verdict {
	g, d := f.v.g, &f.duel
	if d.stamp == nil {
		d.stamp, d.slot = make([]int32, len(g.p)), make([]int32, len(g.p))
	}
	d.left, d.held = steps, 0
	p, q := &g.p[f.base], &g.p[t]
	src, tgt := &p.w, &q.w
	switch a := d.take(); chopIn(src, p, &plane{q.pl.n.neg(), -q.pl.d}, a) {
	case gone:
		return hidden
	case cut:
		src = a
	}
	switch a := d.take(); chopIn(tgt, q, &p.pl, a) {
	case gone:
		return hidden
	case cut:
		tgt = a
	}
	return f.part(t, src, tgt, 0)
}

func (f *flower) part(t int32, src, tgt *winding, depth int) verdict {
	g, d, v := f.v.g, &f.duel, f.v
	p, q := &g.p[f.base], &g.p[t]
	if d.left < 0 {
		return unsure
	}
	if f.prove(t, src, tgt, 4) {
		return visible
	}
	d.shaft = around(src, &p.pl.n, tgt, &q.pl.n, p.off+q.off, d.shaft[:0])
	d.flood++
	d.wins, d.room = d.wins[:0], d.room[:0]
	mine, its := v.might.row(int(f.base)), v.might.row(int(t^1))
	st := d.todo[:0]
	met := false
	visit := func(from int32) {
		var row []uint64
		if from != f.base {
			row = v.might.row(int(from))
		}
		for _, k := range v.next[from] {
			w, b := k>>6, uint64(1)<<(k&63)
			if d.stamp[k] == d.flood || mine[w]&b == 0 || row != nil && row[w]&b == 0 {
				continue
			}
			if k == t {
				met = true
				continue
			}
			if its[w]>>((k^1)&63)&1 == 0 {
				continue
			}
			d.stamp[k], d.slot[k] = d.flood, -1
			d.left--
			o := &g.p[k]
			x := clip(&o.w, o, d.shaft, &d.cut[0], &d.cut[1])
			if x == nil {
				continue
			}
			d.slot[k] = int32(len(d.wins))
			d.keep(x)
			st = append(st, k)
		}
	}
	visit(f.base)
	for len(st) > 0 {
		k := st[len(st)-1]
		st = st[:len(st)-1]
		visit(k)
	}
	d.todo = st
	if !met {
		return hidden
	}
	budget := max(150, f.most/100)
	got := f.chase(f.base, t, src, tgt, budget)
	if got == hidden {
		return hidden
	}
	if got == theory {
		if fr := f.last; f.prove(t, fr.src, fr.pass, 8) {
			return visible
		}
		if back := f.chase(t^1, f.base^1, tgt, src, budget*4); back == hidden {
			return hidden
		} else if back == theory && depth >= duelDeep {
			return theory
		}
	}
	if d.left < 0 || depth > 40 || v.late.Load() {
		return unsure
	}
	// Halve the larger of the two.
	a, an := longest(src, p)
	b, bn := longest(tgt, q)
	held := d.held
	x, y := d.take(), d.take()
	w := src
	if b > a {
		w, an = tgt, bn
	}
	pl := plane{an, an.dot(w.middle())}
	one, two := chop(w, &pl, x), chop(w, &plane{an.neg(), -pl.d}, y)
	if one != cut || two != cut {
		d.held = held
		return unsure
	}
	all := hidden
	for _, h := range [2]*winding{x, y} {
		var got verdict
		if b > a {
			got = f.part(t, src, h, depth+1)
		} else {
			got = f.part(t, h, tgt, depth+1)
		}
		if got == visible {
			all = got
			break
		}
		all = max(all, got)
	}
	d.held = held
	return all
}

const duelDeep = 2

// longest finds how long w, a part of portal p, is and in which direction.
func longest(w *winding, p *portal) (l float64, n vec) {
	for _, a := range [4]vec{p.ax, p.ay, p.ax.add(p.ay).mul(math.Sqrt2 / 2), p.ax.sub(p.ay).mul(math.Sqrt2 / 2)} {
		lo, hi := math.Inf(1), math.Inf(-1)
		for i := 0; i < w.n; i++ {
			x := a.dot(w.p[i])
			lo, hi = min(lo, x), max(hi, x)
		}
		if hi-lo > l*1.001 {
			l, n = hi-lo, a
		}
	}
	return
}

// chase follows every chain from portal a to portal b through the windows of the last flood. theory: one gets there.
func (f *flower) chase(a, b int32, src, tgt *winding, steps int) verdict {
	fr := f.frame(0)
	fr.portal, fr.src, fr.pass, fr.hasSeps = a, src, nil, false
	f.stop = steps
	f.from = a
	r := f.chain(0, b, tgt, a != f.base)
	f.from = f.base
	return r
}

func (f *flower) chain(n int, b int32, tgt *winding, back bool) verdict {
	d, v := &f.duel, f.v
	fr, nx := f.frame(n), f.frame(n+1)
next:
	for _, k := range v.next[fr.portal] {
		w := tgt
		if k != b {
			o := k
			if back {
				o ^= 1
			}
			if d.stamp[o] != d.flood || d.slot[o] < 0 {
				continue
			}
			w = &d.wins[d.slot[o]]
		}
		for i := n; i > 0; i-- {
			if !v.might.has(int(f.frames[i].portal), int(k)) {
				continue next
			}
		}
		d.left--
		if f.stop--; f.stop < 0 || n > 1000 {
			return unsure
		}
		if !f.through(fr, nx, k, w) {
			continue
		}
		if k == b {
			f.last = nx
			return theory
		}
		if r := f.chain(n+1, b, tgt, back); r != hidden {
			return r
		}
	}
	return hidden
}
