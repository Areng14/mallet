//go:build windows

package main

import (
	"errors"
	"fmt"
	"math"
	"slices"
	"strings"
	"syscall"
	"time"
	"unsafe"
)

// The card: choosing one, memory, and running short pieces of work on it one after the other.

const (
	minLevel  = 0xb000 // Direct3D feature level 11.0. What matters is asked for by itself.
	tierNeed  = 11     // Ray tracing tier 1.1, for RayQuery.
	modelNeed = 0x65   // Shader model 6.5.

	heapDefault, heapUpload, heapReadback = 1, 2, 3

	stateCommon, stateUAV, stateRead, stateCopyDest, stateCopySource, stateAccel = 0, 0x8, 0x40, 0x400, 0x800, 0x400000
	stateUpload                                                                  = 0xac3 // GENERIC_READ

	flagUAV     = 4
	listCompute = 2

	stagingSize = 16 << 20
)

// options change how a card is chosen and checked. All but the first few exist for tests.
type options struct {
	rest     float64 // Time to rest for each millisecond the card works.
	adapter  int     // The number of the adapter to use, or -1 for the best one.
	software bool    // Use Windows' software adapter, WARP.
	budget   uint64  // Never use more memory than this, in bytes. 0 leaves it to Windows.
	debug    bool    // Direct3D's debug layer, if it is installed.
	validate bool    // The debug layer also checks every shader. Slow.
	tier     int     // Pretend that no card goes beyond this ray tracing tier.
	model    int     // The same for the shader model.
	dll      string  // Load this in place of d3d12.dll.
	none     bool    // Pretend that there is no card.
}

type adapterDesc struct {
	name                             [128]uint16
	vendor, device, subsys, revision uint32
	dedicated, system, shared        uintptr
	luidLow                          uint32
	luidHigh                         int32
	flags                            uint32
}

// card describes an adapter and whether it will do.
type card struct {
	Index       int    `json:"index"`
	Name        string `json:"name"`
	Vendor      string `json:"vendor"`
	Driver      string `json:"driver,omitempty"`
	MemoryMB    int    `json:"memoryMB"`
	BudgetMB    int    `json:"budgetMB,omitempty"`
	FreeMB      int    `json:"freeMB,omitempty"`
	Shared      bool   `json:"sharedMemory"` // It uses the PC's own memory.
	Software    bool   `json:"software,omitempty"`
	RayTier     string `json:"rayTracing"`
	ShaderModel string `json:"shaderModel"`
	Lanes       string `json:"lanes,omitempty"`
	OK          bool   `json:"ok"`
	Why         string `json:"why,omitempty"`

	tier, model int
	desc        adapterDesc
	adapter     *com
	dev         *com // Kept from the check where the card is about to be used, since making one takes a while.
}

type library struct {
	d3d, dxgi *syscall.DLL
	create    *syscall.Proc
	factory   *com
}

func openLibrary(o options) (*library, error) {
	name := "d3d12.dll"
	if o.dll != "" {
		name = o.dll
	}
	l := &library{}
	var err error
	if l.d3d, err = systemDLL(name); err != nil {
		return nil, err
	}
	if l.dxgi, err = systemDLL("dxgi.dll"); err != nil {
		return nil, err
	}
	if l.create, err = l.d3d.FindProc("D3D12CreateDevice"); err != nil {
		return nil, fmt.Errorf("%w: this Windows has no Direct3D 12", errUnfit)
	}
	make, err := l.dxgi.FindProc("CreateDXGIFactory1")
	if err != nil {
		return nil, fmt.Errorf("%w: this Windows is too old", errUnfit)
	}
	if o.debug || o.validate {
		if err := l.debugLayer(o.validate); err != nil {
			return nil, err
		}
	}
	if hr, _, _ := make.Call(uintptr(unsafe.Pointer(&iidFactory4)), uintptr(unsafe.Pointer(&l.factory))); failed(hr) {
		return nil, fmt.Errorf("%w: graphics cards cannot be listed: %s", errUnfit, describe(hr))
	}
	return l, nil
}

