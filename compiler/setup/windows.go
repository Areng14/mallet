package main

// What msetup needs from Windows: processes, the registry, shortcuts and choosing a folder.

import (
	"errors"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync/atomic"
	"syscall"
	"time"
	"unsafe"
)

var (
	kernel    = syscall.NewLazyDLL("kernel32.dll")
	advapi    = syscall.NewLazyDLL("advapi32.dll")
	ole       = syscall.NewLazyDLL("ole32.dll")
	shell     = syscall.NewLazyDLL("shell32.dll")
	imageName = kernel.NewProc("QueryFullProcessImageNameW")
	create    = advapi.NewProc("RegCreateKeyExW")
	set       = advapi.NewProc("RegSetValueExW")
	get       = advapi.NewProc("RegGetValueW")
	deltree   = advapi.NewProc("RegDeleteTreeW")
	delvalue  = advapi.NewProc("RegDeleteKeyValueW")
	coInit    = ole.NewProc("CoInitializeEx")
	coCreate  = ole.NewProc("CoCreateInstance")
	coFree    = ole.NewProc("CoTaskMemFree")
	knownPath = shell.NewProc("SHGetKnownFolderPath")
	notify    = shell.NewProc("SHChangeNotify")
)

const user = uintptr(syscall.HKEY_CURRENT_USER)

func wide(s string) *uint16 {
	p, err := syscall.UTF16PtrFromString(s)
	if err != nil {
		p, _ = syscall.UTF16PtrFromString("")
	}
	return p
}

var (
	hold   [256]*uint16
	holder atomic.Uint32
)

// ptr hands text to Windows. The last ones are held on to, or Go could reuse their memory while Windows still reads it.
func ptr(s string) uintptr {
	w := wide(s)
	hold[holder.Add(1)%256] = w
	return uintptr(unsafe.Pointer(w))
}

