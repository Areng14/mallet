package main

import (
	"fmt"
	"math/bits"
	"sync/atomic"
	"time"
)

// job is a portal to look out of, at everything or at only one other.
type job struct{ base, only int32 }

type vis struct {
	g       *graph
	threads int
	radius  float64   // 0 for none
	might   *matrix   // portal to portal, what cannot be ruled out yet
	seen    *matrix   // cluster to cluster, known to be visible
	found   *matrix   // the same, but not looked at before the next merge
	open    *matrix   // portal to portal, what a round still has to settle and which end does it; room for tighten between rounds
	to      []int32   // the cluster behind each portal
	next    [][]int32 // the portals out of it
	fast    bool
	debug   bool
	quiet   bool
	rounds  []int
	loose   int           // cluster pairs left visible by the work limit
	limit   time.Duration // 0 for none
	late    atomic.Bool   // the time is up: settle for what is known
	memory  uint64        // bytes to get by with, 0 for what the computer has free
	portion int           // pairs to settle before storing what was found
	coarse  bool          // there was too little memory for tables of portals
}

// left counts the portal pairs that still matter.
func (v *vis) left() (pairs int) {
	for i := range v.to {
		row := v.seen.row(v.g.p[i].from)
		each(v.might.row(i), func(q int) {
			if c := v.to[q]; row[c>>6]>>(c&63)&1 == 0 {
				pairs++
			}
		})
	}
	return
}

// ready sets up what every step uses.
func (v *vis) ready() {
	g := v.g
	g.rims()
	v.to, v.next = make([]int32, len(g.p)), make([][]int32, len(g.p))
	v.seen, v.found = newMatrix(g.nc), newMatrix(g.nc)
	for i := 0; i < g.nc; i++ {
		v.seen.set(i, i)
	}
	for i := range g.p {
		p := &g.p[i]
		v.seen.set(p.from, p.to)
		v.to[i], v.next[i] = int32(p.to), g.out[p.to]
	}
}

// solve answers which clusters see each other. Every step only ever rules out what no straight line can reach.
func (v *vis) solve() *matrix {
	g := v.g
	t0 := time.Now()
	say := func(what string) {
		if v.debug {
			now := time.Now()
			defer func() { t0 = t0.Add(time.Since(now)) }() // the count itself is not part of the work
			c := v.clusters()
			fmt.Printf("%7.2fs %-10s might %d, avg clusters %.1f, open pairs %d\n", time.Since(t0).Seconds(), what, v.might.count(), float64(c.count())/float64(g.nc), v.left())
		}
	}
	if v.limit > 0 {
		defer time.AfterFunc(v.limit, func() { v.late.Store(true) }).Stop()
	}
	v.ready()
	have, threads := v.budget(), v.threads
	for v.portion = 1 << 24; v.needs(1) > have && v.portion > 1<<18; {
		v.portion /= 4
	}
	if v.coarse = v.needs(1) > have; v.coarse {
		return v.flood()
	}
	for ; v.needs(threads) > have; threads-- { // each thread needs tables of its own for the rounds
	}
	v.might, v.open = v.facing(), newMatrix(len(g.p))
	say("facing")
	// Until a pass drops too little to be worth another.
	tight := func(most int, enough float64) {
		for had := v.might.count(); most > 0; most-- {
			v.tighten()
			now := v.might.count()
			say("tighten")
			if float64(now) > float64(had)*enough {
				break
			}
			had = now
		}
	}
	if v.fast {
		tight(3, 1)
		return v.clusters()
	}
	tight(3, 0.98)
	v.rays(300, 1<<40)
	say("rays")
	fl := make([]*flower, threads)
	rounds := v.rounds
	if rounds == nil {
		rounds = []int{0, 3000, 30000, 300000} // steps for each pair, 0 for the funnel
	}
	done := []int{10, 50, 80, 90, 95, 100}
	for k, e := range rounds {
		if v.late.Load() {
			break
		}
		order, total := v.share(e == 0)
		p := progress{from: done[k], to: done[k+1], n: len(order)}
		if k > 1 {
			p.n = total
		}
		say("share")
		if v.debug {
			fmt.Printf("%9d of %d portals look\n", len(order), len(g.p))
		}
		steps, nh, nr := 0, 0, 0
		for jobs := (&queue{v: v, order: order, single: k > 1, most: (p.n + 7) / 8}); ; {
			part := jobs.next()
			if len(part) == 0 {
				break
			}
			res := make([]result, len(part))
			parallel(threads, len(part), func(t, i int) {
				if fl[t] == nil {
					fl[t] = newFlower(v)
				}
				res[i] = fl[t].run(part[i].base, part[i].only, e)
				if !v.quiet {
					p.step()
				}
			})
			// Everything found is stored only now, so what a portal could build on does not depend on timing.
			v.merge()
			for j, jb := range part {
				i := jb.base
				steps += res[j].steps
				nh += len(res[j].hidden)
				nr += len(res[j].reached)
				for _, t := range res[j].hidden {
					v.might.clear(int(i), int(t))
					v.might.clear(int(t^1), int(i^1))
				}
			}
			// Chains seem to get to these from both ends, though no ray does.
			for j, jb := range part {
				for _, t := range res[j].reached {
					if a, b := g.p[jb.base].from, g.p[t].to; v.might.has(int(jb.base), int(t)) {
						v.seen.set(a, b)
						v.seen.set(b, a)
					}
				}
			}
		}
		say("round")
		if v.debug {
			fmt.Printf("%9d steps, %d hidden, %d seem visible\n", steps, nh, nr)
		}
		if k == 0 {
			tight(1, 0)
		}
	}
	v.open = nil
	c := v.clusters()
	v.might = nil
	v.loose = (c.count() - v.seen.count()) / 2
	return c
}

