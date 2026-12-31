// msteam talks to Steam for Mallet: it lists the maps the signed-in person has on the Portal 2 Workshop, and puts a map
// there. It uses the steam_api64.dll that comes with the game. One request comes in as JSON on standard input, and
// answers go out as JSON, one a line. Steam only ever sees what the request names.
package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"regexp"
	"runtime"
	"strconv"
	"strings"
	"syscall"
	"time"
	"unsafe"
)

type request struct {
	Do  string `json:"do"`  // list or publish
	Dll string `json:"dll"` // the game's steam_api64.dll
	// Publishing. An empty id makes a new item, and fields left out of an update stay as they are.
	ID          string    `json:"id"`
	Map         string    `json:"map"`  // the .bsp to send
	Name        string    `json:"name"` // the map's name in the cloud, without a folder or .bsp
	Picture     string    `json:"picture"`
	Title       *string   `json:"title"`
	Description *string   `json:"description"`
	Note        string    `json:"note"`
	Tags        *[]string `json:"tags"`
	Visible     *int      `json:"visible"` // 0 everyone, 1 friends, 2 only me
}

// The publishing tool's own number and the game's.
const tool, game = 644, 620

func say(v any) { b, _ := json.Marshal(v); os.Stdout.Write(append(b, '\n')) }

type steam struct {
	do                      func(name string, a ...uintptr) uintptr
	store, ugc, utils, user uintptr
}

func (s *steam) call(name string, a ...uintptr) uintptr { return s.do(name, a...) }

// through calls the real library.
func through(dll *syscall.DLL) func(string, ...uintptr) uintptr {
	return func(name string, a ...uintptr) uintptr {
		p, err := dll.FindProc("SteamAPI_" + name)
		if err != nil {
			fail("This game's Steam files are too old for publishing.")
		}
		r, _, _ := p.Call(a...)
		return r
	}
}
func yes(r uintptr) bool { return r&0xff != 0 }

// Strings handed to Steam have to stay where they are until it has read them.
var kept [][]byte

func str(s string) uintptr {
	b := append([]byte(strings.ReplaceAll(s, "\x00", "")), 0)
	kept = append(kept, b)
	return uintptr(unsafe.Pointer(&b[0]))
}
func fail(text string) { say(map[string]any{"type": "error", "text": text}); os.Exit(1) }

func open(dll string) *steam {
	os.Setenv("SteamAppId", fmt.Sprint(tool))
	os.Setenv("SteamGameId", fmt.Sprint(tool))
	d, err := syscall.LoadDLL(dll)
	if err != nil {
		fail("The game's Steam files were not found.")
	}
	s := &steam{do: through(d)}
	if !yes(s.call("IsSteamRunning")) {
		fail("Steam is not running. Start it, sign in and try again.")
	}
	if !yes(s.call("InitSafe")) {
		fail("Steam did not let Mallet in. Check that you are signed in and that Portal 2 is in your library.")
	}
	make, err := d.FindProc("SteamInternal_CreateInterface")
	if err != nil {
		fail("This game's Steam files are too old for publishing.")
	}
	client, _, _ := make.Call(str("SteamClient017"))
	pipe, who := s.call("GetHSteamPipe"), s.call("GetHSteamUser")
	if client != 0 {
		s.store = s.call("ISteamClient_GetISteamRemoteStorage", client, who, pipe, str("STEAMREMOTESTORAGE_INTERFACE_VERSION014"))
		s.ugc = s.call("ISteamClient_GetISteamUGC", client, who, pipe, str("STEAMUGC_INTERFACE_VERSION010"))
		s.user = s.call("ISteamClient_GetISteamUser", client, who, pipe, str("SteamUser019"))
		s.utils = s.call("ISteamClient_GetISteamUtils", client, pipe, str("SteamUtils009"))
	}
	if s.store == 0 || s.ugc == 0 || s.user == 0 || s.utils == 0 {
		fail("Steam does not offer the Workshop to this version of the game's files.")
	}
	return s
}

// wait lets Steam work until a call is answered, and copies the answer out.
func (s *steam) wait(call uintptr, kind int, size int, limit time.Duration) ([]byte, error) {
	if call == 0 {
		return nil, errors.New("Steam did not take the request.")
	}
	end := time.Now().Add(limit)
	var bad byte
	for !yes(s.call("ISteamUtils_IsAPICallCompleted", s.utils, call, uintptr(unsafe.Pointer(&bad)))) {
		if time.Now().After(end) {
			return nil, errors.New("Steam did not answer in time.")
		}
		s.call("RunCallbacks")
		time.Sleep(30 * time.Millisecond)
	}
	out := make([]byte, size)
	if !yes(s.call("ISteamUtils_GetAPICallResult", s.utils, call, uintptr(unsafe.Pointer(&out[0])), uintptr(size), uintptr(kind), uintptr(unsafe.Pointer(&bad)))) || bad != 0 {
		return nil, errors.New("Steam did not answer. Check that it is online.")
	}
	return out, nil
}

