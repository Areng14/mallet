//go:build windows

// mray traces the light of a Source map with ray tracing hardware, for Mallet's lighting step. Direct3D 12 only, so it runs on cards of any maker.
package main

import (
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"os"
	"runtime"
	"runtime/debug"
	"time"
)

// Exit codes. From 3 to 5 the caller should go on with another tracer.
const (
	exitBad     = 1 // The scene file or something else went wrong.
	exitUsage   = 2
	exitUnfit   = 3 // This PC has no card for it.
	exitLost    = 4 // The card stopped answering.
	exitMemory  = 5 // The card has too little memory for this map.
	exitStopped = 6
	exitWrong   = 7 // A check found wrong results.
)

//go:generate go run shaders/build.go

func main() {
	var o options
	ask := flag.Bool("probe", false, "say in one line of JSON whether this PC can use this program")
	inner := flag.Bool("probe-inner", false, "")
	self := flag.Bool("selftest", false, "check the card against the processor for a few seconds and print a report")
	file := flag.String("scene", "", "trace the passes of this scene file")
	server := flag.Bool("serve", false, "answer requests on stdin until it closes, for Mallet")
	out := flag.String("out", "", "with -scene: write the results to this file")
	check := flag.Int("check", 0, "with -scene: compare this many points of each pass with the processor")
	repeat := flag.Int("repeat", 1, "with -scene: trace everything this often and report the times")
	count := flag.Bool("count", false, "with -scene: count rays first")
	only := flag.String("only", "", "with -scene: only passes of this kind")
	progress := flag.Bool("progress", false, "print progress as lines of JSON")
	target := flag.Float64("target", 10, "milliseconds one piece of work should take on the card")
	flag.Float64Var(&o.rest, "rest", 0, "milliseconds to rest for each one the card works, so that long jobs leave it room")
	low := flag.Bool("low", false, "run at idle priority")
	flag.IntVar(&o.adapter, "adapter", -1, "use the adapter with this number")
	flag.BoolVar(&o.software, "warp", false, "test: use Windows' software adapter")
	budget := flag.Int("budget", 0, "test: use at most this many MB of the card's memory")
	flag.BoolVar(&o.debug, "debug", false, "test: use Direct3D's debug layer")
	flag.BoolVar(&o.validate, "validate", false, "test: also let the debug layer check every shader")
	flag.IntVar(&o.tier, "test-tier", 0, "test: pretend cards stop at this ray tracing tier, 10 for 1.0")
	flag.IntVar(&o.model, "test-model", 0, "test: the same for the shader model, 96 for 6.0")
	flag.StringVar(&o.dll, "test-dll", "", "test: load this in place of d3d12.dll")
	flag.BoolVar(&o.none, "test-none", false, "test: pretend there is no card")
	fault := flag.String("test-fault", "", "test: let the check crash or hang")
	flag.Parse()
	o.budget = uint64(max(0, *budget)) << 20
	if flag.NArg() > 0 || !(*target >= 0.5 && *target <= 100) || !(o.rest >= 0 && o.rest <= 10) {
		flag.Usage()
		os.Exit(exitUsage)
	}
	if *low {
		setPriority.Call(^uintptr(0), 0x40)
	}
	debug.SetGCPercent(200)
	switch {
	case *inner:
		switch *fault {
		case "crash":
			os.Exit(0xc0000005)
		case "hang":
			time.Sleep(time.Hour)
		}
		say(look(o))
	case *ask:
		var args []string
		flag.Visit(func(f *flag.Flag) {
			if f.Name != "probe" {
				args = append(args, "-"+f.Name+"="+f.Value.String())
			}
		})
		a := probe(args, 10*time.Second)
		say(a)
		if !a.OK {
			os.Exit(exitUnfit)
		}
	case *server:
		serveMain(o, *target)
	case *self:
		end(selftest(o, *target))
	case *file != "":
		end(traceFile(o, traceOptions{file: *file, out: *out, check: *check, repeat: max(1, *repeat), count: *count, only: *only, progress: *progress, target: *target}))
	default:
		flag.Usage()
		os.Exit(exitUsage)
	}
}

func say(v any) {
	b, _ := json.Marshal(v)
	fmt.Println(string(b))
}

