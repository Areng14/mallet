package main

import (
	"fmt"
	"sort"
	"sync"
)

func (v *vis) load(base string) (*matrix, error) {
	b, err := readBSP(base + ".bsp")
	if err != nil {
		return nil, err
	}
	if v.radius <= 0 {
		v.radius = b.fogRadius()
	}
	s, err := unpackVis(b.lumps[lumpVis].data)
	return s[0], err
}

// check shoots rays through the portals, independent of what the solver used, and reports cluster pairs that a ray
// connects while the map calls them hidden.
func (v *vis) check(base string, per int) error {
	pvs, err := v.load(base)
	if err != nil {
		return err
	}
	if v.g, err = readPrt(base + ".prt"); err != nil {
		return err
	}
	if v.g.nc != pvs.n {
		return fmt.Errorf("the map has %d clusters, the portal file %d", pvs.n, v.g.nc)
	}
	miss, shots, pairs := v.hunt(pvs, per, false, func(a, b int) bool { return true })
	fmt.Printf("%d rays joined %d cluster pairs, %d of them marked hidden\n", shots, pairs, len(miss))
	for i, m := range miss {
		if i == 10 {
			break
		}
		fmt.Printf("  %d and %d: %s\n", m.a, m.b, m.how)
	}
	if len(miss) > 0 {
		return fmt.Errorf("%d visible cluster pairs are missing", len(miss))
	}
	return nil
}

var checkMargin = 0.0

type missing struct {
	a, b int
	how  string
}

// hunt fires per rays from every portal at portals the map calls hidden and, unless only is set, half of them at any.
func (v *vis) hunt(pvs *matrix, per int, only bool, want func(a, b int) bool) (miss []missing, shots, pairs int) {
	g := v.g
	v.found = newMatrix(g.nc)
	v.might = v.facing()
	g.rims()
	var mu sync.Mutex
	found := map[[2]int]string{}
	parallel(v.threads, len(g.p), func(_, i int) {
		p := &g.p[i]
		var any, hid []int32
		each(v.might.row(i), func(q int) {
			any = append(any, int32(q))
			if !pvs.has(p.from, g.p[q].to) && want(p.from, g.p[q].to) {
				hid = append(hid, int32(q))
			}
		})
		r := rng(0xdeadbeef<<20 + uint64(i)*7919)
		var path []int32
		for k := 0; k < per; k++ {
			l := any
			if only || k&1 == 0 && len(hid) > 0 {
				l = hid
			}
			if len(l) == 0 {
				return
			}
			o := r.point(&p.w)
			dir := r.point(&g.p[l[r.next()%uint64(len(l))]].w).sub(o)
			s := dir.len()
			if s < 0.1 {
				continue
			}
			dir = dir.mul(1 / s)
			if dir.dot(p.pl.n) < 1e-5 {
				continue
			}
			path = g.shoot(i, o, dir, checkMargin, path)
			v.mark(path)
			for a := range path {
				for _, b := range path[a+1:] {
					x, y := g.p[path[a]].from, g.p[b].to
					if v.radius > 0 && g.p[b].hit(&o, &dir)-g.p[path[a]].hit(&o, &dir) > v.radius {
						continue
					}
					if (!pvs.has(x, y) || !pvs.has(y, x)) && want(x, y) {
						if x > y {
							x, y = y, x
						}
						mu.Lock()
						if _, ok := found[[2]int{x, y}]; !ok {
							found[[2]int{x, y}] = fmt.Sprintf("from %.3f along %.5f through portals %v", o, dir, path)
						}
						mu.Unlock()
					}
				}
			}
		}
	})
	for k, h := range found {
		miss = append(miss, missing{k[0], k[1], h})
	}
	sort.Slice(miss, func(i, j int) bool { return miss[i].a < miss[j].a || miss[i].a == miss[j].a && miss[i].b < miss[j].b })
	return miss, per * len(g.p), v.found.count() / 2
}

// diff lists where two answers for the same map differ, and tries to prove by ray which pairs are really visible.
func (v *vis) diff(base, other string) error {
	a, err := v.load(base)
	if err != nil {
		return err
	}
	if len(other) > 4 && other[len(other)-4:] == ".bsp" {
		other = other[:len(other)-4]
	}
	b, err := v.load(other)
	if err != nil {
		return err
	}
	if v.g, err = readPrt(base + ".prt"); err != nil {
		return err
	}
	if a.n != b.n || a.n != v.g.nc {
		return fmt.Errorf("cluster counts differ: %d, %d and %d", a.n, b.n, v.g.nc)
	}
	count := func(x, y *matrix) (n int) {
		for i := 0; i < x.n; i++ {
			for j := 0; j < i; j++ {
				if x.has(i, j) && !y.has(i, j) {
					n++
				}
			}
		}
		return
	}
	fmt.Printf("average visible %.2f here, %.2f there\n", float64(a.count())/float64(a.n), float64(b.count())/float64(b.n))
	oa, ob := count(a, b), count(b, a)
	fmt.Printf("%d pairs visible only here, %d only there\n", oa, ob)
	for k, s := range [][2]*matrix{{a, b}, {b, a}} {
		m, _, _ := v.hunt(s[1], []int{20000, 500000}[k], true, func(x, y int) bool { return s[0].has(x, y) && !s[1].has(x, y) })
		fmt.Printf("%s: rays prove %d really visible\n", []string{"only here", "only there"}[k], len(m))
		for i := 0; i < min(len(m), 5); i++ {
			fmt.Printf("  %d and %d: %s\n", m[i].a, m[i].b, m[i].how)
		}
	}
	return nil
}
