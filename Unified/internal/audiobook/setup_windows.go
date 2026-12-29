package audiobook

import (
	"os/exec"
	"syscall"
)

func hidePythonWindow(cmd *exec.Cmd) {
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
}
