package main

import (
	"errors"
	"math"
	"math/bits"
	"slices"
	"strconv"
	"strings"
)

const (
	contentsSolid = 0x1
	contentsFog   = 0x100 // sees water from outside
	flagRadial    = 0x2
	surfWarp      = 0x8
)

type leaf struct {
	contents uint32
	cluster  int
	min, max [3]float32
	face, nf int
	water    int
}

type leafs struct {
	d      []byte
	stride int
	n      int
}

func (b *bsp) leafs() (l leafs, err error) {
	l = leafs{b.lumps[lumpLeafs].data, 32, 0}
	if b.version == 25 {
		l.stride = 56
	}
	if len(l.d) == 0 || len(l.d)%l.stride != 0 {
		return l, errors.New("the leaf lump has an odd size")
	}
	l.d = append([]byte(nil), l.d...)
	l.n = len(l.d) / l.stride
	return
}

func (l leafs) at(i int) (f leaf) {
	d := l.d[i*l.stride:]
	f.contents = le.Uint32(d)
	if l.stride == 56 {
		f.cluster = int(int32(le.Uint32(d[4:])))
		for a := 0; a < 3; a++ {
			f.min[a] = math.Float32frombits(le.Uint32(d[12+4*a:]))
			f.max[a] = math.Float32frombits(le.Uint32(d[24+4*a:]))
		}
		f.face, f.nf, f.water = int(le.Uint32(d[36:])), int(le.Uint32(d[40:])), int(int32(le.Uint32(d[52:])))
		return
	}
	f.cluster = int(int16(le.Uint16(d[4:])))
	for a := 0; a < 3; a++ {
		f.min[a] = float32(int16(le.Uint16(d[8+2*a:])))
		f.max[a] = float32(int16(le.Uint16(d[14+2*a:])))
	}
	f.face, f.nf, f.water = int(le.Uint16(d[20:])), int(le.Uint16(d[22:])), int(int16(le.Uint16(d[28:])))
	return
}

func (l leafs) setContents(i int, c uint32) { le.PutUint32(l.d[i*l.stride:], c) }

func (l leafs) addFlags(i int, f uint32) {
	d := l.d[i*l.stride:]
	if l.stride == 56 {
		le.PutUint32(d[8:], le.Uint32(d[8:])|f<<17)
	} else {
		le.PutUint16(d[6:], le.Uint16(d[6:])|uint16(f<<9))
	}
}

// audible holds everything that something visible from the cluster can see.
func audible(threads int, pvs *matrix) *matrix {
	pas := newMatrix(pvs.n)
	parallel(threads, pvs.n, func(_, i int) {
		r, did := pas.row(i), 0
		for a, row := range pvs.row(i) {
			for ; row != 0; row &= row - 1 {
				for k, w := range pvs.row(a<<6 + bits.TrailingZeros64(row)) {
					r[k] |= w
				}
				// Often a few are enough to hear everything.
				if did++; did%32 == 0 && full(r, pvs.n) {
					return
				}
			}
		}
	})
	return pas
}

// full tells whether all n bits of a row are set.
func full(r []uint64, n int) bool {
	for k, w := range r {
		if k == n>>6 {
			return w == 1<<(n&63)-1
		}
		if w != ^uint64(0) {
			return false
		}
	}
	return true
}

// at finds the leaf a point lies in by walking down the map's tree.
func (b *bsp) at(p vec) (int, error) {
	bad := errors.New("the map's tree does not add up")
	planes, nodes, models, ns := b.lumps[lumpPlanes].data, b.lumps[lumpNodes].data, b.lumps[lumpModels].data, 32
	if b.version == 25 {
		ns = 48
	}
	if len(models) < 48 || len(nodes)%ns != 0 {
		return 0, bad
	}
	f := func(d []byte) float64 { return float64(math.Float32frombits(le.Uint32(d))) }
	i := int(int32(le.Uint32(models[36:])))
	for n := 0; i >= 0; n++ {
		if n > len(nodes)/ns || (i+1)*ns > len(nodes) {
			return 0, bad
		}
		d := nodes[i*ns:]
		k := int(le.Uint32(d)) * 20
		if k+20 > len(planes) {
			return 0, bad
		}
		pl := plane{vec{f(planes[k:]), f(planes[k+4:]), f(planes[k+8:])}, f(planes[k+12:])}
		if pl.at(&p) >= 0 {
			i = int(int32(le.Uint32(d[4:])))
		} else {
			i = int(int32(le.Uint32(d[8:])))
		}
	}
	return -1 - i, nil
}

