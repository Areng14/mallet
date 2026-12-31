//go:build windows

package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"slices"
	"strings"
	"syscall"
	"time"
)

// answer is the line that -probe prints.
type answer struct {
	OK      bool    `json:"ok"`
	Why     string  `json:"why,omitempty"` // Why not, in words for the user.
	Card    *card   `json:"card,omitempty"`
	Others  []*card `json:"others,omitempty"`
	Version int     `json:"version"` // Of the scene file and of what this program prints.
	Ms      int64   `json:"ms"`
}

const version = 1

func whyNot(all []*card, o options) string {
	if o.adapter >= 0 && !slices.ContainsFunc(all, func(c *card) bool { return c.Index == o.adapter }) {
		return fmt.Sprintf("There is no adapter %d.", o.adapter)
	}
	var real []*card
	for _, c := range all {
		if o.adapter >= 0 && c.Index == o.adapter || o.adapter < 0 && !c.Software || len(all) == 1 {
			real = append(real, c)
		}
	}
	if len(real) == 0 {
		return "No graphics card was found."
	}
	var w []string
	for _, c := range real {
		w = append(w, c.Name+": "+c.Why)
	}
	return strings.Join(w, " ")
}

func look(o options) answer {
	a := answer{Version: version}
	l, err := openLibrary(o)
	if err != nil {
		a.Why = strings.TrimPrefix(err.Error(), errUnfit.Error()+": ")
		return a
	}
	defer l.factory.release()
	all := l.cards(o)
	b := best(all, o)
	for _, c := range all {
		if c != b {
			a.Others = append(a.Others, c)
		}
		c.adapter.release()
	}
	if a.Card, a.OK = b, b != nil; !a.OK {
		a.Why = whyNot(all, o)
	}
	return a
}

// probe asks in a second copy of this program, because a broken driver can take its whole process down or never answer.
func probe(args []string, patience time.Duration) answer {
	start := time.Now()
	bad := func(why string) answer {
		return answer{Why: why, Version: version, Ms: time.Since(start).Milliseconds()}
	}
	me, err := os.Executable()
	if err != nil {
		return bad("The program could not find itself: " + err.Error())
	}
	c := exec.Command(me, append([]string{"-probe-inner"}, args...)...)
	c.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
	var out bytes.Buffer
	c.Stdout = &out
	if err := c.Start(); err != nil {
		return bad("The check could not start: " + err.Error())
	}
	done := make(chan error, 1)
	go func() { done <- c.Wait() }()
	select {
	case err = <-done:
	case <-time.After(patience):
		_ = c.Process.Kill()
		// A process stuck inside a driver may not even die. Do not wait for it.
		return bad(fmt.Sprintf("The graphics driver did not answer in %d seconds.", int(patience.Seconds())))
	}
	var a answer
	if json.Unmarshal(out.Bytes(), &a) != nil {
		var x *exec.ExitError
		if errors.As(err, &x) {
			return bad(fmt.Sprintf("The graphics driver crashed while it was asked (0x%08x).", uint32(x.ExitCode())))
		}
		return bad("The check gave no answer.")
	}
	a.Ms = time.Since(start).Milliseconds()
	return a
}