// share gives every open pair to one of its two ends, so that few portals have to look and those that do settle much
// at once. It returns them in the order in which they should. A funnel is not worth it for a few pairs; those are
// left for the next round.
func (v *vis) share(funnel bool) (order []int32, total int) {
	n := len(v.to)
	count, cost := make([]int32, n), make([]float32, n)
	parallel(v.threads, n, func(_, i int) {
		might, open, seen := v.might.row(i), v.open.row(i), v.seen.row(v.g.p[i].from)
		clear(open)
		all := 0
		for a, w := range might {
			for ; w != 0; w &= w - 1 {
				q := a<<6 + bits.TrailingZeros64(w)
				all++
				if c := v.to[q]; seen[c>>6]>>(c&63)&1 == 0 {
					open[a] |= w & -w
				}
			}
		}
		for _, w := range open {
			count[i] += int32(bits.OnesCount64(w))
		}
		cost[i] = float32(all + 50)
	})
	h := &heap{key: func(i int32) float32 { return -float32(count[i]) / cost[i] }}
	for i := range count {
		if count[i] > 0 {
			h.push(int32(i))
		}
	}
	for len(h.at) > 0 {
		k := h.at[0].k
		i := h.pop()
		if count[i] == 0 {
			continue
		}
		if h.key(i) > k { // others took some of its pairs meanwhile
			h.push(i)
			continue
		}
		if funnel && h.key(i) > -enough {
			break
		}
		order = append(order, i)
		total += int(count[i])
		each(v.open.row(int(i)), func(q int) {
			if v.open.has(q^1, int(i^1)) {
				v.open.clear(q^1, int(i^1))
				count[q^1]--
			}
		})
	}
	return
}

// queue cuts the work of a round into portions of at most most jobs. What a portion finds is stored only after it, and
// takes up memory until then, so a portion never covers many more pairs than vis.portion. Where it is cut must not depend on
// the threads.
type queue struct {
	v      *vis
	order  []int32
	single bool // what is left is hard, so every pair is a job of its own
	most   int
	jobs   []job
	from   int // the first target of order[0] still to come
}

func (q *queue) next() []job {
	q.jobs = q.jobs[:0]
	pairs, cost := 0, 1
	if q.single {
		cost = 8 // a pair with a job of its own takes that much more memory
	}
	for len(q.order) > 0 && len(q.jobs) < q.most && pairs < q.v.portion {
		b := q.order[0]
		row := q.v.open.row(int(b))
		if !q.single {
			for _, w := range row {
				pairs += bits.OnesCount64(w)
			}
			q.jobs, q.order = append(q.jobs, job{b, -1}), q.order[1:]
			continue
		}
		i := q.from >> 6
		mask := ^uint64(0) << (q.from & 63)
		for ; i < len(row); i, mask = i+1, ^uint64(0) {
			for w := row[i] & mask; w != 0; w &= w - 1 {
				t := i<<6 + bits.TrailingZeros64(w)
				if len(q.jobs) == q.most || pairs >= q.v.portion {
					q.from = t
					return q.jobs
				}
				q.jobs = append(q.jobs, job{b, int32(t)})
				pairs += cost
			}
		}
		q.order, q.from = q.order[1:], 0
	}
	return q.jobs
}

// enough pairs for a funnel, for each portal it may have to visit. Found by trying: 0.04 to 0.16 cost the same.
const enough = 0.08