// between tells whether the two clusters of p meet at q, a point in its plane. vbsp's rounding can move a leaf's side
// a little, so a few distances are tried.
func (b *bsp) between(l *leafs, p *portal, q vec, dist ...float64) (bool, error) {
	for _, s := range dist {
		ok := true
		for k, want := range [2]int{p.from, p.to} {
			n, err := b.at(q.add(p.pl.n.mul(s * float64(2*k-1))))
			if err != nil {
				return false, err
			}
			if n >= l.n {
				return false, errors.New("the map's tree does not add up")
			}
			ok = ok && l.at(n).cluster == want
		}
		if ok {
			return true, nil
		}
	}
	return false, nil
}

// touches is between for leaves too thin to hit, as two walls a hundredth of a unit apart make them, or lost to
// rounding: q lies in the box of a leaf of either cluster. A moved door fails this, since its passage moved along.
func (b *bsp) touches(l *leafs, in [][]int, p *portal, q vec) (bool, error) {
	if ok, err := b.between(l, p, q, 0.03, 0.1, 0.01); ok || err != nil {
		return ok, err
	}
	for _, c := range [2]int{p.from, p.to} {
		if !slices.ContainsFunc(in[c], func(i int) bool {
			f := l.at(i)
			for a, x := range [3]float64{q.x, q.y, q.z} {
				if x < float64(f.min[a])-1 || x > float64(f.max[a])+1 {
					return false
				}
			}
			return true
		}) {
			return false, nil
		}
	}
	return true, nil
}

// wider tells whether every edge lies at least d from the middle.
func (p *portal) wider(d float64) bool {
	for e := 0; e < p.w.n; e++ {
		if p.w.in[e] != (vec{}) && p.w.in[e].dot(p.mid.sub(p.w.p[e])) < d {
			return false
		}
	}
	return true
}

// matches tells whether the portal file was made with this map: the clusters agree and every portal lies between its
// two and fills the place where they meet. Slivers are let through, since vbsp's own rounding can put those a little off.
func (b *bsp) matches(g *graph) error {
	l, err := b.leafs()
	if err != nil {
		return err
	}
	other := errors.New("the portal file does not fit this map")
	in, leaves := make([]box, g.nc), make([][]int, g.nc)
	for i := range in {
		in[i] = nobox
	}
	for i := 0; i < l.n; i++ {
		f := l.at(i)
		if f.contents&contentsSolid != 0 || f.cluster < 0 {
			continue
		}
		if f.cluster >= g.nc {
			return other
		}
		leaves[f.cluster] = append(leaves[f.cluster], i)
		c := &in[f.cluster]
		for a := range c.min {
			c.min[a], c.max[a] = min(c.min[a], f.min[a]), max(c.max[a], f.max[a])
		}
	}
	for i := range in {
		if in[i] == nobox {
			return other
		}
	}
	// How far inside and outside a hole's rim to look. A moved door shows up at both faces of its wall, vbsp's own
	// rounding at a single portal at most.
	const reach = 4.0
	wrong := 0
	joins := map[[2]int]int{}
	for i := range g.p {
		joins[[2]int{g.p[i].from, g.p[i].to}]++
	}
	for i := range g.p {
		p := &g.p[i]
		c := &in[p.from]
		for a, m := range [3]float64{p.mid.x, p.mid.y, p.mid.z} {
			if m < float64(c.min[a])-2 || m > float64(c.max[a])+2 {
				return other
			}
		}
		if i&1 != 0 || !p.wider(1) {
			continue
		}
		ok, err := b.touches(&l, leaves, p, p.mid)
		if err != nil {
			return err
		}
		if !ok {
			return other
		}
		if !p.wider(2 * reach) {
			continue
		}
		off := false
		for e := 0; e < p.w.n && !off; e++ {
			c, d := p.w.p[e], p.w.p[(e+1)%p.w.n]
			in := p.mid.sub(c)
			ok, err := b.touches(&l, leaves, p, c.add(in.mul(reach/in.len())))
			if err != nil {
				return err
			}
			off = !ok
			// Two clusters joined by one hole must not touch beside it as well. At every distance, so that
			// walls a hair apart or a little slanted do not count.
			if !off && joins[[2]int{p.from, p.to}] == 1 && d.sub(c).len() > 2*reach {
				off = true
				for _, s := range []float64{0.03, 0.3, 1} {
					ok, err := b.between(&l, p, c.add(d).mul(0.5).sub(p.w.in[e].mul(reach)), s)
					if err != nil {
						return err
					}
					off = off && ok
				}
			}
		}
		if off {
			wrong++
		}
	}
	if wrong > 1 {
		return other
	}
	if lost, err := b.lost(&l, joins); err != nil {
		return err
	} else if lost {
		return other
	}
	return nil
}

