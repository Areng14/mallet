package main

import (
	"encoding/json"
	"errors"
	"io"
	"math"
	"os"
)

// What goes between Mallet and this program: messages with their length in front, as text in JSON. Mallet starts with what it
// wants, this program asks once, and ends with what came of it. Numbers that have to come through whole, and the many points
// of models, are sent as they are.

type wire struct {
	in  io.Reader
	out *os.File
}

type wanted struct {
	Map  string   // to read
	Base string   // where the results go, without an ending
	Name string   // of the map, in small letters
	Maps []string // where instances are looked for, in this order
	Fgd  string   // the game's entity list
	Fgds []string // the folders its parts are in
}

type asked struct {
	Ask   []string `json:"ask"`
	Props []string `json:"props"`
}

type said struct {
	Unfit  string          `json:"unfit,omitempty"`
	Big    bool            `json:"big,omitempty"`
	Fail   string          `json:"fail,omitempty"`
	Report json.RawMessage `json:"report,omitempty"`
}

type answer struct {
	Mats []struct {
		Name            string
		Contents, Flags int32
		Surfaceprop     string
		Mirror          []struct{ Name, Text string }
		Bottom          string
		Grows           string
		Flat            string
	}
	Props []struct {
		Name  string
		Fixed bool
		List  string
		Hulls []int // how many points each has
	}
	Wide bool // points in 8 bytes for each number instead of 4
}

const mostBytes = 1 << 30

func (w *wire) frame() ([]byte, error) {
	var n [4]byte
	if _, err := io.ReadFull(w.in, n[:]); err != nil {
		return nil, err
	}
	size := le.Uint32(n[:])
	if size > mostBytes {
		return nil, errors.New("a message is too long")
	}
	d := make([]byte, size)
	_, err := io.ReadFull(w.in, d)
	return d, err
}

func (w *wire) hear(to any) error {
	d, err := w.frame()
	if err != nil {
		return err
	}
	return json.Unmarshal(d, to)
}

func (w *wire) say(m any) error {
	d, err := json.Marshal(m)
	if err != nil {
		return err
	}
	_, err = w.out.Write(append(le.AppendUint32(nil, uint32(len(d))), d...))
	return err
}

// ask gets what the materials and models are like. It gives the text of each list of what grows.
func (w *wire) ask(names, models []string, b *builder) (map[string]string, error) {
	ask := func(l []string) []string {
		o := make([]string, len(l))
		for i, s := range l {
			o[i] = utf(s)
		}
		return o
	}
	if err := w.say(asked{ask(names), ask(models)}); err != nil {
		return nil, err
	}
	var a answer
	if err := w.hear(&a); err != nil {
		return nil, err
	}
	d, err := w.frame()
	if err != nil {
		return nil, err
	}
	short := errors.New("an answer is too short")
	b.mats, b.models = make(map[string]*material, len(a.Mats)), make(map[string]*model, len(a.Props))
	if len(d) < len(a.Mats)*56 {
		return nil, short
	}
	for i := range a.Mats {
		m := &a.Mats[i]
		var x [7]float64
		for k := range x {
			x[k] = math.Float64frombits(le.Uint64(d[k*8:]))
		}
		d = d[56:]
		q := &material{contents: m.Contents, flags: m.Flags, width: x[0], height: x[1], reflectivity: vec{x[2], x[3], x[4]}, density: x[5], thickness: x[6], surfaceprop: latin(m.Surfaceprop), bottom: latin(m.Bottom), grows: latin(m.Grows), flat: latin(m.Flat)}
		for _, l := range m.Mirror {
			q.mirror = append(q.mirror, layer{latin(l.Name), latin(l.Text)})
		}
		b.mats[latin(m.Name)] = q
	}
	lists, wide := map[string]string{}, 4
	if a.Wide {
		wide = 8
	}
	for i := range a.Props {
		p := &a.Props[i]
		m := &model{fixed: p.Fixed}
		for _, n := range p.Hulls {
			if n < 0 || n > len(d)/(wide*3) {
				return nil, short
			}
			h := make([]vec, n)
			for k := range h {
				for c := range h[k] {
					if a.Wide {
						h[k][c] = math.Float64frombits(le.Uint64(d))
					} else {
						h[k][c] = float64(math.Float32frombits(le.Uint32(d)))
					}
					d = d[wide:]
				}
			}
			m.hulls = append(m.hulls, h)
		}
		b.models[latin(p.Name)] = m
		lists[latin(p.Name)] = latin(p.List)
	}
	if len(d) > 0 {
		return nil, errors.New("an answer is too long")
	}
	return lists, nil
}
