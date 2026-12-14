package provider

import (
	"context"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"sort"
	"strings"
	"syscall"
	"unicode/utf16"
	"unsafe"
)

func setupCommand(id, action, path string) *exec.Cmd {
	if action == "login" {
		if !localPath(path) {
			return nil
		}
		if id == chatGPT {
			return exec.Command(path, "login")
		}
		return exec.Command(path, "auth", "login", "--claudeai")
	}
	pkg := "OpenAI.Codex"
	if id == claude {
		pkg = "Anthropic.ClaudeCode"
	}
	// WinGet's registered app execution alias appears as an irregular file.
	alias := filepath.Join(os.Getenv("LOCALAPPDATA"), "Microsoft", "WindowsApps", "winget.exe")
	if localPath(alias) {
		if st, err := os.Stat(alias); err == nil && (st.Mode().IsRegular() || st.Mode().Type() == os.ModeIrregular) {
			return exec.Command(alias, "install", "--id", pkg, "--exact", "--source", "winget")
		}
	}
	for _, dir := range filepath.SplitList(os.Getenv("PATH")) {
		p := filepath.Join(dir, "winget.exe")
		if localPath(dir) && regular(p) {
			return exec.Command(p, "install", "--id", pkg, "--exact", "--source", "winget")
		}
	}
	return nil
}

func launchSetup(ctx context.Context, id, action, path string) error {
	cmd := setupCommand(id, action, path)
	if cmd == nil {
		return errors.New("Microsoft Store에서 ‘앱 설치 관리자’를 설치하거나 업데이트한 다음 다시 시도해 주세요.")
	}
	failed := errors.New("설치 또는 로그인 창을 열지 못했습니다. Windows 앱 설치 관리자와 실행 권한을 확인해 주세요.")
	work, err := os.MkdirTemp("", "naranhi-setup-")
	if err != nil {
		return failed
	}
	cmd.Env = environment(id, work)
	cmd.Dir = work
	if ctx.Err() != nil {
		os.RemoveAll(work)
		return contextError(ctx)
	}
	wait, err := launchConsole(cmd)
	if err != nil {
		os.RemoveAll(work)
		return failed
	}
	go func() { wait(); os.RemoveAll(work) }()
	return nil
}

// A GUI build has no console. Create one for the provider's interactive
// prompts, without inheriting handles. Both setup actions run native executables directly.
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
