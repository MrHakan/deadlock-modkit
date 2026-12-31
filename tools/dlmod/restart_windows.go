//go:build windows

package main

import (
	"fmt"
	"strings"
	"syscall"
	"unsafe"
)

var procShellExecute = syscall.NewLazyDLL("shell32.dll").NewProc("ShellExecuteW")

// restartProgram opens the program in a window of its own; this one then closes. A child in the
// same window would share its key presses with this program, which is still reading them.
func restartProgram(program string, args []string) error {
	quoted := make([]string, len(args))
	for i, arg := range args {
		quoted[i] = syscall.EscapeArg(arg)
	}
	file, err := syscall.UTF16PtrFromString(program)
	if err != nil {
		return err
	}
	parameters, err := syscall.UTF16PtrFromString(strings.Join(quoted, " "))
	if err != nil {
		return err
	}
	const showNormal, failedUpTo = 1, 32
	code, _, _ := procShellExecute.Call(0, 0, uintptr(unsafe.Pointer(file)), uintptr(unsafe.Pointer(parameters)), 0, showNormal)
	if code <= failedUpTo {
		return fmt.Errorf("Windows error %d", code)
	}
	return nil
}
