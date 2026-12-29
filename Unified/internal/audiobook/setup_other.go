//go:build !windows

package audiobook

import "os/exec"

func hidePythonWindow(*exec.Cmd) {}
