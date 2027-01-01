// mupdate swaps in a new Mallet once the old one has closed: mupdate <Mallet's folder> <process to wait for> [start [files to open]]
//
// The new files wait in <folder>/.update/new. The old ones go to <folder>/.update/old, and come back if anything fails.
package main

import (
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"time"
	"unsafe"
)

var (
	k         = syscall.NewLazyDLL("kernel32.dll")
	imageName = k.NewProc("QueryFullProcessImageNameW")
)

const query, sync, end = 0x1000, 0x100000, 1

// wait gives a process time to end by itself.
func wait(pid int, long time.Duration) error {
	h, err := syscall.OpenProcess(sync, false, uint32(pid))
	if err != nil {
		return nil // gone already
	}
	defer syscall.CloseHandle(h)
	if r, _ := syscall.WaitForSingleObject(h, uint32(long.Milliseconds())); r != 0 {
		return errors.New("Mallet did not close")
	}
	return nil
}

// clear ends what still runs from Mallet's folder, such as the small programs AI apps start. They hold no work.
func clear(home string) {
	s, err := syscall.CreateToolhelp32Snapshot(syscall.TH32CS_SNAPPROCESS, 0)
	if err != nil {
		return
	}
	defer syscall.CloseHandle(s)
	in, own := strings.ToLower(home)+`\`, uint32(os.Getpid())
	e := syscall.ProcessEntry32{Size: uint32(unsafe.Sizeof(syscall.ProcessEntry32{}))}
	for err = syscall.Process32First(s, &e); err == nil; err = syscall.Process32Next(s, &e) {
		if e.ProcessID == own || e.ProcessID == 0 {
			continue
		}
		h, err := syscall.OpenProcess(query|sync|end, false, e.ProcessID)
		if err != nil {
			continue
		}
		var b [32768]uint16
		n := uint32(len(b))
		if ok, _, _ := imageName.Call(uintptr(h), 0, uintptr(unsafe.Pointer(&b[0])), uintptr(unsafe.Pointer(&n))); ok != 0 && strings.HasPrefix(strings.ToLower(syscall.UTF16ToString(b[:n])), in) {
			syscall.TerminateProcess(h, 0)
			syscall.WaitForSingleObject(h, 5000)
		}
		syscall.CloseHandle(h)
	}
}

// move renames, and tries again for a while, since virus scanners hold new files for a moment.
func move(from, to string) (err error) {
	for range 40 {
		if err = os.Rename(from, to); err == nil || errors.Is(err, os.ErrNotExist) {
			return
		}
		time.Sleep(250 * time.Millisecond)
	}
	return
}

func swap(home string) (err error) {
	fresh, old := filepath.Join(home, ".update", "new"), filepath.Join(home, ".update", "old")
	l, err := os.ReadDir(fresh)
	if err != nil {
		return err
	}
	if _, err = os.Stat(filepath.Join(fresh, "Mallet.exe")); err != nil {
		return err
	}
	if err = os.RemoveAll(old); err != nil {
		return err
	}
	if err = os.Mkdir(old, 0o755); err != nil {
		return err
	}
	var undo []func() error
	defer func() {
		if err != nil {
			for i := len(undo) - 1; i >= 0; i-- {
				if e := undo[i](); e != nil {
					err = errors.Join(err, e)
				}
			}
		}
	}()
	// Only what the new version brings is replaced. Other files in the folder stay.
	for _, f := range l {
		at, next, kept := filepath.Join(home, f.Name()), filepath.Join(fresh, f.Name()), filepath.Join(old, f.Name())
		if _, e := os.Lstat(at); e == nil {
			if err = move(at, kept); err != nil {
				return err
			}
			undo = append(undo, func() error { return move(kept, at) })
		}
		if err = move(next, at); err != nil {
			return err
		}
		undo = append(undo, func() error { return move(at, next) })
	}
	return nil
}

func main() {
	if len(os.Args) < 3 {
		fmt.Fprintln(os.Stderr, "mupdate <folder> <process> [start [files]]")
		os.Exit(2)
	}
	home, _ := filepath.Abs(os.Args[1])
	pid, _ := strconv.Atoi(os.Args[2])
	err := wait(pid, time.Minute)
	if err == nil {
		clear(home)
		err = swap(home)
	}
	if err == nil {
		// Windows' list of apps shows the version, when Mallet came from its setup app.
		c := exec.Command(filepath.Join(home, "resources", "app", "dist", "msetup.exe"), "refresh")
		c.Dir = os.TempDir()
		c.Run()
	}
	if err != nil {
		os.WriteFile(filepath.Join(home, ".update", "failed.txt"), []byte(err.Error()), 0o644)
	}
	if len(os.Args) > 3 && os.Args[3] == "start" {
		c := exec.Command(filepath.Join(home, "Mallet.exe"), os.Args[4:]...)
		c.Dir = home
		if e := c.Start(); e != nil {
			err = errors.Join(err, e)
		}
	}
	if err != nil {
		os.Exit(1)
	}
}