// each goes through the programs that run from a folder. f gets the path and a handle that can end it.
func each(home string, f func(path string, h syscall.Handle)) {
	s, err := syscall.CreateToolhelp32Snapshot(syscall.TH32CS_SNAPPROCESS, 0)
	if err != nil {
		return
	}
	defer syscall.CloseHandle(s)
	in, own := strings.ToLower(filepath.Clean(home))+`\`, uint32(os.Getpid())
	e := syscall.ProcessEntry32{Size: uint32(unsafe.Sizeof(syscall.ProcessEntry32{}))}
	for err = syscall.Process32First(s, &e); err == nil; err = syscall.Process32Next(s, &e) {
		if e.ProcessID == 0 || e.ProcessID == own {
			continue
		}
		h, err := syscall.OpenProcess(0x1000|0x100000|1, false, e.ProcessID)
		if err != nil {
			continue
		}
		var b [32768]uint16
		n := uint32(len(b))
		if ok, _, _ := imageName.Call(uintptr(h), 0, uintptr(unsafe.Pointer(&b[0])), uintptr(unsafe.Pointer(&n))); ok != 0 {
			if p := strings.ToLower(syscall.UTF16ToString(b[:n])); strings.HasPrefix(p, in) {
				f(p, h)
			}
		}
		syscall.CloseHandle(h)
	}
}

// running says whether Mallet itself is open, which may hold unsaved work.
func running(home string) (yes bool) {
	exe := strings.ToLower(filepath.Join(home, "Mallet.exe"))
	each(home, func(p string, _ syscall.Handle) { yes = yes || p == exe })
	return
}

// endHelpers ends the small programs AI apps start from Mallet's folder. They hold no work.
func endHelpers(home string) {
	each(home, func(_ string, h syscall.Handle) { syscall.TerminateProcess(h, 0); syscall.WaitForSingleObject(h, 5000) })
}

// remove tries for a while, since virus scanners hold files for a moment.
func remove(p string) (err error) {
	for range 20 {
		if err = os.RemoveAll(p); err == nil {
			return
		}
		time.Sleep(250 * time.Millisecond)
	}
	return
}

func regPut(key, name string, kind uintptr, data unsafe.Pointer, size int) error {
	var h uintptr
	if r, _, _ := create.Call(user, ptr(key), 0, 0, 0, syscall.KEY_WRITE, 0, uintptr(unsafe.Pointer(&h)), 0); r != 0 {
		return syscall.Errno(r)
	}
	defer syscall.RegCloseKey(syscall.Handle(h))
	if r, _, _ := set.Call(h, ptr(name), 0, kind, uintptr(data), uintptr(size)); r != 0 {
		return syscall.Errno(r)
	}
	return nil
}
func regSet(key, name, v string) error {
	u, err := syscall.UTF16FromString(v)
	if err != nil {
		return err
	}
	return regPut(key, name, syscall.REG_SZ, unsafe.Pointer(&u[0]), len(u)*2)
}
func regSetNumber(key, name string, v uint32) error {
	return regPut(key, name, syscall.REG_DWORD, unsafe.Pointer(&v), 4)
}
func regGet(key, name string) string {
	var b [4096]uint16
	n := uint32(len(b) * 2)
	if r, _, _ := get.Call(user, ptr(key), ptr(name), 2, 0, uintptr(unsafe.Pointer(&b[0])), uintptr(unsafe.Pointer(&n))); r != 0 {
		return ""
	}
	return syscall.UTF16ToString(b[:])
}
func regDelete(key string) {
	if deltree.Call(user, ptr(key)); key != "" {
		advapi.NewProc("RegDeleteKeyW").Call(user, ptr(key))
	}
}
func regDrop(key, name string) { delvalue.Call(user, ptr(key), ptr(name)) }

func guid(a uint32, b, c uint16, d ...byte) *syscall.GUID {
	g := &syscall.GUID{Data1: a, Data2: b, Data3: c}
	copy(g.Data4[:], d)
	return g
}

var (
	folderPrograms = guid(0xA77F5D77, 0x2E2B, 0x44C3, 0xA6, 0xA2, 0xAB, 0xA6, 0x01, 0x05, 0x4A, 0x51)
	folderDesktop  = guid(0xB4BFCC3A, 0xDB2C, 0x424C, 0xB0, 0x29, 0x7F, 0xE9, 0x9A, 0x87, 0xC6, 0x41)
	clsidLink      = guid(0x00021401, 0, 0, 0xC0, 0, 0, 0, 0, 0, 0, 0x46)
	iidLink        = guid(0x000214F9, 0, 0, 0xC0, 0, 0, 0, 0, 0, 0, 0x46)
	iidFile        = guid(0x0000010B, 0, 0, 0xC0, 0, 0, 0, 0, 0, 0, 0x46)
	iidStore       = guid(0x886D8EEB, 0x8CF2, 0x4446, 0x8D, 0x02, 0xCD, 0xBA, 0x1D, 0xBD, 0xCF, 0x99)
	clsidOpen      = guid(0xDC1C5A9C, 0xE88A, 0x4DDE, 0xA5, 0xA1, 0x60, 0xF8, 0x2A, 0x20, 0xAE, 0xF7)
	iidOpen        = guid(0xD57C7288, 0xD4AD, 0x4768, 0xBE, 0x02, 0x9D, 0x96, 0x95, 0x32, 0xD9, 0x60)
)

// com is a Windows object, whose functions have numbers instead of names.
type com struct{ table *[32]uintptr }

//go:uintptrescapes
func (o *com) call(n int, args ...uintptr) error {
	r, _, _ := syscall.SyscallN(o.table[n], append([]uintptr{uintptr(unsafe.Pointer(o))}, args...)...)
	if int32(r) < 0 {
		return syscall.Errno(uint32(r))
	}
	return nil
}
func (o *com) free() { o.call(2) }
func (o *com) as(iid *syscall.GUID) (p *com, err error) {
	err = o.call(0, uintptr(unsafe.Pointer(iid)), uintptr(unsafe.Pointer(&p)))
	return
}
func object(class, iid *syscall.GUID) (o *com, err error) {
	coInit.Call(0, 2)
	if r, _, _ := coCreate.Call(uintptr(unsafe.Pointer(class)), 0, 1, uintptr(unsafe.Pointer(iid)), uintptr(unsafe.Pointer(&o))); int32(r) < 0 {
		return nil, syscall.Errno(uint32(r))
	}
	return
}
func text(p *uint16) string {
	if p == nil {
		return ""
	}
	return syscall.UTF16ToString(unsafe.Slice(p, 32768)[:length(p)])
}
func length(p *uint16) (n int) {
	for *(*uint16)(unsafe.Add(unsafe.Pointer(p), n*2)) != 0 {
		n++
	}
	return
}

func known(id *syscall.GUID) string {
	var p *uint16
	if r, _, _ := knownPath.Call(uintptr(unsafe.Pointer(id)), 0, 0, uintptr(unsafe.Pointer(&p))); int32(r) < 0 {
		return ""
	}
	defer coFree.Call(uintptr(unsafe.Pointer(p)))
	return text(p)
}

func shortcut(at, exe string) error {
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	if !filepath.IsAbs(at) {
		return errors.New("Windows did not say where the Start menu is.")
	}
	if err := os.MkdirAll(filepath.Dir(at), 0o755); err != nil {
		return err
	}
	l, err := object(clsidLink, iidLink)
	if err != nil {
		return err
	}
	defer l.free()
	if err = errors.Join(l.call(20, ptr(exe)), l.call(9, ptr(filepath.Dir(exe)))); err != nil {
		return err
	}
	// The name Mallet gives its windows, so that they join this shortcut when it is pinned to the taskbar.
	if s, err := l.as(iidStore); err == nil {
		key := struct {
			g syscall.GUID
			n uint32
		}{*guid(0x9F4C2855, 0x9F79, 0x4B39, 0xA8, 0xD0, 0xE1, 0xD4, 0x2D, 0xE1, 0xD5, 0xF3), 5}
		v := struct {
			kind uint64
			s    *uint16
			_    uintptr
		}{31, wide("Mallet"), 0}
		s.call(6, uintptr(unsafe.Pointer(&key)), uintptr(unsafe.Pointer(&v)))
		s.call(7)
		s.free()
	}
	f, err := l.as(iidFile)
	if err != nil {
		return err
	}
	defer f.free()
	err = f.call(6, ptr(at), 1)
	notify.Call(0x08000000, 0, 0, 0)
	return err
}

// target is what a shortcut opens.
func target(at string) string {
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	l, err := object(clsidLink, iidLink)
	if err != nil {
		return ""
	}
	defer l.free()
	f, err := l.as(iidFile)
	if err != nil {
		return ""
	}
	defer f.free()
	var b [1024]uint16
	if f.call(5, ptr(at), 0) != nil || l.call(3, uintptr(unsafe.Pointer(&b[0])), uintptr(len(b)), 0, 0) != nil {
		return ""
	}
	return syscall.UTF16ToString(b[:])
}

// chooseFolder gives "" when the user changed their mind.
func chooseFolder(window uintptr) string {
	d, err := object(clsidOpen, iidOpen)
	if err != nil {
		return ""
	}
	defer d.free()
	var o uint32
	d.call(10, uintptr(unsafe.Pointer(&o)))
	d.call(9, uintptr(o|0x20|0x40)) // folders, and only real ones
	d.call(17, ptr("Where to put Mallet"))
	if d.call(3, window) != nil {
		return ""
	}
	var i *com
	if d.call(20, uintptr(unsafe.Pointer(&i))) != nil || i == nil {
		return ""
	}
	defer i.free()
	var p *uint16
	if i.call(5, 0x80058000, uintptr(unsafe.Pointer(&p))) != nil {
		return ""
	}
	defer coFree.Call(uintptr(unsafe.Pointer(p)))
	return text(p)
}

// freeAt is how much fits on the disk of a folder, which may not be there yet.
func freeAt(dir string) (n uint64, ok bool) {
	if !filepath.IsAbs(dir) {
		return
	}
	for !exists(dir) && filepath.Dir(dir) != dir {
		dir = filepath.Dir(dir)
	}
	r, _, _ := kernel.NewProc("GetDiskFreeSpaceExW").Call(ptr(dir), uintptr(unsafe.Pointer(&n)), 0, 0)
	return n, r != 0
}
