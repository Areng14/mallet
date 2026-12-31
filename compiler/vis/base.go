package main

import (
	"math"
	"math/bits"
)

// disk is what most tests need of a portal, close together in memory.
type disk struct {
	mid vec
	r   float64
	pl  plane
}

func (g *graph) disks() []disk {
	d := make([]disk, len(g.p))
	for i := range d {
		p := &g.p[i]
		d[i] = disk{p.mid, p.r, p.pl}
	}
	return d
}

// facing marks every pair p, q where q reaches in front of p and p reaches behind q.
func (v *vis) facing() *matrix {
	g := v.g
	m := newMatrix(len(g.p))
	ds := g.disks()
	parallel(v.threads, m.n, func(_, i int) { v.faces(ds, i, m.row(i)) })
	return m
}

// faces fills one row of facing.
func (v *vis) faces(ds []disk, i int, row []uint64) {
	g, a := v.g, &ds[i]
	for j := range ds {
		q := &ds[j]
		x, y := a.pl.at(&q.mid), -q.pl.at(&a.mid)
		if x+q.r <= goneEps || y+a.r <= goneEps || j>>1 == i>>1 {
			continue
		}
		if x <= goneEps && !reaches(&g.p[j], &a.pl) || y <= goneEps && !reaches(&g.p[i], &plane{q.pl.n.neg(), -q.pl.d}) {
			continue
		}
		if v.radius > 0 && !v.near(&g.p[i], &g.p[j]) {
			continue
		}
		row[j>>6] |= 1 << (j & 63)
	}
}

func reaches(q *portal, pl *plane) bool {
	d := pl.at(&q.mid)
	if d > goneEps {
		return true
	}
	if d+q.r <= goneEps {
		return false
	}
	for k := 0; k < q.w.n; k++ {
		if pl.at(&q.w.p[k]) > goneEps {
			return true
		}
	}
	return false
}

// tighten drops pairs that no chain of portals connects, where every step must be possible both from the start
// and from the portal before it. The same pair seen from the other end must hold too.
func (v *vis) tighten() {
	g, old, m := v.g, v.might, v.open
	stacks, rests := make([][]int32, v.threads), make([][]int32, v.threads)
	parallel(v.threads, m.n, func(t, i int) {
		may, row := old.row(i), m.row(i)
		clear(row)
		if v.late.Load() {
			copy(row, may)
			return
		}
		// How many portals out of each cluster are still to be reached. Most ways lead where nothing is left to do.
		if rests[t] == nil {
			rests[t] = make([]int32, g.nc)
		}
		rest := rests[t]
		clear(rest)
		for w, b := range may {
			for ; b != 0; b &= b - 1 {
				rest[v.to[(w<<6+bits.TrailingZeros64(b))^1]]++
			}
		}
		st := stacks[t][:0]
		c := v.to[i]
		for _, q := range v.next[i] {
			if b := uint64(1) << (q & 63); may[q>>6]&b != 0 {
				row[q>>6] |= b
				rest[c]--
				st = append(st, q)
			}
		}
		for len(st) > 0 {
			r := st[len(st)-1]
			st = st[:len(st)-1]
			c := v.to[r]
			if rest[c] == 0 {
				continue
			}
			from := old.row(int(r))
			for _, q := range v.next[r] {
				if w, b := q>>6, uint64(1)<<(q&63); may[w]&from[w]&^row[w]&b != 0 {
					row[w] |= b
					rest[c]--
					st = append(st, q)
				}
			}
		}
		stacks[t] = st
	})
	m.mirror(v.threads)
	v.might, v.open = m, old
}

// rng is a small repeatable random source.
type rng uint64

func (r *rng) next() uint64 {
	*r += 0x9e3779b97f4a7c15
	z := uint64(*r)
	z = (z ^ z>>30) * 0xbf58476d1ce4e5b9
	z = (z ^ z>>27) * 0x94d049bb133111eb
	return z ^ z>>31
}
func (r *rng) unit() float64 { return float64(r.next()>>11) / (1 << 53) }

func (r *rng) point(w *winding) vec {
	k := 1 + int(r.next()%uint64(w.n-2))
	a, b := r.unit(), r.unit()
	if a+b > 1 {
		a, b = 1-a, 1-b
	}
	p := w.p[0]
	return p.add(w.p[k].sub(p).mul(a)).add(w.p[k+1].sub(p).mul(b))
}