func (l *library) debugLayer(validate bool) error {
	p, err := l.d3d.FindProc("D3D12GetDebugInterface")
	if err != nil {
		return errors.New("this Windows has no debug layer for Direct3D 12")
	}
	var d *com
	if hr, _, _ := p.Call(uintptr(unsafe.Pointer(&iidDebug1)), uintptr(unsafe.Pointer(&d))); failed(hr) {
		return fmt.Errorf("the debug layer of Direct3D 12 is not installed: %s", describe(hr))
	}
	d.call(3)
	if validate {
		d.call(4, 1)
	}
	d.release()
	return nil
}

func vendorName(id uint32) string {
	switch id {
	case 0x10de:
		return "NVIDIA"
	case 0x1002, 0x1022:
		return "AMD"
	case 0x8086:
		return "Intel"
	case 0x1414:
		return "Microsoft"
	case 0x5143, 0x4d4f4351:
		return "Qualcomm"
	}
	return fmt.Sprintf("0x%04x", id)
}

// cards lists every adapter and tries each. The caller releases them.
func (l *library) cards(o options) []*card {
	all := l.list(o)
	for _, c := range all {
		if c.Why == "" {
			l.check(c, o, false)
		}
	}
	return all
}

// choose finds the card that `best` would pick from all of them, but stops asking once it is known. The card keeps its device.
func (l *library) choose(o options) (*card, []*card) {
	all := l.list(o)
	byMemory := slices.Clone(all)
	slices.SortStableFunc(byMemory, func(a, b *card) int { return b.MemoryMB - a.MemoryMB })
	for _, c := range byMemory {
		if c.Why != "" || o.adapter >= 0 && c.Index != o.adapter {
			continue
		}
		if l.check(c, o, true); c.OK && !c.Shared {
			break
		}
	}
	b := best(all, o)
	for _, c := range all {
		if c != b {
			c.dev.release()
			c.dev = nil
		}
	}
	return b, all
}

// list describes every adapter. Those that will not do have a reason.
func (l *library) list(o options) []*card {
	var out []*card
	add := func(a *com, i int, software bool) {
		c := &card{Index: i, adapter: a, Software: software}
		out = append(out, c)
		if hr := a.call(10, uintptr(unsafe.Pointer(&c.desc))); failed(hr) {
			c.Why = "It could not be described: " + describe(hr)
			return
		}
		// Virtual monitors list the card they draw with once more. Two real cards of one kind can do the same too, so the first will do.
		for _, x := range out[:len(out)-1] {
			d := x.desc
			d.luidLow, d.luidHigh = c.desc.luidLow, c.desc.luidHigh
			if d == c.desc {
				a.release()
				out = out[:len(out)-1]
				return
			}
		}
		c.Name, c.Vendor = strings.TrimSpace(syscall.UTF16ToString(c.desc.name[:])), vendorName(c.desc.vendor)
		c.MemoryMB = int(c.desc.dedicated >> 20)
		c.Software = c.Software || c.desc.flags&2 != 0
		var v int64
		if !failed(a.call(9, uintptr(unsafe.Pointer(&iidDXGIDev)), uintptr(unsafe.Pointer(&v)))) && v != 0 {
			c.Driver = fmt.Sprintf("%d.%d.%d.%d", v>>48&0xffff, v>>32&0xffff, v>>16&0xffff, v&0xffff)
		}
		if c.Software && !o.software {
			c.Why = "It is not a real card."
		}
	}
	if o.software {
		var a *com
		if !failed(l.factory.call(27, uintptr(unsafe.Pointer(&iidAdapter1)), uintptr(unsafe.Pointer(&a)))) {
			add(a, 0, true)
		}
		return out
	}
	if o.none {
		return nil
	}
	for i := 0; i < 32; i++ {
		var a *com
		if failed(l.factory.call(12, uintptr(i), uintptr(unsafe.Pointer(&a)))) {
			break
		}
		add(a, i, false)
	}
	return out
}

