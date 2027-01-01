package main

import (
	"os"
	"path/filepath"
	"testing"
)

func put(t *testing.T, p, s string) {
	t.Helper()
	os.MkdirAll(filepath.Dir(p), 0o755)
	if err := os.WriteFile(p, []byte(s), 0o644); err != nil {
		t.Fatal(err)
	}
}
func is(t *testing.T, p, want string) {
	t.Helper()
	if b, _ := os.ReadFile(p); string(b) != want {
		t.Errorf("%s holds %q, want %q", p, b, want)
	}
}
func folder(t *testing.T) string {
	h := t.TempDir()
	put(t, h+"/Mallet.exe", "old")
	put(t, h+"/resources/app/a", "old")
	put(t, h+"/resources/app/gone", "old")
	put(t, h+"/my map.vmf", "mine")
	put(t, h+"/.update/new/Mallet.exe", "new")
	put(t, h+"/.update/new/resources/app/a", "new")
	put(t, h+"/.update/new/added.dll", "new")
	return h
}

func TestSwap(t *testing.T) {
	h := folder(t)
	if err := swap(h); err != nil {
		t.Fatal(err)
	}
	is(t, h+"/Mallet.exe", "new")
	is(t, h+"/resources/app/a", "new")
	is(t, h+"/resources/app/gone", "")
	is(t, h+"/added.dll", "new")
	is(t, h+"/my map.vmf", "mine")
}

// A file that something holds open stops the swap, and everything goes back.
func TestHeld(t *testing.T) {
	h := folder(t)
	f, err := os.Open(h + "/resources/app/a")
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	if swap(h) == nil {
		t.Fatal("swapped although a file was held")
	}
	is(t, h+"/Mallet.exe", "old")
	is(t, h+"/resources/app/a", "old")
	is(t, h+"/added.dll", "")
	is(t, h+"/.update/new/Mallet.exe", "new")
}

func TestNothingNew(t *testing.T) {
	h := folder(t)
	os.Remove(h + "/.update/new/Mallet.exe")
	if swap(h) == nil {
		t.Fatal("swapped in a folder without Mallet")
	}
	is(t, h+"/Mallet.exe", "old")
}
