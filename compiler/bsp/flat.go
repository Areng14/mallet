package main

import (
	"math"
	"slices"
)

// Flat pieces of brush sides: cutting them up, and putting them back together.

// without is what is left of a flat piece once a convex one on the same plane is taken away.
func without(poly, hole []vec, n *vec) [][]vec {
	shape := make([]plane, len(hole))
	for i := range hole {
		shape[i] = rimOf(hole, i, n)
	}
	return beyond(poly, shape)
}

// rimOf is the plane through one edge of a flat piece, facing out.
func rimOf(p []vec, i int, n *vec) plane {
	j := i + 1
	if j == len(p) {
		j = 0
	}
	e := p[j].sub(p[i]).cross(*n).norm()
	return plane{e, e.dot(p[i])}
}

// beyond is what of a flat piece lies outside a convex shape.
func beyond(poly []vec, shape []plane) [][]vec {
	var out [][]vec
	rest := poly
	for i := range shape {
		p := &shape[i]
		q := p.flipped()
		if f := clip(rest, &q, 0.01); len(f) > 2 && area(f) > 0.05 {
			out = append(out, f)
		}
		if rest = clip(rest, p, 0.01); len(rest) < 3 || area(rest) < 0.05 {
			return [][]vec{poly}
		}
	}
	return out
}

// shares is true when two flat pieces on one plane cover each other somewhere.
func shares(poly, hole []vec, n *vec) bool {
	var a, b [40]vec
	p, spare := poly, a[:0]
	for i := 0; i < len(hole) && len(p) > 2; i++ {
		e := rimOf(hole, i, n)
		q := clipTo(spare[:0], p, &e, 0.01)
		if i == 0 {
			spare = b[:0]
		} else {
			spare = p
		}
		p = q
	}
	return len(p) > 2 && area(p) > 0.05
}

func close2(a, b *vec) bool {
	return math.Abs(a[0]-b[0]) < 0.02 && math.Abs(a[1]-b[1]) < 0.02 && math.Abs(a[2]-b[2]) < 0.02
}

// merged makes two pieces with a common edge one, if that has no dents.
func merged(a, b []vec, n *vec) []vec {
	turn := func(a, b, c *vec) float64 { return b.sub(*a).cross(c.sub(*b)).dot(*n) }
	for i := range a {
		for j := range b {
			if !close2(&a[i], &b[(j+1)%len(b)]) || !close2(&a[(i+1)%len(a)], &b[j]) {
				continue
			}
			l := make([]vec, 0, len(a)+len(b))
			for k := 1; k <= len(a); k++ {
				l = append(l, a[(i+k)%len(a)])
			}
			for k := 2; k < len(b); k++ {
				l = append(l, b[(j+k)%len(b)])
			}
			flat, c := make([]vec, 0, len(l)), len(l)
			for k := range l {
				v, next := &l[k], &l[(k+1)%c]
				if math.Abs(turn(&l[(k+c-1)%c], v, next)) > 1e-3*max(1, v.dist(*next)) {
					flat = append(flat, *v)
				}
			}
			c = len(flat)
			if c < 3 {
				continue
			}
			up, down := true, true
			for k := range flat {
				s := turn(&flat[(k+c-1)%c], &flat[k], &flat[(k+1)%c])
				up, down = up && s > 0, down && s < 0
			}
			if up || down {
				return flat
			}
		}
	}
	return nil
}

type part struct {
	poly          []vec
	cell          *room
	leaves, nodes []*room // each once, in the order they came
}

func union(a, b []*room) []*room {
	out := slices.Clone(a)
	for _, r := range b {
		if !slices.Contains(out, r) {
			out = append(out, r)
		}
	}
	return out
}

// join puts pieces back together where the result has no dents.
func join(l []part, n *vec) []part {
	l = slices.Clone(l)
	for i := 0; i < len(l); i++ {
		for j := 0; j < len(l); j++ {
			if j == i {
				continue
			}
			m := merged(l[i].poly, l[j].poly, n)
			if m == nil {
				continue
			}
			l[i] = part{poly: m, leaves: union(l[i].leaves, l[j].leaves), nodes: union(l[i].nodes, l[j].nodes)}
			l = slices.Delete(l, j, j+1)
			if j < i {
				i--
			}
			j = -1
		}
	}
	return l
}

