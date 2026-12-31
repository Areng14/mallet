package main

// timsort is the sort of JavaScript. Where the order of two things is worked out with rounding, it can contradict itself.
// What comes out then depends on which things are compared, so every step is the same as in V8. Up to 16 things V8 has two
// ways, and changes from one to the other once a function has run often. This is the later one.
func timsort[T any](a []T, order func(a, b T) float64) {
	s := timsorter[T]{a: a, less: func(x, y T) bool { return order(x, y) < 0 }, gallop: 7}
	if len(a) <= 16 {
		for i, x := range a {
			for ; i > 0 && s.less(x, a[i-1]); i-- {
				a[i] = a[i-1]
			}
			a[i] = x
		}
		return
	}
	shift, part := 0, 0
	for len(a)>>shift >= 64 {
		shift++
	}
	for at := 0; at < len(a); {
		n := s.run(at)
		part += len(a)
		least := part >> shift
		part &= 1<<shift - 1
		if to := min(least, len(a)-at); n < to {
			s.insert(at, at+n, at+to)
			n = to
		}
		if i := len(s.runs) - 1; i >= 0 {
			power := s.power(s.runs[i], n)
			for ; i > 0 && s.runs[i-1].power > power; i-- {
				s.merge(i - 1)
			}
			s.runs[i].power = power
		}
		s.runs = append(s.runs, run{at: at, n: n})
		at += n
	}
	for len(s.runs) > 1 {
		i := len(s.runs) - 2
		if i > 0 && s.runs[i-1].n < s.runs[i+1].n {
			i--
		}
		s.merge(i)
	}
}

// run is a stretch that is in order. power says how soon it is merged with the next.
type run struct{ at, n, power int }

type timsorter[T any] struct {
	a      []T
	less   func(a, b T) bool
	gallop int
	runs   []run
}

func (s *timsorter[T]) power(r run, next int) (p int) {
	n := len(s.a)
	a := 2*r.at + r.n
	b := a + r.n + next
	for {
		p++
		if a >= n {
			a, b = a-n, b-n
		} else if b >= n {
			return p
		}
		a, b = a*2, b*2
	}
}

// run is how much is in order from a place on. What is the wrong way round is turned.
func (s *timsorter[T]) run(at int) int {
	a := s.a[at:]
	if len(a) < 2 {
		return len(a)
	}
	down, n := s.less(a[1], a[0]), 2
	for n < len(a) && s.less(a[n], a[n-1]) == down {
		n++
	}
	if down {
		for i, j := 0, n-1; i < j; i, j = i+1, j-1 {
			a[i], a[j] = a[j], a[i]
		}
	}
	return n
}

func (s *timsorter[T]) insert(low, from, to int) {
	for ; from < to; from++ {
		x, l, r := s.a[from], low, from
		for l < r {
			if m := (l + r) / 2; s.less(x, s.a[m]) {
				r = m
			} else {
				l = m + 1
			}
		}
		copy(s.a[l+1:from+1], s.a[l:from])
		s.a[l] = x
	}
}

// place finds where a key belongs, starting at hint. before tells whether something at a place comes before the key.
func place(n, hint int, before func(int) bool) int {
	last, at := 0, 1
	if before(hint) {
		most := n - hint
		for at < most && before(hint+at) {
			last, at = at, at*2+1
		}
		last, at = last+hint, min(at, most)+hint
	} else {
		most := hint + 1
		for at < most && !before(hint-at) {
			last, at = at, at*2+1
		}
		last, at = hint-min(at, most), hint-last
	}
	for last++; last < at; {
		if m := last + (at-last)/2; before(m) {
			last = m + 1
		} else {
			at = m
		}
	}
	return at
}

func (s *timsorter[T]) left(a []T, key T, hint int) int {
	return place(len(a), hint, func(i int) bool { return s.less(a[i], key) })
}
func (s *timsorter[T]) right(a []T, key T, hint int) int {
	return place(len(a), hint, func(i int) bool { return !s.less(key, a[i]) })
}

