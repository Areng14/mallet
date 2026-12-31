package main

import (
	"math"
	"math/big"
	"strconv"
	"strings"
)

// The TypeScript version is the reference, down to the last byte. So numbers and text behave here as they do in
// JavaScript. Text is latin1, one byte for each character, as both versions read their files.

// round is Math.round: half goes up, also below zero, and what rounds to zero from below stays -0.
func round(x float64) float64 {
	r := math.Ceil(x)
	if r-0.5 > x {
		r--
	}
	return r
}

// plus0 is x + 0, which turns -0 into 0.
func plus0(x float64) float64 {
	if x == 0 {
		return 0
	}
	return x
}

func sign(x float64) float64 {
	switch {
	case x > 0:
		return 1
	case x < 0:
		return -1
	}
	return x
}

// or0 is x || 0.
func or0(x float64) float64 { return orElse(x, 0) }

func orElse(x, d float64) float64 {
	if x == 0 || x != x {
		return d
	}
	return x
}

// int32of is what x | 0 makes of a number, and what writing it to a lump keeps.
func int32of(x float64) int32 {
	if i := int64(x); float64(i) == math.Trunc(x) && i > math.MinInt64 {
		return int32(i)
	}
	if x != x || math.IsInf(x, 0) {
		return 0
	}
	m := math.Mod(math.Trunc(x), 1<<32)
	return int32(uint32(int64(m)))
}

// hypot is Math.hypot as V8 does it.
func hypot(v ...float64) float64 {
	m, bad := 0.0, false
	for _, x := range v {
		if x = math.Abs(x); x > m {
			m = x
		} else if x != x {
			bad = true
		}
	}
	if math.IsInf(m, 1) {
		return m
	}
	if bad {
		return math.NaN()
	}
	if m == 0 {
		return 0
	}
	s, c := 0.0, 0.0
	for _, x := range v {
		n := x / m
		q := float64(n*n) - c
		p := s + q
		c = (p - s) - q
		s = p
	}
	return math.Sqrt(s) * m
}

func hyp3(x, y, z float64) float64 {
	x, y, z = math.Abs(x), math.Abs(y), math.Abs(z)
	m := max(x, y, z)
	if m == 0 {
		return 0
	}
	if !(m < math.Inf(1)) {
		return hypot(x, y, z)
	}
	x, y, z = x/m, y/m, z/m
	// The first step has nothing to make up for yet.
	s := float64(x * x)
	q := float64(y * y)
	p := s + q
	c := (p - s) - q
	q = float64(z*z) - c
	return math.Sqrt(p+q) * m
}

// text is String(x).
func text(x float64) string { return string(appendNum(nil, x)) }

func appendNum(b []byte, x float64) []byte {
	if i := int64(x); float64(i) == x && i < 1e15 && i > -1e15 {
		return strconv.AppendInt(b, i, 10)
	}
	switch a := math.Abs(x); {
	case x != x:
		return append(b, "NaN"...)
	case math.IsInf(x, 0):
		if x < 0 {
			b = append(b, '-')
		}
		return append(b, "Infinity"...)
	case a >= 1e21 || a < 1e-6:
		s := strconv.FormatFloat(x, 'e', -1, 64)
		e := strings.IndexByte(s, 'e')
		b = append(b, s[:e+2]...)
		return append(b, strings.TrimLeft(s[e+2:], "0")...)
	}
	return strconv.AppendFloat(b, x, 'f', -1, 64)
}

// fixed is x.toFixed(n). A number exactly in the middle goes away from zero.
func fixed(x float64, n int) string { return string(appendFixed(nil, x, n)) }

func appendFixed(b []byte, x float64, n int) []byte {
	if x != x || math.Abs(x) >= 1e21 {
		return appendNum(b, x)
	}
	if x < 0 {
		b, x = append(b, '-'), -x
	} else {
		x = plus0(x)
	}
	// Only a whole number of halves of 1/2^n can lie exactly in the middle.
	if h := math.Ldexp(x, n+1); h < 1<<53 && h == math.Trunc(h) && math.Mod(h, 2) == 1 {
		x = math.Nextafter(x, math.Inf(1))
	}
	return strconv.AppendFloat(b, x, 'f', n, 64)
}

// num6 is what the editor writes: at most six places.
func num6(x float64) string { return string(appendNum6(nil, x)) }

func appendNum6(b []byte, x float64) []byte { return appendNum(b, plus0(round(x*1e6)/1e6)) }

func isSpace(c byte) bool { return c == ' ' || c >= 9 && c <= 13 || c == 0xa0 }

func trim(s string) string {
	for len(s) > 0 && isSpace(s[0]) {
		s = s[1:]
	}
	for len(s) > 0 && isSpace(s[len(s)-1]) {
		s = s[:len(s)-1]
	}
	return s
}

