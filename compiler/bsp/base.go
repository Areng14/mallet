package main

import (
	"sync"
	"sync/atomic"
)

// parallel runs f(worker, i) for every i below n. Work is handed out in order, a few at a time.
func parallel(threads, n int, f func(worker, i int)) {
	if threads = min(threads, n); threads < 2 {
		for i := range n {
			f(0, i)
		}
		return
	}
	var next atomic.Int64
	var wg sync.WaitGroup
	step := max(1, n/(threads*16))
	for t := range threads {
		wg.Go(func() {
			for {
				to := int(next.Add(int64(step)))
				if to-step >= n {
					return
				}
				for i := to - step; i < min(to, n); i++ {
					f(t, i)
				}
			}
		})
	}
	wg.Wait()
}

// ordered is a map that remembers in which order things came, as a Map of JavaScript does.
type ordered[K comparable, V any] struct {
	at   map[K]int
	list []entry[K, V]
}
type entry[K comparable, V any] struct {
	k K
	v V
}

func (m *ordered[K, V]) has(k K) bool { _, ok := m.at[k]; return ok }

// of gives the place of what is kept under k, which is made when it is new.
func (m *ordered[K, V]) of(k K) *V {
	i, ok := m.at[k]
	if !ok {
		if m.at == nil {
			m.at = map[K]int{}
		}
		i = len(m.list)
		m.at[k] = i
		m.list = append(m.list, entry[K, V]{k: k})
	}
	return &m.list[i].v
}

// texts is a set of names in the order they came.
type texts struct {
	seen map[string]bool
	list []string
}

func (t *texts) add(s string) {
	if !t.seen[s] {
		if t.seen == nil {
			t.seen = map[string]bool{}
		}
		t.seen[s] = true
		t.list = append(t.list, s)
	}
}
