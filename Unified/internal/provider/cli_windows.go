package provider

import (
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"syscall"
)

// Resolve native executables only. Never run npm's .cmd or PowerShell shims.
func findCLI(id string) string {
	if id != chatGPT && id != claude {
		return ""
	}
	name, winget := "codex.exe", "OpenAI.Codex"
	if id == claude {
		name, winget = "claude.exe", "Anthropic.ClaudeCode"
	}
	user, local := os.Getenv("USERPROFILE"), os.Getenv("LOCALAPPDATA")
	arch, triple := "x64", "x86_64-pc-windows-msvc"
	if runtime.GOARCH == "arm64" || strings.EqualFold(os.Getenv("PROCESSOR_ARCHITEW6432"), "ARM64") {
		arch, triple = "arm64", "aarch64-pc-windows-msvc"
	}
	var dirs []string
	if id == chatGPT {
		home := os.Getenv("CODEX_HOME")
		if home == "" {
			home = filepath.Join(user, ".codex")
		}
		current := filepath.Join(home, "packages", "standalone", "current")
		dirs = append(dirs, os.Getenv("CODEX_INSTALL_DIR"), filepath.Join(local, "Programs", "OpenAI", "Codex", "bin"), filepath.Join(current, "bin"), current)
	}
	dirs = append(dirs, filepath.Join(user, ".local", "bin"))
	for _, root := range []string{filepath.Join(local, "Microsoft", "WinGet"), filepath.Join(os.Getenv("ProgramFiles"), "WinGet")} {
		pkg := filepath.Join(root, "Packages", winget+"_Microsoft.Winget.Source_8wekyb3d8bbwe")
		dirs = append(dirs, filepath.Join(root, "Links"), pkg, filepath.Join(pkg, "bin"))
		if id == chatGPT {
			dirs = append(dirs, filepath.Join(pkg, "vendor", triple, "bin"))
		}
	}
	paths := filepath.SplitList(os.Getenv("PATH"))
	dirs = append(dirs, paths...)
	for _, dir := range dirs {
		if !localPath(dir) {
			continue
		}
		if path := filepath.Join(dir, name); regular(path) {
			return path
		}
		if id == chatGPT && strings.HasPrefix(filepath.Base(dir), "OpenAI.Codex_") {
			if path := filepath.Join(dir, "codex-"+triple+".exe"); regular(path) {
				return path
			}
		}
	}

	// npm can hoist the platform package or keep it nested inside the CLI.
	prefixes := []string{os.Getenv("NPM_CONFIG_PREFIX"), filepath.Join(os.Getenv("APPDATA"), "npm"),
		filepath.Join(os.Getenv("ProgramFiles"), "nodejs"), os.Getenv("NVM_SYMLINK")}
	scope, pkg := "@openai", "codex"
	if id == claude {
		scope, pkg = "@anthropic-ai", "claude-code"
	}
	optional := pkg + "-win32-" + arch
	for _, prefix := range append(prefixes, paths...) {
		if !localPath(prefix) {
			continue
		}
		modules := filepath.Join(prefix, "node_modules", scope)
		if st, err := os.Stat(modules); err != nil || !st.IsDir() {
			continue
		}
		root := filepath.Join(modules, pkg)
		for _, base := range []string{root, filepath.Join(root, "node_modules", scope, optional), filepath.Join(modules, optional)} {
			subs := []string{"bin", ""}
			if id == chatGPT {
				base = filepath.Join(base, "vendor", triple)
				subs = []string{"bin", "codex"}
			}
			for _, sub := range subs {
				if path := filepath.Join(base, sub, name); regular(path) {
					return path
				}
			}
		}
	}
	return ""
}

func regular(path string) bool {
	st, err := os.Stat(path)
	return err == nil && st.Mode().IsRegular()
}

func platformEnv(work string) []string {
	env := []string{"TEMP=" + work, "TMP=" + work}
	for _, key := range []string{"SystemRoot", "WINDIR", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "HOME", "USERNAME", "HOMEPATH", "HOMEDRIVE",
		"ProgramFiles", "ProgramFiles(x86)", "ProgramData", "PROCESSOR_ARCHITECTURE", "OS", "LANG"} {
		if v, ok := os.LookupEnv(key); ok {
			env = append(env, key+"="+v)
		}
	}
	var dirs []string
	for _, dir := range filepath.SplitList(os.Getenv("PATH")) {
		if localPath(dir) {
			dirs = append(dirs, dir)
		}
	}
	return append(env, "PATH="+strings.Join(dirs, ";"))
}

func configureProcess(cmd *exec.Cmd) {
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
}
