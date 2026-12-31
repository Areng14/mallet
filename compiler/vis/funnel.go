package main

import "math"

// The funnel is a quick, looser look before the others. Instead of following each chain on its own it keeps one
// region per portal, wide enough for all chains that reach it, and lets the regions grow until nothing changes.

type region struct {
	src, pass extent
	grown     int
	far       float32
	queued    bool
}

// extent bounds a winding in its plane along two axes and the two diagonals.
type extent [8]float64

var empty = extent{math.Inf(1), math.Inf(-1), math.Inf(1), math.Inf(-1), math.Inf(1), math.Inf(-1), math.Inf(1), math.Inf(-1)}

func (e *extent) add(p *portal, w *winding, slack float64) (grew bool) {
	n := empty
	for i := 0; i < w.n; i++ {
		d := w.p[i].sub(p.mid)
		x, y := d.dot(p.ax), d.dot(p.ay)
		for k, v := range [4]float64{x, y, (x + y) * math.Sqrt2 / 2, (x - y) * math.Sqrt2 / 2} {
			n[2*k], n[2*k+1] = min(n[2*k], v), max(n[2*k+1], v)
		}
	}
	for k := 0; k < 8; k += 2 {
		if n[k] < e[k] {
			e[k], grew = n[k]-slack, true
		}
		if n[k+1] > e[k+1] {
			e[k+1], grew = n[k+1]+slack, true
		}
	}
	return
}

// winding cuts w, a part of portal p, down to the extent.
func (e *extent) winding(p *portal, w *winding, bufs *[4]winding, at int) *winding {
	a, b := &bufs[at], &bufs[at+1]
	for k := 0; k < 8; k++ {
		var n vec
		switch k / 2 {
		case 0:
			n = p.ax
		case 1:
			n = p.ay
		case 2:
			n = p.ax.add(p.ay).mul(math.Sqrt2 / 2)
		case 3:
			n = p.ax.sub(p.ay).mul(math.Sqrt2 / 2)
		}
		d := e[k] - onEps
		if k&1 != 0 {
			n, d = n.neg(), -e[k]-onEps
		}
		if chop(w, &plane{n, d + n.dot(p.mid)}, a) == cut {
			w = a
			a, b = b, a
		}
	}
	return w
}

// funnel closes the targets that no region reaches and returns them. When the time runs out it knows nothing.
func (f *flower) funnel(src *winding) (gone []int32, ok bool) {
	g, v := f.v.g, f.v
	bp := &g.p[f.base]
	f.used = f.used[:0]
	each(v.might.row(int(f.base)), func(q int) {
		if f.set[q>>6]>>(q&63)&1 == 0 && !meet(v.might.row(q), f.set) {
			return
		}
		f.local[q] = int32(len(f.used))
		f.used = append(f.used, int32(q))
	})
	for len(f.regs) < len(f.used) {
		f.regs = append(f.regs, make([]region, len(f.used)-len(f.regs))...)
	}
	for i, q := range f.used {
		r := &f.regs[i]
		r.src, r.pass, r.grown, r.queued = empty, empty, 0, false
		r.far = float32(g.p[q].mid.sub(bp.mid).len())
	}
	nx, fr := f.frame(0), f.frame(1)
	fr.portal, fr.src, fr.pass, fr.hasSeps = f.base, src, nil, false
	visit := func() {
		var row []uint64
		if fr.pass != nil {
			row = v.might.row(int(fr.portal))
		}
		for _, k := range v.next[fr.portal] {
			l := f.local[k]
			if l < 0 || row != nil && row[k>>6]>>(k&63)&1 == 0 {
				continue
			}
			f.steps++
			if !f.through(fr, nx, k, &g.p[k].w) {
				continue
			}
			r := &f.regs[l]
			slack := 0.0
			if r.grown > 3 {
				slack = g.p[k].r / 16
			}
			a := r.src.add(bp, nx.src, slack)
			b := r.pass.add(&g.p[k], nx.pass, slack)
			if a || b {
				r.grown++
				if !r.queued {
					r.queued = true
					f.heap.push(l)
				}
			}
		}
	}
	visit()
	// The nearest go first: most of what reaches a portal comes from nearer ones, so few have to be done twice.
	for len(f.heap.at) > 0 {
		if v.late.Load() {
			f.heap.at = f.heap.at[:0]
			return nil, false
		}
		l := f.heap.pop()
		r := &f.regs[l]
		r.queued = false
		k := f.used[l]
		fr.portal, fr.hasSeps = k, false
		fr.src = r.src.winding(bp, src, &fr.bufs, 0)
		fr.pass = r.pass.winding(&g.p[k], &g.p[k].w, &fr.bufs, 2)
		visit()
	}
	for i, t := range f.targets {
		if f.regs[f.local[t]].grown == 0 {
			gone = append(gone, t)
			f.open[i>>6] &^= 1 << (i & 63)
		}
	}
	return gone, true
}

func meet(a, b []uint64) bool {
	for i, w := range b {
		if w&a[i] != 0 {
			return true
		}
	}
	return false
}
