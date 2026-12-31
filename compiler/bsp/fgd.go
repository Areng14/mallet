package main

import (
	"slices"
	"strings"
)

// An entity list, read only for what placing instances needs: the keys of each class and what kind they are.

type fgdKey struct{ name, kind string }

type fgdClass struct {
	bases []string
	keys  []fgdKey
	done  bool
}

type fgd struct{ ordered[string, *fgdClass] }

func (f *fgd) class(n string) *fgdClass {
	if i, ok := f.at[n]; ok {
		return f.list[i].v
	}
	return nil
}

type token struct {
	t string
	q bool
}

const fgdMarks = "()[]:=,+@"

func fgdTokens(s string) (out []token) {
	out = make([]token, 0, len(s)/6)
	for i, n := 0, len(s); i < n; {
		c := s[i]
		switch {
		case c <= ' ':
			i++
		case c == '/' && i+1 < n && s[i+1] == '/':
			for i < n && s[i] != '\n' {
				i++
			}
		case c == '"':
			e := i + 1
			for e < n && s[e] != '"' && s[e] != '\\' {
				e++
			}
			v := s[i+1 : e]
			if e < n && s[e] == '\\' {
				b := []byte(v)
				for e < n && s[e] != '"' {
					if s[e] == '\\' && e+1 < n {
						if e++; s[e] == 'n' {
							b = append(b, '\n')
							e++
							continue
						}
					}
					b = append(b, s[e])
					e++
				}
				v = string(b)
			}
			out = append(out, token{v, true})
			i = e + 1
		case strings.IndexByte(fgdMarks, c) >= 0:
			out = append(out, token{s[i : i+1], false})
			i++
		default:
			e := i
			for e < n && s[e] > ' ' && s[e] != '"' && strings.IndexByte(fgdMarks, s[e]) < 0 {
				e++
			}
			out = append(out, token{s[i:e], false})
			i = e
		}
	}
	return out
}

type fgdReader struct {
	t []token
	p int
}

func (r *fgdReader) is(m string, o int) bool {
	return r.p+o < len(r.t) && !r.t[r.p+o].q && r.t[r.p+o].t == m
}
func (r *fgdReader) quoted() bool { return r.p < len(r.t) && r.t[r.p].q }
func (r *fgdReader) more() bool   { return r.p < len(r.t) }
func (r *fgdReader) take() string {
	r.p++
	if r.p <= len(r.t) {
		return r.t[r.p-1].t
	}
	return ""
}

func (r *fgdReader) skipBlock() {
	for d := 0; ; {
		if r.is("[", 0) {
			d++
		}
		if r.is("]", 0) {
			d--
		}
		if r.p++; d <= 0 || !r.more() {
			return
		}
	}
}

func (r *fgdReader) args() (a []string) {
	if !r.is("(", 0) {
		return nil
	}
	r.p++
	for d := 1; r.more(); {
		if r.is("(", 0) {
			d++
		}
		if r.is(")", 0) {
			if d--; d == 0 {
				r.p++
				break
			}
		}
		a = append(a, r.take())
	}
	return a
}

func (r *fgdReader) text() {
	for r.quoted() {
		if r.p++; !r.is("+", 0) || r.p+1 >= len(r.t) || !r.t[r.p+1].q {
			break
		}
		r.p++
	}
}

func (r *fgdReader) choices() {
	if !r.is("[", 0) {
		return
	}
	r.p++
	for r.more() && !r.is("]", 0) {
		if r.p++; !r.is(":", 0) {
			continue
		}
		if r.p++; r.quoted() {
			r.text()
		} else {
			r.p++
		}
		if r.is(":", 0) {
			if r.p++; r.more() && !r.is("]", 0) {
				r.p++
			}
			if r.is(":", 0) {
				r.p++
				r.text()
			}
		}
	}
	r.p++
}

