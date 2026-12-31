//go:build !windows

package main

import (
	"os"
	"syscall"
)

// restartProgram turns this process into the program at that path, in the same terminal.
func restartProgram(program string, args []string) error {
	return syscall.Exec(program, append([]string{program}, args...), os.Environ())
}
