package main

import (
	"archive/zip"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

func put(t *testing.T, p, s string) {
	t.Helper()
	os.MkdirAll(filepath.Dir(p), 0o755)
	if err := os.WriteFile(p, []byte(s), 0o644); err != nil {
		t.Fatal(err)
	}
}

// pack makes a setup file: some program, and a .zip behind it.
func pack(t *testing.T, version string, more map[string]string) *payload {
	t.Helper()
	up := filepath.Join(t.TempDir(), "mupdate.exe")
	if b, err := exec.Command("go", "build", "-C", "../update", "-o", up, ".").CombinedOutput(); err != nil {
		t.Fatal(string(b))
	}
	tool, _ := os.ReadFile(up)
	at := filepath.Join(t.TempDir(), "setup.exe")
	f, _ := os.Create(at)
	f.WriteString("a program")
	z := zip.NewWriter(f)
	all := map[string]string{"Mallet.exe": "exe " + version, "resources/app/package.json": `{"version":"` + version + `"}`, "resources/app/files.txt": "Mallet.exe\nresources\n../outside\n", "resources/app/dist/mupdate.exe": string(tool)}
	for n, s := range more {
		all[n] = s
	}
	for n, s := range all {
		w, _ := z.Create("Mallet/" + n)
		w.Write([]byte(s))
	}
	z.Close()
	f.Close()
	p, err := open(at)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { p.file.Close() })
	return p
}
func sandbox(t *testing.T) string {
	stage = t.TempDir()
	regDelete(`Software\MalletSetupTest`)
	t.Cleanup(func() { regDelete(`Software\MalletSetupTest`); stage = "" })
	return filepath.Join(stage, "Mallet")
}

func TestInstallAndUninstall(t *testing.T) {
	home := sandbox(t)
	p := pack(t, "1.0.0", nil)
	if err := install(p, home, true, true, &job{}); err != nil {
		t.Fatal(err)
	}
	menu, desk := shortcuts()
	for _, s := range []string{menu, desk} {
		if !same(target(s), filepath.Join(home, "Mallet.exe")) {
			t.Errorf("%s opens %q", s, target(s))
		}
	}
	if v := regGet(software(entry), "DisplayVersion"); v != "1.0.0" {
		t.Errorf("version %q", v)
	}
	put(t, home+"/my map.vmf", "mine")
	put(t, filepath.Dir(home)+"/outside", "not Mallet's")
	if err := install(pack(t, "1.1.0", nil), home, false, true, &job{}); err != nil {
		t.Fatal(err)
	}
	if v := regGet(software(entry), "DisplayVersion"); v != "1.1.0" || versionIn(home) != v {
		t.Errorf("version %q", v)
	}
	if m, d := links(home); m || !d {
		t.Error("the shortcuts are not the chosen ones", m, d)
	}
	if err := uninstall(home); err != nil {
		t.Fatal(err)
	}
	if l, _ := os.ReadDir(home); len(l) != 1 || l[0].Name() != "my map.vmf" {
		t.Errorf("left %v", l)
	}
	if exists(menu) || exists(desk) || regGet(software(entry), "DisplayName") != "" || !exists(filepath.Dir(home)+"/outside") {
		t.Error("not everything went, or too much")
	}
}

func TestRefuses(t *testing.T) {
	home := sandbox(t)
	p := pack(t, "1.0.0", nil)
	put(t, home+"/photo.jpg", "mine")
	if err := install(p, home, true, false, &job{}); err == nil || !strings.Contains(err.Error(), "other files") {
		t.Errorf("a folder with other files: %v", err)
	}
	if err := uninstall(home); err == nil || !exists(home+"/photo.jpg") {
		t.Error("it uninstalled something that is not Mallet")
	}
	j, two := &job{}, filepath.Join(filepath.Dir(home), "two", "Mallet")
	j.stop.Store(true)
	if err := install(p, two, true, false, j); err != errStopped || exists(two) {
		t.Errorf("stopped: %v, folder left %v", err, exists(two))
	}
	if err := install(pack(t, "1.0.0", map[string]string{"../../evil.txt": "x"}), two, true, false, &job{}); err == nil || exists(filepath.Join(filepath.Dir(home), "evil.txt")) {
		t.Errorf("a path that leads out: %v", err)
	}
}

func TestHomeIn(t *testing.T) {
	if d := homeIn(`C:\Games`); d != `C:\Games\Mallet` {
		t.Error(d)
	}
	if d := homeIn(`C:\Games\mallet`); d != `C:\Games\mallet` {
		t.Error(d)
	}
}