func (r *fgdReader) body(c *fgdClass) {
	if !r.is("[", 0) {
		return
	}
	r.p++
	for r.more() && !r.is("]", 0) {
		at, first := r.p, lower(r.t[r.p].t)
		if (first == "input" || first == "output") && r.p+1 < len(r.t) && !r.t[r.p+1].q && !r.is("(", 1) {
			if r.p += 2; r.is("[", 0) {
				r.skipBlock()
			}
			if r.args(); r.is(":", 0) {
				r.p++
				r.text()
			}
		} else if !r.t[r.p].q && (r.is("(", 1) || r.is("[", 1)) {
			k := fgdKey{name: lower(r.take())}
			if r.is("[", 0) {
				r.skipBlock()
			}
			k.kind = lower(strings.Join(r.args(), " "))
			for r.more() && !r.t[r.p].q && (same(r.t[r.p].t, "readonly") || same(r.t[r.p].t, "report")) {
				r.p++
			}
			for r.is(":", 0) {
				if r.p++; r.is(":", 0) || r.is("=", 0) || r.is("]", 0) {
					continue
				}
				if r.quoted() {
					r.text()
				} else if r.more() && !r.is("(", 1) {
					r.p++
				}
			}
			if r.is("=", 0) {
				r.p++
				r.choices()
			}
			c.keys = append(c.keys, k)
		}
		if r.p == at {
			r.p++
		}
	}
	r.p++
}

// parseFGD reads an entity list. include gives the text of another file, or nothing. Bad parts are skipped.
func parseFGD(s string, include func(string) string) *fgd {
	f, seen := &fgd{}, map[string]bool{}
	var run func(string)
	run = func(s string) {
		r := &fgdReader{t: fgdTokens(s)}
		for r.more() {
			if !r.is("@", 0) {
				r.p++
				continue
			}
			r.p++
			switch word := lower(r.take()); {
			case word == "include":
				if n := r.take(); !seen[lower(n)] {
					seen[lower(n)] = true
					if s := include(n); s != "" {
						run(s)
					}
				}
			case word == "materialexclusion":
				if r.is("[", 0) {
					for r.p++; r.more() && !r.is("]", 0); r.p++ {
					}
					r.p++
				}
			case word == "autovisgroup" && r.is("=", 0):
				r.p++
				if r.text(); !r.is("[", 0) {
					continue
				}
				for r.p++; r.more() && !r.is("]", 0); {
					if r.p++; !r.is("[", 0) {
						continue
					}
					for r.p++; r.more() && !r.is("]", 0); r.p++ {
					}
					r.p++
				}
				r.p++
			case !strings.HasSuffix(word, "class"):
				for r.more() && !r.is("@", 0) {
					if r.is("[", 0) {
						r.skipBlock()
					} else {
						r.p++
					}
				}
			default:
				c := &fgdClass{}
				for r.more() && !r.is("=", 0) {
					h := lower(r.take())
					if !r.is("(", 0) {
						continue
					}
					a := r.args()
					if h != "base" {
						continue
					}
					for _, x := range a {
						if x != "," {
							c.bases = append(c.bases, lower(x))
						}
					}
				}
				r.p++
				k := lower(r.take())
				if r.is(":", 0) {
					r.p++
					r.text()
				}
				for r.more() && !r.is("[", 0) && !r.is("@", 0) {
					r.p++
				}
				r.body(c)
				// A later definition of a class adds to the earlier one.
				if old := f.class(k); old != nil && slices.Contains(c.bases, k) {
					var b []string
					for _, x := range c.bases {
						if x == k {
							b = append(b, old.bases...)
						} else {
							b = append(b, x)
						}
					}
					c.bases = b
				}
				if k != "" {
					*f.of(k) = c
				}
			}
		}
	}
	run(s)
	for i := range f.list {
		f.flat(f.list[i].k, map[string]bool{})
	}
	return f
}

// flat gives a class the keys of those it is based on.
func (f *fgd) flat(k string, trail map[string]bool) *fgdClass {
	c := f.class(k)
	if c == nil || c.done || trail[k] {
		return c
	}
	trail[k] = true
	var keys ordered[string, string]
	for _, b := range c.bases {
		if x := f.flat(b, trail); x != nil {
			for _, q := range x.keys {
				*keys.of(q.name) = q.kind
			}
		}
	}
	for _, q := range c.keys {
		*keys.of(q.name) = q.kind
	}
	c.keys = nil
	for _, q := range keys.list {
		c.keys = append(c.keys, fgdKey{q.k, q.v})
	}
	c.done = true
	return c
}