// reader walks through a Steam struct, which aligns every field to its own size.
type reader struct {
	b  []byte
	at int
}

func (r *reader) pad(n int) { r.at = (r.at + n - 1) / n * n }
func (r *reader) u32() uint32 {
	r.pad(4)
	v := *(*uint32)(unsafe.Pointer(&r.b[r.at]))
	r.at += 4
	return v
}
func (r *reader) u64() uint64 {
	r.pad(8)
	v := *(*uint64)(unsafe.Pointer(&r.b[r.at]))
	r.at += 8
	return v
}
func (r *reader) flag() bool { r.at++; return r.b[r.at-1] != 0 }
func (r *reader) text(n int) string {
	t := r.b[r.at : r.at+n]
	r.at += n
	for i, c := range t {
		if c == 0 {
			return string(t[:i])
		}
	}
	return string(t)
}

type item struct {
	ID          string   `json:"id"`
	Title       string   `json:"title"`
	Description string   `json:"description"`
	Visible     int      `json:"visible"`
	Tags        []string `json:"tags"`
	File        string   `json:"file"`
	Size        int64    `json:"size"`
	Updated     int64    `json:"updated"`
	Picture     string   `json:"picture"`
	Creator     uint32   `json:"creator"`
}

func (s *steam) page(who, page int) ([]item, int, error) {
	q := s.call("ISteamUGC_CreateQueryUserUGCRequest", s.ugc, uintptr(who), 0, 0, 1, tool, game, uintptr(page))
	if q == ^uintptr(0) || q == 0 {
		return nil, 0, errors.New("Steam did not take the request.")
	}
	defer s.call("ISteamUGC_ReleaseQueryUGCRequest", s.ugc, q)
	s.call("ISteamUGC_SetReturnLongDescription", s.ugc, q, 1)
	s.call("ISteamUGC_SetAllowCachedResponse", s.ugc, q, 0)
	b, err := s.wait(s.call("ISteamUGC_SendQueryUGCRequest", s.ugc, q), 3401, 24, 30*time.Second)
	if err != nil {
		return nil, 0, err
	}
	r := reader{b: b}
	r.u64()
	if e := r.u32(); e != 1 {
		return nil, 0, errors.New(reason(e))
	}
	n, total := int(r.u32()), int(r.u32())
	var l []item
	for i := 0; i < n; i++ {
		d := make([]byte, 16384)
		if !yes(s.call("ISteamUGC_GetQueryUGCResult", s.ugc, q, uintptr(i), uintptr(unsafe.Pointer(&d[0])))) {
			continue
		}
		r := reader{b: d}
		x := item{ID: fmt.Sprint(r.u64())}
		if ok, kind := r.u32(), r.u32(); ok != 1 || kind != 0 {
			continue
		}
		x.Creator = r.u32()
		r.u32()
		x.Title = r.text(129)
		x.Description = r.text(8000)
		r.u64()
		r.u32()
		x.Updated = int64(r.u32())
		r.u32()
		x.Visible = int(r.u32())
		r.flag()
		r.flag()
		r.flag()
		x.Tags = []string{}
		for _, t := range strings.Split(r.text(1025), ",") {
			if t != "" {
				x.Tags = append(x.Tags, t)
			}
		}
		r.u64()
		r.u64()
		x.File = r.text(260)
		x.Size = int64(r.u32())
		u := make([]byte, 1024)
		if yes(s.call("ISteamUGC_GetQueryUGCPreviewURL", s.ugc, q, uintptr(i), uintptr(unsafe.Pointer(&u[0])), 1024)) {
			x.Picture = (&reader{b: u}).text(1024)
		}
		l = append(l, x)
	}
	return l, total, nil
}

func (s *steam) list() {
	who, all := int(uint32(s.call("ISteamUser_GetSteamID", s.user))), []item{}
	for page := 1; page <= 40; page++ {
		l, total, err := s.page(who, page)
		if err != nil {
			fail("Your published maps could not be read. " + err.Error())
		}
		all = append(all, l...)
		if page*50 >= total {
			break
		}
	}
	say(map[string]any{"type": "list", "items": all, "room": s.room()})
}

