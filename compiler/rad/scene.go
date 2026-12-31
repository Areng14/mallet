//go:build windows

package main

import (
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"os"
	"sync/atomic"
)

// The scene file. It holds the buffers that src/light already makes, so nothing has to be worked out twice:
//
//	"MRAYSCN1", the length of the header (32 bits), 32 bits of nothing, the header as JSON, then the arrays, each at a multiple of 16 bytes.
//	Offsets of arrays count from the first multiple of 16 after the header.
//
// Triangles come in four parts, in this order: what stops light, lit faces of the world, every face of the world, see-through surfaces.
// Numbers that point into `extra` count from its own start.

type vec3 = [3]float32

// These match the structures in shaders/common.hlsl byte for byte.
type tri struct {
	A     vec3
	What  uint32 // Kind (0 solid, 1 sky, 2 displacement, 3 prop) for what stops light. For the others, which record they have.
	U     vec3
	Owner uint32
	V     vec3
	Tint  uint32
}
type point struct {
	Pos    vec3
	A      float32
	Normal vec3
	B      float32
}
type face struct {
	Normal vec3
	Bump   float32
	S      vec3
	Flip   float32
	T      vec3
	Bent   float32
}
type lamp struct {
	Pos                                                                               vec3
	Kind                                                                              uint32
	Color                                                                             vec3
	Spread                                                                            float32
	Dir                                                                               vec3
	Stopdot, Stopdot2, Exponent, Constant, Linear, Quadratic, FadeStart, FadeEnd, Cap float32
}
type litRecord struct{ A, B, C [4]float32 }
type seenRecord struct {
	A, B    [4]float32
	Tint    vec3
	Kind    uint32
	Average vec3
	Behind  float32 // 1 for faces of detail brushes, which are not there from behind.
}

// run is a row of points on one face, or of one prop, with the lights that may reach them.
type run struct{ Point, Count, Face, Out, Light, Lights, Sets, Pad uint32 }

type passSpec struct {
	Kind   string `json:"kind"` // buried, lamps, sky, gather or ambient
	Points string `json:"points"`
	Runs   string `json:"runs"`
	Faces  string `json:"faces"`
	Lights string `json:"lights"`
	List   string `json:"list"`
	Dirs   string `json:"dirs"`
	Lit    string `json:"lit"`
	Seen   string `json:"seen"`
	Light  string `json:"light"`
	Lamps  string `json:"lamps"`
	Rays   int    `json:"rays"`  // Directions of the sky or the air, or rays of a gathering point.
	First  int    `json:"first"` // The first of them, where a row of rays is continued.
	Sun    int    `json:"sun"`   // Where directions over the sun start, and how many there are.
	Suns   int    `json:"suns"`
	Glow   int    `json:"glow"` // Where light on props starts.
	Seed   int    `json:"seed"`
	// The even lattice a gathering point sends its rays along: two steps for each ray and four numbers for how far a point may move it, as floats.
	Lattice [6]uint32 `json:"lattice"`
	Props   bool      `json:"props"`
	Veils   bool      `json:"veils"`
	Beams   bool      `json:"beams"`
	Strata  bool      `json:"strata"`
	// For checking: what another tracer got, and how long it took.
	Expect  string  `json:"expect"`
	WebMs   float64 `json:"webMs"`
	WebBusy float64 `json:"webBusy"`
}
type sceneHeader struct {
	Map       string     `json:"map"`
	Card      string     `json:"card"`
	Occluders int        `json:"occluders"`
	Emitters  int        `json:"emitters"`
	World     int        `json:"world"`
	Veils     int        `json:"veils"`
	Tris      string     `json:"tris"`
	Extra     string     `json:"extra"`
	Passes    []passSpec `json:"passes"`
	Rays      *struct {
		Rays string `json:"rays"`
		Hits string `json:"hits"`
		Ms   any    `json:"ms"`
	} `json:"rays"`
	Arrays map[string]struct{ Off, Len int } `json:"arrays"`
}
type scene struct {
	sceneHeader
	data  []byte
	tris  []tri
	extra [][4]uint32
	// The same triangles in the order this program uses: solid, sky, lit faces, world faces seen from both sides and from the front only, see-through.
	parts [6]struct{ first, count int }
	// Props are the last of the solid ones.
	props int
	// Which world faces are not there from behind is not known yet.
	later bool
}

const (
	partSolid = iota
	partSky
	partLit
	partWorld
	partDetail
	partVeil
)

var errScene = errors.New("the scene file is damaged")

func badScene(f string, a ...any) error { return fmt.Errorf("%w: %s", errScene, fmt.Sprintf(f, a...)) }

func readSceneFile(name string) (*scene, error) {
	b, err := os.ReadFile(name)
	if err != nil {
		return nil, err
	}
	return readScene(b)
}