func end(err error) {
	if err == nil {
		return
	}
	fmt.Fprintln(os.Stderr, "Error:", err)
	os.Exit(codeOf(err))
}

func codeOf(err error) int {
	switch {
	case errors.Is(err, errUnfit):
		return exitUnfit
	case errors.Is(err, errLost):
		return exitLost
	case errors.Is(err, errMemory):
		return exitMemory
	case errors.Is(err, errStopped):
		return exitStopped
	case errors.Is(err, errWrong):
		return exitWrong
	}
	return exitBad
}

type traceOptions struct {
	file, out, only string
	check, repeat   int
	count, progress bool
	target          float64
}

func traceFile(o options, x traceOptions) error {
	start := time.Now()
	s, err := readSceneFile(x.file)
	if err != nil {
		return err
	}
	var passes []*passData
	for _, p := range s.Passes {
		if x.only != "" && p.Kind != x.only {
			continue
		}
		d, err := s.load(p)
		if err != nil {
			return err
		}
		passes = append(passes, d)
	}
	log := func(f string, a ...any) {
		if !x.progress {
			fmt.Printf(f+"\n", a...)
		}
	}
	log("%s: %d solid, %d sky, %d lit, %d world, %d see-through triangles, read in %d ms", s.Map, s.parts[partSolid].count, s.parts[partSky].count, s.parts[partLit].count, s.parts[partWorld].count+s.parts[partDetail].count, s.parts[partVeil].count, time.Since(start).Milliseconds())
	start = time.Now()
	g, err := openGPU(o)
	if err != nil {
		return err
	}
	defer g.close()
	opened := time.Since(start)
	start = time.Now()
	t, err := newTracer(g, s)
	if err != nil {
		return err
	}
	defer t.close()
	t.target = x.target
	log("%s, driver %s, opened in %d ms. Trees: %d ms in all, %.1f ms on the card, %.1f MB made %.1f MB", g.card.Name, g.card.Driver, opened.Milliseconds(), time.Since(start).Milliseconds(), t.a.ms, float64(t.a.built)/(1<<20), float64(t.a.kept)/(1<<20))
	if s.Rays != nil && x.check > 0 {
		if err := t.checkRays(log); err != nil {
			return err
		}
	}
	var ref *reference
	if x.check > 0 {
		ref = newReference(s)
	}
	results := make([][]float32, len(passes))
	for i, p := range passes {
		if x.progress {
			t.on = func(part float64) {
				say(struct {
					Pass int     `json:"pass"`
					Kind string  `json:"kind"`
					Part float64 `json:"part"`
				}{i, p.Kind, part})
			}
		}
		var rays uint64
		if x.count {
			t.counted = true
			_, rays, err = t.trace(p)
			t.counted = false
			if err != nil {
				return err
			}
		}
		points := 0
		for k := range p.runs {
			points += int(p.runs[k].Count)
		}
		line := fmt.Sprintf("%-8s %8d points, web %.0f ms (card %.0f)", p.Kind, points, p.WebMs, p.WebBusy)
		if rays > 0 {
			line += fmt.Sprintf(", %.1f M rays", float64(rays)/1e6)
		}
		for r := 0; r < x.repeat; r++ {
			busy, turns := g.busy, g.turns
			g.slowest = 0
			from := time.Now()
			if results[i], _, err = t.trace(p); err != nil {
				return err
			}
			ms := float64(time.Since(from).Microseconds()) / 1000
			line += fmt.Sprintf("\n         %.1f ms, card %.1f ms in %d turns, slowest %.1f", ms, g.busy-busy, g.turns-turns, g.slowest)
			if rays > 0 {
				line += fmt.Sprintf(", %.0f M rays/s on the card", float64(rays)/1000/(g.busy-busy))
			}
		}
		log("%s", line)
		if x.check > 0 {
			if err := compare(s, ref, p, results[i], x.check, log); err != nil {
				return err
			}
		}
		runtime.GC()
	}
	log("Most memory in use %d MB of %d MB", g.peak>>20, g.limit>>20)
	for _, n := range g.notes {
		log("Note: %s", n)
	}
	if x.out != "" {
		return writeResults(x.out, results)
	}
	return nil
}
