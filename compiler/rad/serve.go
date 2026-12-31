//go:build windows

package main

import (
	"bufio"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"os"
	"slices"
	"sync"
	"sync/atomic"
	"time"
	"unsafe"
)

// mray -serve does the lighting passes of one map for Mallet. Requests come in on stdin and answers go out on stdout, each as two 32-bit lengths, a line of JSON and raw numbers.
// Buffers have numbers the caller picks. What a pass adds up stays on the card until somebody reads it, so bounces never travel.

const (
	jsonMost = 64 << 20
	dataMost = 1 << 31
	stretch  = 1 << 18 // Luxels one dispatch spreads.
)

type request struct {
	Op     string    `json:"op"` // buffer, free, clear, copy, scene, run, once, read, fold or stop
	Seq    int       `json:"seq"`
	ID     int       `json:"id"`
	IDs    []int     `json:"ids"`
	To     int       `json:"to"`
	Floats int       `json:"floats"`
	Of     int       `json:"of"` // Of each so many numbers, a read gives back the first `keep`.
	Keep   int       `json:"keep"`
	Later  bool      `json:"later"` // Waits for everything that came before or comes meanwhile and is not marked so.
	Prog   string    `json:"prog"`
	Sets   [][]int64 `json:"sets"`
	Bufs   []int     `json:"bufs"`
	// Where the triangles of each kind lie: what stops light, then lit faces in two rows, every world face, see-through ones. A start and a count each.
	Parts [][2]int `json:"parts"`
	data  []byte
}
type reply struct {
	Seq   int      `json:"seq"`
	Error string   `json:"error,omitempty"`
	Code  int      `json:"code,omitempty"`
	Part  *float64 `json:"part,omitempty"` // Progress. The real answer still comes.
	Name  string   `json:"name,omitempty"`
	Busy  float64  `json:"busy"`
	Slow  float64  `json:"slow"` // The longest piece of work so far, in milliseconds.
	Peak  uint64   `json:"peak"`
}

// array is one of the caller's buffers.
type array struct {
	data  []byte    // What the caller sent, if anything. Never changed.
	size  int       // Bytes.
	card  *buffer   // The copy on the card, once it is needed.
	extra []float32 // What this program adds up itself.
}

type server struct {
	g      *gpu
	t      *tracer
	out    *bufio.Writer
	arrays map[int]*array
	raw    [2]int          // The buffers the scene came from.
	seen   *array          // The records the world's tree was sorted by.
	good   map[[5]int]bool // Tables of spreading that have been checked.
	small  map[string]*com
	stop   atomic.Bool
	busy   float64
	seq    int
	told   time.Time
}

// inbox holds requests that wait. Reading goes on while the card works, so that a stop is seen at once.
type inbox struct {
	sync.Mutex
	list  []*request
	ready chan struct{}
	err   error
}

func (q *inbox) next() (*request, error) {
	for {
		q.Lock()
		if len(q.list) > 0 {
			i := max(0, slices.IndexFunc(q.list, func(r *request) bool { return !r.Later }))
			r := q.list[i]
			q.list = slices.Delete(q.list, i, i+1)
			q.Unlock()
			return r, nil
		}
		err := q.err
		q.Unlock()
		if err != nil {
			return nil, err
		}
		<-q.ready
	}
}

func (q *inbox) fill(in io.Reader, stop *atomic.Bool) {
	r := bufio.NewReaderSize(in, 1<<16)
	for {
		m, err := readRequest(r)
		q.Lock()
		if err != nil {
			q.err = err
			stop.Store(true)
		} else if m.Op == "stop" {
			stop.Store(true)
		} else {
			q.list = append(q.list, m)
		}
		q.Unlock()
		select {
		case q.ready <- struct{}{}:
		default:
		}
		if err != nil {
			return
		}
	}
}