// check makes a device on a card to ask what it can do.
func (l *library) check(c *card, o options, keep bool) {
	var d *com
	if hr, _, _ := l.create.Call(uintptr(unsafe.Pointer(c.adapter)), minLevel, uintptr(unsafe.Pointer(&iidDevice5)), uintptr(unsafe.Pointer(&d))); failed(hr) {
		c.Why = "It does not support Direct3D 12 with ray tracing: " + describe(hr)
		return
	}
	if keep {
		c.dev = d
	} else {
		defer d.release()
	}
	var o5 struct {
		tiled        int32
		passes, tier uint32
	}
	model := uint32(modelNeed)
	var arch struct {
		node             uint32
		tile, uma, coher int32
	}
	var o1 struct {
		ops             int32
		min, max, total uint32
		states, int64s  int32
	}
	if !failed(d.call(13, 27, uintptr(unsafe.Pointer(&o5)), unsafe.Sizeof(o5))) {
		c.tier = int(o5.tier)
	}
	if !failed(d.call(13, 7, uintptr(unsafe.Pointer(&model)), 4)) {
		c.model = int(model)
	}
	if !failed(d.call(13, 1, uintptr(unsafe.Pointer(&arch)), unsafe.Sizeof(arch))) {
		c.Shared = arch.uma != 0
	}
	if !failed(d.call(13, 8, uintptr(unsafe.Pointer(&o1)), unsafe.Sizeof(o1))) && o1.ops != 0 {
		c.Lanes = fmt.Sprintf("%d-%d", o1.min, max(o1.min, o1.max))
	}
	if o.tier > 0 {
		c.tier = min(c.tier, o.tier)
	}
	if o.model > 0 {
		c.model = min(c.model, o.model)
	}
	c.RayTier, c.ShaderModel = "none", fmt.Sprintf("%d.%d", c.model>>4, c.model&15)
	if c.tier > 0 {
		c.RayTier = fmt.Sprintf("%d.%d", c.tier/10, c.tier%10)
	}
	if b, used, ok := budgetOf(c.adapter); ok {
		c.BudgetMB, c.FreeMB = int(b>>20), int((b-min(b, used))>>20)
	}
	switch {
	case c.tier == 0:
		c.Why = "It has no ray tracing hardware, or its driver does not offer it."
	case c.tier < tierNeed:
		c.Why = fmt.Sprintf("Its ray tracing is version %s and 1.1 is needed. A newer driver may help.", c.RayTier)
	case c.model < modelNeed:
		c.Why = fmt.Sprintf("Its driver supports shader model %s and 6.5 is needed. A newer driver may help.", c.ShaderModel)
	default:
		c.OK = true
	}
}

// budgetOf asks Windows how much of the card's memory this program may use, and how much it uses now.
func budgetOf(adapter *com) (budget, used uint64, ok bool) {
	a := adapter.ask(&iidAdapter3)
	if a == nil {
		return
	}
	defer a.release()
	var m struct{ budget, used, free, held uint64 }
	if failed(a.call(14, 0, 0, uintptr(unsafe.Pointer(&m)))) {
		return
	}
	return m.budget, m.used, m.budget > 0
}

// best is the card to use, or nil: cards with memory of their own first, then the one with the most.
func best(all []*card, o options) *card {
	var b *card
	for _, c := range all {
		if !c.OK || o.adapter >= 0 && c.Index != o.adapter {
			continue
		}
		if b == nil || b.Shared && !c.Shared || b.Shared == c.Shared && c.MemoryMB > b.MemoryMB {
			b = c
		}
	}
	return b
}

