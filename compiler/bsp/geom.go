package main

import "math"

// Each product is rounded by itself before it is added, also on processors that could do both in one step. JavaScript
// never joins the two, and the last bit would differ.

type vec [3]float64

func (a vec) add(b vec) vec     { return vec{a[0] + b[0], a[1] + b[1], a[2] + b[2]} }
func (a vec) sub(b vec) vec     { return vec{a[0] - b[0], a[1] - b[1], a[2] - b[2]} }
func (a vec) mul(s float64) vec { return vec{float64(a[0] * s), float64(a[1] * s), float64(a[2] * s)} }
func (a vec) dot(b vec) float64 {
	return float64(a[0]*b[0]) + float64(a[1]*b[1]) + float64(a[2]*b[2])
}
func (a vec) cross(b vec) vec {
	return vec{float64(a[1]*b[2]) - float64(a[2]*b[1]), float64(a[2]*b[0]) - float64(a[0]*b[2]), float64(a[0]*b[1]) - float64(a[1]*b[0])}
}
func (a vec) len() float64 { return hyp3(a[0], a[1], a[2]) }
func (a vec) dist(b vec) float64 {
	return hyp3(a[0]-b[0], a[1]-b[1], a[2]-b[2])
}
func (a vec) norm() vec {
	if l := a.len(); l > 0 {
		return vec{a[0] / l, a[1] / l, a[2] / l}
	}
	return vec{}
}
func (a vec) lerp(b vec, t float64) vec {
	return vec{a[0] + float64((b[0]-a[0])*t), a[1] + float64((b[1]-a[1])*t), a[2] + float64((b[2]-a[2])*t)}
}
func (a vec) zero() bool { return a[0] == 0 && a[1] == 0 && a[2] == 0 }

func (a vec) each(f func(float64) float64) vec { return vec{f(a[0]), f(a[1]), f(a[2])} }

func (a vec) String() string {
	b := make([]byte, 0, 40)
	for i, x := range a {
		if i > 0 {
			b = append(b, ' ')
		}
		b = appendNum6(b, x)
	}
	return string(b)
}

func parseVec(s string) vec {
	var v vec
	for i, w := range words(s) {
		if i == 3 {
			break
		}
		v[i] = or0(number(w))
	}
	return v
}

type plane struct {
	n vec
	d float64
}

func (p *plane) at(v *vec) float64 {
	return float64(p.n[0]*v[0]) + float64(p.n[1]*v[1]) + float64(p.n[2]*v[2]) - p.d
}
func (p *plane) flipped() plane { return plane{vec{-p.n[0], -p.n[1], -p.n[2]}, -p.d} }

type box struct{ min, max vec }

var inf = math.Inf(1)

func emptyBox() box { return box{vec{inf, inf, inf}, vec{-inf, -inf, -inf}} }
func (b *box) grow(p *vec) {
	for i := range p {
		if p[i] < b.min[i] {
			b.min[i] = p[i]
		}
		if p[i] > b.max[i] {
			b.max[i] = p[i]
		}
	}
}
func (b *box) center() vec { return b.min.add(b.max).mul(0.5) }
func (b *box) meets(o *box, by float64) bool {
	for i := range b.min {
		if !(b.min[i] < o.max[i]+by && b.max[i] > o.min[i]-by) {
			return false
		}
	}
	return true
}

// mat is a 3x4 affine transform, row by row.
type mat [12]float64

func translation(t vec) mat { return mat{1, 0, 0, t[0], 0, 1, 0, t[1], 0, 0, 1, t[2]} }
func (m *mat) vec(v vec) vec {
	return vec{float64(m[0]*v[0]) + float64(m[1]*v[1]) + float64(m[2]*v[2]), float64(m[4]*v[0]) + float64(m[5]*v[1]) + float64(m[6]*v[2]), float64(m[8]*v[0]) + float64(m[9]*v[1]) + float64(m[10]*v[2])}
}
func (m *mat) point(p vec) vec {
	v := m.vec(p)
	return vec{v[0] + m[3], v[1] + m[7], v[2] + m[11]}
}
func (m *mat) shift() vec { return vec{m[3], m[7], m[11]} }
func compose(a, b mat) (r mat) {
	for i := 0; i < 12; i += 4 {
		for j := 0; j < 4; j++ {
			t := 0.0
			if j == 3 {
				t = a[i+3]
			}
			r[i+j] = float64(a[i]*b[j]) + float64(a[i+1]*b[4+j]) + float64(a[i+2]*b[8+j]) + t
		}
	}
	return r
}
func (m *mat) det() float64 {
	return float64(m[0]*(float64(m[5]*m[10])-float64(m[6]*m[9]))) - float64(m[1]*(float64(m[4]*m[10])-float64(m[6]*m[8]))) + float64(m[2]*(float64(m[4]*m[9])-float64(m[5]*m[8])))
}

// invT multiplies by the inverse transpose, which is how normals and texture axes move.
func (m *mat) invT(v vec) vec {
	d := m.det()
	t := func(a, b, c, d int) float64 { return float64(m[a]*m[b]) - float64(m[c]*m[d]) }
	a := vec{t(5, 10, 6, 9), t(6, 8, 4, 10), t(4, 9, 5, 8)}
	b := vec{t(2, 9, 1, 10), t(0, 10, 2, 8), t(1, 8, 0, 9)}
	c := vec{t(1, 6, 2, 5), t(2, 4, 0, 6), t(0, 5, 1, 4)}
	return vec{a.dot(v) / d, b.dot(v) / d, c.dot(v) / d}
}

