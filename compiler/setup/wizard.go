package main

// The setup wizard: welcome, folder, shortcuts, progress, done.

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"syscall"
	"unsafe"
)

var (
	user32 = syscall.NewLazyDLL("user32.dll")
	gdi    = syscall.NewLazyDLL("gdi32.dll")
	onWord = syscall.NewCallback(word)
	wiz    *wizard
)

// Windows writes to what these point at, so it has to stay where it is. Go moves its stacks, and this keeps it off them.
//
//go:uintptrescapes
func u32(name string, a ...uintptr) uintptr { r, _, _ := user32.NewProc(name).Call(a...); return r }

//go:uintptrescapes
func g32(name string, a ...uintptr) uintptr { r, _, _ := gdi.NewProc(name).Call(a...); return r }

const (
	idNext, idCancel, idBack             = 1, 2, 3 // Enter and Escape press the first two
	idTitle, idText, idFolder, idBrowse  = 10, 11, 12, 13
	idNeeds, idFree, idNeedsN, idFreeN   = 14, 15, 16, 17
	idMenu, idDesktop, idOpen, idBar     = 18, 19, 20, 21
	pgWelcome, pgFolder, pgLinks, pgWork = 0, 1, 2, 3
	pgDone, pgFailed                     = 4, 5
	wide96, high96, foot, banner         = 540, 360, 56, 168
	frame                                = 0x8A8A8A
	white, grey, line, dark              = 0xFFFFFF, 0xF3F3F3, 0xDFDFDF, 0x1F1C1B // blue, green, red
)

type rect struct{ l, t, r, b int32 }
type wizard struct {
	p             *payload
	home          string
	menu, desktop bool
	page          int
	win           uintptr
	dpi           int
	font, big     uintptr
	icon          uintptr
	brush         map[int]uintptr
	kids          map[int]uintptr
	job           *job
	done          chan error
	err           error
}

// where each control sits, in pixels at normal size. Pages with a picture on the left have less room.
var places = map[int][4]int{
	idBack: {256, 318, 80, 28}, idNext: {340, 318, 80, 28}, idCancel: {436, 318, 80, 28},
	idFolder: {32, 110, 380, 18}, idBrowse: {428, 104, 88, 28},
	idNeeds: {24, 152, 96, 20}, idNeedsN: {120, 152, 200, 20}, idFree: {24, 176, 96, 20}, idFreeN: {120, 176, 200, 20},
	idMenu: {24, 100, 400, 24}, idDesktop: {24, 132, 400, 24}, idBar: {24, 104, 492, 16}, idOpen: {banner + 24, 72, 320, 24},
}
var shown = map[int][]int{
	pgWelcome: {idText}, pgFolder: {idText, idFolder, idBrowse, idNeeds, idNeedsN, idFree, idFreeN}, pgLinks: {idText, idMenu, idDesktop}, pgWork: {idText, idBar}, pgDone: {idOpen}, pgFailed: {idText},
}

func (w *wizard) at(n int) int   { return (n*w.dpi + 48) / 96 }
func (w *wizard) pictured() bool { return w.page == pgWelcome || w.page == pgDone }
func (w *wizard) paint(color int) uintptr {
	if w.brush[color] == 0 {
		w.brush[color] = g32("CreateSolidBrush", uintptr(color))
	}
	return w.brush[color]
}
func (w *wizard) say(id int, s string) { u32("SetWindowTextW", w.kids[id], ptr(s)) }
func (w *wizard) ticked(id int) bool   { return u32("SendMessageW", w.kids[id], 0xF0, 0, 0) == 1 }
func (w *wizard) tick(id int, on bool) {
	v := uintptr(0)
	if on {
		v = 1
	}
	u32("SendMessageW", w.kids[id], 0xF1, v, 0)
}
func (w *wizard) typed() string {
	n := u32("GetWindowTextLengthW", w.kids[idFolder])
	b := make([]uint16, n+1)
	u32("GetWindowTextW", w.kids[idFolder], uintptr(unsafe.Pointer(&b[0])), n+1)
	return strings.Trim(strings.TrimSpace(syscall.UTF16ToString(b)), `"`)
}