// gpu is an open card. It is used by one goroutine at a time.
type gpu struct {
	card                    *card
	dev, queue, alloc, list *com
	fence, info, heap, root *com
	event                   uintptr
	at                      uint64
	tick                    float64 // Milliseconds a count of the card's clock.
	limit, used, peak       uint64
	rest, owed, rested      float64 // How much of its working time the card gets to rest, and the milliseconds still to come and had so far.
	up, down, stamps        *buffer
	lib                     *library
	debug                   bool
	patience                uint32 // Milliseconds to wait for one piece of work.
	busy                    float64
	slowest                 float64
	turns                   int
	notes                   []string
	early                   map[string]*early
	spare                   []*buffer // Given back and ready to use again, the oldest first.
}

type buffer struct {
	res  *com
	addr uint64
	size uint64
	heap int
	flag uint32
	mem  []byte // For the two kinds the processor can reach.
}

func (b *buffer) gpu() uint64 {
	if b == nil {
		return 0
	}
	return b.addr
}

func openGPU(o options) (*gpu, error) {
	l, err := openLibrary(o)
	if err != nil {
		return nil, err
	}
	c, all := l.choose(o)
	for _, x := range all {
		if x != c {
			x.adapter.release()
		}
	}
	if c == nil {
		return nil, fmt.Errorf("%w: %s", errUnfit, whyNot(all, o))
	}
	g := &gpu{card: c, dev: c.dev, lib: l, debug: o.debug || o.validate, patience: 15000}
	if c.Software || o.validate {
		g.patience = 240000
	}
	if g.debug {
		if g.info = g.dev.ask(&iidInfoQueue); g.info != nil {
			g.info.call(3, 1000)
		}
	}
	if err := g.setup(o); err != nil {
		g.close()
		return nil, err
	}
	return g, nil
}

func (g *gpu) setup(o options) error {
	// A queue for computing only leaves the one that draws the desktop alone.
	q := struct {
		kind     uint32
		priority int32
		flags    uint32
		node     uint32
	}{kind: listCompute}
	d := g.dev
	if err := g.fail("queue", d.call(8, uintptr(unsafe.Pointer(&q)), uintptr(unsafe.Pointer(&iidQueue)), uintptr(unsafe.Pointer(&g.queue)))); err != nil {
		return err
	}
	if err := g.fail("allocator", d.call(9, listCompute, uintptr(unsafe.Pointer(&iidAllocator)), uintptr(unsafe.Pointer(&g.alloc)))); err != nil {
		return err
	}
	if err := g.fail("list", d.call(12, 0, listCompute, uintptr(unsafe.Pointer(g.alloc)), 0, uintptr(unsafe.Pointer(&iidList4)), uintptr(unsafe.Pointer(&g.list)))); err != nil {
		return err
	}
	g.list.call(9)
	if err := g.fail("fence", d.call(36, 0, 0, uintptr(unsafe.Pointer(&iidFence)), uintptr(unsafe.Pointer(&g.fence)))); err != nil {
		return err
	}
	if g.event, _, _ = createEvent.Call(0, 0, 0, 0); g.event == 0 {
		return errors.New("Windows gave no event to wait on")
	}
	h := struct{ kind, count, node uint32 }{1, 2, 0}
	if err := g.fail("query heap", d.call(39, uintptr(unsafe.Pointer(&h)), uintptr(unsafe.Pointer(&iidQueryHeap)), uintptr(unsafe.Pointer(&g.heap)))); err != nil {
		return err
	}
	var hz uint64
	if err := g.fail("clock", g.queue.call(16, uintptr(unsafe.Pointer(&hz)))); err != nil {
		return err
	}
	g.tick = 1000 / float64(max(hz, 1))
	g.limit, g.rest = math.MaxUint64, o.rest
	if b, used, ok := budgetOf(g.card.adapter); ok {
		// Other programs need some too, and going over the budget makes everything slow.
		g.limit = (b - min(b, used)) / 10 * 8
	}
	if o.budget > 0 {
		g.limit = min(g.limit, o.budget)
	}
	var err error
	if g.up, err = g.buffer("upload", stagingSize, heapUpload, 0); err == nil {
		if g.down, err = g.buffer("readback", stagingSize, heapReadback, 0); err == nil {
			g.stamps, err = g.buffer("clock", 256, heapReadback, 0)
		}
	}
	return err
}