// turnOf makes a rotation of Source's angles: pitch, yaw and roll in degrees.
func turnOf(a vec) mat {
	a = a.each(func(d float64) float64 { return d * math.Pi / 180 })
	sp, cp, sy, cy, sr, cr := sin(a[0]), cos(a[0]), sin(a[1]), cos(a[1]), sin(a[2]), cos(a[2])
	return mat{cp * cy, float64(sr*sp*cy) - float64(cr*sy), float64(cr*sp*cy) + float64(sr*sy), 0,
		cp * sy, float64(sr*sp*sy) + float64(cr*cy), float64(cr*sp*sy) - float64(sr*cy), 0,
		-sp, sr * cp, cr * cp, 0}
}

func (m *mat) angles() vec {
	const D = 57.29577951308232
	xy := hypot(m[0], m[4])
	v := vec{atan2(-m[8], xy) * D, atan2(-m[1], m[5]) * D, 0}
	if xy > 0.001 {
		v = vec{v[0], atan2(m[4], m[0]) * D, atan2(m[9], m[10]) * D}
	}
	return v.each(func(x float64) float64 {
		x = round(math.Mod(math.Mod(x, 360)+360, 360)*1e4) / 1e4
		if x == 360 {
			return 0
		}
		return x
	})
}

// The shapes below are flat pieces with their corners in order. None is ever changed once made, so one that comes back
// uncut is the very same piece.

func samePoly(a, b []vec) bool { return len(a) == len(b) && len(a) > 0 && &a[0] == &b[0] }

// halves gives both parts of a flat piece, in front of a plane and behind it. A part no thicker than eps counts to the
// other one.
func halves(poly []vec, p *plane, eps float64) (f, b []vec) {
	var room [24]float64
	ds := room[:0]
	lo, hi := inf, -inf
	for i := range poly {
		q := p.at(&poly[i])
		ds = append(ds, q)
		if q < lo {
			lo = q
		}
		if q > hi {
			hi = q
		}
	}
	if lo >= -eps {
		return poly, nil
	}
	if hi <= eps {
		return nil, poly
	}
	c := len(poly)
	f, b = make([]vec, 0, c+1), make([]vec, 0, c+1)
	for i, a := range ds {
		j := i + 1
		if j == c {
			j = 0
		}
		e := ds[j]
		if a >= -1e-5 {
			f = append(f, poly[i])
		}
		if a <= 1e-5 {
			b = append(b, poly[i])
		}
		if a > 1e-5 && e < -1e-5 || a < -1e-5 && e > 1e-5 {
			m := poly[i].lerp(poly[j], a/(a-e))
			f, b = append(f, m), append(b, m)
		}
	}
	if len(f) < 3 {
		f = nil
	}
	if len(b) < 3 {
		b = nil
	}
	return f, b
}

// clip keeps the part of a flat piece behind a plane.
func clip(poly []vec, p *plane, eps float64) []vec {
	i, c := 0, len(poly)
	for i < c && p.at(&poly[i]) <= eps {
		i++
	}
	if i == c {
		return poly
	}
	return clipTo(make([]vec, 0, c+1), poly, p, eps)
}

// clipTo does the same into a slice of the caller's.
func clipTo(out, poly []vec, p *plane, eps float64) []vec {
	c := len(poly)
	if c == 0 {
		return out
	}
	from := p.at(&poly[0])
	a := from
	for j := 1; j <= c; j++ {
		q, b := &poly[0], from
		if j < c {
			q = &poly[j]
			b = p.at(q)
		}
		if a <= eps {
			out = append(out, poly[j-1])
		}
		if a > eps && b < -eps || a < -eps && b > eps {
			out = append(out, poly[j-1].lerp(*q, a/(a-b)))
		}
		a = b
	}
	return out
}

func area(p []vec) float64 {
	x, y, z := spread(p)
	return math.Sqrt(float64(x*x)+float64(y*y)+float64(z*z)) / 2
}

func spread(p []vec) (x, y, z float64) {
	a := &p[0]
	for i := 2; i < len(p); i++ {
		b, c := &p[i-1], &p[i]
		ux, uy, uz := b[0]-a[0], b[1]-a[1], b[2]-a[2]
		vx, vy, vz := c[0]-a[0], c[1]-a[1], c[2]-a[2]
		x += float64(uy*vz) - float64(uz*vy)
		y += float64(uz*vx) - float64(ux*vz)
		z += float64(ux*vy) - float64(uy*vx)
	}
	return
}

func middle(p []vec) vec {
	x, y, z := 0.0, 0.0, 0.0
	for i := range p {
		x += p[i][0]
		y += p[i][1]
		z += p[i][2]
	}
	k := 1 / float64(len(p))
	return vec{x * k, y * k, z * k}
}

func reversed[T any](p []T) []T {
	o := make([]T, len(p))
	for i := range p {
		o[len(p)-1-i] = p[i]
	}
	return o
}

const huge = 1 << 18

// quad is a big square on a plane.
func (p *plane) quad() [4]vec {
	a := vec{0, 0, 1}
	if math.Abs(p.n[2]) > 0.9 {
		a = vec{1, 0, 0}
	}
	u := a.cross(p.n).norm()
	v, o := p.n.cross(u), p.n.mul(p.d)
	at := func(s, t float64) vec { return o.add(u.mul(s * huge).add(v.mul(t * huge))) }
	return [4]vec{at(-1, -1), at(1, -1), at(1, 1), at(-1, 1)}
}