// room is how many bytes still fit in the cloud, or -1 when Steam does not say.
func (s *steam) room() int64 {
	var total, free uint64
	if !yes(s.call("ISteamRemoteStorage_GetQuota", s.store, uintptr(unsafe.Pointer(&total)), uintptr(unsafe.Pointer(&free)))) {
		return -1
	}
	return int64(free)
}

func reason(code uint32) string {
	switch code {
	case 3:
		return "Steam is offline."
	case 8, 9:
		return "Steam could not use the file or its details."
	case 15:
		return "Steam did not allow it. A new or limited Steam account cannot publish."
	case 16:
		return "Steam did not answer in time."
	case 17:
		return "This account may not publish to the Workshop."
	case 20:
		return "The Workshop is not available right now."
	case 21:
		return "You are not signed in to Steam."
	case 25:
		return "The Workshop's limit was reached."
	case 84:
		return "Steam wants you to wait a while before the next upload."
	}
	return fmt.Sprintf("Steam answered with error %d.", code)
}

// tags is the list the way Steam wants it: an array of texts and how many there are.
type tags struct {
	list uintptr
	n    int32
}

var lists [][]uintptr

func tagsOf(l []string) *tags {
	p := make([]uintptr, len(l)+1)
	for i, t := range l {
		p[i] = str(t)
	}
	lists = append(lists, p)
	return &tags{uintptr(unsafe.Pointer(&p[0])), int32(len(l))}
}

// put copies a file into the person's Steam Cloud, where the Workshop takes it from.
func (s *steam) put(path, name string, part func(float64)) error {
	f, err := os.Open(path)
	if err != nil {
		return errors.New("The file could not be read.")
	}
	defer f.Close()
	i, err := f.Stat()
	if err != nil || i.Size() == 0 {
		return errors.New("The file could not be read.")
	}
	if room := s.room(); room >= 0 && room < i.Size() {
		return fmt.Errorf("Your Steam Cloud has room for %d MB, and this needs %d MB.", room>>20, i.Size()>>20+1)
	}
	h := s.call("ISteamRemoteStorage_FileWriteStreamOpen", s.store, str(name))
	if h == 0 || h == ^uintptr(0) {
		return errors.New("Steam Cloud did not take the file. Check that Steam Cloud is turned on in Steam's settings.")
	}
	b, sent := make([]byte, 4<<20), int64(0)
	for {
		n, err := f.Read(b)
		if n > 0 {
			if !yes(s.call("ISteamRemoteStorage_FileWriteStreamWriteChunk", s.store, h, uintptr(unsafe.Pointer(&b[0])), uintptr(n))) {
				s.call("ISteamRemoteStorage_FileWriteStreamCancel", s.store, h)
				return errors.New("Steam Cloud stopped taking the file.")
			}
			sent += int64(n)
			part(float64(sent) / float64(i.Size()))
		}
		if err == io.EOF {
			break
		}
		if err != nil {
			s.call("ISteamRemoteStorage_FileWriteStreamCancel", s.store, h)
			return errors.New("The file could not be read.")
		}
	}
	if sent != i.Size() {
		s.call("ISteamRemoteStorage_FileWriteStreamCancel", s.store, h)
		return errors.New("The map changed while it was being sent. Try again when the compile is done.")
	}
	if !yes(s.call("ISteamRemoteStorage_FileWriteStreamClose", s.store, h)) {
		return errors.New("Steam Cloud did not keep the file.")
	}
	return nil
}

// check finds what Steam would refuse, before anything is sent.
func check(q *request) (uint64, error) {
	id := uint64(0)
	if q.ID != "" {
		n, err := strconv.ParseUint(q.ID, 10, 64)
		if err != nil || n == 0 {
			return 0, errors.New("That is not a Workshop item.")
		}
		id = n
	} else if q.Map == "" || q.Picture == "" || q.Title == nil || q.Visible == nil {
		return 0, errors.New("A new map needs a compiled map, a picture and a title.")
	}
	if q.Title != nil && (strings.TrimSpace(*q.Title) == "" || len(*q.Title) > 128) {
		return 0, errors.New("The title has to be between 1 and 128 letters long.")
	}
	if q.Description != nil && len(*q.Description) >= 8000 || len(q.Note) >= 8000 {
		return 0, errors.New("The description is too long. Steam takes up to 8000 letters.")
	}
	if q.Visible != nil && (*q.Visible < 0 || *q.Visible > 2) {
		return 0, errors.New("The request could not be read.")
	}
	if q.Map != "" {
		if !regexp.MustCompile(`^[A-Za-z0-9_\-]{1,100}$`).MatchString(q.Name) {
			return 0, errors.New("The map's file name may only have letters, numbers, _ and -. Save the map under another name and compile it again.")
		}
		f, err := os.Open(q.Map)
		if err != nil {
			return 0, errors.New("The compiled map was not found.")
		}
		defer f.Close()
		b := make([]byte, 4)
		if _, err := io.ReadFull(f, b); err != nil || string(b) != "VBSP" {
			return 0, errors.New("That file is not a compiled map.")
		}
	}
	return id, nil
}