func (g *gpu) close() {
	for _, e := range g.early {
		<-e.done
		e.pipe.release()
	}
	for len(g.spare) > 0 {
		g.dropSpare()
	}
	for _, b := range []*buffer{g.up, g.down, g.stamps} {
		g.free(b)
	}
	for _, c := range []*com{g.root, g.heap, g.fence, g.list, g.alloc, g.queue, g.info, g.dev} {
		c.release()
	}
	if g.event != 0 {
		syscall.CloseHandle(syscall.Handle(g.event))
	}
	g.card.adapter.release()
	g.lib.factory.release()
}

// fail turns a result into an error, with the reason when the card is gone.
func (g *gpu) fail(what string, hr uintptr) error {
	if !failed(hr) {
		return g.complaints(what)
	}
	if r := g.dev.call(37); failed(r) {
		return fmt.Errorf("%w: %s, during %s", errLost, describe(r), what)
	}
	if err := g.complaints(what); err != nil {
		return err
	}
	if uint32(hr) == 0x8007000e {
		return fmt.Errorf("%w, during %s", errMemory, what)
	}
	return fmt.Errorf("Direct3D refused %s: %s", what, describe(hr))
}

// complaints hands on what the debug layer has said. Errors count, the rest is kept for the end.
func (g *gpu) complaints(what string) error {
	if g.info == nil {
		return nil
	}
	n := uint64(g.info.call(8))
	var bad []string
	for i := uint64(0); i < n; i++ {
		var size uintptr
		g.info.call(5, uintptr(i), 0, uintptr(unsafe.Pointer(&size)))
		if size == 0 {
			continue
		}
		b := make([]uint64, size/8+1)
		if failed(g.info.call(5, uintptr(i), uintptr(unsafe.Pointer(&b[0])), uintptr(unsafe.Pointer(&size)))) {
			continue
		}
		m := (*struct {
			category, severity, id uint32
			text                   *byte
			length                 uintptr
		})(unsafe.Pointer(&b[0]))
		s := strings.TrimRight(string(unsafe.Slice(m.text, m.length)), "\x00")
		if m.severity <= 1 {
			bad = append(bad, s)
		} else if len(g.notes) < 40 {
			g.notes = append(g.notes, fmt.Sprintf("%s (%d): %s", what, m.id, s))
		}
	}
	g.info.call(4)
	if len(bad) > 0 {
		return fmt.Errorf("the debug layer refused %s: %s", what, strings.Join(bad[:min(3, len(bad))], " | "))
	}
	return nil
}

type resourceDesc struct {
	dimension     uint32
	align, width  uint64
	height        uint32
	depth, mips   uint16
	format        uint32
	samples, qual uint32
	layout, flags uint32
}

// buffer makes a buffer of its own. `state` only matters for acceleration structures.
func (g *gpu) buffer(what string, size uint64, heap int, flags uint32, state ...uint32) (*buffer, error) {
	size = (max(size, 256) + 255) &^ 255
	for g.used+size > g.limit && len(g.spare) > 0 {
		g.dropSpare()
	}
	if g.used+size > g.limit {
		return nil, fmt.Errorf("%w: %s needs %d MB, and %d of %d MB are in use", errMemory, what, size>>20, g.used>>20, g.limit>>20)
	}
	props := struct{ kind, page, pool, create, visible uint32 }{kind: uint32(heap)}
	d := resourceDesc{dimension: 1, width: size, height: 1, depth: 1, mips: 1, samples: 1, layout: 1, flags: flags}
	at := uint32(stateCommon)
	switch {
	case heap == heapUpload:
		at = stateUpload
	case heap == heapReadback:
		at = stateCopyDest
	case len(state) > 0:
		at = state[0]
	}
	b := &buffer{size: size, heap: heap, flag: flags}
	if err := g.fail(what, g.dev.call(27, uintptr(unsafe.Pointer(&props)), 0, uintptr(unsafe.Pointer(&d)), uintptr(at), 0, uintptr(unsafe.Pointer(&iidResource)), uintptr(unsafe.Pointer(&b.res)))); err != nil {
		return nil, err
	}
	b.addr = uint64(b.res.call(11))
	g.used += size
	g.peak = max(g.peak, g.used)
	if heap != heapDefault {
		var p unsafe.Pointer
		if err := g.fail(what, b.res.call(8, 0, 0, uintptr(unsafe.Pointer(&p)))); err != nil {
			g.free(b)
			return nil, err
		}
		b.mem = unsafe.Slice((*byte)(p), size)
	}
	return b, nil
}