// words is s.split(/\s+/).filter(Boolean).
func words(s string) (out []string) {
	for i := 0; i < len(s); {
		if isSpace(s[i]) {
			i++
			continue
		}
		from := i
		for i < len(s) && !isSpace(s[i]) {
			i++
		}
		out = append(out, s[from:i])
	}
	return out
}

func isDigit(c byte) bool { return c >= '0' && c <= '9' }

func hasDigit(s string) bool { return strings.ContainsAny(s, "0123456789") }

// decimal tells how much of the start of s is a decimal number.
func decimal(s string) int {
	i, n := 0, 0
	if i < len(s) && (s[i] == '+' || s[i] == '-') {
		i++
	}
	for ; i < len(s) && isDigit(s[i]); i++ {
		n++
	}
	if i < len(s) && s[i] == '.' {
		k := i + 1
		for ; k < len(s) && isDigit(s[k]); k++ {
			n++
		}
		if n > 0 {
			i = k
		}
	}
	if n == 0 {
		return 0
	}
	if i < len(s) && s[i]|32 == 'e' {
		k := i + 1
		if k < len(s) && (s[k] == '+' || s[k] == '-') {
			k++
		}
		if k < len(s) && isDigit(s[k]) {
			for i = k; i < len(s) && isDigit(s[i]); i++ {
			}
		}
	}
	return i
}

func infinite(s string) (float64, int) {
	t := strings.TrimLeft(s, "+-")
	if n := len(s) - len(t); n < 2 && strings.HasPrefix(t, "Infinity") {
		if s[0] == '-' {
			return math.Inf(-1), n + 8
		}
		return math.Inf(1), n + 8
	}
	return 0, 0
}

// number is Number(s).
func number(s string) float64 {
	// Most are short whole numbers.
	if n := len(s); n > 0 && n < 10 {
		i, neg := 0, false
		if s[0] == '-' && n > 1 {
			i, neg = 1, true
		}
		x := 0
		for ; i < n && isDigit(s[i]); i++ {
			x = x*10 + int(s[i]-'0')
		}
		if i == n {
			if neg {
				return -float64(x)
			}
			return float64(x)
		}
	}
	s = trim(s)
	if s == "" {
		return 0
	}
	if len(s) > 2 && s[0] == '0' {
		if base := map[byte]int{'x': 16, 'o': 8, 'b': 2}[s[1]|32]; base > 0 {
			if v, ok := new(big.Int).SetString(s[2:], base); ok && !strings.ContainsAny(s[2:], "+-_") {
				f, _ := new(big.Float).SetInt(v).Float64()
				return f
			}
			return math.NaN()
		}
	}
	if decimal(s) == len(s) {
		x, _ := strconv.ParseFloat(s, 64)
		return x
	}
	if x, n := infinite(s); n == len(s) {
		return x
	}
	return math.NaN()
}

// startNumber is parseFloat(s).
func startNumber(s string) float64 {
	s = trim(s)
	if n := decimal(s); n > 0 {
		x, _ := strconv.ParseFloat(s[:n], 64)
		return x
	}
	if x, n := infinite(s); n > 0 {
		return x
	}
	return math.NaN()
}

func finite(x float64) bool { return x-x == 0 }

// lower is toLowerCase, which also knows the letters with accents.
func lower(s string) string {
	for i := 0; i < len(s); i++ {
		if low(s[i]) != s[i] {
			b := []byte(s)
			for ; i < len(b); i++ {
				b[i] = low(b[i])
			}
			return string(b)
		}
	}
	return s
}

func low(c byte) byte {
	if c >= 'A' && c <= 'Z' || c >= 0xc0 && c <= 0xde && c != 0xd7 {
		return c + 32
	}
	return c
}

// same compares without regard to case. l is in small letters.
func same(s, l string) bool {
	if len(s) != len(l) {
		return false
	}
	for i := 0; i < len(s); i++ {
		if low(s[i]) != l[i] {
			return false
		}
	}
	return true
}

func startsWith(s, l string) bool { return len(s) >= len(l) && same(s[:len(l)], l) }

func slashes(s string) string { return strings.ReplaceAll(s, "\\", "/") }

// utf turns latin1 into what the rest of the world reads, and latin turns it back.
func utf(s string) string {
	for i := 0; i < len(s); i++ {
		if s[i] >= 0x80 {
			r := make([]rune, len(s))
			for i := range r {
				r[i] = rune(s[i])
			}
			return string(r)
		}
	}
	return s
}

func latin(s string) string {
	for i := 0; i < len(s); i++ {
		if s[i] >= 0x80 {
			b := make([]byte, 0, len(s))
			for _, r := range s {
				b = append(b, byte(r))
			}
			return string(b)
		}
	}
	return s
}