func readRequest(r io.Reader) (*request, error) {
	var h [2]uint32
	if err := binary.Read(r, binary.LittleEndian, &h); err != nil {
		return nil, err
	}
	if h[0] > jsonMost || h[1] > dataMost {
		return nil, errors.New("a request is too long")
	}
	j := make([]byte, h[0])
	if _, err := io.ReadFull(r, j); err != nil {
		return nil, err
	}
	m := &request{}
	if err := json.Unmarshal(j, m); err != nil {
		return nil, fmt.Errorf("a request cannot be read: %w", err)
	}
	if h[1] > 0 {
		// Eight bytes at a time, so that the numbers in it lie where a processor wants them.
		w := make([]uint64, (int(h[1])+7)/8)
		m.data = bytesOf(w)[:h[1]]
		if _, err := io.ReadFull(r, m.data); err != nil {
			return nil, err
		}
	}
	return m, nil
}

func (s *server) say(a reply, data []byte) error {
	a.Seq, a.Busy = s.seq, s.busy
	if s.g != nil {
		a.Busy, a.Slow, a.Peak = s.g.busy, s.g.slowest, s.g.peak
	}
	if math.IsNaN(a.Busy) {
		a.Busy = 0
	}
	j, err := json.Marshal(a)
	if err != nil {
		return err
	}
	var h [8]byte
	binary.LittleEndian.PutUint32(h[:], uint32(len(j)))
	binary.LittleEndian.PutUint32(h[4:], uint32(len(data)))
	s.out.Write(h[:])
	s.out.Write(j)
	s.out.Write(data)
	return s.out.Flush()
}

// serve answers until the caller goes away. It gives back the code to end with.
func serve(o options, target float64, in io.Reader, out io.Writer) int {
	s := &server{out: bufio.NewWriterSize(out, 1<<16), arrays: map[int]*array{}, good: map[[5]int]bool{}, small: map[string]*com{}}
	q := &inbox{ready: make(chan struct{}, 1)}
	go q.fill(in, &s.stop)
	g, err := openGPU(o)
	if err != nil {
		s.say(reply{Error: err.Error(), Code: codeOf(err)}, nil)
		return codeOf(err)
	}
	s.g = g
	// What almost every map needs, in the order it is needed.
	g.prepare("buried_c0", "lamps_v0_b0_c0", "sun_v0_c0", "sky_v0_c0", "gather_p0_v0_c0", "spread", "tally", "leap", "prop_lamps_v0_b0_s0_c0", "prop_bounce_p0_v0_s0_c0", "ambient_p0_v0_c0", "prop_sky_s0_c0", "prop_sun_s0_c0")
	if s.say(reply{Name: g.card.Name}, nil) != nil {
		return exitStopped
	}
	for {
		m, err := q.next()
		if err != nil {
			// The caller has gone, or has nothing more to ask.
			s.close()
			if errors.Is(err, io.EOF) {
				return 0
			}
			return exitBad
		}
		waits := m.Op == "run" || m.Op == "once" || m.Op == "read" || m.Op == "fold" || m.Op == "scene"
		var data []byte
		if s.stop.Load() {
			err = errStopped
		} else {
			s.seq = m.Seq
			data, err = s.do(m, target)
		}
		if err != nil {
			s.seq = m.Seq
			s.say(reply{Error: err.Error(), Code: codeOf(err)}, nil)
			if errors.Is(err, errLost) {
				// Nothing more goes to a card that has stopped, not even a goodbye. Windows cleans up.
				return exitLost
			}
			s.close()
			return codeOf(err)
		}
		if waits {
			if s.say(reply{}, data) != nil {
				s.close()
				return exitStopped
			}
		}
	}
}

func (s *server) close() {
	if s.g == nil {
		return
	}
	for id := range s.arrays {
		s.free(id)
	}
	for _, p := range s.small {
		p.release()
	}
	if s.t != nil {
		clear(s.t.held)
		s.t.close()
	}
	s.g.close()
	s.g = nil
}

