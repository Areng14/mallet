package main

import "testing"

func TestMirror(t *testing.T) {
	r := rng(5)
	for _, n := range []int{2, 64, 66, 200} {
		m := newMatrix(n)
		for i := 0; i < n; i++ {
			for j := 0; j < n; j++ {
				if r.unit() < 0.6 {
					m.set(i, j)
				}
			}
		}
		old := &matrix{m.n, m.w, append([]uint64(nil), m.b...)}
		m.mirror(4)
		for i := 0; i < n; i++ {
			for j := 0; j < n; j++ {
				if m.has(i, j) != (old.has(i, j) && old.has(j^1, i^1)) {
					t.Fatalf("%d: %d %d", n, i, j)
				}
			}
		}
	}
}
