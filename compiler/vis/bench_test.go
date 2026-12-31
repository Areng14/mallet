package main

import (
	"bytes"
	"os"
	"path/filepath"
	"testing"
)

// Set MVIS_REF to a folder of maps finished by Valve's vvis and MVIS_RAW to the same maps before it.
func TestAgainstValve(t *testing.T) {
	ref, raw := os.Getenv("MVIS_REF"), os.Getenv("MVIS_RAW")
	if ref == "" || raw == "" {
		t.Skip("no maps given")
	}
	files, _ := filepath.Glob(filepath.Join(ref, "*.bsp"))
	for _, f := range files {
		t.Run(filepath.Base(f), func(t *testing.T) {
			want, err := readBSP(f)
			if err != nil {
				t.Fatal(err)
			}
			b, err := readBSP(filepath.Join(raw, filepath.Base(f)))
			if err != nil {
				t.Skip(err)
			}
			sets, err := unpackVis(want.lumps[lumpVis].data)
			if err != nil {
				t.Fatal(err)
			}
			pas := audible(8, sets[0])
			if !bytes.Equal(packVis(pas.n, pas), packVis(pas.n, sets[1])) {
				t.Error("the audible set differs")
			}
			if err := b.apply(8, sets[0], pas, firstFog(b)); err != nil {
				t.Fatal(err)
			}
			for _, i := range []int{lumpVis, lumpWaterDist, lumpAmbIdx, lumpAmb} {
				if !bytes.Equal(b.lumps[i].data, want.lumps[i].data) {
					t.Errorf("lump %d differs", i)
				}
			}
			x, _ := b.leafs()
			y, _ := want.leafs()
			n := 0
			for i := 0; i < x.n; i++ {
				if !bytes.Equal(x.d[i*x.stride:(i+1)*x.stride], y.d[i*x.stride:(i+1)*x.stride]) {
					if n++; n < 5 {
						t.Errorf("leaf %d differs: %+v, Valve %+v", i, x.at(i), y.at(i))
						t.Error(b.lumps[lumpWaterDist].data[2*i:2*i+2], want.lumps[lumpWaterDist].data[2*i:2*i+2])
					}
				}
			}
			got, err := b.bytes()
			if err != nil {
				t.Fatal(err)
			}
			whole, _ := os.ReadFile(f)
			t.Log(x.n, "leafs,", n, "differ, whole file the same:", bytes.Equal(got, whole))
		})
	}
}

// firstFog is Valve's rule: the first controller decides.
func firstFog(b *bsp) float64 {
	b = &bsp{version: b.version, lumps: b.lumps}
	d := b.lumps[lumpEntities].data
	if i := bytes.Index(d, []byte("env_fog_controller")); i >= 0 {
		start := bytes.LastIndexByte(d[:i], '{')
		b.lumps[lumpEntities].data = d[start : i+bytes.IndexByte(d[i:], '}')+1]
	}
	return b.fogRadius()
}
