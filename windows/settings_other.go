//go:build !windows

package main

import (
	"os"
	"os/exec"
)

func launchConsole(_ *exec.Cmd) (func(), error) { return nil, os.ErrInvalid }
