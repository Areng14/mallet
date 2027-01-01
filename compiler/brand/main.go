// brand gives a Windows program an icon, a description and a version: brand <program.exe> <icon.ico> <version> <description> [app.manifest]
package main

import (
	"bytes"
	"encoding/binary"
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"unicode/utf16"
	"unsafe"
)

const (
	rtIcon, rtGroup, rtVersion = 3, 14, 16
	rtManifest                 = 24
	english                    = 1033
)

var (
	k         = syscall.NewLazyDLL("kernel32.dll")
	begin     = k.NewProc("BeginUpdateResourceW")
	update    = k.NewProc("UpdateResourceW")
	finish    = k.NewProc("EndUpdateResourceW")
	load      = k.NewProc("LoadLibraryExW")
	free      = k.NewProc("FreeLibrary")
	enumNames = k.NewProc("EnumResourceNamesW")
	enumLangs = k.NewProc("EnumResourceLanguagesW")
	le        = binary.LittleEndian
)

func fail(what string, err error) {
	fmt.Fprintln(os.Stderr, what+":", err)
	os.Exit(1)
}

type res struct {
	kind, lang uintptr
	id         uintptr
	name       []uint16 // set when the resource has a name in place of a number
}

func (r *res) key() uintptr {
	if r.name != nil {
		return uintptr(unsafe.Pointer(&r.name[0]))
	}
	return r.id
}

// existing lists what the program has of the kinds that are replaced.
func existing(file *uint16) (all []*res) {
	m, _, err := load.Call(uintptr(unsafe.Pointer(file)), 0, 2) // as data only
	if m == 0 {
		fail("could not read the program", err)
	}
	defer free.Call(m)
	langs := syscall.NewCallback(func(_, kind, name, lang, _ uintptr) uintptr {
		r := &res{kind: kind, lang: lang, id: name}
		if name>>16 != 0 {
			for p := name; ; p += 2 {
				c := *(*uint16)(*(*unsafe.Pointer)(unsafe.Pointer(&p)))
				r.name = append(r.name, c)
				if c == 0 {
					break
				}
			}
		}
		all = append(all, r)
		return 1
	})
	names := syscall.NewCallback(func(m, kind, name, _ uintptr) uintptr { enumLangs.Call(m, kind, name, langs, 0); return 1 })
	for _, kind := range []uintptr{rtIcon, rtGroup, rtVersion} {
		enumNames.Call(m, kind, names, 0)
	}
	return
}

func wide(s string) []byte {
	var b bytes.Buffer
	binary.Write(&b, le, append(utf16.Encode([]rune(s)), 0))
	return b.Bytes()
}

// node is one block of version information. Blocks and values start at multiples of four bytes.
func node(key string, text bool, value []byte, kids ...[]byte) []byte {
	pad := func(b []byte) []byte {
		for len(b)%4 != 0 {
			b = append(b, 0)
		}
		return b
	}
	n, kind := len(value), uint16(0)
	if text {
		n, kind = n/2, 1
	}
	b := pad(append(make([]byte, 6), wide(key)...))
	b = append(b, value...)
	for _, x := range kids {
		b = append(pad(b), x...)
	}
	le.PutUint16(b, uint16(len(b)))
	le.PutUint16(b[2:], uint16(n))
	le.PutUint16(b[4:], kind)
	return b
}

func version(v, about, file string) []byte {
	var n [4]uint32
	for i, p := range strings.SplitN(v, ".", 4) {
		x, err := strconv.ParseUint(p, 10, 16)
		if err != nil {
			fail("the version should look like 0.1.0", err)
		}
		n[i] = uint32(x)
	}
	hi, lo := n[0]<<16|n[1], n[2]<<16|n[3]
	var f bytes.Buffer
	binary.Write(&f, le, []uint32{0xFEEF04BD, 0x10000, hi, lo, hi, lo, 0x3F, 0, 0x40004, 1, 0, 0, 0})
	var l [][]byte
	for _, p := range [][2]string{{"FileDescription", about}, {"ProductName", "Mallet"}, {"InternalName", strings.TrimSuffix(file, ".exe")}, {"OriginalFilename", file}, {"FileVersion", v}, {"ProductVersion", v}} {
		l = append(l, node(p[0], true, wide(p[1])))
	}
	return node("VS_VERSION_INFO", false, f.Bytes(),
		node("StringFileInfo", true, nil, node("040904b0", true, nil, l...)),
		node("VarFileInfo", true, nil, node("Translation", false, []byte{0x09, 0x04, 0xb0, 0x04})))
}

func main() {
	if len(os.Args) != 5 && len(os.Args) != 6 {
		fail("usage", fmt.Errorf("brand <program.exe> <icon.ico> <version> <description> [app.manifest]"))
	}
	ico, err := os.ReadFile(os.Args[2])
	if err != nil {
		fail("could not read the icon", err)
	}
	count := 0
	if len(ico) >= 6 {
		count = int(le.Uint16(ico[4:]))
	}
	if count == 0 || len(ico) < 6+16*count {
		fail("could not read the icon", fmt.Errorf("it holds no pictures"))
	}
	file, err := syscall.UTF16PtrFromString(os.Args[1])
	if err != nil {
		fail("bad path", err)
	}
	old, info := existing(file), version(os.Args[3], os.Args[4], filepath.Base(os.Args[1]))
	h, _, err := begin.Call(uintptr(unsafe.Pointer(file)), 0)
	if h == 0 {
		fail("could not change the program", err)
	}
	put := func(kind, name, lang uintptr, data []byte) {
		var p unsafe.Pointer
		if len(data) > 0 {
			p = unsafe.Pointer(&data[0])
		}
		if ok, _, err := update.Call(h, kind, name, lang, uintptr(p), uintptr(len(data))); ok == 0 {
			finish.Call(h, 1)
			fail("could not change the program", err)
		}
	}
	// Windows shows the first group, so ours takes the name of the first one that was there.
	group := &res{id: 1}
	for _, r := range old {
		if r.kind == rtGroup {
			group = r
			break
		}
	}
	for _, r := range old {
		put(r.kind, r.key(), r.lang, nil)
	}
	dir := append([]byte{}, ico[:6]...)
	for i := range count {
		e := ico[6+16*i:][:16]
		size, at := int(le.Uint32(e[8:])), int(le.Uint32(e[12:]))
		if at+size > len(ico) || size == 0 {
			finish.Call(h, 1)
			fail("could not read the icon", fmt.Errorf("it is cut short"))
		}
		put(rtIcon, uintptr(i+1), english, ico[at:at+size])
		dir = le.AppendUint16(append(dir, e[:12]...), uint16(i+1))
	}
	put(rtGroup, group.key(), english, dir)
	put(rtVersion, 1, english, info)
	if len(os.Args) == 6 {
		m, err := os.ReadFile(os.Args[5])
		if err != nil {
			finish.Call(h, 1)
			fail("could not read the manifest", err)
		}
		put(rtManifest, 1, english, m)
	}
	if ok, _, err := finish.Call(h, 0); ok == 0 {
		fail("could not save the program", err)
	}
}