func key(id int) string { return fmt.Sprint("#", id) }

func (s *server) free(id int) {
	a := s.arrays[id]
	if a == nil {
		return
	}
	if s.t != nil {
		if s.t.batch != nil && len(a.data) > 0 && unsafe.Pointer(&s.t.batch.points[0]) == unsafe.Pointer(&a.data[0]) {
			s.t.forget()
		}
		delete(s.t.held, key(id))
	}
	if s.seen == a {
		s.seen = nil
	}
	s.g.free(a.card)
	delete(s.arrays, id)
	for k := range s.good {
		if slices.Contains(k[:3], id) {
			delete(s.good, k)
		}
	}
}

func (s *server) get(id int) (*array, error) {
	if a := s.arrays[id]; a != nil {
		return a, nil
	}
	return nil, badScene("there is no buffer %d", id)
}

// onCard makes sure a buffer is there. New memory of the card starts out as zeros.
func (s *server) onCard(id int) (*array, error) {
	a, err := s.get(id)
	if err != nil || a.card != nil {
		return a, err
	}
	if a.card, err = s.g.buffer("a buffer", uint64(max(256, a.size)), heapDefault, flagUAV); err != nil {
		return nil, err
	}
	if len(a.data) > 0 {
		err = s.g.write("a buffer", a.card, 0, a.data)
	}
	if s.t != nil {
		s.t.held[key(id)] = a.card
	}
	return a, err
}

// numbers gives a view of what the caller sent. Data that only the card has cannot be checked here, so nobody may use it to look things up.
func numbers[T any](s *server, id int) ([]T, error) {
	a, err := s.get(id)
	if err != nil {
		return nil, err
	}
	if len(a.data) == 0 {
		return nil, badScene("buffer %d has nothing in it to look things up by", id)
	}
	return viewOf[T](a.data), nil
}

func (s *server) do(m *request, target float64) ([]byte, error) {
	switch m.Op {
	case "buffer":
		if s.arrays[m.ID] != nil || m.Floats < 0 || m.Floats > dataMost/4 || len(m.data)%4 != 0 {
			return nil, badScene("buffer %d cannot be made", m.ID)
		}
		a := &array{data: m.data, size: len(m.data)}
		if a.data == nil {
			a.size = m.Floats * 4
		}
		s.arrays[m.ID] = a
	case "free":
		for _, id := range m.IDs {
			s.free(id)
		}
	case "clear":
		a, err := s.get(m.ID)
		if err != nil {
			return nil, err
		}
		if a.data != nil {
			return nil, badScene("buffer %d came with data and cannot be cleared", m.ID)
		}
		clear(a.extra)
		if a.card != nil {
			return nil, s.g.write("zeros", a.card, 0, make([]byte, a.size))
		}
	case "copy":
		if m.ID == m.To || m.Floats < 0 {
			return nil, badScene("a buffer cannot be copied onto itself")
		}
		from, err := s.onCard(m.ID)
		if err != nil {
			return nil, err
		}
		to, err := s.onCard(m.To)
		if err != nil {
			return nil, err
		}
		if n := m.Floats * 4; n > from.size || n > to.size {
			return nil, badScene("a copy runs past the end")
		} else if n > 0 {
			_, err = s.g.run("a copy", func(l *com) {
				l.call(15, uintptr(unsafe.Pointer(to.card.res)), 0, uintptr(unsafe.Pointer(from.card.res)), 0, uintptr(n))
			})
		}
		return nil, err
	case "scene":
		return nil, s.scene(m, target)
	case "run":
		return nil, s.run(m)
	case "once":
		return nil, s.once(m)
	case "read":
		out, err := s.fetch(m.ID, max(0, m.Floats))
		if err != nil {
			return nil, err
		}
		if n := 0; m.Keep > 0 && m.Keep < m.Of {
			for i := 0; i+m.Of <= len(out); i += m.Of {
				n += copy(out[n:], out[i:i+m.Keep])
			}
			out = out[:n]
		}
		return bytesOf(out), nil
	case "fold":
		return s.fold(m)
	default:
		return nil, badScene("nobody knows what %q is", m.Op)
	}
	return nil, nil
}