// heap hands out the entry with the smallest key first, and the smaller number of two that are equal.
type heap struct {
	key func(int32) float32
	at  []item
}

type item struct {
	k float32
	i int32
}

func (a item) less(b item) bool { return a.k < b.k || a.k == b.k && a.i < b.i }

func (h *heap) push(i int32) {
	n := len(h.at)
	x := item{h.key(i), i}
	h.at = append(h.at, x)
	for n > 0 {
		up := (n - 1) / 2
		if !x.less(h.at[up]) {
			break
		}
		h.at[n] = h.at[up]
		n = up
	}
	h.at[n] = x
}

func (h *heap) pop() int32 {
	top, n := h.at[0].i, len(h.at)-1
	x := h.at[n]
	h.at = h.at[:n]
	if n == 0 {
		return top
	}
	i := 0
	for {
		c := 2*i + 1
		if c >= n {
			break
		}
		if c+1 < n && h.at[c+1].less(h.at[c]) {
			c++
		}
		if !h.at[c].less(x) {
			break
		}
		h.at[i] = h.at[c]
		i = c
	}
	h.at[i] = x
	return top
}

// progress prints a line for every tenth of the way.
type progress struct {
	from, to, n int
	did         atomic.Int64
}

func (p *progress) step() {
	k := int(p.did.Add(1))
	at := func(k int) int { return (p.from + (p.to-p.from)*k/p.n) / 10 }
	if a := at(k); a != at(k-1) {
		fmt.Printf("Visibility %d%%\n", a*10)
	}
}

// clusters folds the portal answers into one row per cluster. A pair must hold both ways.
func (v *vis) clusters() *matrix {
	g := v.g
	c := newMatrix(g.nc)
	parallel(v.threads, g.nc, func(_, a int) {
		row := c.row(a)
		for _, i := range g.out[a] {
			each(v.might.row(int(i)), func(q int) { row[v.to[q]>>6] |= 1 << (v.to[q] & 63) })
		}
	})
	return v.both(c)
}

// both adds the pairs that c has both ways to those known to be visible.
func (v *vis) both(c *matrix) *matrix {
	out := newMatrix(c.n)
	parallel(v.threads, c.n, func(_, i int) {
		row := out.row(i)
		copy(row, v.seen.row(i))
		each(c.row(i), func(j int) {
			if c.has(j, i) {
				row[j>>6] |= 1 << (j & 63)
			}
		})
	})
	return out
}

// plenty is the most memory to use, however much there is. It holds the tables of the 65536 portals Valve's tools allow.
const plenty = 6 << 30

// budget is how much memory to get by with.
func (v *vis) budget() uint64 {
	if v.memory > 0 {
		return v.memory
	}
	return min(free()/4*3, plenty)
}

// needs is about how many bytes solve takes at most: two tables of portals, a few of clusters, the portals themselves,
// what each thread keeps for them, and the pairs of a portion with room to grow.
func (v *vis) needs(threads int) uint64 {
	n, c, t := uint64(len(v.to)), uint64(v.g.nc), uint64(threads)
	return n*n/8*2 + c*c/8*5 + n*1100 + t*(n*800+4<<20) + min(n*n, uint64(v.portion))*16 + 32<<20
}

// flood does without those tables. A portal sees what a way leads to that never turns back on it. When the time is up
// as well, the rest stays visible.
func (v *vis) flood() *matrix {
	g, n := v.g, len(v.to)
	c, ds := newMatrix(g.nc), g.disks()
	type room struct {
		ahead []uint64
		todo  []int32
	}
	rooms := make([]room, v.threads)
	parallel(v.threads, g.nc, func(t, a int) {
		m, row := &rooms[t], c.row(a)
		if m.ahead == nil {
			m.ahead = make([]uint64, (n+63)/64)
		}
		for _, i := range g.out[a] {
			if v.late.Load() {
				for j := range g.nc {
					row[j>>6] |= 1 << (j & 63)
				}
				return
			}
			clear(m.ahead)
			v.faces(ds, int(i), m.ahead)
			for todo := append(m.todo[:0], i); len(todo) > 0; m.todo = todo {
				r := todo[len(todo)-1]
				todo = todo[:len(todo)-1]
				for _, q := range v.next[r] {
					if b := uint64(1) << (q & 63); m.ahead[q>>6]&b != 0 {
						m.ahead[q>>6] &^= b
						row[v.to[q]>>6] |= 1 << (v.to[q] & 63)
						todo = append(todo, q)
					}
				}
			}
		}
	})
	return v.both(c)
}
