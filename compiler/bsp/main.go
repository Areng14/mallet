// mbsp turns a map of the editor into one the game can load, in place of Valve's vbsp. Mallet starts it and answers what it
// asks: what the materials and models are like lies in the game's packs, which Mallet has open already.
package main

import (
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"runtime/debug"
	"slices"
	"strings"
	"sync"
	"time"
	"unicode/utf16"
)

func main() {
	threads := flag.Int("threads", min(8, runtime.NumCPU()), "worker threads")
	verbose := flag.Bool("v", false, "print the steps")
	flag.Usage = func() {
		fmt.Fprintln(os.Stderr, "mbsp is started by Mallet, and talks with it over its input and output.")
		flag.PrintDefaults()
	}
	flag.Parse()
	debug.SetGCPercent(400)
	runtime.GOMAXPROCS(max(1, *threads))
	j := &job{threads: max(1, *threads), wire: wire{os.Stdin, os.Stdout}, last: time.Now(), verbose: *verbose}
	if err := j.run(); err != nil {
		fmt.Fprintln(os.Stderr, "Error:", err)
		os.Exit(1)
	}
}

type job struct {
	wire
	threads int
	want    wanted
	verbose bool
	last    time.Time

	held  map[string]*mapData
	ready map[string]func() *mapData // instances already being read
	fgd   func() *fgd
}

func (j *job) lap(what string) {
	if j.verbose {
		fmt.Fprintf(os.Stderr, "%s %.1f ms\n", what, float64(time.Since(j.last).Microseconds())/1000)
		j.last = time.Now()
	}
}