func (s *timsorter[T]) merge(i int) {
	p, q := s.runs[i], s.runs[i+1]
	s.runs[i].n += q.n
	s.runs = append(s.runs[:i+1], s.runs[i+2:]...)
	a, b := s.a[p.at:p.at+p.n], s.a[q.at:q.at+q.n]
	k := s.right(a, b[0], 0)
	if k == len(a) {
		return
	}
	a = a[k:]
	n := s.left(b, a[len(a)-1], len(b)-1)
	if n == 0 {
		return
	}
	if all := s.a[p.at+k : q.at+n]; len(a) <= n {
		s.low(all, len(a))
	} else {
		s.high(all, len(a))
	}
}

// low merges the first k with the rest, from the front.
func (s *timsorter[T]) low(all []T, k int) {
	a, b, to := append([]T(nil), all[:k]...), all[k:], 1
	all[0], b = b[0], b[1:]
	// The last of a comes after all of b.
	end := func() {
		if len(a) == 1 {
			to += copy(all[to:], b)
		}
		copy(all[to:], a)
	}
	if len(b) == 0 {
		copy(all[to:], a)
		return
	}
	if len(a) == 1 {
		end()
		return
	}
	for {
		winsA, winsB := 0, 0
		for winsA < s.gallop && winsB < s.gallop {
			if s.less(b[0], a[0]) {
				all[to], b = b[0], b[1:]
				to++
				winsA, winsB = 0, winsB+1
				if len(b) == 0 {
					copy(all[to:], a)
					return
				}
			} else {
				all[to], a = a[0], a[1:]
				to++
				winsA, winsB = winsA+1, 0
				if len(a) == 1 {
					end()
					return
				}
			}
		}
		s.gallop++
		for first := true; first || winsA >= 7 || winsB >= 7; first = false {
			s.gallop = max(1, s.gallop-1)
			winsA = s.right(a, b[0], 0)
			to += copy(all[to:], a[:winsA])
			if a = a[winsA:]; len(a) == 1 && winsA > 0 {
				end()
				return
			} else if len(a) == 0 {
				return
			}
			all[to], b = b[0], b[1:]
			to++
			if len(b) == 0 {
				copy(all[to:], a)
				return
			}
			winsB = s.left(b, a[0], 0)
			to += copy(all[to:], b[:winsB])
			if b = b[winsB:]; len(b) == 0 {
				copy(all[to:], a)
				return
			}
			all[to], a = a[0], a[1:]
			to++
			if len(a) == 1 {
				end()
				return
			}
		}
		s.gallop++
	}
}

// high merges the first k with the rest, from the back.
func (s *timsorter[T]) high(all []T, k int) {
	a, b := all[:k], append([]T(nil), all[k:]...)
	pop := func(l *[]T) {
		n := len(*l) - 1
		all[len(a)+len(b)-1] = (*l)[n]
		*l = (*l)[:n]
	}
	// The first of b comes before all of a.
	end := func() {
		copy(all[1:], a)
		all[0] = b[0]
	}
	pop(&a)
	if len(a) == 0 {
		copy(all, b)
		return
	}
	if len(b) == 1 {
		end()
		return
	}
	for {
		winsA, winsB := 0, 0
		for winsA < s.gallop && winsB < s.gallop {
			if s.less(b[len(b)-1], a[len(a)-1]) {
				pop(&a)
				winsA, winsB = winsA+1, 0
				if len(a) == 0 {
					copy(all, b)
					return
				}
			} else {
				pop(&b)
				winsA, winsB = 0, winsB+1
				if len(b) == 1 {
					end()
					return
				}
			}
		}
		s.gallop++
		for first := true; first || winsA >= 7 || winsB >= 7; first = false {
			s.gallop = max(1, s.gallop-1)
			n := s.right(a, b[len(b)-1], len(a)-1)
			winsA = len(a) - n
			copy(all[n+len(b):], a[n:])
			if a = a[:n]; n == 0 {
				copy(all, b)
				return
			}
			pop(&b)
			if len(b) == 1 {
				end()
				return
			}
			n = s.left(b, a[len(a)-1], len(b)-1)
			winsB = len(b) - n
			copy(all[len(a)+n:], b[n:])
			if b = b[:n]; n == 1 && winsB > 0 {
				end()
				return
			} else if n == 0 {
				return
			}
			pop(&a)
			if len(a) == 0 {
				copy(all, b)
				return
			}
		}
		s.gallop++
	}
}