// lay puts everything in its place, for how big things are on this screen.
func (w *wizard) lay() {
	for _, f := range []uintptr{w.font, w.big} {
		if f != 0 {
			g32("DeleteObject", f)
		}
	}
	font := func(px, weight int, name string) uintptr {
		return g32("CreateFontW", uintptr(-w.at(px)), 0, 0, 0, uintptr(weight), 0, 0, 0, 1, 0, 0, 5, 0, ptr(name))
	}
	w.font, w.big = font(12, 400, "Segoe UI"), font(20, 600, "Segoe UI Semibold")
	if w.icon != 0 {
		u32("DestroyIcon", w.icon)
	}
	m, _, _ := module.Call(0)
	w.icon = u32("LoadImageW", m, 1, 1, uintptr(w.at(96)), uintptr(w.at(96)), 0)
	left, room := 24, wide96-48
	if w.pictured() {
		left, room = banner+24, wide96-banner-48
	}
	places[idTitle], places[idText] = [4]int{left, 24, room, 32}, [4]int{left, 64, room, 32}
	if w.page == pgFailed || w.page == pgWelcome {
		places[idText] = [4]int{left, 64, room, 160}
	}
	for id, k := range w.kids {
		f := w.font
		if id == idTitle {
			f = w.big
		}
		u32("SendMessageW", k, 0x30, f, 1)
		r := places[id]
		u32("SetWindowPos", k, 0, uintptr(w.at(r[0])), uintptr(w.at(r[1])), uintptr(w.at(r[2])), uintptr(w.at(r[3])), 0x14)
	}
	u32("InvalidateRect", w.win, 0, 1)
}

func mb(n uint64) string {
	if n >= 10<<30 {
		return fmt.Sprintf("%d GB", n>>30)
	}
	return fmt.Sprintf("%d MB", (n+1<<19)>>20)
}

func (w *wizard) space() {
	w.say(idNeedsN, mb(w.p.size))
	w.say(idFreeN, "Unknown")
	if n, ok := freeAt(w.typed()); ok {
		w.say(idFreeN, mb(n))
	}
}

// turn goes to a page.
func (w *wizard) turn(page int) {
	w.page = page
	old := versionIn(w.home)
	if !isMallet(w.home) {
		old = ""
	}
	title, text, next := "", "", "Next"
	switch page {
	case pgWelcome:
		title, text = "Install Mallet "+w.p.version, "Setup installs Mallet for your Windows account only, so it needs no administrator rights."
		if old != "" && old != w.p.version {
			title, text = "Update Mallet to "+w.p.version, "You have version "+old+". Your maps, prefabs and settings stay."
		} else if old != "" {
			title, text = "Install Mallet again", "You already have version "+old+". Your maps, prefabs and settings stay."
		}
	case pgFolder:
		title, text = "Choose a folder", "Mallet goes in this folder."
		w.say(idFolder, w.home)
		w.space()
	case pgLinks:
		title, text, next = "Choose shortcuts", "Add Mallet to:", "Install"
		if old != "" && old != w.p.version {
			next = "Update"
		}
	case pgWork:
		title, text, next = "Installing Mallet", "Copying files", "Next"
	case pgDone:
		title, next = "Mallet is installed", "Finish"
	case pgFailed:
		title, text, next = "Mallet could not be installed", w.err.Error(), "Close"
	}
	w.say(idTitle, title)
	w.say(idText, text)
	w.say(idNext, next)
	on := func(id int, yes bool) {
		v := uintptr(0)
		if yes {
			v = 1
		}
		u32("EnableWindow", w.kids[id], v)
	}
	on(idBack, page == pgFolder || page == pgLinks || page == pgFailed)
	on(idNext, page != pgWork)
	on(idCancel, page != pgDone && page != pgFailed)
	see := map[int]bool{idTitle: true, idBack: true, idNext: true, idCancel: true}
	for _, id := range shown[page] {
		see[id] = true
	}
	w.lay()
	for id, k := range w.kids {
		v := uintptr(0)
		if see[id] {
			v = 5
		}
		u32("ShowWindow", k, v)
	}
	focus := idNext
	if page == pgWork {
		focus = idCancel
	}
	u32("SetFocus", w.kids[focus])
}

// warn says what is wrong on top of the wizard. It gives true for the button that is not Close or Cancel.
func (w *wizard) warn(title, text string, button, no string) (yes bool) {
	p := &page{title: title, text: text, warn: true, no: no, over: w.win}
	if button != "" {
		p.buttons, p.pressed = []string{button}, func(int) { yes = true; closeIt() }
	}
	show(p)
	return
}