// lost tells whether two clusters meet where the portal file has no hole between them at all. It would hide one from the
// other. A few lines out of every leaf are followed to where they leave its cluster. Cracks of less than two units, which
// vbsp itself leaves out, and places where the contents change do not count.
func (b *bsp) lost(l *leafs, joins map[[2]int]int) (bool, error) {
	look := func(p vec) (cluster int, contents uint32, err error) {
		n, err := b.at(p)
		if err != nil {
			return 0, 0, err
		}
		if n >= l.n {
			return 0, 0, errors.New("the map's tree does not add up")
		}
		f := l.at(n)
		if f.contents&contentsSolid != 0 {
			return -1, f.contents, nil
		}
		return f.cluster, f.contents, nil
	}
	for i := 0; i < l.n; i++ {
		f := l.at(i)
		if f.contents&contentsSolid != 0 || f.cluster < 0 {
			continue
		}
		r, o := rng(i), vec{float64(f.min[0]), float64(f.min[1]), float64(f.min[2])}
		size := vec{float64(f.max[0]), float64(f.max[1]), float64(f.max[2])}.sub(o)
		for k := 0; k < 6; k++ {
			p := o.add(vec{size.x * r.unit(), size.y * r.unit(), size.z * r.unit()})
			dir := vec{r.unit() - 0.5, r.unit() - 0.5, r.unit() - 0.5}
			if k < 3 { // most walls are straight
				dir = [3]vec{{size.x, 0, 0}, {0, size.y, 0}, {0, 0, size.z}}[k]
			}
			if dir.len() < 1e-3 {
				continue
			}
			dir = dir.mul(1 / dir.len())
			near, far := 0.0, size.len()+8
			if c, _, err := look(p); err != nil {
				return false, err
			} else if c != f.cluster {
				continue
			}
			for far-near > 0.01 {
				mid := (near + far) / 2
				if c, _, err := look(p.add(dir.mul(mid))); err != nil {
					return false, err
				} else if c == f.cluster {
					near = mid
				} else {
					far = mid
				}
			}
			q := p.add(dir.mul(far))
			c, what, err := look(q)
			if err != nil {
				return false, err
			}
			if c < 0 || c == f.cluster || what != f.contents || joins[[2]int{c, f.cluster}] > 0 {
				continue
			}
			side := dir.cross(vec{dir.y, dir.z, -dir.x})
			if side.len() < 1e-3 {
				continue
			}
			side = side.mul(1 / side.len())
			up, open := dir.cross(side), true
			for _, s := range [5]vec{{}, side, side.neg(), up, up.neg()} {
				behind := false // only from the one into the other, with nothing in between
				for t := -4.0; t <= 4 && open; t += 0.125 {
					at, w, err := look(q.add(s).add(dir.mul(t)))
					if err != nil {
						return false, err
					}
					behind = behind || at == c
					open = w == what && (at == c || at == f.cluster && !behind)
				}
				open = open && behind
			}
			if open {
				return true, nil
			}
		}
	}
	return false, nil
}

