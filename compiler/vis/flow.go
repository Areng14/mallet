package main

import "math/bits"

type frame struct {
	portal  int32
	src     *winding // what is left of the first portal
	pass    *winding // what is left of this one, nil for the first
	bufs    [4]winding
	seps    []plane
	hasSeps bool
}

// flower looks out of one portal after another. Each thread has its own.
type flower struct {
	v       *vis
	base    int32
	from    int32 // the portal chains start at: base, or a target when looking back
	frames  []*frame
	local   []int32 // portal to its place in used, or -1
	used    []int32 // portals that may lead to a target
	targets []int32
	order   []int32  // portal to its place in targets
	set     []uint64 // targets, by portal
	open    []uint64 // targets not settled yet, by place
	tries   []int32  // rays shot at each target
	tmp     []plane
	steps   int
	stop    int // steps the current chase has left
	regs    []region
	heap    heap
	rng     rng
	path    []int32
	last    *frame
	duel    duel
	most    int // steps for each duel
}

// result of one portal: targets it seems to reach though no ray does, targets proven hidden.
type result struct {
	reached []int32
	hidden  []int32
	steps   int
}

func newFlower(v *vis) *flower {
	f := &flower{v: v, local: make([]int32, len(v.to)), order: make([]int32, len(v.to)), set: make([]uint64, v.might.w)}
	for i := range f.local {
		f.local[i] = -1
	}
	f.heap.key = func(l int32) float32 { return f.regs[l].far }
	return f
}

func (f *flower) frame(d int) *frame {
	for len(f.frames) <= d {
		f.frames = append(f.frames, &frame{})
	}
	return f.frames[d]
}

// run settles what it can of the pairs that share gave to portal base. Without steps the funnel looks at all of them at
// once, otherwise each gets a duel of so many steps. With only set it is just that one.
func (f *flower) run(base, only int32, steps int) (res result) {
	v, g := f.v, f.v.g
	p := &g.p[base]
	row, open := v.might.row(int(base)), v.open.row(int(base))
	f.targets = f.targets[:0]
	for i, w := range open {
		for w &= row[i]; w != 0; w &= w - 1 {
			q := i<<6 + bits.TrailingZeros64(w)
			if (only < 0 || only == int32(q)) && !v.seen.has(p.from, int(v.to[q])) {
				f.targets = append(f.targets, int32(q))
				f.set[i] |= w & -w
			}
		}
	}
	if len(f.targets) == 0 || v.late.Load() {
		clear(f.set)
		return
	}
	f.base, f.from, f.steps, f.most = base, base, 0, steps
	f.rng = rng(uint64(base)*0x1000003 + uint64(steps)<<40)
	f.tries = append(f.tries[:0], make([]int32, len(f.targets))...)
	f.open = append(f.open[:0], make([]uint64, (len(f.targets)+63)/64)...)
	for i, t := range f.targets {
		f.order[t] = int32(i)
		f.open[i>>6] |= 1 << (i & 63)
	}
	if steps == 0 {
		var ok bool
		if res.hidden, ok = f.funnel(&p.w); ok {
			f.aim(&p.w)
		}
		for _, q := range f.used {
			f.local[q] = -1
		}
		res.steps = f.steps
	}
	for i := 0; i < len(f.targets) && steps > 0; i++ {
		if f.open[i>>6]>>(i&63)&1 == 0 {
			continue
		}
		t := f.targets[i]
		got := f.settle(t, steps)
		res.steps += steps - f.duel.left
		switch got {
		case hidden:
			res.hidden = append(res.hidden, t)
		case theory:
			res.reached = append(res.reached, t)
			f.shut(v.to[t])
		}
	}
	clear(f.set)
	return
}

// shut closes the targets that lead into a cluster.
func (f *flower) shut(cluster int32) {
	for _, t := range f.v.g.out[cluster] {
		if t ^= 1; f.set[t>>6]>>(t&63)&1 != 0 {
			i := f.order[t]
			f.open[i>>6] &^= 1 << (i & 63)
		}
	}
}