// long is a path as node gives it to Windows, which then takes every character in it as it is. So the slashes have to be right first.
func long(p string) string {
	if strings.HasPrefix(p, `\\?\`) || strings.HasPrefix(p, `\\.\`) {
		return p
	}
	if filepath.IsAbs(p) {
		p = filepath.Clean(p)
	}
	switch {
	case strings.HasPrefix(p, `\\`):
		return `\\?\UNC\` + p[2:]
	case len(p) > 2 && p[1] == ':' && p[2] == '\\':
		return `\\?\` + p
	}
	return p
}

// resolve is path.resolve for a folder and what a map says.
func resolve(dir, p string) string {
	p = filepath.FromSlash(p)
	switch v := filepath.VolumeName(p); {
	case v != "":
		return filepath.Clean(p)
	case strings.HasPrefix(p, `\`):
		return filepath.Clean(filepath.VolumeName(dir) + p)
	}
	return filepath.Join(dir, p)
}

func exists(p string) bool { _, err := os.Stat(long(p)); return err == nil }

func readText(p string) (string, bool) {
	d, err := os.ReadFile(long(p))
	return string(d), err == nil
}

// ahead starts reading the instances of a map side by side.
func (j *job) ahead(data *mapData) {
	for _, o := range data.objects {
		if o.solid || !o.is("func_instance") {
			continue
		}
		if n := o.get("file"); n != "" && j.ready[n] == nil {
			f := sync.OnceValue(func() *mapData { return j.read(n) })
			j.ready[n] = f
			go f()
		}
	}
}

// instance is a map that another one holds, or nothing.
func (j *job) instance(name string) *mapData {
	d, ok := j.held[name]
	if !ok {
		if f := j.ready[name]; f != nil {
			d = f()
		} else {
			d = j.read(name)
		}
		j.held[name] = d
	}
	return d
}

func (j *job) read(name string) *mapData {
	n := utf(slashes(name))
	tries := []string{n}
	if !strings.HasSuffix(lower(name), ".vmf") {
		tries = append(tries, n+".vmf")
	}
	for _, dir := range j.want.Maps {
		for _, t := range tries {
			p := resolve(dir, t)
			if !exists(p) {
				continue
			}
			if s, ok := readText(p); ok {
				d, _ := readMap(j.threads, s)
				return d
			}
			return nil
		}
	}
	return nil
}

func (j *job) entities() *fgd {
	s, ok := readText(j.want.Fgd)
	if !ok {
		return nil
	}
	return parseFGD(s, func(n string) string {
		for _, d := range j.want.Fgds {
			if p := filepath.Join(d, filepath.Base(utf(n))); exists(p) {
				s, _ := readText(p)
				return s
			}
		}
		return ""
	})
}

// revision is how often the map was saved, which stands near its start.
func revision(s string) float64 {
	s = s[:min(len(s), 4096)]
	const key = `"mapversion"`
	for {
		i := strings.Index(s, key)
		if i < 0 {
			return 0
		}
		s = s[i+len(key):]
		k := 0
		for k < len(s) && isSpace(s[k]) {
			k++
		}
		if k == 0 || k == len(s) || s[k] != '"' {
			continue
		}
		e := k + 1
		for e < len(s) && isDigit(s[e]) {
			e++
		}
		if e > k+1 && e < len(s) && s[e] == '"' {
			return number(s[k+1 : e])
		}
	}
}

func (j *job) run() error {
	if err := j.hear(&j.want); err != nil {
		return err
	}
	b := &builder{threads: j.threads}
	if err := b.settle(j.want.Name); err != nil {
		return err
	}
	j.held, j.ready, j.fgd = map[string]*mapData{}, map[string]func() *mapData{}, sync.OnceValue(j.entities)
	go j.fgd()
	source, ok := readText(j.want.Map)
	if !ok {
		return errors.New("the map cannot be read")
	}
	data, err := readMap(j.threads, source)
	if err != nil {
		return j.say(said{Fail: err.Error()})
	}
	j.lap("vmf")
	j.ahead(data)
	data, missing := flatten(j.threads, data, j.instance, j.fgd)
	b.data, b.version = data, revision(source)
	j.lap("instances")
	if len(j.held) > 0 && j.fgd() == nil {
		return j.say(said{Unfit: "the list of the game's entities, which its instances need, cannot be read"})
	}
	var names, models texts
	var ents []*object
	for _, o := range data.objects {
		if o.solid {
			for i := range o.sides {
				if d := o.sides[i].disp; d != nil && d.odd {
					return j.say(said{Unfit: "a displacement in it has a size the game does not know"})
				}
				names.add(o.sides[i].material)
			}
			continue
		}
		ents = append(ents, o)
		switch {
		case o.is("func_instance"):
			return j.say(said{Unfit: "an instance in it holds itself"})
		case o.is("prop_static", "prop_detail", "detail_prop"):
			models.add(o.get("model"))
		case o.is("info_overlay"):
			names.add(o.get("material"))
		}
	}
	for _, l := range shoreOverlays(ents) {
		names.add(shoreValue(l, "material"))
	}
	// The list of what grows on which surface lies loose in the game's folder, or else in one of its packs, which only
	// Mallet can read.
	kinds := "detail.vbsp"
	for _, k := range data.world {
		if same(k.k, "detailvbsp") {
			if k.v != "" {
				kinds = lower(k.v)
			}
			break
		}
	}
	bad := ""
	grown := func(s string) {
		l, err := readGrowth(s)
		if err != nil {
			bad = kinds + " cannot be used, so nothing grows in the map. " + err.Error()
			return
		}
		b.growth = l
	}
	at := j.loose(kinds)
	if at == "" {
		models.add(kinds)
	} else {
		s, ok := readText(at)
		if !ok {
			return errors.New("the list of what grows cannot be read")
		}
		if grown(s); b.growth != nil {
			b.growth.models(models.add)
		}
	}
	list, err := j.ask(names.list, models.list, b)
	if err != nil {
		return err
	}
	if s := list[kinds]; s != "" && at == "" {
		grown(s)
	}
	j.lap("answer")
	out, err := b.try()
	if err != nil {
		return j.say(said{Fail: err.Error()})
	}
	j.lap("built")
	if why, coarser := tooMuch(out); why != "" {
		// Fewer cuts for the light grid help against some of it.
		return j.say(said{Unfit: why, Big: coarser})
	}
	if bad != "" {
		b.rep.warnings = append(b.rep.warnings, bad)
	}
	if err := b.write(j.want.Base, out); err != nil {
		return err
	}
	first := make([]string, len(missing))
	for i, f := range missing {
		first[i] = "The instance " + f + " was not found."
	}
	b.rep.warnings = append(first, b.rep.warnings...)
	j.lap("written")
	return j.say(said{Report: b.rep.json()})
}

// loose finds a file beside the game's folders of maps.
func (j *job) loose(name string) string {
	for _, m := range slices.Backward(j.want.Maps) {
		d := filepath.Dir(m)
		for _, e := range [4]string{"_dlc3", "_dlc2", "_dlc1", ""} {
			if p := filepath.Join(d+e, utf(name)); exists(p) {
				return p
			}
		}
	}
	return ""
}

// try builds the map, and hands back what is wrong with it if it does not fit its format.
func (b *builder) try() (out []byte, err error) {
	defer func() {
		switch x := recover().(type) {
		case nil:
		case unfit:
			err = x
		default:
			panic(x)
		}
	}()
	return b.run(), nil
}

// unfit is an error of the map, not of this program.
type unfit struct{ error }

// settle takes the map's name, in small letters. It may have letters that no map file can hold. The TypeScript version cuts
// those down when it writes, so until then something else stands in for the name.
func (b *builder) settle(name string) error {
	u := utf16.Encode([]rune(name))
	l, odd := make([]byte, len(u)), false
	for i, c := range u {
		l[i] = byte(c)
		odd = odd || c > 255
	}
	b.home = "maps/" + string(l)
	if !odd {
		return nil
	}
	if strings.Contains(name, "$") || strings.Contains(name, "env_cubemap") {
		return errors.New("the map has a name that only the other version can write")
	}
	b.real = b.home
	b.home = "maps/" + strings.Repeat("\x01", len(l))
	return nil
}

// full is a text with the map's real name in it.
func (b *builder) full(s string) string {
	if b.real == "" {
		return s
	}
	return strings.ReplaceAll(s, b.home, b.real)
}

// write puts the results in place. Until everything is written, what was there stays.
func (b *builder) write(base string, bsp []byte) error {
	second, old, text := ".prt", ".lin", b.prt
	if b.rep.leakFrom != "" {
		// A map that leaks has no file of openings, and an old one would not fit.
		second, old, text = ".lin", ".prt", nil
		for _, p := range b.rep.leak {
			for i, x := range p {
				if i > 0 {
					text = append(text, ' ')
				}
				text = appendFixed(text, x, 6)
			}
			text = append(text, '\n')
		}
	}
	one, two := base+".mbsp.tmp", base+".mbsp2.tmp"
	defer os.Remove(long(one))
	defer os.Remove(long(two))
	if err := errors.Join(os.WriteFile(long(one), bsp, 0o666), os.WriteFile(long(two), text, 0o666)); err != nil {
		return err
	}
	if err := os.Remove(long(base + old)); err != nil && !errors.Is(err, os.ErrNotExist) {
		return err
	}
	if err := swap(two, base+second); err != nil {
		return err
	}
	return swap(one, base+".bsp")
}

// swap waits a little for whoever still reads the old file.
func swap(from, to string) (err error) {
	for range 20 {
		if err = os.Rename(long(from), long(to)); err == nil {
			return nil
		}
		time.Sleep(100 * time.Millisecond)
	}
	return err
}

func (r *report) json() json.RawMessage {
	num := func(b []byte, x float64) []byte {
		if x == 0 && 1/x < 0 {
			b = append(b, '-')
		}
		return appendNum(b, x)
	}
	quote := func(s string) []byte { q, _ := json.Marshal(utf(s)); return q }
	o := fmt.Appendf(nil, `{"brushes":%d,"faces":%d,"leaves":%d,"clusters":%d,"portals":%d,"leak":`, r.brushes, r.faces, r.leaves, r.clusters, r.portals)
	if r.leakFrom == "" {
		o = append(o, "null"...)
	} else {
		o = append(append(append(o, `{"from":`...), quote(r.leakFrom)...), `,"path":[`...)
		for i, p := range r.leak {
			if i > 0 {
				o = append(o, ',')
			}
			for k, x := range p {
				o = num(append(o, "[,,"[k]), x)
			}
			o = append(o, ']')
		}
		o = append(o, "]}"...)
	}
	o = append(o, `,"warnings":[`...)
	for i, w := range r.warnings {
		if i > 0 {
			o = append(o, ',')
		}
		o = append(o, quote(w)...)
	}
	return append(o, "]}"...)
}