// fetch reads the start of a buffer. Less than none means all of it.
func (s *server) fetch(id, floats int) ([]float32, error) {
	a, err := s.get(id)
	if err != nil {
		return nil, err
	}
	if floats < 0 {
		floats = a.size / 4
	}
	if floats*4 > a.size {
		return nil, badScene("reading past the end of a buffer")
	}
	out := make([]float32, floats)
	if a.card != nil {
		err = s.g.read("a buffer", a.card, bytesOf(out))
	} else {
		copy(bytesOf(out), a.data)
	}
	for i, v := range a.extra[:min(len(a.extra), len(out))] {
		out[i] += v
	}
	return out, err
}

const (
	foldRow  = 7
	foldNone = 0xffffffff // No points here.
	foldWide = 12
)

// fold averages results over places and leaves out hidden ones, as `foldRows` in src/light/gpu.ts does. Most of what refining measures is only wanted as an average, and the results themselves take long to hand over.
func (s *server) fold(m *request) ([]byte, error) {
	rows := viewOf[[foldRow]uint32](m.data)
	if len(rows)*foldRow*4 != len(m.data) {
		return nil, badScene("the rows to average are cut off")
	}
	got, err := s.fetch(m.ID, -1)
	if err != nil {
		return nil, err
	}
	var hid []float32
	if m.To != 0 {
		if hid, err = s.fetch(m.To, -1); err != nil {
			return nil, err
		}
	}
	at := make([]int, len(rows)+1)
	for i := range rows {
		w := uint64(rows[i][0])
		if w == 0 || w > foldWide {
			return nil, badScene("a row to average is too wide")
		}
		for h := 1; h < foldRow; h += 3 {
			first, n, from := uint64(rows[i][h]), uint64(rows[i][h+1]), uint64(rows[i][h+2])
			if first != foldNone && (from+n*w > uint64(len(got)) || hid != nil && first+n > uint64(len(hid))) {
				return nil, badScene("a row to average runs past the end")
			}
		}
		at[i+1] = at[i] + int(w) + 1
	}
	out := make([]float32, at[len(rows)])
	const some = 512
	each((len(rows)+some-1)/some, func(part int) {
		for i := part * some; i < min(len(rows), (part+1)*some); i++ {
			r, o := &rows[i], out[at[i]:at[i+1]]
			w, spot, ok := int(r[0]), -1, true
			var sum [foldWide]float64
			for h := 1; h < foldRow; h += 3 {
				if r[h] == foldNone {
					continue
				}
				var one [foldWide]float64
				first, n, from, c := int(r[h]), int(r[h+1]), int(r[h+2]), 0
				for q := range n {
					if hid != nil && hid[first+q] != 0 {
						continue
					}
					c++
					if spot < 0 {
						spot = first + q
					}
					for z, v := range got[from+q*w:][:w] {
						one[z] += float64(v)
					}
				}
				if c == 0 {
					ok = false
					continue
				}
				for z := range w {
					sum[z] += one[z] / float64(c)
				}
			}
			if !ok {
				spot = -1
			}
			o[0] = float32(spot)
			for z := range w {
				o[z+1] = float32(sum[z])
			}
		}
	})
	return bytesOf(out), nil
}