func (s *steam) publish(q *request) (uint64, bool, error) {
	id, err := check(q)
	if err != nil {
		return 0, false, err
	}
	file, picture := "mymaps/"+q.Name+".bsp", "mymaps/"+q.Name+"_thumb.jpg"
	step := func(name string, part float64) { say(map[string]any{"type": "step", "name": name, "part": part}) }
	var sent []string
	// What is left in the cloud only takes up room. The Workshop keeps its own copy.
	defer func() {
		for _, f := range sent {
			s.call("ISteamRemoteStorage_FileDelete", s.store, str(f))
		}
	}()
	if q.Map != "" {
		sent = append(sent, file)
		if err := s.put(q.Map, file, func(p float64) { step("Preparing the map", p) }); err != nil {
			return 0, false, err
		}
	}
	if q.Picture != "" {
		if q.Name == "" {
			picture = "mymaps/" + q.ID + "_thumb.jpg"
		}
		sent = append(sent, picture)
		if err := s.put(q.Picture, picture, func(float64) {}); err != nil {
			return 0, false, err
		}
	}
	step("Sending to Steam", -1)
	var call uintptr
	kind := 1309
	if id == 0 {
		text, l := "", []string{}
		if q.Description != nil {
			text = *q.Description
		}
		if q.Tags != nil {
			l = *q.Tags
		}
		t := tagsOf(l)
		call = s.call("ISteamRemoteStorage_PublishWorkshopFile", s.store, str(file), str(picture), game, str(*q.Title), str(text), uintptr(*q.Visible), uintptr(unsafe.Pointer(t)), 0)
		runtime.KeepAlive(t)
	} else {
		kind = 1316
		u := s.call("ISteamRemoteStorage_CreatePublishedFileUpdateRequest", s.store, uintptr(id))
		if u == 0 || u == ^uintptr(0) {
			return 0, false, errors.New("Steam did not take the request.")
		}
		ok := true
		set := func(name string, v uintptr) {
			ok = ok && yes(s.call("ISteamRemoteStorage_UpdatePublishedFile"+name, s.store, u, v))
		}
		if q.Map != "" {
			set("File", str(file))
		}
		if q.Picture != "" {
			set("PreviewFile", str(picture))
		}
		if q.Title != nil {
			set("Title", str(*q.Title))
		}
		if q.Description != nil {
			set("Description", str(*q.Description))
		}
		if q.Visible != nil {
			set("Visibility", uintptr(*q.Visible))
		}
		if q.Tags != nil {
			t := tagsOf(*q.Tags)
			set("Tags", uintptr(unsafe.Pointer(t)))
			runtime.KeepAlive(t)
		}
		if q.Note != "" {
			set("SetChangeDescription", str(q.Note))
		}
		if !ok {
			return 0, false, errors.New("Steam did not take the changes.")
		}
		call = s.call("ISteamRemoteStorage_CommitPublishedFileUpdate", s.store, u)
	}
	// A big map on a slow line takes long.
	b, err := s.wait(call, kind, 24, 3*time.Hour)
	if err != nil {
		return 0, false, err
	}
	r := reader{b: b}
	if e := r.u32(); e != 1 {
		return 0, false, errors.New(reason(e))
	}
	id = r.u64()
	return id, r.flag(), nil
}

func main() {
	runtime.LockOSThread()
	var q request
	if err := json.NewDecoder(os.Stdin).Decode(&q); err != nil {
		fail("The request could not be read.")
	}
	switch q.Do {
	case "list":
		s := open(q.Dll)
		s.list()
		s.call("Shutdown")
	case "publish":
		if _, err := check(&q); err != nil {
			fail(err.Error())
		}
		s := open(q.Dll)
		id, terms, err := s.publish(&q)
		if err != nil {
			fail(err.Error())
		}
		say(map[string]any{"type": "done", "id": fmt.Sprint(id), "terms": terms})
		s.call("Shutdown")
	default:
		fail("The request could not be read.")
	}
}