func readScene(b []byte) (*scene, error) {
	if len(b) < 16 || string(b[:8]) != "MRAYSCN1" {
		return nil, badScene("it does not start as one")
	}
	n := int(binary.LittleEndian.Uint32(b[8:]))
	if n > len(b)-16 {
		return nil, badScene("the header is cut off")
	}
	s := &scene{}
	if err := json.Unmarshal(b[16:16+n], &s.sceneHeader); err != nil {
		return nil, badScene("%v", err)
	}
	s.data = b[min(len(b), (16+n+15)&^15):]
	return s, s.prepare()
}

// arrayOf finds an array by name. An empty name is an empty array.
func arrayOf[T any](s *scene, name string) ([]T, error) {
	if name == "" {
		return nil, nil
	}
	a, ok := s.Arrays[name]
	if !ok || a.Off < 0 || a.Len < 0 || a.Off&15 != 0 || a.Off > len(s.data) || a.Len > len(s.data)-a.Off {
		return nil, badScene("the array %q is missing or cut off", name)
	}
	return viewOf[T](s.data[a.Off : a.Off+a.Len]), nil
}

// prepare finds the triangles in a scene file and puts them in order.
func (s *scene) prepare() error {
	raw, err := arrayOf[tri](s, s.Tris)
	if err != nil {
		return err
	}
	if s.extra, err = arrayOf[[4]uint32](s, s.Extra); err != nil {
		return err
	}
	var seen []seenRecord
	for _, p := range s.Passes {
		if p.Seen != "" && seen == nil {
			if seen, err = arrayOf[seenRecord](s, p.Seen); err != nil {
				return err
			}
		}
	}
	return s.order(raw, seen)
}

// order sorts triangles by what they are for, and checks every number that leads somewhere. The card reads its buffers without checking.
func (s *scene) order(raw []tri, seen []seenRecord) error {
	for _, n := range []int{s.Occluders, s.Emitters, s.World, s.Veils} {
		if n < 0 || n > 1<<28 {
			return badScene("wrong counts of triangles")
		}
	}
	if s.Occluders+s.Emitters+s.World+s.Veils > len(raw) {
		return badScene("there are fewer triangles than it says")
	}
	// Numbers of triangles have to fit the 24 bits an instance can carry.
	if len(raw) >= 1<<24 {
		return badScene("more than 16 million triangles")
	}
	var bad atomic.Bool
	spread(len(raw), func(from, to int) {
		for i := from; i < to; i++ {
			t := &raw[i]
			for a := 0; a < 3; a++ {
				if !(t.A[a] > -1e7 && t.A[a] < 1e7 && t.U[a] > -1e7 && t.U[a] < 1e7 && t.V[a] > -1e7 && t.V[a] < 1e7) {
					bad.Store(true)
				}
			}
		}
	})
	if bad.Load() {
		return badScene("a triangle has a corner that is no place")
	}
	s.tris = make([]tri, 0, len(raw))
	part := func(p int, from, to int, keep func(t *tri) bool, mark bool) {
		first := len(s.tris)
		for i := from; i < to; i++ {
			if keep == nil || keep(&raw[i]) {
				t := raw[i]
				if mark {
					t.What = t.What&3 | uint32(i-from)<<2
				}
				s.tris = append(s.tris, t)
			}
		}
		s.parts[p].first, s.parts[p].count = first, len(s.tris)-first
	}
	o, e, w := s.Occluders, s.Occluders+s.Emitters, s.Occluders+s.Emitters+s.World
	part(partSolid, 0, o, func(t *tri) bool { return t.What != 1 && t.What != 3 }, true)
	s.props = len(s.tris)
	part(partSolid, 0, o, func(t *tri) bool { return t.What == 3 }, true)
	s.parts[partSolid].first, s.parts[partSolid].count = 0, len(s.tris)
	part(partSky, 0, o, func(t *tri) bool { return t.What == 1 }, true)
	part(partLit, o, e, nil, false)
	back := func(t *tri) bool { return int(t.What) < len(seen) && seen[t.What].Behind != 0 }
	part(partWorld, e, w, func(t *tri) bool { return !back(t) }, false)
	part(partDetail, e, w, back, false)
	part(partVeil, w, w+s.Veils, nil, false)
	return s.textures()
}

// textures checks what see-through surfaces point at.
func (s *scene) textures() error {
	for i := 0; i < s.parts[partVeil].count; i++ {
		r := int(s.tris[s.parts[partVeil].first+i].What)
		if r < 0 || r+1 >= len(s.extra) {
			return badScene("a see-through surface has no texture")
		}
		at, size := int(s.extra[r+1][2]), s.extra[r+1][3]
		if size&0xffff == 0 || size>>16 == 0 || at < 0 || at+(int(size&0xffff)*int(size>>16)+3)/4 > len(s.extra) {
			return badScene("a see-through texture is cut off")
		}
	}
	return nil
}

func finite(v ...float32) bool {
	for _, x := range v {
		if math.IsNaN(float64(x)) || math.IsInf(float64(x), 0) {
			return false
		}
	}
	return true
}