func (s *server) scene(m *request, target float64) error {
	if s.t != nil {
		return badScene("there is a scene already")
	}
	if len(m.Bufs) != 2 || len(m.Parts) != 5 {
		return badScene("the scene is not complete")
	}
	tris, err := numbers[tri](s, m.Bufs[1])
	if err != nil {
		return err
	}
	extra, err := numbers[[4]uint32](s, m.Bufs[0])
	if err != nil {
		return err
	}
	all := 0
	for _, p := range m.Parts {
		if p[0] < 0 || p[1] < 0 || p[0] > len(tris) || p[1] > len(tris)-p[0] {
			return badScene("some triangles are missing")
		}
		all += p[1]
	}
	raw := make([]tri, 0, all)
	for _, p := range m.Parts {
		raw = append(raw, tris[p[0]:p[0]+p[1]]...)
	}
	x := &scene{extra: extra, later: true}
	x.Occluders, x.Emitters, x.World, x.Veils = m.Parts[0][1], m.Parts[1][1]+m.Parts[2][1], m.Parts[3][1], m.Parts[4][1]
	if err := x.order(raw, nil); err != nil {
		return err
	}
	a, err := s.onCard(m.Bufs[0])
	if err != nil {
		return err
	}
	t := &tracer{g: s.g, s: x, target: target, pipes: map[string]*com{}, paces: map[string]*pace{}, held: map[string]*buffer{}, stop: s.stop.Load}
	if t.a, err = s.g.build(x); err != nil {
		s.g.freeAccel(t.a)
		return err
	}
	s.t = t
	if err := t.hold("tris", bytesOf(x.tris)); err != nil {
		return err
	}
	for id, a := range s.arrays {
		if a.card != nil {
			t.held[key(id)] = a.card
		}
	}
	t.held["extra"], s.raw = a.card, [2]int{m.Bufs[0], m.Bufs[1]}
	return nil
}

// rowsOf turns blocks of up to 32 points back into rows, and rounds of lights into one list for each row.
func rowsOf(blocks []uint32, width func(r *run) uint32, lights bool) ([]run, error) {
	b := viewOf[run](bytesOf(blocks))
	if len(blocks)%8 != 0 || len(b) == 0 {
		return nil, badScene("the blocks are cut off")
	}
	type place struct{ point, out uint32 }
	at, one := map[place]int{}, make([]run, 0, len(b))
	for _, r := range b {
		r.Pad = 0
		if lights {
			if i, ok := at[place{r.Point, r.Out}]; ok {
				if q := &one[i]; q.Light+q.Lights == r.Light && q.Count == r.Count && q.Face == r.Face && q.Sets == r.Sets {
					q.Lights += r.Lights
					continue
				}
			}
			at[place{r.Point, r.Out}] = len(one)
		}
		one = append(one, r)
	}
	out := one[:0]
	for _, r := range one {
		if n := len(out); n > 0 {
			q := &out[n-1]
			if q.Point+q.Count == r.Point && q.Face == r.Face && q.Light == r.Light && q.Lights == r.Lights && q.Sets == r.Sets && uint64(q.Out)+uint64(q.Count)*uint64(width(q)) == uint64(r.Out) && uint64(q.Count)+uint64(r.Count) < 1<<31 {
				q.Count += r.Count
				continue
			}
		}
		out = append(out, r)
	}
	return out, nil
}

// The numbers of a set, in the order of the WebGPU shaders' `Job` after its first.
const (
	setDirs = iota
	setFirst
	_
	_
	setSeed
	setStrata
	setSun
	_
	_
	_
	setStride
	setLattice
)