func (g *gpu) free(b *buffer) {
	if b == nil || b.res == nil {
		return
	}
	b.res.release()
	b.res, b.mem = nil, nil
	g.used -= b.size
}

// room is how much more memory may be used.
func (g *gpu) room() uint64 {
	used := g.used
	for _, b := range g.spare {
		used -= b.size
	}
	return g.limit - min(g.limit, used)
}

// Making and freeing memory of the card takes longer than most work with it, so what a pass needs for a moment is kept for the next.
const (
	spareMost  = 16
	spareBytes = 256 << 20
)

// borrow finds or makes a buffer for a pass. It may be larger than asked, and holds whatever was in it before.
func (g *gpu) borrow(what string, size uint64, flags uint32) (*buffer, error) {
	at := -1
	for i, b := range g.spare {
		if b.flag == flags && b.size >= size && b.size/4 <= max(size, 1<<16) && (at < 0 || b.size < g.spare[at].size) {
			at = i
		}
	}
	if at < 0 {
		return g.buffer(what, size, heapDefault, flags)
	}
	b := g.spare[at]
	g.spare = slices.Delete(g.spare, at, at+1)
	return b, nil
}

// give takes back what borrow or lend gave.
func (g *gpu) give(b *buffer) {
	if b == nil || b.res == nil {
		return
	}
	g.spare = append(g.spare, b)
	total := uint64(0)
	for _, b := range g.spare {
		total += b.size
	}
	for len(g.spare) > spareMost || total > spareBytes && len(g.spare) > 0 {
		total -= g.spare[0].size
		g.dropSpare()
	}
}

func (g *gpu) dropSpare() {
	b := g.spare[0]
	g.spare = slices.Delete(g.spare, 0, 1)
	g.free(b)
}

// run records work, sends it and waits for it. It gives back how long the card took, in milliseconds.
// One piece at a time: the short pause between two leaves room for the desktop.
func (g *gpu) run(what string, record func(list *com)) (float64, error) {
	if err := g.fail(what, g.alloc.call(8)); err != nil {
		return 0, err
	}
	if err := g.fail(what, g.list.call(10, uintptr(unsafe.Pointer(g.alloc)), 0)); err != nil {
		return 0, err
	}
	g.list.call(53, uintptr(unsafe.Pointer(g.heap)), 2, 0)
	record(g.list)
	g.list.call(53, uintptr(unsafe.Pointer(g.heap)), 2, 1)
	g.list.call(54, uintptr(unsafe.Pointer(g.heap)), 2, 0, 2, uintptr(unsafe.Pointer(g.stamps.res)), 0)
	if err := g.fail(what, g.list.call(9)); err != nil {
		return 0, err
	}
	g.queue.call(10, 1, uintptr(unsafe.Pointer(&g.list)))
	g.at++
	if err := g.fail(what, g.queue.call(14, uintptr(unsafe.Pointer(g.fence)), uintptr(g.at))); err != nil {
		return 0, err
	}
	if done := uint64(g.fence.call(8)); done < g.at {
		if err := g.fail(what, g.fence.call(9, uintptr(g.at), g.event)); err != nil {
			return 0, err
		}
		if s, _ := syscall.WaitForSingleObject(syscall.Handle(g.event), g.patience); s != 0 {
			if r := g.dev.call(37); failed(r) {
				return 0, fmt.Errorf("%w: %s, during %s", errLost, describe(r), what)
			}
			return 0, fmt.Errorf("%w: no answer in %d seconds, during %s", errLost, g.patience/1000, what)
		}
	}
	// A lost card counts every fence as passed.
	if r := g.dev.call(37); failed(r) {
		return 0, fmt.Errorf("%w: %s, during %s", errLost, describe(r), what)
	}
	if err := g.complaints(what); err != nil {
		return 0, err
	}
	t := viewOf[uint64](g.stamps.mem)
	ms := 0.0
	if t[1] > t[0] {
		ms = float64(t[1]-t[0]) * g.tick
	}
	g.busy += ms
	g.turns++
	g.slowest = max(g.slowest, ms)
	// Long jobs give the card a real break now and then. Windows cannot sleep for much less than this.
	if g.owed += ms * g.rest; g.owed >= 4 {
		start := time.Now()
		time.Sleep(time.Duration(g.owed * float64(time.Millisecond)))
		g.owed, g.rested = 0, g.rested+float64(time.Since(start))/float64(time.Millisecond)
	}
	return ms, nil
}

