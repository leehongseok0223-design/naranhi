package main

import (
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
)

func TestToolIsolationWithInstalledRunner(t *testing.T) {
	root := t.TempDir()
	writeTestTool(t, filepath.Join(root, "winget.exe"), "fixture")
	writeTestTool(t, filepath.Join(root, "node.exe"), "fixture")
	writeTestTool(t, filepath.Join(root, "node_modules", "npm", "bin", "npm-cli.js"), "fixture")
	previous := savedToolDirs
	t.Cleanup(func() { savedToolDirs = previous })
	savedToolDirs = func() toolRoots { return toolRoots{path: []string{root}, prefixes: []string{root}} }
	t.Setenv("NPM_CONFIG_PREFIX", root)
	t.Setenv("NVM_SYMLINK", root)
	t.Run("uninstalled", func(t *testing.T) {
		isolatedTools(t)
		for _, name := range []string{"codex", "claude"} {
			if _, cmd := installationPlan(name, ""); cmd != nil {
				t.Fatalf("runner installer leaked into %s fixture", name)
			}
		}
	})
	if dirs := savedToolDirs(); len(dirs.path) != 1 || dirs.path[0] != root {
		t.Fatal("fixture did not restore search function")
	}
}

func expectProvider(t *testing.T, provider, path string, args ...string) {
	t.Helper()
	got, params := providerPath(provider)
	if got != path || !reflect.DeepEqual(params, args) {
		t.Fatalf("%s got %q %v; want %q %v", provider, got, params, path, args)
	}
}

func TestNativeToolSearch(t *testing.T) {
	for _, tc := range []struct{ name, location string }{
		{"codex", "Programs/OpenAI/Codex/bin/codex.exe"},
		{"codex", ".codex/packages/standalone/current/bin/codex.exe"},
		{"codex", ".codex/packages/standalone/current/codex.exe"},
		{"claude", ".local/bin/claude.exe"},
		{"claude", "WinGet/Links/claude.exe"},
		{"codex", "Microsoft/WinGet/Links/codex.exe"},
		{"claude", "Microsoft/WinGet/Packages/Anthropic.ClaudeCode_Microsoft.Winget.Source_8wekyb3d8bbwe/claude.exe"},
		{"codex", "WinGet/Packages/OpenAI.Codex_Microsoft.Winget.Source_8wekyb3d8bbwe/codex-x86_64-pc-windows-msvc.exe"},
	} {
		t.Run(tc.location, func(t *testing.T) {
			root := isolatedTools(t)
			exe := filepath.Join(root, filepath.FromSlash(tc.location))
			expectProvider(t, tc.name, "")
			writeTestTool(t, exe, "fixture")
			expectProvider(t, tc.name, exe)
		})
	}
}

func TestRefreshedPathAndToolValidation(t *testing.T) {
	root := isolatedTools(t)
	stale := filepath.Join(root, "stale")
	if err := os.MkdirAll(filepath.Join(stale, "claude.exe"), 0700); err != nil {
		t.Fatal(err)
	}
	writeTestTool(t, filepath.Join(stale, "claude.cmd"), "do not execute")
	t.Setenv("PATH", strings.Join([]string{".", "", stale}, string(os.PathListSeparator)))
	expectProvider(t, "claude", "")
	fresh := filepath.Join(root, "새 도구")
	writeTestTool(t, filepath.Join(fresh, "claude.exe"), "fixture")
	expectProvider(t, "claude", "")
	original := savedToolDirs
	t.Cleanup(func() { savedToolDirs = original })
	savedToolDirs = func() toolRoots { return toolRoots{path: []string{"", ".", "relative", fresh, fresh}} }
	expectProvider(t, "claude", filepath.Join(fresh, "claude.exe"))
	expectProvider(t, "unsupported", "")
	if got := toolDirs().path; !reflect.DeepEqual(got, []string{stale, fresh}) {
		t.Fatalf("unexpected candidates %v", got)
	}
	if expandInstallRoot("%USERPROFILE%"+string(os.PathSeparator)+"bin") != filepath.Join(root, "bin") {
		t.Fatal("user path expansion")
	}
	if expandInstallRoot("%UNRELATED_VALUE%") != "" || localToolPath(`\\host\share\codex.exe`) {
		t.Fatal("unsafe path")
	}
}

func TestGlobalNpmWithoutCommandShim(t *testing.T) {
	for _, tc := range []struct{ name, script string }{
		{"codex", "@openai/codex/bin/codex.js"},
		{"claude", "@anthropic-ai/claude-code/cli.js"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			root := isolatedTools(t)
			custom := filepath.Join(root, "prefix with spaces")
			script := filepath.Join(custom, "node_modules", filepath.FromSlash(tc.script))
			node := filepath.Join(root, "nodejs", "node.exe")
			t.Setenv("NPM_CONFIG_PREFIX", custom)
			writeTestTool(t, script, "fixture")
			expectProvider(t, tc.name, "")
			writeTestTool(t, node, "fixture")
			expectProvider(t, tc.name, node, script)
			t.Setenv("NPM_CONFIG_PREFIX", "")
			t.Setenv("PATH", custom)
			expectProvider(t, tc.name, node, script)
		})
	}
}

func TestNpmBinariesWithoutNode(t *testing.T) {
	for _, tc := range []struct{ name, arch, exe string }{
		{"codex", "AMD64", "@openai/codex/node_modules/@openai/codex-win32-x64/vendor/x86_64-pc-windows-msvc/bin/codex.exe"},
		{"codex", "AMD64", "@openai/codex/vendor/x86_64-pc-windows-msvc/codex/codex.exe"},
		{"codex", "ARM64", "@openai/codex-win32-arm64/vendor/aarch64-pc-windows-msvc/bin/codex.exe"},
		{"claude", "AMD64", "@anthropic-ai/claude-code/bin/claude.exe"},
		{"claude", "ARM64", "@anthropic-ai/claude-code-win32-arm64/claude.exe"},
	} {
		t.Run(tc.name+"/"+tc.arch, func(t *testing.T) {
			root := isolatedTools(t)
			exe := filepath.Join(root, "npm", "node_modules", filepath.FromSlash(tc.exe))
			t.Setenv("PROCESSOR_ARCHITECTURE", tc.arch)
			writeTestTool(t, exe, "fixture")
			expectProvider(t, tc.name, exe)
		})
	}
}

func TestRefreshedNpmPrefixStaysSeparate(t *testing.T) {
	root := isolatedTools(t)
	prefix := filepath.Join(root, "npm-prefix")
	writeTestTool(t, filepath.Join(prefix, "claude.exe"), "unrelated")
	exe := filepath.Join(prefix, "node_modules", "@anthropic-ai", "claude-code", "bin", "claude.exe")
	writeTestTool(t, exe, "fixture")
	original := savedToolDirs
	t.Cleanup(func() { savedToolDirs = original })
	calls := 0
	savedToolDirs = func() toolRoots { calls++; return toolRoots{prefixes: []string{prefix}} }
	expectProvider(t, "claude", exe)
	if calls != 1 {
		t.Fatalf("read %d path snapshots, want one", calls)
	}
}