// luxels cuts a piece where it is too large: the game takes at most 32 lightmap squares along each side of a face.
func luxels(poly []vec, t *texinfo) [][]vec {
	list := [][]vec{poly}
	if t.dark() {
		return list
	}
	for a := range 2 {
		v, shift := vec(t.light[a*4:a*4+3]), t.light[a*4+3]
		k := v.len()
		if k == 0 || k != k {
			continue
		}
		var out [][]vec
		for _, rest := range list {
			for {
				lo, hi := inf, -inf
				for i := range rest {
					q := v.dot(rest[i]) + shift
					lo, hi = min(lo, q), max(hi, q)
				}
				lo, hi = math.Floor(lo+0.001), math.Ceil(hi-0.001)
				if hi-lo <= 32 {
					break
				}
				cut := plane{v.mul(1 / k), (lo + 32 - shift) / k}
				back := cut.flipped()
				near, far := clip(rest, &cut, 1e-5), clip(rest, &back, 1e-5)
				if len(near) < 3 || len(far) < 3 {
					break
				}
				out = append(out, near)
				rest = far
			}
			out = append(out, rest)
		}
		list = out
	}
	return list
}

// around is the outline around flat points.
func around(pts []vec, n *vec) []vec {
	a := vec{0, 0, 1}
	if math.Abs(n[2]) > 0.9 {
		a = vec{1, 0, 0}
	}
	u := n.cross(a).norm()
	v := n.cross(u)
	type spot struct {
		p    vec
		x, y float64
	}
	l := make([]spot, len(pts))
	for i, p := range pts {
		l[i] = spot{p, p.dot(u), p.dot(v)}
	}
	slices.SortStableFunc(l, func(p, q spot) int {
		if p.x != q.x {
			return int(sign(p.x - q.x))
		}
		return int(sign(p.y - q.y))
	})
	var out []vec
	half := func(s []spot) {
		var o []spot
		for _, p := range s {
			for len(o) > 1 {
				a, b := &o[len(o)-2], &o[len(o)-1]
				if !(float64((b.x-a.x)*(p.y-a.y))-float64((b.y-a.y)*(p.x-a.x)) <= 0.01) {
					break
				}
				o = o[:len(o)-1]
			}
			o = append(o, p)
		}
		for i := 0; i < len(o)-1; i++ {
			out = append(out, o[i].p)
		}
	}
	half(l)
	half(reversed(l))
	return out
}

// bins finds boxes near a place.
type bins struct {
	at    map[int64][]int32
	wide  []int32
	boxes []box
	by    float64
}

const binSize = 256

func binsOf(boxes []box, by float64) *bins {
	b := &bins{at: map[int64][]int32{}, boxes: boxes, by: by}
	for i := range boxes {
		lo, hi := cellsOf(&boxes[i].min, -by), cellsOf(&boxes[i].max, by)
		if (hi[0]-lo[0]+1)*(hi[1]-lo[1]+1)*(hi[2]-lo[2]+1) > 400 {
			b.wide = append(b.wide, int32(i))
			continue
		}
		cellsIn(&lo, &hi, func(k int64) { b.at[k] = append(b.at[k], int32(i)) })
	}
	return b
}

func cellsOf(p *vec, by float64) (o [3]int64) {
	for i := range o {
		o[i] = int64(math.Floor((p[i] + by) / binSize))
	}
	return o
}

func cellsIn(lo, hi *[3]int64, f func(int64)) {
	for x := lo[0]; x <= hi[0]; x++ {
		for y := lo[1]; y <= hi[1]; y++ {
			for z := lo[2]; z <= hi[2]; z++ {
				f((x+512)*1048576 + (y+512)*1024 + z + 512)
			}
		}
	}
}

// some answers whether f holds for any box that comes near a point.
func (b *bins) some(p *vec, f func(int) bool) bool {
	at := box{*p, *p}
	any := func(l []int32) bool {
		for _, i := range l {
			if b.touches(i, &at) && f(int(i)) {
				return true
			}
		}
		return false
	}
	c := cellsOf(p, 0)
	if any(b.wide) {
		return true
	}
	return any(b.at[(c[0]+512)*1048576+(c[1]+512)*1024+c[2]+512])
}

func (b *bins) touches(i int32, o *box) bool {
	x := &b.boxes[i]
	for k := range o.min {
		if !(x.min[k]-b.by <= o.max[k] && x.max[k]+b.by >= o.min[k]) {
			return false
		}
	}
	return true
}

// near gives those that come near a box, lowest number first.
func (b *bins) near(o *box) []int32 {
	var out []int32
	put := func(l []int32) {
		for _, i := range l {
			if b.touches(i, o) {
				out = append(out, i)
			}
		}
	}
	put(b.wide)
	lo, hi := cellsOf(&o.min, 0), cellsOf(&o.max, 0)
	cellsIn(&lo, &hi, func(k int64) { put(b.at[k]) })
	slices.Sort(out)
	return slices.Compact(out)
}