// prove shoots at most n rays from src through pass, a part of target portal k, and tells whether one gets there.
// Whatever a ray passes on its way is visible as well.
func (f *flower) prove(k int32, src, pass *winding, n int) bool {
	g, bp, at := f.v.g, &f.v.g.p[f.base], f.order[k]
	for ; n > 0 && f.tries[at] < 4000; n-- {
		o, to := f.rng.point(src), f.rng.point(pass)
		if f.tries[at]++; f.tries[at] == 1 {
			o, to = src.middle(), pass.middle()
		}
		dir := to.sub(o)
		s := dir.len()
		if s < 0.1 {
			continue
		}
		if dir = dir.mul(1 / s); dir.dot(bp.pl.n) < 1e-4 {
			continue
		}
		f.path = g.shoot(int(f.base), o, dir, 1e-3, f.path)
		f.v.mark(f.path)
		for _, q := range f.path {
			if f.v.radius <= 0 || f.v.near(bp, &g.p[q]) {
				f.shut(f.v.to[q])
			}
		}
		if f.open[at>>6]>>(at&63)&1 == 0 {
			return true
		}
	}
	return false
}

// aim shoots at every target the funnel left, along the ways it found.
func (f *flower) aim(src *winding) {
	g, fr := f.v.g, f.frame(0)
	for i, t := range f.targets {
		if f.open[i>>6]>>(i&63)&1 != 0 {
			r := &f.regs[f.local[t]]
			f.prove(t, r.src.winding(&g.p[f.base], src, &fr.bufs, 0), r.pass.winding(&g.p[t], &g.p[t].w, &fr.bufs, 2), 16)
		}
	}
}

// clip cuts w, a part of portal p, by every plane.
func clip(w *winding, p *portal, seps []plane, a, b *winding) *winding {
	for i := range seps {
		switch chopIn(w, p, &seps[i], a) {
		case gone:
			return nil
		case cut:
			w = a
			a, b = b, a
		}
	}
	return w
}

// chopIn is chop for a part of portal p, whose size settles most cases at once.
func chopIn(w *winding, p *portal, pl *plane, out *winding) int {
	if p.off > onEps {
		pl = &plane{pl.n, pl.d - p.off}
	}
	d := pl.at(&p.mid)
	if d >= p.r {
		return whole
	}
	if d+p.r <= goneEps {
		return gone
	}
	return chop(w, pl, out)
}

// through narrows what frame fr can see down to portal k and sets up nx with it. False when nothing is left.
func (f *flower) through(fr, nx *frame, k int32, tgt *winding) bool {
	g := f.v.g
	bp, q := &g.p[f.from], &g.p[k]
	switch chopIn(tgt, q, &bp.pl, &nx.bufs[0]) {
	case gone:
		return false
	case cut:
		tgt = &nx.bufs[0]
	}
	src := fr.src
	back := plane{q.pl.n.neg(), -q.pl.d}
	srcCut := false
	switch chopIn(src, bp, &back, &nx.bufs[1]) {
	case gone:
		return false
	case cut:
		src, srcCut = &nx.bufs[1], true
	}
	if fr.pass != nil {
		from := &g.p[fr.portal]
		if !fr.hasSeps {
			fr.seps = separators(fr.src, &bp.pl.n, fr.pass, &from.pl.n, bp.off+from.off, fr.seps[:0])
			fr.hasSeps = true
		}
		if tgt = clip(tgt, q, fr.seps, &nx.bufs[2], &nx.bufs[3]); tgt == nil {
			return false
		}
		if srcCut {
			f.tmp = separators(src, &bp.pl.n, fr.pass, &from.pl.n, bp.off+from.off, f.tmp[:0])
			a, b := &nx.bufs[2], &nx.bufs[3]
			if tgt == a {
				a, b = b, &nx.bufs[0]
			} else if tgt == b {
				b = &nx.bufs[0]
			}
			if tgt = clip(tgt, q, f.tmp, a, b); tgt == nil {
				return false
			}
		}
	}
	nx.portal, nx.src, nx.pass, nx.hasSeps = k, src, tgt, false
	return true
}
