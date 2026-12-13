package main

import (
	"os/exec"
	"sort"
	"strings"
	"syscall"
	"unicode/utf16"
	"unsafe"
)

// A GUI build has no console. Create one for the provider's interactive
// prompts, without inheriting handles. Only installation uses a fixed shell script.
func launchConsole(cmd *exec.Cmd) (func(), error) {
	exe, err := syscall.UTF16PtrFromString(cmd.Path)
	if err != nil {
		return nil, err
	}
	dir, err := syscall.UTF16PtrFromString(cmd.Dir)
	if err != nil {
		return nil, err
	}
	args := make([]string, len(cmd.Args))
	for i, arg := range cmd.Args {
		args[i] = syscall.EscapeArg(arg)
	}
	line, err := syscall.UTF16PtrFromString(strings.Join(args, " "))
	if err != nil {
		return nil, err
	}
	sort.Slice(cmd.Env, func(i, j int) bool { return strings.ToUpper(cmd.Env[i]) < strings.ToUpper(cmd.Env[j]) })
	env := utf16.Encode([]rune(strings.Join(cmd.Env, "\x00") + "\x00\x00"))
	const createNewConsole = 0x00000010
	var si syscall.StartupInfo
	si.Cb = uint32(unsafe.Sizeof(si))
	var process syscall.ProcessInformation
	err = syscall.CreateProcess(exe, line, nil, nil, false, createNewConsole|syscall.CREATE_UNICODE_ENVIRONMENT, &env[0], dir, &si, &process)
	if err != nil {
		return nil, err
	}
	syscall.CloseHandle(process.Thread)
	return func() {
		syscall.WaitForSingleObject(process.Process, syscall.INFINITE)
		syscall.CloseHandle(process.Process)
	}, nil
}