// apply stores the answer and everything Valve's vvis derives from it.
func (b *bsp) apply(threads int, pvs, pas *matrix, radius float64) error {
	l, err := b.leafs()
	if err != nil {
		return err
	}
	in := make([][]int, pvs.n)
	all := make([]leaf, l.n)
	water := false
	for i := range all {
		all[i] = l.at(i)
		if c := all[i].cluster; c >= pvs.n {
			return errors.New("the portal file does not fit this map")
		} else if c >= 0 {
			in[c] = append(in[c], i)
		}
		water = water || all[i].water != -1
		all[i].contents &^= contentsFog
		if radius > 0 {
			l.addFlags(i, flagRadial)
		}
	}
	dist := make([]byte, 2*l.n)
	for i := range dist {
		dist[i] = 0xff
	}
	if water {
		for i := range all {
			f := &all[i]
			if f.water == -1 || f.contents&contentsSolid != 0 || f.cluster < 0 {
				continue
			}
			each(pvs.row(f.cluster), func(c int) {
				if c != f.cluster {
					for _, k := range in[c] {
						if all[k].water == -1 && all[k].contents&contentsSolid == 0 {
							all[k].contents |= contentsFog
						}
					}
				}
			})
		}
		warps, err := b.warps(all)
		if err != nil {
			return err
		}
		parallel(threads, l.n, func(_, i int) {
			f := &all[i]
			if f.cluster < 0 || f.contents&contentsFog == 0 && f.water == -1 {
				return
			}
			best := float32(65535)
			each(pvs.row(f.cluster), func(c int) {
				if c != f.cluster {
					for _, k := range in[c] {
						for _, w := range warps[k] {
							best = min(best, gap(f, &w))
						}
					}
				}
			})
			le.PutUint16(dist[2*i:], uint16(best))
		})
	}
	for i := range all {
		l.setContents(i, all[i].contents)
	}
	b.lumps[lumpLeafs].data = l.d
	b.lumps[lumpWaterDist].data = dist
	b.lumps[lumpVis].data = packVis(pvs.n, pvs, pas)
	b.fillAmbient(l.n)
	return nil
}

// fillAmbient gives every leaf one black sample when vbsp left the light samples empty, as Valve's file writer does.
func (b *bsp) fillAmbient(n int) {
	for _, p := range [][2]int{{lumpAmbIdx, lumpAmb}, {lumpAmbIdxHDR, lumpAmbHDR}} {
		idx, amb := &b.lumps[p[0]], &b.lumps[p[1]]
		if len(idx.data) != 0 || len(amb.data) != 0 {
			continue
		}
		amb.data, amb.version, idx.version = make([]byte, 28*n), 1, 0
		if b.version == 25 {
			idx.version = 1
		}
		for i := 0; i < n; i++ {
			if b.version == 25 {
				idx.data = le.AppendUint32(le.AppendUint32(idx.data, 1), uint32(i))
			} else {
				idx.data = le.AppendUint16(le.AppendUint16(idx.data, 1), uint16(i))
			}
		}
	}
}

type box struct{ min, max [3]float32 }

var inf = float32(math.Inf(1))
var nobox = box{[3]float32{inf, inf, inf}, [3]float32{-inf, -inf, -inf}}

func gap(f *leaf, w *box) float32 {
	var s float32
	for a := 0; a < 3; a++ {
		d := max(f.min[a]-w.max[a], w.min[a]-f.max[a], 0)
		s += d * d
	}
	return float32(math.Sqrt(float64(s)))
}