func (w *wizard) next() {
	switch w.page {
	case pgWelcome:
		w.turn(pgFolder)
	case pgFolder:
		d := w.typed()
		if !filepath.IsAbs(d) {
			w.warn("This is not a folder", `Type a whole path, such as C:\Games\Mallet, or choose Browse.`, "", "Close")
			return
		}
		d = filepath.Clean(d)
		if err := fits(d); err != nil {
			w.warn("Mallet can't go in this folder", err.Error(), "", "Close")
			return
		}
		if n, ok := freeAt(d); ok && n < w.p.size {
			w.warn("There is not enough space", "Mallet needs "+mb(w.p.size)+", and "+mb(n)+" is free.", "", "Close")
			return
		}
		if !same(d, w.home) {
			w.home = d
		}
		w.turn(pgLinks)
	case pgLinks:
		w.menu, w.desktop = w.ticked(idMenu), w.ticked(idDesktop)
		for running(w.home) {
			if !w.warn("Close Mallet first", "Save your maps and close Mallet, then try again.", "Try again", "Cancel") {
				return
			}
		}
		w.job, w.done = &job{}, make(chan error, 1)
		go func(j *job, home string, menu, desktop bool) { w.done <- install(w.p, home, menu, desktop, j) }(w.job, w.home, w.menu, w.desktop)
		w.turn(pgWork)
		u32("SetTimer", w.win, 1, 100, 0)
	case pgDone:
		if w.ticked(idOpen) {
			start(w.home)
		}
		u32("DestroyWindow", w.win)
	case pgFailed:
		u32("DestroyWindow", w.win)
	}
}
func (w *wizard) back() {
	switch w.page {
	case pgFolder:
		if d := w.typed(); filepath.IsAbs(d) {
			w.home = filepath.Clean(d)
		}
		w.turn(pgWelcome)
	case pgLinks, pgFailed:
		w.turn(pgFolder)
	}
}
func (w *wizard) cancel() {
	switch w.page {
	case pgWork:
		w.job.stop.Store(true) // the timer sees when it has cleaned up
	default:
		u32("DestroyWindow", w.win)
	}
}
func (w *wizard) timer() {
	u32("SendMessageW", w.kids[idBar], 0x402, uintptr(w.job.part.Load()), 0)
	if w.job.late.Load() {
		u32("EnableWindow", w.kids[idCancel], 0)
	}
	select {
	case err := <-w.done:
		u32("KillTimer", w.win, 1)
		switch {
		case errors.Is(err, errStopped):
			u32("DestroyWindow", w.win)
		case err != nil:
			w.err = err
			w.turn(pgFailed)
		default:
			w.turn(pgDone)
		}
	default:
	}
}

// word is what Windows tells the window.
func word(h, what, a, b uintptr) uintptr {
	w := wiz
	if w == nil || w.win == 0 {
		return u32("DefWindowProcW", h, what, a, b)
	}
	switch what {
	case 0x2: // gone
		u32("PostQuitMessage", 0)
		return 0
	case 0x10: // the close button
		w.cancel()
		return 0
	case 0x14: // background
		var all rect
		u32("GetClientRect", h, uintptr(unsafe.Pointer(&all)))
		fill := func(r rect, color int) { u32("FillRect", a, uintptr(unsafe.Pointer(&r)), w.paint(color)) }
		top := int32(w.at(high96 - foot))
		fill(rect{0, 0, all.r, top}, white)
		fill(rect{0, top, all.r, all.b}, grey)
		if w.pictured() {
			fill(rect{0, 0, int32(w.at(banner)), top}, dark)
			n := w.at(96)
			u32("DrawIconEx", a, uintptr((w.at(banner)-n)/2), uintptr((int(top)-n)/2), w.icon, uintptr(n), uintptr(n), 0, 0, 3)
		}
		fill(rect{0, top, all.r, top + 1}, line)
		if w.page == pgFolder {
			box := rect{int32(w.at(24)), int32(w.at(104)), int32(w.at(420)), int32(w.at(132))}
			fill(box, frame)
			fill(rect{box.l + 1, box.t + 1, box.r - 1, box.b - 1}, white)
		}
		return 1
	case 0x138: // the background of words and checkboxes
		g32("SetBkColor", a, white)
		return w.paint(white)
	case 0x113:
		w.timer()
		return 0
	case 0x111:
		id, note := int(a&0xFFFF), a>>16
		if id == idFolder && note == 0x300 {
			w.space()
		}
		if note != 0 {
			return 0
		}
		switch id {
		case idNext:
			if u32("IsWindowEnabled", w.kids[idNext]) != 0 {
				w.next()
			}
		case idBack:
			w.back()
		case idCancel:
			if u32("IsWindowEnabled", w.kids[idCancel]) != 0 || w.page != pgWork {
				w.cancel()
			}
		case idBrowse:
			if d := chooseFolder(h); d != "" {
				w.say(idFolder, homeIn(d))
			}
		}
		return 0
	case 0x2E0: // another screen
		w.dpi = int(a & 0xFFFF)
		r := *(**rect)(unsafe.Pointer(&b))
		u32("SetWindowPos", h, 0, uintptr(r.l), uintptr(r.t), uintptr(r.r-r.l), uintptr(r.b-r.t), 0x14)
		w.lay()
		return 0
	}
	return u32("DefWindowProcW", h, what, a, b)
}

