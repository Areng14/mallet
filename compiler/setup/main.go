// msetup installs and uninstalls Mallet, for one Windows user and without administrator rights.
//
//	Mallet-1.2.3-setup.exe [/S] [/D=folder]   this program with Mallet's .zip behind it. /S asks nothing.
//	msetup uninstall [/S]                     the copy inside Mallet, which Windows starts from its list of apps
//	msetup refresh                            tells that list about a new version, after an update
package main

import (
	"archive/zip"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync/atomic"
	"syscall"
)

const (
	entry = `Microsoft\Windows\CurrentVersion\Uninstall\Mallet`
	inner = `resources\app\dist\msetup.exe`
)

var errStopped = errors.New("stopped")

// stage is a folder that stands in for the Start menu and the desktop, with registry keys of its own. Only for tests.
var stage = os.Getenv("MALLET_SETUP_TEST")

func software(key string) string {
	if stage != "" {
		return `Software\MalletSetupTest\` + key
	}
	return `Software\` + key
}
func shortcuts() (menu, desktop string) {
	if stage != "" {
		return filepath.Join(stage, "menu", "Mallet.lnk"), filepath.Join(stage, "desktop", "Mallet.lnk")
	}
	return filepath.Join(known(folderPrograms), "Mallet.lnk"), filepath.Join(known(folderDesktop), "Mallet.lnk")
}

func versionIn(home string) string {
	var p struct{ Version string }
	b, err := os.ReadFile(filepath.Join(home, "resources", "app", "package.json"))
	if err != nil || json.Unmarshal(b, &p) != nil {
		return ""
	}
	return p.Version
}
func exists(p string) bool { _, err := os.Lstat(p); return err == nil }
func same(a, b string) bool {
	return strings.EqualFold(filepath.Clean(a), filepath.Clean(b))
}

// isMallet says whether a folder holds Mallet and not something else.
func isMallet(home string) bool {
	return exists(filepath.Join(home, "Mallet.exe")) && versionIn(home) != ""
}

// homeIn gives Mallet a folder of its own inside the one that was chosen, unless that is Mallet's or an empty one called Mallet.
func homeIn(dir string) string {
	if isMallet(dir) || strings.EqualFold(filepath.Base(dir), "Mallet") {
		return dir
	}
	return filepath.Join(dir, "Mallet")
}

// usual is where Mallet is now, or where it goes the first time.
func usual() string {
	if d := regGet(software(entry), "InstallLocation"); d != "" && isMallet(d) {
		return d
	}
	return filepath.Join(os.Getenv("LOCALAPPDATA"), "Programs", "Mallet")
}

type payload struct {
	file    *os.File
	zip     *zip.Reader
	version string
	size    uint64
}

// open finds the .zip behind this program.
func open(exe string) (*payload, error) {
	f, err := os.Open(exe)
	if err != nil {
		return nil, err
	}
	i, err := f.Stat()
	if err != nil {
		return nil, err
	}
	z, err := zip.NewReader(f, i.Size())
	if err != nil {
		f.Close()
		return nil, err
	}
	p := &payload{file: f, zip: z}
	for _, e := range z.File {
		p.size += e.UncompressedSize64
		if e.Name == "Mallet/resources/app/package.json" {
			if r, err := e.Open(); err == nil {
				var j struct{ Version string }
				json.NewDecoder(r).Decode(&j)
				r.Close()
				p.version = j.Version
			}
		}
	}
	if p.version == "" {
		f.Close()
		return nil, errors.New("this file is not complete")
	}
	return p, nil
}

func (p *payload) unpack(to string, done func(uint64) bool) error {
	var at uint64
	buf := make([]byte, 1<<20)
	for _, e := range p.zip.File {
		name, ok := strings.CutPrefix(e.Name, "Mallet/")
		if !ok || name == "" {
			continue
		}
		local := filepath.FromSlash(strings.TrimSuffix(name, "/"))
		if !filepath.IsLocal(local) {
			return fmt.Errorf("this file is damaged")
		}
		out := filepath.Join(to, local)
		if strings.HasSuffix(name, "/") {
			if err := os.MkdirAll(out, 0o755); err != nil {
				return err
			}
			continue
		}
		if err := os.MkdirAll(filepath.Dir(out), 0o755); err != nil {
			return err
		}
		if err := one(e, out, buf, func(n int) bool { at += uint64(n); return done(at) }); err != nil {
			return err
		}
	}
	return nil
}
func one(e *zip.File, out string, buf []byte, more func(int) bool) error {
	r, err := e.Open()
	if err != nil {
		return err
	}
	defer r.Close()
	w, err := os.Create(out)
	if err != nil {
		return err
	}
	defer w.Close()
	for {
		n, err := r.Read(buf)
		if n > 0 {
			if _, e := w.Write(buf[:n]); e != nil {
				return e
			}
			if !more(n) {
				return errStopped
			}
		}
		if err == io.EOF {
			return w.Close()
		}
		if err != nil {
			return err
		}
	}
}

// job is an install that is going on.
type job struct {
	part atomic.Uint64 // of 1000
	stop atomic.Bool
	late atomic.Bool // too late to stop
}

// fits says what is wrong with a folder for Mallet.
func fits(home string) error {
	if !isMallet(home) {
		if l, err := os.ReadDir(home); err == nil && len(l) > 0 {
			return errors.New("There are other files in " + home + ". Choose another folder.")
		}
	}
	return nil
}

// links says which shortcuts to make: the ones there are, or only the Start menu's the first time.
func links(home string) (menu, desktop bool) {
	if !isMallet(home) {
		return true, false
	}
	m, d := shortcuts()
	exe := filepath.Join(home, "Mallet.exe")
	return same(target(m), exe), same(target(d), exe)
}

// install puts Mallet in its folder. Files of an older version are only replaced once everything is unpacked.
func install(p *payload, home string, menu, desktop bool, j *job) (err error) {
	if err = fits(home); err != nil {
		return err
	}
	was := exists(home)
	box := filepath.Join(home, ".update")
	fresh := filepath.Join(box, "new")
	if err = os.MkdirAll(box, 0o755); err != nil {
		return errors.New("Mallet can't be put in " + home + ". Choose another folder.")
	}
	defer func() {
		os.RemoveAll(box)
		if err != nil && !was {
			os.Remove(home) // only when it is empty
		}
	}()
	if err = os.RemoveAll(fresh); err != nil {
		return err
	}
	if err = p.unpack(fresh, func(n uint64) bool { j.part.Store(n * 1000 / max(p.size, 1)); return !j.stop.Load() }); err != nil {
		return err
	}
	j.late.Store(true)
	if j.stop.Load() {
		return errStopped
	}
	// The updater already knows how to swap versions, and how to go back when that fails.
	up := filepath.Join(box, "mupdate.exe")
	if err = copyFile(filepath.Join(fresh, "resources", "app", "dist", "mupdate.exe"), up); err != nil {
		return err
	}
	if err = quiet(up, home, "0").Run(); err != nil {
		if b, e := os.ReadFile(filepath.Join(box, "failed.txt")); e == nil {
			return errors.New(string(b))
		}
		return err
	}
	return enlist(home, menu, desktop)
}

// enlist adds Mallet to the Start menu and to Windows' list of apps.
func enlist(home string, menu, desktop bool) error {
	exe := filepath.Join(home, "Mallet.exe")
	m, d := shortcuts()
	for at, on := range map[string]bool{m: menu, d: desktop} {
		if on {
			if err := shortcut(at, exe); err != nil {
				return err
			}
		} else if same(target(at), exe) {
			os.Remove(at)
		}
	}
	un := `"` + filepath.Join(home, inner) + `" uninstall`
	k := software(entry)
	for _, v := range [][2]string{{"DisplayName", "Mallet"}, {"Publisher", "Mallet"}, {"InstallLocation", home}, {"DisplayIcon", exe}, {"UninstallString", un}, {"QuietUninstallString", un + " /S"}} {
		if err := regSet(k, v[0], v[1]); err != nil {
			return err
		}
	}
	regSetNumber(k, "NoModify", 1)
	regSetNumber(k, "NoRepair", 1)
	return refresh(home)
}

// refresh writes down which version is there and how big it is.
func refresh(home string) error {
	k := software(entry)
	if !same(regGet(k, "InstallLocation"), home) {
		return nil
	}
	var size int64
	for _, n := range parts(home) {
		filepath.Walk(filepath.Join(home, n), func(_ string, i os.FileInfo, err error) error {
			if err == nil && !i.IsDir() {
				size += i.Size()
			}
			return nil
		})
	}
	regSetNumber(k, "EstimatedSize", uint32(size>>10))
	return regSet(k, "DisplayVersion", versionIn(home))
}

// parts lists what in the folder is Mallet's own. Anything else there is the user's.
func parts(home string) (l []string) {
	b, _ := os.ReadFile(filepath.Join(home, "resources", "app", "files.txt"))
	for _, n := range strings.Split(string(b), "\n") {
		if n = strings.TrimSpace(n); n != "" && n != "." && filepath.IsLocal(n) && !strings.ContainsAny(n, `/\`) {
			l = append(l, n)
		}
	}
	return
}

// uninstall deletes Mallet. Maps, prefabs and settings stay.
func uninstall(home string) error {
	l := parts(home)
	if !isMallet(home) || len(l) == 0 {
		return errors.New("Mallet is not in " + home + " any more.")
	}
	endHelpers(home)
	// The program goes first. While something holds it, nothing else is touched.
	if err := remove(filepath.Join(home, "Mallet.exe")); err != nil {
		return err
	}
	var bad error
	// The list itself is in resources, so that goes last.
	for _, n := range append(l, ".update") {
		if !strings.EqualFold(n, "resources") {
			bad = errors.Join(bad, remove(filepath.Join(home, n)))
		}
	}
	bad = errors.Join(bad, remove(filepath.Join(home, "resources")))
	os.Remove(home) // stays when the user keeps something in it
	menu, desk := shortcuts()
	for _, s := range []string{menu, desk} {
		if same(target(s), filepath.Join(home, "Mallet.exe")) {
			os.Remove(s)
		}
	}
	if same(regGet(software(entry), "InstallLocation"), home) {
		regDelete(software(entry))
	}
	closeFiles(home)
	return bad
}

// closeFiles lets maps open with what they opened with before Mallet, as electron/assoc.ts does.
func closeFiles(home string) {
	c := software(`Classes\`)
	if !strings.Contains(strings.ToLower(regGet(c+`Mallet.Map\shell\open\command`, "")), strings.ToLower(filepath.Join(home, "Mallet.exe"))) {
		return
	}
	for _, x := range [][2]string{{".vmf", "Mallet.Map"}, {".mallet", "Mallet.Project"}} {
		if regGet(c+x[0], "") == x[1] {
			if was := regGet(software(`Mallet\Before`), x[0]); was != "" {
				regSet(c+x[0], "", was)
			} else {
				regDrop(c+x[0], "")
			}
		}
		regDrop(c+x[0]+`\OpenWithProgids`, x[1])
		regDelete(c + x[1])
	}
	regDrop(software("RegisteredApplications"), "Mallet")
	regDelete(software("Mallet"))
}

func copyFile(from, to string) error {
	b, err := os.ReadFile(from)
	if err != nil {
		return err
	}
	return os.WriteFile(to, b, 0o755)
}
func quiet(exe string, args ...string) *exec.Cmd {
	c := exec.Command(exe, args...)
	c.Dir = os.TempDir()
	c.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
	return c
}
func start(home string) {
	c := exec.Command(filepath.Join(home, "Mallet.exe"))
	c.Dir = home
	c.Start()
}

func main() {
	silent, home, what := false, "", ""
	for _, a := range os.Args[1:] {
		switch {
		case strings.EqualFold(a, "/S"):
			silent = true
		case len(a) > 3 && strings.EqualFold(a[:3], "/D="):
			home, _ = filepath.Abs(a[3:])
		case a == "uninstall" || a == "refresh":
			what = a
		}
	}
	exe, err := os.Executable()
	if err != nil {
		os.Exit(1)
	}
	own := filepath.Clean(filepath.Join(filepath.Dir(exe), "..", "..", "..")) // when it is the copy inside Mallet
	switch what {
	case "refresh":
		err = refresh(own)
	case "uninstall":
		if home == "" {
			// A program can't delete itself, so a copy outside the folder does it.
			if !isMallet(own) {
				os.Exit(1)
			}
			d, e := os.MkdirTemp("", "mallet-uninstall-")
			if e != nil {
				os.Exit(1)
			}
			to := filepath.Join(d, "msetup.exe")
			if copyFile(exe, to) != nil {
				os.Exit(1)
			}
			args := []string{"uninstall", "/D=" + own}
			if silent {
				args = append(args, "/S")
			}
			c := exec.Command(to, args...)
			c.Dir = os.TempDir()
			if c.Start() != nil {
				os.Exit(1)
			}
			return
		}
		if !silent {
			askUninstall(home)
			return
		}
		if running(home) {
			err = errors.New("Mallet is open")
		} else {
			err = uninstall(home)
		}
	default:
		p, e := open(exe)
		if !silent {
			runWizard(p, home)
			return
		}
		if err = e; err == nil {
			if home == "" {
				home = usual()
			}
			if running(home) {
				err = errors.New("Mallet is open")
			} else {
				menu, desktop := links(home)
				err = install(p, home, menu, desktop, &job{})
			}
		}
	}
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}
