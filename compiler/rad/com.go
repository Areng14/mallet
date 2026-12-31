//go:build windows

package main

import (
	"errors"
	"fmt"
	"syscall"
	"unsafe"
)

// Just enough of COM and Direct3D 12 to trace rays, called straight through the system's own libraries.
// The numbers of methods are their places in the interfaces of the Windows SDK's d3d12.h and dxgi1_4.h.

type guid struct {
	a    uint32
	b, c uint16
	d    [8]byte
}

var (
	iidFactory4  = guid{0x1bc6ea02, 0xef36, 0x464f, [8]byte{0xbf, 0x0c, 0x21, 0xca, 0x39, 0xe5, 0x16, 0x8a}}
	iidAdapter3  = guid{0x645967a4, 0x1392, 0x4310, [8]byte{0xa7, 0x98, 0x80, 0x53, 0xce, 0x3e, 0x93, 0xfd}}
	iidAdapter1  = guid{0x29038f61, 0x3839, 0x4626, [8]byte{0x91, 0xfd, 0x08, 0x68, 0x79, 0x01, 0x1a, 0x05}}
	iidDXGIDev   = guid{0x54ec77fa, 0x1377, 0x44e6, [8]byte{0x8c, 0x32, 0x88, 0xfd, 0x5f, 0x44, 0xc8, 0x4c}}
	iidDevice5   = guid{0x8b4f173b, 0x2fea, 0x4b80, [8]byte{0x8f, 0x58, 0x43, 0x07, 0x19, 0x1a, 0xb9, 0x5d}}
	iidList4     = guid{0x8754318e, 0xd3a9, 0x4541, [8]byte{0x98, 0xcf, 0x64, 0x5b, 0x50, 0xdc, 0x48, 0x74}}
	iidResource  = guid{0x696442be, 0xa72e, 0x4059, [8]byte{0xbc, 0x79, 0x5b, 0x5c, 0x98, 0x04, 0x0f, 0xad}}
	iidQueue     = guid{0x0ec870a6, 0x5d7e, 0x4c22, [8]byte{0x8c, 0xfc, 0x5b, 0xaa, 0xe0, 0x76, 0x16, 0xed}}
	iidFence     = guid{0x0a753dcf, 0xc4d8, 0x4b91, [8]byte{0xad, 0xf6, 0xbe, 0x5a, 0x60, 0xd9, 0x5a, 0x76}}
	iidAllocator = guid{0x6102dee4, 0xaf59, 0x4b09, [8]byte{0xb9, 0x99, 0xb4, 0x4d, 0x73, 0xf0, 0x9b, 0x24}}
	iidPipeline  = guid{0x765a30f3, 0xf624, 0x4c6f, [8]byte{0xa8, 0x28, 0xac, 0xe9, 0x48, 0x62, 0x24, 0x45}}
	iidRoot      = guid{0xc54a6b66, 0x72df, 0x4ee8, [8]byte{0x8b, 0xe5, 0xa9, 0x46, 0xa1, 0x42, 0x92, 0x14}}
	iidQueryHeap = guid{0x0d9658ae, 0xed45, 0x469e, [8]byte{0xa6, 0x1d, 0x97, 0x0e, 0xc5, 0x83, 0xca, 0xb4}}
	iidDebug1    = guid{0xaffaa4ca, 0x63fe, 0x4d8e, [8]byte{0xb8, 0xad, 0x15, 0x90, 0x00, 0xaf, 0x43, 0x04}}
	iidInfoQueue = guid{0x0742a90b, 0xc387, 0x483f, [8]byte{0xb9, 0x46, 0x30, 0xa7, 0xe4, 0xe6, 0x14, 0x58}}
)

// com is any COM object. It lives outside Go's memory.
type com struct{ methods *[128]uintptr }

// call runs a method by its place in the interface. Pointers among the arguments must be written as uintptr(unsafe.Pointer(..)) in the call itself.
//
//go:uintptrescapes
func (c *com) call(method int, args ...uintptr) uintptr {
	r, _, _ := syscall.SyscallN(c.methods[method], append([]uintptr{uintptr(unsafe.Pointer(c))}, args...)...)
	return r
}

func (c *com) release() {
	if c != nil {
		c.call(2)
	}
}

// ask gets another interface of the same object, or nil.
func (c *com) ask(id *guid) *com {
	var o *com
	if failed(c.call(0, uintptr(unsafe.Pointer(id)), uintptr(unsafe.Pointer(&o)))) {
		return nil
	}
	return o
}

func failed(hr uintptr) bool { return int32(hr) < 0 }

// Ways to fail that the caller has to tell apart. See the exit codes in main.go.
var (
	errUnfit   = errors.New("this PC cannot use ray tracing hardware")
	errLost    = errors.New("the graphics card stopped answering")
	errMemory  = errors.New("not enough graphics memory")
	errStopped = errors.New("stopped")
)

var hresults = map[uint32]string{
	0x80004001: "not implemented", 0x80004002: "no such interface", 0x80004005: "unspecified failure", 0x8007000e: "out of memory", 0x80070057: "wrong argument",
	0x887a0001: "invalid call", 0x887a0002: "not found", 0x887a0004: "not supported", 0x887a0005: "device removed", 0x887a0006: "device hung", 0x887a0007: "device reset", 0x887a0020: "internal driver error", 0x887a002d: "a part of Windows is missing",
	0x887e0003: "Direct3D 12 core version mismatch",
}

func describe(hr uintptr) string {
	if s := hresults[uint32(hr)]; s != "" {
		return fmt.Sprintf("%s (0x%08x)", s, uint32(hr))
	}
	return fmt.Sprintf("0x%08x", uint32(hr))
}

var (
	kernel          = syscall.NewLazyDLL("kernel32.dll")
	systemDirectory = kernel.NewProc("GetSystemDirectoryW")
	createEvent     = kernel.NewProc("CreateEventW")
	setPriority     = kernel.NewProc("SetPriorityClass")
)

// systemDLL loads a library from Windows' own folder and nowhere else, so that a file lying beside a map is never run.
func systemDLL(name string) (*syscall.DLL, error) {
	var b [300]uint16
	n, _, _ := systemDirectory.Call(uintptr(unsafe.Pointer(&b[0])), uintptr(len(b)))
	if n == 0 || int(n) >= len(b) {
		return nil, errors.New("Windows' system folder was not found")
	}
	d, err := syscall.LoadDLL(syscall.UTF16ToString(b[:n]) + `\` + name)
	if err != nil {
		return nil, fmt.Errorf("%w: %s is missing", errUnfit, name)
	}
	return d, nil
}

// bytesOf shows a slice of plain numbers or structures as bytes.
func bytesOf[T any](a []T) []byte {
	if len(a) == 0 {
		return nil
	}
	return unsafe.Slice((*byte)(unsafe.Pointer(&a[0])), len(a)*int(unsafe.Sizeof(a[0])))
}

// viewOf shows bytes as a slice of plain numbers or structures. Leftover bytes are dropped.
func viewOf[T any](b []byte) []T {
	var t T
	n := len(b) / int(unsafe.Sizeof(t))
	if n == 0 {
		return nil
	}
	return unsafe.Slice((*T)(unsafe.Pointer(&b[0])), n)
}