// warps finds the box of every water surface that borders each leaf.
func (b *bsp) warps(all []leaf) (map[int][]box, error) {
	bad := errors.New("the map's faces do not add up")
	faces, tex, lf := b.lumps[lumpFaces].data, b.lumps[lumpTexinfo].data, b.lumps[lumpLeafFaces].data
	edges, surf, verts := b.lumps[lumpEdges].data, b.lumps[lumpSurfedges].data, b.lumps[lumpVerts].data
	fs, ls, es := 56, 2, 4
	if b.version == 25 {
		fs, ls, es = 72, 4, 8
	}
	if len(faces)%fs != 0 || len(tex)%72 != 0 || len(verts)%12 != 0 {
		return nil, bad
	}
	out := map[int][]box{}
	for i := range all {
		f := &all[i]
		for k := f.face; k < f.face+f.nf; k++ {
			if (k+1)*ls > len(lf) {
				return nil, bad
			}
			id := 0
			if ls == 4 {
				id = int(le.Uint32(lf[4*k:]))
			} else {
				id = int(le.Uint16(lf[2*k:]))
			}
			if id < 0 || (id+1)*fs > len(faces) {
				return nil, bad
			}
			d := faces[id*fs:]
			var first, num, ti int
			if fs == 72 {
				first, num, ti = int(int32(le.Uint32(d[8:]))), int(int32(le.Uint32(d[12:]))), int(int32(le.Uint32(d[16:])))
			} else {
				first, num, ti = int(int32(le.Uint32(d[4:]))), int(int16(le.Uint16(d[8:]))), int(int16(le.Uint16(d[10:])))
			}
			if ti < 0 || (ti+1)*72 > len(tex) || first < 0 || num < 0 || (first+num)*4 > len(surf) {
				return nil, bad
			}
			if le.Uint32(tex[ti*72+64:])&surfWarp == 0 {
				continue
			}
			w := nobox
			for e := first; e < first+num; e++ {
				s := int(int32(le.Uint32(surf[4*e:])))
				side := 0
				if s < 0 {
					s, side = -s, 1
				}
				if (s+1)*es > len(edges) {
					return nil, bad
				}
				v := 0
				if es == 8 {
					v = int(le.Uint32(edges[s*8+4*side:]))
				} else {
					v = int(le.Uint16(edges[s*4+2*side:]))
				}
				if v < 0 || (v+1)*12 > len(verts) {
					return nil, bad
				}
				for a := 0; a < 3; a++ {
					x := math.Float32frombits(le.Uint32(verts[v*12+4*a:]))
					w.min[a], w.max[a] = min(w.min[a], x), max(w.max[a], x)
				}
			}
			out[i] = append(out[i], w)
		}
	}
	return out, nil
}

// fogRadius reads how far the map can be seen through its fog. 0 means there is no limit. Valve's vvis goes by the first
// fog controller alone; a map can switch to any other, so here the farthest one counts and each must have a limit that
// no output changes.
func (b *bsp) fogRadius() (r float64) {
	text := string(b.lumps[lumpEntities].data)
	if strings.Contains(strings.ToLower(text), "setfarz") {
		return 0
	}
	for _, e := range entities(text) {
		if !strings.EqualFold(value(e, "classname"), "env_fog_controller") {
			continue
		}
		f, _ := strconv.ParseFloat(strings.TrimSpace(value(e, "farz")), 64)
		if !(f > 0) {
			return 0
		}
		r = max(r, f)
	}
	return
}

// entities cuts the text at every closing brace that is not inside quotes.
func entities(s string) (out []string) {
	quoted, from := false, 0
	for i := 0; i < len(s); i++ {
		if s[i] == '"' {
			quoted = !quoted
		} else if s[i] == '}' && !quoted {
			out = append(out, s[from:i])
			from = i + 1
		}
	}
	return
}

func value(ent, key string) string {
	p := strings.Split(ent, "\"")
	for i := 1; i+2 < len(p); i += 4 {
		if strings.EqualFold(p[i], key) {
			return p[i+2]
		}
	}
	return ""
}