func runWizard(p *payload, home string) {
	runtime.LockOSThread()
	caption = "Mallet setup"
	if p == nil {
		show(&page{title: "This setup file is damaged", text: "Download it again.", warn: true, no: "Close"})
		return
	}
	if home == "" {
		home = usual()
	}
	w := &wizard{p: p, home: home, menu: true, dpi: int(u32("GetDpiForSystem")), brush: map[int]uintptr{}, kids: map[int]uintptr{}}
	wiz = w
	w.menu, w.desktop = links(home)
	m, _, _ := module.Call(0)
	load := struct{ size, kinds uint32 }{8, 0x20 | 0x4}
	syscall.NewLazyDLL("comctl32.dll").NewProc("InitCommonControlsEx").Call(uintptr(unsafe.Pointer(&load)))
	small := func(n uintptr) uintptr { return u32("LoadImageW", m, 1, 1, n, n, 0) }
	name := wide("MalletSetup")
	class := struct {
		size, style           uint32
		f                     uintptr
		extra, more           int32
		module, icon, pointer uintptr
		back, menu            uintptr
		name                  *uint16
		small                 uintptr
	}{80, 0, onWord, 0, 0, m, small(uintptr(w.at(32))), u32("LoadCursorW", 0, 32512), 0, 0, name, small(uintptr(w.at(16)))}
	u32("RegisterClassExW", uintptr(unsafe.Pointer(&class)))
	const style = 0x00CA0000 | 0x02000000 // a fixed size with a title, a close and a minimize button
	r := rect{0, 0, int32(w.at(wide96)), int32(w.at(high96))}
	u32("AdjustWindowRectExForDpi", uintptr(unsafe.Pointer(&r)), style, 0, 0, uintptr(w.dpi))
	ww, hh := int(r.r-r.l), int(r.b-r.t)
	x, y := (int(u32("GetSystemMetrics", 0))-ww)/2, (int(u32("GetSystemMetrics", 1))-hh)/2
	h := u32("CreateWindowExW", 0, uintptr(unsafe.Pointer(name)), ptr(caption), style, uintptr(x), uintptr(y), uintptr(ww), uintptr(hh), 0, 0, m, 0)
	if h == 0 {
		os.Exit(1)
	}
	const tab, check = 0x10000, 3
	add := func(id int, kind, text string, style, edge uintptr) {
		w.kids[id] = u32("CreateWindowExW", edge, ptr(kind), ptr(text), 0x40000000|style, 0, 0, 10, 10, h, uintptr(id), m, 0)
	}
	// Tab goes through them in this order.
	add(idTitle, "STATIC", "", 0x80, 0)
	add(idText, "STATIC", "", 0x80, 0)
	add(idFolder, "EDIT", "", tab|0x80, 0) // its frame is painted, so that the words sit in the middle
	add(idBrowse, "BUTTON", "Browse", tab, 0)
	add(idNeeds, "STATIC", "Space needed", 0x80, 0)
	add(idNeedsN, "STATIC", "", 0x80, 0)
	add(idFree, "STATIC", "Space free", 0x80, 0)
	add(idFreeN, "STATIC", "", 0x80, 0)
	add(idMenu, "BUTTON", "Start menu", tab|check, 0)
	add(idDesktop, "BUTTON", "Desktop", tab|check, 0)
	add(idBar, "msctls_progress32", "", 0, 0)
	add(idOpen, "BUTTON", "Open Mallet", tab|check, 0)
	add(idBack, "BUTTON", "Back", tab, 0)
	add(idNext, "BUTTON", "Next", tab|1, 0)
	add(idCancel, "BUTTON", "Cancel", tab, 0)
	u32("SendMessageW", w.kids[idBar], 0x406, 0, 1000)
	w.tick(idMenu, w.menu)
	w.tick(idDesktop, w.desktop)
	w.tick(idOpen, true)
	w.win = h
	u32("ShowWindow", h, 1)
	w.turn(pgWelcome)
	u32("SetForegroundWindow", h)
	var msg [8]uintptr
	for int32(u32("GetMessageW", uintptr(unsafe.Pointer(&msg[0])), 0, 0, 0)) > 0 {
		if u32("IsDialogMessageW", h, uintptr(unsafe.Pointer(&msg[0]))) == 0 {
			u32("TranslateMessage", uintptr(unsafe.Pointer(&msg[0])))
			u32("DispatchMessageW", uintptr(unsafe.Pointer(&msg[0])))
		}
	}
	runtime.KeepAlive(class)
}
