package main

import (
	"encoding/binary"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"unsafe"
)

func text(p uintptr) string {
	var b []byte
	for ; *(*byte)(at(p)) != 0; p++ {
		b = append(b, *(*byte)(at(p)))
	}
	return string(b)
}
func at(p uintptr) unsafe.Pointer { return *(*unsafe.Pointer)(unsafe.Pointer(&p)) }

// fake stands in for Steam and writes down what it is asked. Nothing leaves the computer.
func fake(result uint32) (*steam, *[]string) {
	log := &[]string{}
	add := func(s ...string) { *log = append(*log, strings.Join(s, " ")) }
	list := func(p uintptr) string {
		t, l := (*tags)(at(p)), []string{}
		for i := 0; i < int(t.n); i++ {
			l = append(l, text(*(*uintptr)(at(t.list + uintptr(i)*8))))
		}
		return strings.Join(l, ",")
	}
	s := &steam{store: 1, ugc: 2, utils: 3, user: 4}
	s.do = func(name string, a ...uintptr) uintptr {
		n := strings.TrimPrefix(strings.TrimPrefix(name, "ISteamRemoteStorage_"), "UpdatePublishedFile")
		switch {
		case n == "GetQuota":
			*(*uint64)(at(a[2])) = 10 << 20
		case n == "FileWriteStreamOpen":
			add("open", text(a[1]))
			return 7
		case n == "PublishWorkshopFile":
			if a[3] != 620 || a[8] != 0 {
				add("wrong numbers")
			}
			add("publish", text(a[1]), text(a[2]), text(a[4]), text(a[5]), string(rune('0'+a[6])), list(a[7]))
			return 9
		case n == "CreatePublishedFileUpdateRequest":
			add("change", string(rune('0'+a[1])))
			return 8
		case n == "CommitPublishedFileUpdate":
			add("commit")
			return 9
		case n == "FileDelete":
			add("delete", text(a[1]))
		case n == "Tags":
			add("Tags", list(a[2]))
		case n == "Visibility":
			add("Visibility", string(rune('0'+a[2])))
		case strings.HasPrefix(name, "ISteamRemoteStorage_UpdatePublishedFile"):
			add(n, text(a[2]))
		case name == "ISteamUtils_GetAPICallResult":
			b := unsafe.Slice((*byte)(at(a[2])), a[3])
			binary.LittleEndian.PutUint32(b, result)
			binary.LittleEndian.PutUint64(b[8:], 1<<40+5)
			b[16] = 1
		}
		return 1
	}
	return s, log
}
func files(t *testing.T) (string, string) {
	d := t.TempDir()
	m, p := filepath.Join(d, "a.bsp"), filepath.Join(d, "a.jpg")
	os.WriteFile(m, append([]byte("VBSP"), make([]byte, 5<<20)...), 0o600)
	os.WriteFile(p, []byte("jpg"), 0o600)
	return m, p
}

func TestNew(t *testing.T) {
	s, log := fake(1)
	m, p := files(t)
	title, about, all := "Ünder", "Text", 2
	id, terms, err := s.publish(&request{Map: m, Picture: p, Name: "sp_a", Title: &title, Description: &about, Visible: &all, Tags: &[]string{"Singleplayer", "Turret"}})
	if err != nil || id != 1<<40+5 || !terms {
		t.Fatal(id, terms, err)
	}
	want := "open mymaps/sp_a.bsp|open mymaps/sp_a_thumb.jpg|publish mymaps/sp_a.bsp mymaps/sp_a_thumb.jpg Ünder Text 2 Singleplayer,Turret|delete mymaps/sp_a.bsp|delete mymaps/sp_a_thumb.jpg"
	if got := strings.Join(*log, "|"); got != want {
		t.Fatal(got)
	}
}
func TestUpdateSendsOnlyWhatChanged(t *testing.T) {
	s, log := fake(1)
	title := "B"
	if _, _, err := s.publish(&request{ID: "5", Title: &title, Note: "Fixed"}); err != nil {
		t.Fatal(err)
	}
	if got := strings.Join(*log, "|"); got != "change 5|Title B|SetChangeDescription Fixed|commit" {
		t.Fatal(got)
	}
	s, log = fake(1)
	m, _ := files(t)
	if _, _, err := s.publish(&request{ID: "5", Map: m, Name: "sp_a"}); err != nil {
		t.Fatal(err)
	}
	if got := strings.Join(*log, "|"); got != "open mymaps/sp_a.bsp|change 5|File mymaps/sp_a.bsp|commit|delete mymaps/sp_a.bsp" {
		t.Fatal(got)
	}
}
func TestRefusals(t *testing.T) {
	m, p := files(t)
	title, long, all := "A", strings.Repeat("x", 129), 0
	for n, q := range map[string]*request{
		"no title": {Map: m, Picture: p, Name: "a", Visible: &all}, "long title": {ID: "5", Title: &long}, "bad id": {ID: "x"},
		"bad name": {Map: m, Picture: p, Name: "../a", Title: &title, Visible: &all}, "not a map": {Map: p, Picture: p, Name: "a", Title: &title, Visible: &all},
	} {
		s, log := fake(1)
		if _, _, err := s.publish(q); err == nil || len(*log) > 0 {
			t.Error(n, err, *log)
		}
	}
	s, log := fake(17)
	if _, _, err := s.publish(&request{Map: m, Picture: p, Name: "a", Title: &title, Visible: &all}); err == nil || !strings.Contains((*log)[len(*log)-1], "delete") {
		t.Error("a refusal by Steam has to be told, and tidied up after", err)
	}
	os.Truncate(m, 11<<20)
	s, _ = fake(1)
	if _, _, err := s.publish(&request{ID: "5", Map: m, Name: "a"}); err == nil || !strings.Contains(err.Error(), "room") {
		t.Error("a full cloud has to be told", err)
	}
}
