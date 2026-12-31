package main

import "strings"

// kv is one entry of Valve's KeyValues text: a value or a block. Order and repeated keys are kept.
type kv struct {
	key, value string
	block      bool
	kids       []kv
}

type scanner struct {
	s      string
	i      int
	quoted bool
	cut    bool // the text ended inside a block
}

func (t *scanner) next() (string, bool) {
	s, i := t.s, t.i
	for {
		for i < len(s) && s[i] <= 32 {
			i++
		}
		if i >= len(s) {
			t.i = i
			return "", false
		}
		if s[i] != '/' || i+1 >= len(s) || s[i+1] != '/' {
			break
		}
		for i < len(s) && s[i] != '\n' {
			i++
		}
	}
	t.quoted = false
	switch c := s[i]; c {
	case '"':
		t.quoted = true
		i++
		e := i
		for e < len(s) && s[e] != '"' {
			e++
		}
		t.i = e + 1
		return s[i:e], true
	case '{', '}':
		t.i = i + 1
		return s[i : i+1], true
	}
	e := i
	for e < len(s) && s[e] > 32 && s[e] != '"' && s[e] != '{' && s[e] != '}' {
		e++
	}
	t.i = e
	return s[i:e], true
}

// parseKV reads a file that stops early as far as it goes, and says so.
func parseKV(s string) (root []kv, cut bool) {
	t := scanner{s: s}
	root = t.list(nil, true)
	return root, t.cut
}

// list reads up to the end of a block.
func (t *scanner) list(out []kv, top bool) []kv {
	key, have := "", false
	for {
		w, ok := t.next()
		if !ok {
			t.cut = t.cut || !top
			return out
		}
		if !t.quoted {
			switch {
			case w == "{":
				out = append(out, kv{key: key, block: true, kids: t.list(nil, false)})
				key, have = "", false
				continue
			case w == "}":
				if !top {
					return out
				}
				key, have = "", false
				continue
			case w[0] == '[' && !have:
				continue // a condition such as [$X360]
			}
		}
		if have {
			out = append(out, kv{key: key, value: w})
			key, have = "", false
		} else {
			key, have = w, true
		}
	}
}

func writeKV(b *strings.Builder, nodes []kv, depth int) {
	tab := strings.Repeat("\t", depth)
	for i := range nodes {
		k := &nodes[i]
		if k.block {
			b.WriteString(tab + k.key + "\n" + tab + "{\n")
			writeKV(b, k.kids, depth+1)
			b.WriteString(tab + "}\n")
		} else {
			b.WriteString(tab + `"` + k.key + `" "` + strings.ReplaceAll(k.value, `"`, "`") + "\"\n")
		}
	}
}

// find gives the first entry with this name, whatever it is.
func find(l []kv, key string) *kv {
	for i := range l {
		if l[i].key == key {
			return &l[i]
		}
	}
	return nil
}

// valueOf gives the first value with this name in small letters.
func valueOf(l []kv, key string) (string, bool) {
	for i := range l {
		if !l[i].block && same(l[i].key, key) {
			return l[i].value, true
		}
	}
	return "", false
}
