package main

import (
	"os"
	"path/filepath"
	"strings"
)

// Only consider explicit local installation directories. An empty, relative,
// or network PATH entry must not turn a document directory into a tool source.
func localToolPath(path string) bool {
	return filepath.IsAbs(path) && !strings.HasPrefix(path, `\\`) && !strings.HasPrefix(path, "//")
}

func uniqueDirs(dirs []string) []string {
	seen := make(map[string]bool)
	out := make([]string, 0, len(dirs))
	for _, dir := range dirs {
		dir = strings.Trim(strings.TrimSpace(dir), `"`)
		if !localToolPath(dir) {
			continue
		}
		dir = filepath.Clean(dir)
		key := strings.ToLower(dir)
		if !seen[key] {
			seen[key] = true
			out = append(out, dir)
		}
	}
	return out
}

var savedToolDirs = configuredToolDirs

// Take a single snapshot per lookup. An npm prefix is not itself a PATH
// entry, so it cannot override an installed provider with an unrelated exe.
type toolRoots struct {
	path, prefixes []string
}

func toolDirs() toolRoots {
	roots := savedToolDirs()
	roots.path = uniqueDirs(append(filepath.SplitList(os.Getenv("PATH")), roots.path...))
	return roots
}

func nativeProviderPaths(name string) []string {
	user, local := os.Getenv("USERPROFILE"), os.Getenv("LOCALAPPDATA")
	exe := name + ".exe"
	var paths []string
	if name == "codex" {
		home := os.Getenv("CODEX_HOME")
		if home == "" {
			home = filepath.Join(user, ".codex")
		}
		current := filepath.Join(home, "packages", "standalone", "current")
		paths = append(paths, filepath.Join(os.Getenv("CODEX_INSTALL_DIR"), exe),
			filepath.Join(local, "Programs", "OpenAI", "Codex", "bin", exe),
			filepath.Join(current, "bin", exe), filepath.Join(current, exe))
	}
	paths = append(paths, filepath.Join(user, ".local", "bin", exe))
	// WinGet's portable installer may add the package directory to PATH
	// instead of creating a Links entry when symbolic links aren't available.
	for _, root := range []string{filepath.Join(local, "Microsoft", "WinGet"), filepath.Join(os.Getenv("ProgramFiles"), "WinGet")} {
		paths = append(paths, filepath.Join(root, "Links", exe))
		id := "Anthropic.ClaudeCode"
		if name == "codex" {
			id = "OpenAI.Codex"
		}
		pkg := filepath.Join(root, "Packages", id+"_Microsoft.Winget.Source_8wekyb3d8bbwe")
		paths = append(paths, filepath.Join(pkg, exe))
		if name == "codex" {
			_, triple := windowsTarget()
			paths = append(paths, filepath.Join(pkg, "codex-"+triple+".exe"), filepath.Join(pkg, "bin", exe))
		}
	}
	return paths
}

func windowsTarget() (string, string) {
	if strings.EqualFold(os.Getenv("PROCESSOR_ARCHITECTURE"), "ARM64") || strings.EqualFold(os.Getenv("PROCESSOR_ARCHITEW6432"), "ARM64") {
		return "arm64", "aarch64-pc-windows-msvc"
	}
	return "x64", "x86_64-pc-windows-msvc"
}

// Use the fixed package layout instead of parsing wrappers or npm user config.
// Neither npm's .cmd shim nor a shell is required to launch these packages.
func (roots toolRoots) npmPrefixes(node string) []string {
	dirs := []string{os.Getenv("NPM_CONFIG_PREFIX")}
	dirs = append(dirs, roots.prefixes...)
	dirs = append(dirs, roots.path...)
	dirs = append(dirs, filepath.Join(os.Getenv("APPDATA"), "npm"), filepath.Dir(node))
	return uniqueDirs(dirs)
}

func (roots toolRoots) npmProvider(name string) (string, []string) {
	arch, triple := windowsTarget()
	scope, pkg, script := "@openai", "codex", filepath.Join("bin", "codex.js")
	if name == "claude" {
		scope, pkg, script = "@anthropic-ai", "claude-code", "cli.js"
	}
	node := roots.node()
	for _, prefix := range roots.npmPrefixes(node) {
		modules := filepath.Join(prefix, "node_modules", scope)
		if st, err := os.Stat(modules); err != nil || !st.IsDir() {
			continue
		}
		root := filepath.Join(modules, pkg)
		optional := pkg + "-win32-" + arch
		for _, dir := range []string{root, filepath.Join(root, "node_modules", scope, optional), filepath.Join(modules, optional)} {
			if name == "codex" {
				// Current and previous releases put the native binary in different subfolders.
				vendor := filepath.Join(dir, "vendor", triple)
				for _, sub := range []string{"bin", "codex"} {
					if path := filepath.Join(vendor, sub, "codex.exe"); installedFile(path) {
						return path, nil
					}
				}
			} else {
				for _, sub := range []string{"bin", ""} {
					if path := filepath.Join(dir, sub, "claude.exe"); installedFile(path) {
						return path, nil
					}
				}
			}
		}
		if path := filepath.Join(root, script); node != "" && installedFile(path) {
			return node, []string{path}
		}
	}
	return "", nil
}

// Expand only known path variables. Do not interpret arbitrary values in the
// environment or invoke a command interpreter.
func expandInstallRoot(dir string) string {
	if !strings.HasPrefix(dir, "%") {
		return dir
	}
	key, rest, ok := strings.Cut(dir[1:], "%")
	if !ok {
		return ""
	}
	key = strings.ToUpper(key)
	switch key {
	case "APPDATA", "LOCALAPPDATA", "USERPROFILE", "PROGRAMFILES", "PROGRAMFILES(X86)", "SYSTEMROOT", "NVM_SYMLINK", "NPM_CONFIG_PREFIX":
		if root := os.Getenv(key); localToolPath(root) {
			if rest == "" {
				return root
			}
			if os.IsPathSeparator(rest[0]) {
				return filepath.Join(root, rest)
			}
		}
	}
	return ""
}
