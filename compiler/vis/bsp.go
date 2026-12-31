package main

import (
	"encoding/binary"
	"errors"
	"fmt"
	"os"
	"slices"
	"time"
)

const (
	lumpEntities  = 0
	lumpPlanes    = 1
	lumpVerts     = 3
	lumpVis       = 4
	lumpNodes     = 5
	lumpTexinfo   = 6
	lumpFaces     = 7
	lumpLeafs     = 10
	lumpEdges     = 12
	lumpSurfedges = 13
	lumpModels    = 14
	lumpLeafFaces = 16
	lumpGame      = 35
	lumpWaterDist = 46
	lumpAmbIdxHDR = 51
	lumpAmbIdx    = 52
	lumpAmbHDR    = 55
	lumpAmb       = 56
)

var le = binary.LittleEndian

type lump struct {
	ofs     int
	version uint32
	fourCC  uint32
	data    []byte
}

type bsp struct {
	version uint32
	lumps   [64]lump
	rev     uint32
}

func readBSP(path string) (*bsp, error) {
	raw, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	return parseBSP(raw)
}

func parseBSP(raw []byte) (*bsp, error) {
	if len(raw) < 1036 || string(raw[:4]) != "VBSP" {
		return nil, errors.New("not a BSP file")
	}
	b := &bsp{version: le.Uint32(raw[4:]), rev: le.Uint32(raw[1032:])}
	if b.version != 20 && b.version != 21 && b.version != 25 {
		return nil, fmt.Errorf("BSP version %d is not supported", b.version)
	}
	for i := range b.lumps {
		h := raw[8+16*i:]
		o, n := uint64(le.Uint32(h)), uint64(le.Uint32(h[4:]))
		l := &b.lumps[i]
		l.ofs, l.version, l.fourCC = int(o), le.Uint32(h[8:]), le.Uint32(h[12:])
		if n == 0 {
			continue
		}
		if o < 1036 || o+n > uint64(len(raw)) {
			return nil, fmt.Errorf("lump %d lies outside the file", i)
		}
		if l.fourCC != 0 {
			return nil, fmt.Errorf("lump %d is compressed", i)
		}
		l.data = raw[o : o+n : o+n]
	}
	want := map[int][2]uint32{ // lump: version in 20 and 21, version in 25
		lumpLeafs: {1, 2}, lumpFaces: {1, 2}, lumpEdges: {0, 1}, lumpLeafFaces: {0, 1}, lumpVis: {0, 0}, lumpWaterDist: {0, 0},
		lumpPlanes: {0, 0}, lumpNodes: {0, 1}, lumpModels: {0, 0}, lumpTexinfo: {0, 0}, lumpVerts: {0, 0}, lumpSurfedges: {0, 0}, lumpAmbIdx: {0, 1}, lumpAmbIdxHDR: {0, 1}, lumpAmb: {1, 1}, lumpAmbHDR: {1, 1},
	}
	for i, w := range want {
		v := w[0]
		if b.version == 25 {
			v = w[1]
		}
		if l := &b.lumps[i]; len(l.data) > 0 && l.version != v {
			return nil, fmt.Errorf("lump %d has version %d, expected %d", i, l.version, v)
		}
	}
	return b, nil
}

// bytes lays the file out again in its old order. Lumps that grew push the ones after them.
func (b *bsp) bytes() ([]byte, error) {
	order := make([]int, 0, 64)
	for i := range b.lumps {
		order = append(order, i)
	}
	// An empty lump shares its offset with the one after it, so it goes first.
	slices.SortStableFunc(order, func(x, y int) int {
		p, q := &b.lumps[x], &b.lumps[y]
		if p.ofs != q.ofs {
			return p.ofs - q.ofs
		}
		if (len(p.data) == 0) != (len(q.data) == 0) {
			return len(p.data) - len(q.data)
		}
		return rank(x) - rank(y)
	})
	out := make([]byte, 1036)
	copy(out, "VBSP")
	le.PutUint32(out[4:], b.version)
	le.PutUint32(out[1032:], b.rev)
	for _, i := range order {
		l := &b.lumps[i]
		for len(out)%4 != 0 {
			out = append(out, 0)
		}
		o := len(out)
		if l.ofs == 0 && len(l.data) == 0 {
			o = 0
		}
		h := out[8+16*i:]
		le.PutUint32(h, uint32(o))
		le.PutUint32(h[4:], uint32(len(l.data)))
		le.PutUint32(h[8:], l.version)
		le.PutUint32(h[12:], l.fourCC)
		out = append(out, l.data...)
		if i == lumpGame && len(l.data) > 0 {
			if err := moveGame(out[o:], l.ofs, o); err != nil {
				return nil, err
			}
		}
	}
	for len(out)%4 != 0 {
		out = append(out, 0)
	}
	if len(out) > 1<<31-1 {
		return nil, errors.New("the file would pass 2 GB")
	}
	return out, nil
}

