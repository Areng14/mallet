// mvis works out which parts of a Source map can see each other, in place of Valve's vvis.
package main

import (
	"errors"
	"flag"
	"fmt"
	"os"
	"runtime"
	"runtime/debug"
	"strings"
	"syscall"
	"time"
	"unsafe"
)

func main() {
	fast := flag.Bool("fast", false, "only do the quick, looser pass")
	threads := flag.Int("threads", runtime.NumCPU(), "worker threads")
	low := flag.Bool("low", false, "run at idle priority")
	radius := flag.Float64("radius_override", 0, "see no farther than this, whatever the fog says")
	flag.Float64Var(&checkMargin, "margin", 0, "with -check and -diff: ignore gaps thinner than twice this")
	check := flag.Int("check", 0, "change nothing; shoot this many rays per portal and count what the map's visibility misses")
	diff := flag.String("diff", "", "change nothing; compare the map's visibility with that of this .bsp")
	memory := flag.Int("memory", 0, "megabytes to get by with, 0 to go by what is free")
	seconds := flag.Float64("seconds", 900, "settle for a looser answer after this long, 0 for never")
	verbose := flag.Bool("v", false, "print the steps")
	flag.Usage = func() {
		fmt.Fprintln(os.Stderr, "usage: mvis [-fast] [-threads n] [-low] <map without extension>")
		flag.PrintDefaults()
	}
	flag.Parse()
	if flag.NArg() != 1 {
		flag.Usage()
		os.Exit(2)
	}
	if *low {
		if r, _, _ := syscall.NewLazyDLL("kernel32.dll").NewProc("SetPriorityClass").Call(^uintptr(0), 0x40); r == 0 {
			fmt.Println("Could not lower the priority.")
		}
	}
	debug.SetGCPercent(400)
	v := &vis{threads: max(1, *threads), radius: *radius, fast: *fast, debug: *verbose, memory: uint64(max(0, *memory)) << 20, limit: time.Duration(*seconds * float64(time.Second))}
	runtime.GOMAXPROCS(v.threads)
	base := flag.Arg(0)
	if e := strings.ToLower(base); strings.HasSuffix(e, ".bsp") || strings.HasSuffix(e, ".prt") {
		base = base[:len(base)-4]
	}
	var err error
	switch {
	case *check > 0:
		err = v.check(base, *check)
	case *diff != "":
		err = v.diff(base, *diff)
	default:
		err = v.run(base)
	}
	if err != nil {
		fmt.Println("Error:", err)
		os.Exit(1)
	}
}

// free is the memory other programs leave, in bytes. Windows may promise no more although some is free.
func free() uint64 {
	var m struct {
		size, load                     uint32
		all, free, commit, uncommitted uint64
		_                              [3]uint64
	}
	m.size = uint32(unsafe.Sizeof(m))
	if r, _, _ := syscall.NewLazyDLL("kernel32.dll").NewProc("GlobalMemoryStatusEx").Call(uintptr(unsafe.Pointer(&m))); r == 0 {
		return 4 << 30
	}
	return min(m.free, m.uncommitted)
}

func (v *vis) run(base string) error {
	t := time.Now()
	b, err := readBSP(base + ".bsp")
	if err != nil {
		return err
	}
	if v.g, err = readPrt(base + ".prt"); err != nil {
		return err
	}
	if err := b.matches(v.g); err != nil {
		return err
	}
	if v.radius <= 0 {
		v.radius = b.fogRadius()
	}
	have := v.budget()
	if c := uint64(v.g.nc); c*c/8*6 > have {
		return errors.New("too little free memory for this many clusters")
	}
	debug.SetMemoryLimit(int64(max(have, 256<<20))) // collect garbage in time
	fmt.Printf("%d clusters, %d portals, %d threads\n", v.g.nc, len(v.g.p)/2, v.threads)
	if v.radius > 0 {
		fmt.Printf("Fog hides everything past %g units\n", v.radius)
	}
	pvs := v.solve()
	pas := audible(v.threads, pvs)
	if err := b.apply(v.threads, pvs, pas, v.radius); err != nil {
		return err
	}
	if err := b.write(base + ".bsp"); err != nil {
		return err
	}
	n := float64(v.g.nc)
	if v.coarse {
		fmt.Println("There was too little free memory for this many portals, so only the quick, looser pass was done")
	}
	if v.late.Load() {
		fmt.Printf("The time limit of %g seconds was reached, so more stays visible than needed\n", v.limit.Seconds())
	}
	if v.loose > 0 {
		fmt.Printf("%d cluster pairs hit the work limit and stay visible\n", v.loose)
	}
	fmt.Printf("Visibility done in %.1f seconds, average clusters visible %.0f, audible %.0f\n", time.Since(t).Seconds(), float64(pvs.count())/n, float64(pas.count())/n)
	return nil
}
