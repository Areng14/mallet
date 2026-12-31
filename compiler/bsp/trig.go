package main

import (
	"math"
	"math/big"
	"sync"
)

// Go's sin, cos, atan2 and log are sometimes off in the last bit. Those of the V8 in Electron never are, so these are not
// either: they work with about 100 bits and round once.

// dd is a number as the sum of two, the second far smaller than the first.
type dd struct{ hi, lo float64 }

func twoSum(a, b float64) dd {
	s := a + b
	v := s - a
	return dd{s, (a - (s - v)) + (b - v)}
}
func quickSum(a, b float64) dd { s := a + b; return dd{s, b - (s - a)} }
func twoMul(a, b float64) dd   { p := float64(a * b); return dd{p, math.FMA(a, b, -p)} }

func (a dd) add(b dd) dd {
	s, t := twoSum(a.hi, b.hi), twoSum(a.lo, b.lo)
	s = quickSum(s.hi, s.lo+t.hi)
	return quickSum(s.hi, s.lo+t.lo)
}
func (a dd) neg() dd { return dd{-a.hi, -a.lo} }
func (a dd) mul(b dd) dd {
	p := twoMul(a.hi, b.hi)
	return quickSum(p.hi, p.lo+(float64(a.hi*b.lo)+float64(a.lo*b.hi)))
}
func (a dd) div(n float64) dd {
	q := a.hi / n
	p := twoMul(q, n)
	return quickSum(q, ((a.hi-p.hi)-p.lo+a.lo)/n)
}

// halfPi is half of pi in three parts.
var halfPi = [3]float64{1.5707963267948966, 6.123233995736766e-17, -1.4973849048591698e-33}

const manyBits = 1300

var longHalfPi = sync.OnceValue(func() *big.Float {
	// Machin: pi/4 = 4 atan(1/5) - atan(1/239).
	atan := func(k int64) *big.Float {
		sum, p := new(big.Float).SetPrec(manyBits), new(big.Float).SetPrec(manyBits).SetInt64(1)
		p.Quo(p, new(big.Float).SetInt64(k))
		q := new(big.Float).SetInt64(k * k)
		for i := int64(1); p.MantExp(nil) > -manyBits; i += 2 {
			t := new(big.Float).SetPrec(manyBits).Quo(p, new(big.Float).SetInt64(i))
			if i&2 != 0 {
				t.Neg(t)
			}
			sum.Add(sum, t)
			p.Quo(p, q)
		}
		return sum
	}
	a := atan(5)
	a.Mul(a, new(big.Float).SetInt64(4))
	a.Sub(a, atan(239))
	return a.Mul(a, new(big.Float).SetInt64(2))
})

// reduce takes away quarter turns: x is k of them and the rest.
func reduce(x float64) (k int, r dd) {
	if math.Abs(x) < 0.78 {
		return 0, dd{x, 0}
	}
	if math.Abs(x) < 1<<20 {
		n := math.RoundToEven(x / halfPi[0])
		a := twoMul(n, halfPi[0])
		b := twoMul(n, halfPi[1])
		c := twoMul(n, halfPi[2])
		r = twoSum(x-a.hi, -a.lo).add(b.neg()).add(c.neg())
		if math.Abs(r.hi) > 1.0/1024 {
			return int(n) & 3, r
		}
	}
	// So close to a quarter turn that what is left has too few bits, or too far out.
	f := new(big.Float).SetPrec(manyBits).SetFloat64(x)
	q := new(big.Float).SetPrec(manyBits).Quo(f, longHalfPi())
	if q.Sign() < 0 {
		q.Sub(q, big.NewFloat(0.5))
	} else {
		q.Add(q, big.NewFloat(0.5))
	}
	n, _ := q.Int(nil)
	f.Sub(f, q.Mul(new(big.Float).SetPrec(manyBits).SetInt(n), longHalfPi()))
	r.hi, _ = f.Float64()
	r.lo, _ = f.Sub(f, big.NewFloat(r.hi)).Float64()
	return int(new(big.Int).And(n, big.NewInt(3)).Int64()), r
}

func sincos(x float64) (s, c dd) {
	k, r := reduce(x)
	z := r.mul(r).neg()
	s, c = dd{1, 0}, dd{1, 0}
	for i := 27.0; i > 1; i -= 2 {
		s = z.mul(s).div(i * (i - 1)).add(dd{1, 0})
		c = z.mul(c).div((i + 1) * i).add(dd{1, 0})
	}
	c = z.mul(c).div(2).add(dd{1, 0})
	s = s.mul(r)
	switch k {
	case 1:
		return c, s.neg()
	case 2:
		return s.neg(), c.neg()
	case 3:
		return c.neg(), s
	}
	return s, c
}

func sin(x float64) float64 {
	if x == 0 || !finite(x) {
		return math.Sin(x)
	}
	s, _ := sincos(x)
	return s.hi
}

func cos(x float64) float64 {
	if !finite(x) {
		return math.NaN()
	}
	_, c := sincos(x)
	return c.hi
}

func atan2(y, x float64) float64 {
	a := math.Atan2(y, x)
	if x == 0 || y == 0 || !finite(x) || !finite(y) || math.Abs(a) < 1e-290 {
		return a
	}
	// Brings both near 1 first, so that nothing here gets too small.
	_, e := math.Frexp(max(math.Abs(x), math.Abs(y)))
	y, x = math.Ldexp(y, -e), math.Ldexp(x, -e)
	s, c := sincos(a)
	d := c.mul(dd{y, 0}).add(s.mul(dd{x, 0}).neg())
	return quickSum(a, 0).add(dd{d.hi / math.Sqrt(float64(x*x)+float64(y*y)), 0}).hi
}

// ln2 in three parts, the first with zeros at its end.
var ln2 = [3]float64{0.6931471803691238, 1.9082149292705877e-10, 1.1612227229362532e-26}

func logOf(x float64) float64 {
	y := math.Log(x)
	if y == 0 || !finite(y) {
		return y
	}
	// How far e^y is from x says how far y is off.
	k := math.RoundToEven(y / math.Ln2)
	r := twoSum(y, -float64(k*ln2[0])).add(twoMul(k, ln2[1]).neg())
	e := dd{1, 0}
	for i := 27.0; i > 0; i-- {
		e = e.mul(r).div(i).add(dd{1, 0})
	}
	m := math.Ldexp(x, -int(k))
	d := dd{m, 0}.add(e.neg())
	q := d.hi / e.hi
	return quickSum(y, 0).add(dd{q + float64(k*ln2[2]), 0}).add(dd{-q * q / 2, 0}).hi
}
