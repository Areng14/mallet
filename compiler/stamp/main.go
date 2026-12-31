// mstamp prints two fingerprints of a game's loose files, from their names, sizes and dates: one of all files the
// compile steps could read, and one of only those that light depends on. The folders come in on standard input, one a line.
package main

import (
	"bufio"
	"crypto/sha1"
	"fmt"
	"hash"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
)

// Written while playing or compiling, or mounted as folders of their own.
var skip = regexp.MustCompile(`(?i)^(maps|save|saves|bin|screenshots|demos|replay|download|downloads|logs|crashes|media|puzzles|workshop|addons|custom)$`)

// The game writes these whenever it runs.
var own = regexp.MustCompile(`(?i)^(config.*|banned_.*)$|\.(txt|vdf|kv|dat|bin|log|json|cache)$`)
var lit = regexp.MustCompile(`(?i)^(materials|models)$`)

type part struct {
	name  string
	light bool
	sum   []byte
}

func add(h hash.Hash, rel string, e os.DirEntry) error {
	i, err := e.Info()
	if err != nil {
		return err
	}
	fmt.Fprintf(h, "%s|%d|%d\n", rel, i.Size(), i.ModTime().UnixNano())
	return nil
}

// stamp covers one folder and everything below it.
func stamp(root string) ([]part, error) {
	var mu sync.Mutex
	var wg sync.WaitGroup
	var parts []part
	var first error
	gate := make(chan struct{}, 16)
	var walk func(dir, rel string, light, top bool)
	walk = func(dir, rel string, light, top bool) {
		defer wg.Done()
		gate <- struct{}{}
		list, err := os.ReadDir(dir)
		h, r := sha1.New(), sha1.New()
		for _, e := range list {
			if err != nil {
				break
			}
			n := strings.ToLower(e.Name())
			switch {
			case e.IsDir():
				if !top || !skip.MatchString(n) {
					wg.Add(1)
					go walk(filepath.Join(dir, e.Name()), rel+n+"/", light || top && lit.MatchString(n), false)
				}
			case strings.HasPrefix(rel, "cfg/") && own.MatchString(n):
			case !top:
				err = add(h, n, e)
			case strings.HasSuffix(n, ".rad"):
				err = add(r, n, e)
			case n == "gameinfo.txt":
				err = add(h, n, e)
			}
		}
		<-gate
		mu.Lock()
		defer mu.Unlock()
		if err != nil && first == nil {
			first = err
		}
		parts = append(parts, part{rel, light, h.Sum(nil)})
		if top {
			parts = append(parts, part{"*.rad", true, r.Sum(nil)})
		}
	}
	wg.Add(1)
	walk(root, "", false, true)
	wg.Wait()
	sort.Slice(parts, func(i, j int) bool { return parts[i].name < parts[j].name })
	return parts, first
}

func main() {
	all, light := sha1.New(), sha1.New()
	in := bufio.NewScanner(os.Stdin)
	for in.Scan() {
		parts, err := stamp(in.Text())
		if err != nil {
			fmt.Fprintln(os.Stderr, err)
			os.Exit(1)
		}
		fmt.Fprintf(all, "folder %s\n", in.Text())
		fmt.Fprintf(light, "folder %s\n", in.Text())
		for _, p := range parts {
			fmt.Fprintf(all, "%s %x\n", p.name, p.sum)
			if p.light {
				fmt.Fprintf(light, "%s %x\n", p.name, p.sum)
			}
		}
	}
	if in.Err() != nil {
		fmt.Fprintln(os.Stderr, in.Err())
		os.Exit(1)
	}
	fmt.Printf("%x %x\n", all.Sum(nil), light.Sum(nil))
}
