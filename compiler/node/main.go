// mnode runs a script with the Node that is part of the packed Mallet, so AI apps can reach Mallet on a computer without Node.
package main

import (
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
)

func main() {
	self, err := os.Executable()
	if err == nil {
		// Mallet/resources/app/dist/mnode.exe
		app := filepath.Join(filepath.Dir(self), "..", "..", "..", "Mallet.exe")
		c := exec.Command(app, os.Args[1:]...)
		c.Env = append(os.Environ(), "ELECTRON_RUN_AS_NODE=1")
		// The script gets the very same pipes, so it ends when the AI app closes them.
		c.Stdin, c.Stdout, c.Stderr = os.Stdin, os.Stdout, os.Stderr
		err = c.Run()
	}
	var left *exec.ExitError
	if errors.As(err, &left) {
		os.Exit(left.ExitCode())
	}
	if err != nil {
		fmt.Fprintln(os.Stderr, "Mallet could not be started:", err)
		os.Exit(1)
	}
}
