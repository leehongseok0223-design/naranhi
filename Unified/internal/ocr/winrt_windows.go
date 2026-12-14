package ocr

import (
	"bytes"
	"context"
	_ "embed"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
	"time"
)

// The command is immutable. Pixel data goes to standard input, never a
// script, command line or temporary file.
//
//go:embed recognize.ps1
var script string

func recognize(ctx context.Context, image []byte, language string) string {
	root := os.Getenv("SystemRoot")
	if !filepath.IsAbs(root) || strings.HasPrefix(filepath.ToSlash(root), "//") {
		return ""
	}
	sys := filepath.Join(root, "System32")
	exe := filepath.Join(sys, "WindowsPowerShell", "v1.0", "powershell.exe")
	cmd := exec.CommandContext(ctx, exe, "-NoLogo", "-NoProfile", "-NonInteractive", "-Command", script)
	cmd.Dir = sys
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
	cmd.Env = []string{"NARANHI_OCR_LANG=" + language, "PATH=" + sys + ";" + root}
	for _, key := range []string{"SystemRoot", "WINDIR", "USERPROFILE", "LOCALAPPDATA", "APPDATA", "TEMP", "TMP"} {
		if v, ok := os.LookupEnv(key); ok {
			cmd.Env = append(cmd.Env, key+"="+v)
		}
	}
	cmd.Stdin = bytes.NewReader(image)
	cmd.WaitDelay = time.Second
	stdout, err := cmd.StdoutPipe()
	if err != nil || cmd.Start() != nil {
		return ""
	}
	out, err := io.ReadAll(io.LimitReader(stdout, maxOutput+1))
	if err != nil || len(out) > maxOutput {
		_ = cmd.Process.Kill()
	}
	if cmd.Wait() != nil || err != nil {
		return ""
	}
	return string(out)
}