// rank orders lumps with the same offset: the ones filled here, as Valve's tools place them, before the rest.
func rank(i int) int {
	if k := slices.Index([]int{lumpVis, lumpAmb, lumpAmbIdx, lumpAmbIdxHDR, lumpAmbHDR}, i); k >= 0 {
		return k
	}
	return 100 + i
}

// moveGame corrects the offsets inside the game lump, which count from the start of the file.
func moveGame(d []byte, from, to int) error {
	if len(d) < 4 {
		return errors.New("the game lump is damaged")
	}
	n := int(le.Uint32(d))
	if n < 0 || n > (len(d)-4)/16 {
		return errors.New("the game lump is damaged")
	}
	for i := 0; i < n; i++ {
		h := d[4+16*i:]
		o, size := int(le.Uint32(h[8:])), int(le.Uint32(h[12:]))
		if size == 0 && o == 0 {
			continue
		}
		if o < from || o+size > from+len(d) {
			return errors.New("the game lump points outside itself")
		}
		le.PutUint32(h[8:], uint32(o-from+to))
	}
	return nil
}

// store writes a file and waits until the disk has it. Else a crash of the computer right after the rename could leave a
// map full of zeros.
func store(path string, raw []byte) error {
	f, err := os.Create(path)
	if err != nil {
		return err
	}
	_, err = f.Write(raw)
	return errors.Join(err, f.Sync(), f.Close())
}

func (b *bsp) write(path string) error {
	raw, err := b.bytes()
	if err != nil {
		return err
	}
	if _, err := parseBSP(raw); err != nil {
		return fmt.Errorf("the result does not read back: %w", err)
	}
	tmp := path + ".mvis.tmp"
	if err := store(tmp, raw); err != nil {
		os.Remove(tmp)
		return err
	}
	// Something like a virus scanner may hold the old file for a moment.
	for i := 0; ; i++ {
		if err = os.Rename(tmp, path); err == nil {
			return nil
		}
		if i == 20 {
			os.Remove(tmp)
			return err
		}
		time.Sleep(100 * time.Millisecond)
	}
}

// packVis writes rows of bits as the visibility lump, runs of zero bytes shortened. All first rows go before all second ones.
func packVis(n int, sets ...*matrix) []byte {
	out := make([]byte, 4+8*n)
	le.PutUint32(out, uint32(n))
	row := make([]byte, (n+63)/64*8)
	for k, m := range sets {
		for i := 0; i < n; i++ {
			le.PutUint32(out[4+8*i+4*k:], uint32(len(out)))
			for j, w := range m.row(i) {
				le.PutUint64(row[8*j:], w)
			}
			r := row[:(n+7)/8]
			for j := 0; j < len(r); j++ {
				out = append(out, r[j])
				if r[j] != 0 {
					continue
				}
				run := 1
				for run < 255 && j+run < len(r) && r[j+run] == 0 {
					run++
				}
				out = append(out, byte(run))
				j += run - 1
			}
		}
	}
	return out
}

func unpackVis(d []byte) (sets [2]*matrix, err error) {
	bad := errors.New("the visibility lump is damaged")
	if len(d) < 4 {
		return sets, errors.New("no visibility in this map")
	}
	n := int(le.Uint32(d))
	if n < 1 || 4+8*n > len(d) {
		return sets, bad
	}
	for k := range sets {
		sets[k] = newMatrix(n)
		for i := 0; i < n; i++ {
			at := int(le.Uint32(d[4+8*i+4*k:]))
			for j := 0; j < (n+7)/8; at++ {
				if at >= len(d) {
					return sets, bad
				}
				if d[at] != 0 {
					sets[k].b[i*sets[k].w+j/8] |= uint64(d[at]) << (j % 8 * 8)
					j++
					continue
				}
				if at++; at >= len(d) || d[at] == 0 {
					return sets, bad
				}
				j += int(d[at])
			}
		}
	}
	return sets, nil
}
