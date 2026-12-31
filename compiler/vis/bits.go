package main

import (
	"math/bits"
	"sync"
	"sync/atomic"
)

// matrix is a square table of bits.
type matrix struct {
	n, w int
	b    []uint64
}

func newMatrix(n int) *matrix { w := (n + 63) / 64; return &matrix{n, w, make([]uint64, n*w)} }

func (m *matrix) row(i int) []uint64 { return m.b[i*m.w : (i+1)*m.w : (i+1)*m.w] }
func (m *matrix) has(i, j int) bool  { return m.b[i*m.w+j>>6]>>(j&63)&1 != 0 }
func (m *matrix) set(i, j int)       { m.b[i*m.w+j>>6] |= 1 << (j & 63) }
func (m *matrix) clear(i, j int)     { m.b[i*m.w+j>>6] &^= 1 << (j & 63) }

// share sets a bit while other goroutines do the same.
func (m *matrix) share(i, j int) {
	p, b := &m.b[i*m.w+j>>6], uint64(1)<<(j&63)
	if atomic.LoadUint64(p)&b == 0 {
		atomic.OrUint64(p, b)
	}
}

func (m *matrix) count() int {
	n := 0
	for _, w := range m.b {
		n += bits.OnesCount64(w)
	}
	return n
}

// mirror drops every pair p, q whose other way round, q^1 to p^1, is not there.
func (m *matrix) mirror(threads int) {
	k := (m.n + 63) / 64
	parallel(threads, k, func(_, bi int) {
		var a, b [64]uint64
		for bj := bi; bj < k; bj++ {
			// Both blocks are read before either is written, and no other block touches them.
			m.block(bi, bj, &a)
			m.block(bj, bi, &b)
			ta, tb := a, b
			flip(&ta)
			flip(&tb)
			for i := range a {
				if r := bi<<6 + i; r < m.n {
					m.b[r*m.w+bj] = a[i] & swap(tb[i^1])
				}
				if r := bj<<6 + i; r < m.n {
					m.b[r*m.w+bi] = b[i] & swap(ta[i^1])
				}
			}
		}
	})
}

func (m *matrix) block(i, j int, a *[64]uint64) {
	for k := range a {
		a[k] = 0
		if r := i<<6 + k; r < m.n {
			a[k] = m.b[r*m.w+j]
		}
	}
}

// swap exchanges the bits of every even place with the next.
func swap(w uint64) uint64 { return w>>1&0x5555555555555555 | w&0x5555555555555555<<1 }

// flip turns rows into columns.
func flip(a *[64]uint64) {
	for j, m := 32, uint64(0xffffffff); j != 0; j, m = j>>1, m^m<<(j>>1) {
		for k := 0; k < 64; k = (k + j + 1) &^ j {
			t := (a[k]>>j ^ a[k+j]) & m
			a[k] ^= t << j
			a[k+j] ^= t
		}
	}
}

func each(row []uint64, f func(int)) {
	for i, w := range row {
		for ; w != 0; w &= w - 1 {
			f(i<<6 + bits.TrailingZeros64(w))
		}
	}
}

// parallel runs f(worker, i) for every i below n. Work is handed out in order.
func parallel(threads, n int, f func(worker, i int)) {
	var next atomic.Int64
	var wg sync.WaitGroup
	for t := 0; t < min(threads, n); t++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for {
				i := int(next.Add(1)) - 1
				if i >= n {
					return
				}
				f(t, i)
			}
		}()
	}
	wg.Wait()
}