func (s *server) run(m *request) (err error) {
	if s.t == nil {
		return badScene("there is no scene yet")
	}
	if len(m.Sets) == 0 {
		return nil
	}
	want := map[string]int{"buried": 6, "direct": 9, "gather": 8, "prop": 9, "bounce": 9, "air": 10, "shade": 6, "shadeprop": 6}[m.Prog[:max(0, len(m.Prog)-2)]]
	if want == 0 || len(m.Bufs) < want {
		return badScene("nobody knows the program %q", m.Prog)
	}
	for _, x := range m.Sets {
		if len(x) < 9 {
			return badScene("a set of numbers is cut off")
		}
		for _, v := range x {
			if v < 0 || v > math.MaxUint32 {
				return badScene("a set holds a wrong number")
			}
		}
	}
	// The last two letters say what the program looks at: see-through surfaces, then props or thrown pictures.
	name, veils, more := m.Prog[:len(m.Prog)-2], m.Prog[len(m.Prog)-2] == '1', m.Prog[len(m.Prog)-1] == '1'
	x, last := m.Sets[0], m.Sets[len(m.Sets)-1]
	if x[setDirs] > 1<<20 || x[setFirst] > 1<<24 || x[setSun] > 1<<31 || x[setSeed] > math.MaxUint32 {
		return badScene("a set holds a number that is too large")
	}
	p := &passData{}
	p.Strata, p.Veils = x[setStrata] != 0, veils
	if p.points, err = numbers[point](s, m.Bufs[3]); err != nil {
		return err
	}
	facing := name == "buried" || name == "direct" || name == "gather" || name == "shade"
	if facing {
		if p.faces, err = numbers[face](s, m.Bufs[4]); err != nil {
			return err
		}
		if _, err = s.onCard(m.Bufs[4]); err != nil {
			return err
		}
		p.Faces = key(m.Bufs[4])
	}
	if s.t.held["extra"] == nil || m.Bufs[0] != s.raw[0] {
		if err := s.newExtra(m.Bufs[0]); err != nil {
			return err
		}
	}
	list, dirs := 0, 0
	switch name {
	case "direct", "prop":
		list, dirs = m.Bufs[7], m.Bufs[8]
		if p.lights, err = numbers[lamp](s, m.Bufs[6]); err != nil {
			return err
		}
		if p.list, err = numbers[uint32](s, list); err != nil {
			return err
		}
		p.Lights = key(m.Bufs[6])
		p.Beams, p.Sun, p.Suns = more, int(x[setDirs]), int(x[setSun])
		if _, err = s.onCard(m.Bufs[6]); err != nil {
			return err
		}
	case "bounce":
		dirs = m.Bufs[8]
	case "air":
		dirs = m.Bufs[8]
		if p.lamps, err = numbers[[4]float32](s, m.Bufs[9]); err != nil {
			return err
		}
		if _, err = s.onCard(m.Bufs[9]); err != nil {
			return err
		}
		p.Lamps = key(m.Bufs[9])
	case "gather":
		if p.lit, err = numbers[litRecord](s, m.Bufs[6]); err != nil {
			return err
		}
		if _, err = s.onCard(m.Bufs[6]); err != nil {
			return err
		}
		p.Lit = key(m.Bufs[6])
	}
	if dirs != 0 {
		if p.dirs, err = numbers[[4]float32](s, dirs); err != nil {
			return err
		}
		if _, err = s.onCard(dirs); err != nil {
			return err
		}
		p.Dirs = key(dirs)
	}
	if name == "gather" || name == "bounce" || name == "air" {
		a, err := s.onCard(m.Bufs[7])
		if err != nil {
			return err
		}
		p.Light, p.texels, p.Props = key(m.Bufs[7]), a.size/16, more
		if more {
			p.Glow = int(x[setSun])
		}
	}
	if name == "bounce" || name == "air" {
		a, err := s.onCard(m.Bufs[6])
		if err != nil {
			return err
		}
		if p.seen, err = numbers[seenRecord](s, m.Bufs[6]); err != nil {
			return err
		}
		p.Seen = key(m.Bufs[6])
		if s.seen != a {
			if err := s.t.wantWorld(p.seen); err != nil {
				return err
			}
			s.seen = a
		}
	}
	// Rounds have to follow each other, as one round of all rays gives the same.
	rounds := func(step int64, all int64) error {
		for i, y := range m.Sets {
			for k := range y {
				if k != setFirst && k < len(x) && y[k] != x[k] || len(y) != len(x) {
					return badScene("rounds of one pass differ")
				}
			}
			if y[setFirst] != x[setFirst]+int64(i)*step {
				return badScene("rounds of one pass do not follow each other")
			}
		}
		if all > 0 && (x[setFirst] != 0 || last[setFirst]+step < all) {
			return badScene("some rounds of a pass are missing")
		}
		return nil
	}
	kinds := []string{name}
	p.Rays = int(x[setDirs])
	switch name {
	case "buried":
		p.Rays = 3
	case "gather":
		if err := rounds(x[setDirs], 0); err != nil {
			return err
		}
		if len(x) < setLattice+6 || x[setStride] != 1 {
			return badScene("the lattice of rays is missing")
		}
		p.Rays, p.First, p.Seed = int(x[setDirs])*len(m.Sets), int(x[setFirst]), int(x[setSeed])
		for i := range p.Lattice {
			p.Lattice[i] = uint32(x[setLattice+i])
		}
	case "shade", "shadeprop":
		if err := rounds(x[setDirs], 0); err != nil {
			return err
		}
		p.Rays, p.First = int(x[setDirs])*len(m.Sets), int(x[setFirst])
	case "bounce":
		if err := rounds(x[setSeed], x[setDirs]); err != nil {
			return err
		}
		kinds = []string{"propbounce"}
	case "air":
		kinds = []string{"ambient"}
	case "direct", "prop":
		lamps, sky := false, false
		b := viewOf[run](m.data)
		for i := range b {
			if uint64(b[i].Light)+uint64(b[i].Lights) > uint64(len(p.list)) {
				return badScene("a row of lights runs past the end")
			}
			for _, k := range p.list[b[i].Light : b[i].Light+b[i].Lights] {
				if int(k&0x7fffffff) >= len(p.lights) {
					return badScene("a light is missing")
				}
				if p.lights[k&0x7fffffff].Kind == 5 {
					sky = true
				} else {
					lamps = true
				}
			}
		}
		if sky {
			if err := rounds(x[setSeed], x[setDirs]); err != nil {
				return err
			}
		} else if len(m.Sets) != 1 {
			return badScene("lamps shine in one round")
		}
		kinds = kinds[:0]
		if lamps {
			if len(m.Sets) != 1 {
				return badScene("lamps shine in one round")
			}
			kinds = append(kinds, map[string]string{"direct": "lamps", "prop": "proplamps"}[name])
		}
		if sky {
			kinds = append(kinds, map[string]string{"direct": "sky", "prop": "propsky"}[name])
		}
	}
	into, err := s.get(m.Bufs[5])
	if err != nil {
		return err
	}
	for _, i := range m.Bufs[:want] {
		if i == m.Bufs[5] && into != nil && into.data != nil {
			return badScene("results need a buffer of their own")
		}
	}
	for i, id := range m.Bufs[:want] {
		if i != 5 && id == m.Bufs[5] {
			return badScene("a pass cannot read what it writes")
		}
	}
	for i, kind := range kinds {
		q := *p
		q.Kind = kind
		if q.runs, err = rowsOf(viewOf[uint32](m.data), func(r *run) uint32 { return uint32(q.width(r)) }, len(p.list) > 0); err != nil {
			return err
		}
		if err := q.check(s.t.s); err != nil {
			return err
		}
		if q.size*4 > into.size {
			return badScene("the results of %s do not fit", kind)
		}
		switch kind {
		case "buried", "lamps", "gather", "shade", "shadeprop", "proplamps":
			if _, err := s.onCard(m.Bufs[5]); err != nil {
				return err
			}
			q.onCard = into.card
		default:
			if into.extra == nil {
				into.extra = make([]float32, into.size/4)
			}
			q.into = into.extra
		}
		s.t.on = func(part float64) {
			if now := time.Now(); now.Sub(s.told) > 60*time.Millisecond {
				s.told = now
				part = (float64(i) + min(1, max(0, part))) / float64(len(kinds))
				s.say(reply{Part: &part}, nil)
			}
		}
		if _, _, err := s.t.trace(&q); err != nil {
			return err
		}
	}
	return nil
}

