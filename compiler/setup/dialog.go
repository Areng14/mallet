package main

// Questions and warnings, which are Windows' own task dialogs. The uninstaller goes from page to page in one.

import (
	"encoding/binary"
	"runtime"
	"syscall"
	"unsafe"
)

const (
	cancel = 2
	first  = 101 // our own buttons count up from here
)

type page struct {
	title, text string
	buttons     []string // the first one is the one Enter presses
	no          string   // what Cancel is called
	over        uintptr  // the window it belongs to
	busy        bool     // a bar for when nobody knows how long it takes
	warn        bool
	pressed     func(button int) // 0 for the first button. Cancel closes.
	tick        func()
	late        func() bool // whether it can't be cancelled any more
}

var (
	taskDialog = syscall.NewLazyDLL("comctl32.dll").NewProc("TaskDialogIndirect")
	send       = syscall.NewLazyDLL("user32.dll").NewProc("SendMessageW")
	module     = kernel.NewProc("GetModuleHandleW")
	window     uintptr
	now        *page
	kept       []any // what Windows still points at
	onEvent    = syscall.NewCallback(event)
	caption    = "Mallet"
)

func (p *page) config() *byte {
	b := make([]byte, 160)
	le := binary.LittleEndian
	str := func(at int, s string) {
		if s != "" {
			w := wide(s)
			kept = append(kept, w)
			le.PutUint64(b[at:], uint64(uintptr(unsafe.Pointer(w))))
		}
	}
	m, _, _ := module.Call(0)
	flags := uint32(8) // Escape closes it
	if p.busy {
		flags |= 0x400
	}
	if p.tick != nil {
		flags |= 0x800
	}
	le.PutUint32(b, 160)
	if p.over != 0 {
		le.PutUint64(b[4:], uint64(p.over))
		flags |= 0x1000 // in the middle of it
	}
	le.PutUint64(b[12:], uint64(m))
	le.PutUint32(b[20:], flags)
	str(28, caption)
	icon := uint64(1) // Mallet's own
	if p.warn {
		icon = 65535
	}
	le.PutUint64(b[36:], icon)
	str(44, p.title)
	str(52, p.text)
	names := p.buttons
	if p.no != "" {
		names = append(append([]string{}, names...), p.no)
	}
	l := make([]byte, 12*len(names))
	for i, n := range names {
		id := first + i
		if p.no != "" && i == len(names)-1 {
			id = cancel
		}
		w := wide(n)
		kept = append(kept, w)
		le.PutUint32(l[12*i:], uint32(id))
		le.PutUint64(l[12*i+4:], uint64(uintptr(unsafe.Pointer(w))))
	}
	le.PutUint32(b[60:], uint32(len(names)))
	le.PutUint64(b[64:], uint64(uintptr(unsafe.Pointer(&l[0]))))
	le.PutUint64(b[140:], uint64(onEvent))
	le.PutUint32(b[156:], 260)
	kept = append(kept, l, b)
	return &b[0]
}

func event(w, what, a, _, _ uintptr) uintptr {
	window = w
	p := now
	switch what {
	case 1: // another page is there
		if p.busy {
			send.Call(w, 0x467, 1, 30)
		}
	case 2:
		if int(a) == cancel {
			if p.late != nil && p.late() {
				return 1
			}
			return 0
		}
		if p.pressed != nil {
			p.pressed(int(a) - first)
			return 1
		}
	case 4:
		if p.tick != nil {
			p.tick()
		}
	}
	return 0
}

func show(p *page) {
	runtime.LockOSThread()
	coInit.Call(0, 2)
	now = p
	taskDialog.Call(uintptr(unsafe.Pointer(p.config())), 0, 0, 0)
}
func turn(p *page) { now = p; send.Call(window, 0x465, 0, uintptr(unsafe.Pointer(p.config()))) }
func closeIt()     { now.late = nil; send.Call(window, 0x466, cancel, 0) }

// whenClosed goes on once Mallet is not open any more.
func whenClosed(home string, then func()) {
	if !running(home) {
		then()
		return
	}
	turn(&page{title: "Close Mallet first", text: "Save your maps and close Mallet, then try again.", warn: true, buttons: []string{"Try again"}, no: "Cancel", pressed: func(int) { whenClosed(home, then) }})
}

func askUninstall(home string) {
	caption = "Mallet"
	show(&page{title: "Uninstall Mallet?", text: "Your maps, prefabs and settings stay on this PC.", buttons: []string{"Uninstall"}, no: "Cancel", pressed: func(int) {
		whenClosed(home, func() {
			done := make(chan error, 1)
			go func() { done <- uninstall(home) }()
			turn(&page{title: "Uninstalling Mallet", busy: true, no: "Cancel", late: func() bool { return true }, tick: func() {
				send.Call(window, 0x46F, cancel, 0)
				select {
				case err := <-done:
					if err != nil {
						turn(&page{title: "Some of Mallet could not be deleted", text: err.Error(), warn: true, no: "Close"})
					} else {
						turn(&page{title: "Mallet is uninstalled", no: "Close"})
					}
				default:
				}
			}})
		})
	}})
}