// hit is how far along a ray the plane of the portal lies.
func (p *portal) hit(o, dir *vec) float64 { return -p.pl.at(o) / p.pl.n.dot(*dir) }

// shoot follows the ray from o, a point on portal i, along dir through portal after portal and returns them, i
// first. A hit closer than margin to the edge of a portal does not count.
func (g *graph) shoot(i int, o, dir vec, margin float64, path []int32) []int32 {
	path = append(path[:0], int32(i))
	at, t0 := g.rim[i].to, 0.0
	for len(path) < 4096 {
		best, bt := int32(-1), math.Inf(1)
	next:
		for _, k := range g.out[at] {
			q := &g.rim[k]
			c := q.pl.n.dot(dir)
			if c <= 1e-6 {
				continue
			}
			t := -q.pl.at(&o) / c
			if t < t0 || t >= bt {
				continue
			}
			h := vec{o.x + dir.x*t, o.y + dir.y*t, o.z + dir.z*t}
			if d := h.sub(q.mid); d.dot(d) > q.r2 {
				continue
			}
			for e := range q.edge {
				if q.edge[e].at(&h) < margin {
					continue next
				}
			}
			best, bt = k, t
		}
		if best < 0 {
			break
		}
		at, t0 = g.rim[best].to, bt
		path = append(path, best)
	}
	return path
}

// rays marks cluster pairs that a line really connects, so the exact pass need not look at them. Each portal aims at
// what it has not hit yet.
func (v *vis) rays(per int, seed uint64) {
	g := v.g
	paths, lists, haves := make([][]int32, v.threads), make([][]int32, v.threads), make([][]uint64, v.threads)
	parallel(v.threads, len(g.p), func(t, i int) {
		if v.late.Load() {
			return
		}
		p := &g.p[i]
		have := append(haves[t][:0], v.seen.row(p.from)...)
		haves[t] = have
		l := lists[t][:0]
		each(v.might.row(i), func(q int) {
			if c := v.to[q]; have[c>>6]>>(c&63)&1 == 0 {
				l = append(l, int32(q))
			}
		})
		lists[t] = l
		r := rng(seed + uint64(i)*0x1000003)
		for n := min(per, per*len(l)/32+per/16); n > 0 && len(l) > 0; n-- {
			at := int(r.next() % uint64(len(l)))
			if c := v.to[l[at]]; have[c>>6]>>(c&63)&1 != 0 {
				l[at] = l[len(l)-1]
				l = l[:len(l)-1]
				n++
				continue
			}
			o := r.point(&p.w)
			dir := r.point(&g.p[l[at]].w).sub(o)
			s := dir.len()
			if s < 0.1 {
				continue
			}
			dir = dir.mul(1 / s)
			if dir.dot(p.pl.n) < 1e-4 {
				continue
			}
			paths[t] = g.shoot(i, o, dir, 0.02, paths[t])
			v.mark(paths[t])
			for _, q := range paths[t] {
				if c := v.to[q]; v.radius <= 0 || v.near(p, &g.p[q]) {
					have[c>>6] |= 1 << (c & 63)
				}
			}
		}
	})
	v.merge()
}

// mark notes that the clusters on both sides of a line of portals see each other. It counts after the next merge.
func (v *vis) mark(path []int32) {
	g := v.g
	for i, a := range path {
		p := &g.p[a]
		for _, b := range path[i+1:] {
			q := &g.p[b]
			if v.radius > 0 && !v.near(p, q) {
				continue
			}
			v.found.share(p.from, q.to)
			v.found.share(q.to, p.from)
		}
	}
}

// merge makes what was found since the last time known to all. Until then nobody sees it, so that no answer depends
// on which thread was first.
func (v *vis) merge() {
	for i, w := range v.found.b {
		v.seen.b[i] |= w
	}
}

// near tells whether a line no longer than the fog radius might join two portals. Valve measures from the middle of
// p to the corners of q, which can lose what is closer to the edge of a large portal.
func (v *vis) near(p, q *portal) bool {
	d := p.mid.sub(q.mid)
	if d.len()-p.r-q.r > v.radius {
		return false
	}
	g := vec{max(p.min.x-q.max.x, q.min.x-p.max.x, 0), max(p.min.y-q.max.y, q.min.y-p.max.y, 0), max(p.min.z-q.max.z, q.min.z-p.max.z, 0)}
	return g.len() <= v.radius
}