// newExtra changes the buffer of textures. One with pictures that lamps throw comes after the scene.
func (s *server) newExtra(id int) error {
	x, err := numbers[[4]uint32](s, id)
	if err != nil {
		return err
	}
	old := s.t.s.extra
	s.t.s.extra = x
	if err := s.t.s.textures(); err != nil {
		s.t.s.extra = old
		return err
	}
	a, err := s.onCard(id)
	if err != nil {
		return err
	}
	s.t.held["extra"], s.raw[0] = a.card, id
	return nil
}

// once does the small steps between two bounces.
func (s *server) once(m *request) error {
	if s.t == nil {
		return badScene("there is no scene yet")
	}
	n, want := 0, map[string]int{"spread": 5, "tally": 3, "leap": 2}[m.Prog]
	if len(m.Sets) != 1 || len(m.Sets[0]) != 2 || want == 0 || len(m.Bufs) != want {
		return badScene("nobody knows the step %q", m.Prog)
	}
	if v := m.Sets[0][0]; v < 0 || v > 1<<28 {
		return badScene("too many luxels")
	} else {
		n = int(v)
	}
	scale := math.Float32frombits(uint32(m.Sets[0][1]))
	if !finite(scale) {
		return badScene("a scale is not a number")
	}
	var a []*array
	for i, id := range m.Bufs {
		if slices.Contains(m.Bufs[:i], id) {
			return badScene("a step cannot read what it writes")
		}
		x, err := s.onCard(id)
		if err != nil {
			return err
		}
		a = append(a, x)
	}
	b, each := bindings{}, stretch
	switch m.Prog {
	case "spread":
		if a[3].size < n*16 || a[4].size < n*16 {
			return badScene("the light is cut off")
		}
		if k := [5]int{m.Bufs[0], m.Bufs[1], m.Bufs[2], n, a[2].size}; !s.good[k] {
			row, err := numbers[uint32](s, m.Bufs[0])
			if err != nil {
				return err
			}
			part, err := numbers[[2]uint32](s, m.Bufs[1])
			if err != nil {
				return err
			}
			if len(row) < n+1 || int(row[n]) > len(part) {
				return badScene("the luxels are cut off")
			}
			for i := range n {
				// A luxel takes from the few samples around it. One that takes from thousands would hold up the card.
				if row[i] > row[i+1] || row[i+1]-row[i] > 4096 {
					return badScene("a luxel takes from too many samples")
				}
			}
			for _, e := range part[:row[n]] {
				if uint64(e[0])*24+24 > uint64(a[2].size) {
					return badScene("a sample is missing")
				}
			}
			s.good[k] = true
		}
		b.read[7], b.read[8], b.read[9], b.read[16], b.out = a[0].card, a[1].card, a[2].card, a[3].card, a[4].card
	case "tally":
		if a[0].size < n*16 || a[1].size < n*16 || a[2].size < (n+4095)/4096*16 {
			return badScene("the light is cut off")
		}
		b.read[8], b.read[7], b.out = a[0].card, a[1].card, a[2].card
	case "leap":
		if a[0].size < n*16 || a[1].size < n*16 {
			return badScene("the light is cut off")
		}
		b.out, b.read[7] = a[0].card, a[1].card
	}
	pipe, err := s.t.pipeline(m.Prog)
	if err != nil {
		return err
	}
	for at := 0; at < n; at += each {
		if s.stop.Load() {
			return errStopped
		}
		j := job{item0: uint32(at), items: uint32(n), first: math.Float32bits(scale)}
		points := min(each, n-at)
		if m.Prog == "tally" {
			points = (points + 4095) / 4096 * 64
		}
		if _, err := s.t.dispatch(m.Prog, pipe, &b, j, points); err != nil {
			return err
		}
	}
	return nil
}

func serveMain(o options, target float64) {
	os.Exit(serve(o, target, os.Stdin, os.Stdout))
}