// barrier describes a wait or a change of state. All three kinds share 32 bytes.
type barrier struct {
	kind, flags             uint32
	res                     *com
	sub, before, after, pad uint32
}

// settle makes later work in the same list wait for writes to a buffer, or to all of them.
func settle(list *com, b *buffer) {
	x := barrier{kind: 2}
	if b != nil {
		x.res = b.res
	}
	list.call(26, 1, uintptr(unsafe.Pointer(&x)))
}

func change(list *com, b *buffer, before, after uint32) {
	x := barrier{res: b.res, sub: 0xffffffff, before: before, after: after}
	list.call(26, 1, uintptr(unsafe.Pointer(&x)))
}

// write copies data into a buffer of the card, in pieces.
func (g *gpu) write(what string, to *buffer, at uint64, data []byte) error {
	if at+uint64(len(data)) > to.size {
		return fmt.Errorf("%s does not fit its buffer", what)
	}
	for len(data) > 0 {
		n := copy(g.up.mem, data)
		if _, err := g.run(what, func(l *com) {
			l.call(15, uintptr(unsafe.Pointer(to.res)), uintptr(at), uintptr(unsafe.Pointer(g.up.res)), 0, uintptr(n))
		}); err != nil {
			return err
		}
		data, at = data[n:], at+uint64(n)
	}
	return nil
}

// upload makes a buffer that holds some data.
func (g *gpu) upload(what string, data []byte) (*buffer, error) {
	b, err := g.buffer(what, uint64(len(data)), heapDefault, 0)
	if err != nil {
		return nil, err
	}
	if err := g.write(what, b, 0, data); err != nil {
		g.free(b)
		return nil, err
	}
	return b, nil
}

// lend is upload for a buffer that goes back with give.
func (g *gpu) lend(what string, data []byte) (*buffer, error) {
	b, err := g.borrow(what, uint64(len(data)), 0)
	if err == nil {
		if err = g.write(what, b, 0, data); err != nil {
			g.give(b)
			b = nil
		}
	}
	return b, err
}

// read copies the start of a buffer back.
func (g *gpu) read(what string, from *buffer, to []byte) error {
	for at := uint64(0); len(to) > 0; {
		n := min(len(to), stagingSize)
		if _, err := g.run(what, func(l *com) {
			l.call(15, uintptr(unsafe.Pointer(g.down.res)), 0, uintptr(unsafe.Pointer(from.res)), uintptr(at), uintptr(n))
		}); err != nil {
			return err
		}
		copy(to, g.down.mem[:n])
		to, at = to[n:], at+uint64(n)
	}
	return nil
}
