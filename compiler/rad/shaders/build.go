//go:build ignore

// Compiles every variant of the shaders with the Windows SDK's dxc.exe. The results are kept in the project, so a plain `go build` needs no SDK.
// Run it from compiler/rad: go run shaders/build.go
package main

import (
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
)

func main() {
	dxc := os.Getenv("DXC")
	if dxc == "" {
		all, _ := filepath.Glob(`C:\Program Files (x86)\Windows Kits\10\bin\10.*\x64\dxc.exe`)
		if len(all) == 0 {
			fmt.Println("dxc.exe was not found. Name it in DXC.")
			os.Exit(1)
		}
		dxc = all[len(all)-1]
	}
	type job struct {
		name, file string
		defs       []string
	}
	var jobs []job
	add := func(name, file, uses string, defs ...string) {
		for v := 0; v < 1<<len(uses); v++ {
			d, n := append([]string{}, defs...), name
			for i, u := range uses {
				on := v >> i & 1
				n += fmt.Sprintf("_%c%d", u, on)
				d = append(d, fmt.Sprintf("%s=%d", map[rune]string{'v': "VEILS", 'b': "BEAMS", 'p': "PROPS", 'c': "COUNT", 's': "SKIP"}[u], on))
			}
			jobs = append(jobs, job{n, file, d})
		}
	}
	add("lamps", "lamps", "vbc", "SUN=0")
	add("sun", "lamps", "vc", "SUN=1")
	add("sky", "sky", "vc")
	add("gather", "gather", "pvc")
	add("ambient", "ambient", "pvc", "LAMP=0")
	add("weak", "ambient", "vc", "LAMP=1")
	add("buried", "buried", "c")
	add("prop_lamps", "props", "vbsc", "MODE=0")
	add("prop_sun", "props", "sc", "MODE=1")
	add("prop_sky", "props", "sc", "MODE=2")
	add("prop_bounce", "props", "pvsc", "MODE=3")
	add("shade_face", "shade", "c", "VERTS=0")
	add("shade_prop", "shade", "sc", "VERTS=1")
	add("spread", "spread", "")
	add("tally", "change", "", "MODE=0")
	add("leap", "change", "", "MODE=1")
	add("rays", "rays", "v", "COUNT=0")
	var wg sync.WaitGroup
	slots, bad := make(chan bool, 8), false
	for _, j := range jobs {
		wg.Add(1)
		go func() {
			defer wg.Done()
			slots <- true
			defer func() { <-slots }()
			a := []string{"-nologo", "-T", "cs_6_5", "-E", "main", "-O3", "-WX", "-Qstrip_debug", "-Fo", "shaders/" + j.name + ".dxil"}
			for _, d := range j.defs {
				a = append(a, "-D", d)
			}
			if out, err := exec.Command(dxc, append(a, "shaders/"+j.file+".hlsl")...).CombinedOutput(); err != nil {
				fmt.Printf("%s: %v\n%s\n", j.name, err, out)
				bad = true
				return
			}
			// An old dxc drops a search whose answer nobody asks for, and reading a search that never ran can hang a card.
			out, err := exec.Command(dxc, "-dumpbin", "shaders/"+j.name+".dxil").Output()
			waits := ""
			for _, l := range strings.Split(string(out), "\n") {
				switch {
				case strings.Contains(l, "call void @dx.op.rayQuery_TraceRayInline"):
					if waits != "" {
						err = errors.New("a search is started and never run")
					}
					waits = l
				case strings.Contains(l, "call i1 @dx.op.rayQuery_Proceed"):
					waits = ""
				case waits != "" && strings.Contains(l, "@dx.op.rayQuery_StateScalar"):
					err = errors.New("the answer of a search is read before it ran")
				}
			}
			if err != nil || waits != "" {
				fmt.Printf("%s: %v\n", j.name, err)
				bad = true
			}
		}()
	}
	wg.Wait()
	if bad {
		os.Exit(1)
	}
	fmt.Println(len(jobs), "shaders built")
}
