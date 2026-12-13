package main

import (
	"context"
	"encoding/json"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

func TestAccountStates(t *testing.T) {
	cases := []struct {
		name, raw string
		ok        bool
		expected  string
	}{
		{"codex", "Logged in using ChatGPT\n", true, "connected"},
		{"codex", "Not logged in", false, "login"},
		{"codex", "Logged in using an API key", true, "login"},
		{"codex", "unexpected status", false, "unknown"},
		{"claude", `{"loggedIn":true,"authMethod":"claude.ai","apiProvider":"firstParty","subscriptionType":"pro","apiKeySource":"none"}`, true, "connected"},
		{"claude", `{"loggedIn":false}`, false, "login"},
		{"claude", `{"loggedIn":true,"apiProvider":"firstParty","subscriptionType":"max","authMethod":"api_key"}`, true, "login"},
		{"claude", `{"loggedIn":true,"apiProvider":"firstParty","subscriptionType":"max","authMethod":"claude.ai","apiKeySource":"console"}`, true, "login"},
		{"claude", "not JSON", false, "unknown"},
	}
	for _, tt := range cases {
		if got := authState(tt.name, []byte(tt.raw), tt.ok); got != tt.expected {
			t.Errorf("%s returned %s, want %s", tt.name, got, tt.expected)
		}
	}
}
func isolatedTools(t *testing.T) string {
	t.Helper()
	// Clearing the process PATH alone leaves the Windows runner's installed
	// Node.js and WinGet visible via the persisted user and machine paths.
	previous := savedToolDirs
	savedToolDirs = func() toolRoots { return toolRoots{} }
	t.Cleanup(func() { savedToolDirs = previous })
	dir := t.TempDir()
	for _, key := range []string{"PATH", "APPDATA", "LOCALAPPDATA", "USERPROFILE", "ProgramFiles"} {
		t.Setenv(key, dir)
	}
	for _, key := range []string{"CODEX_HOME", "CODEX_INSTALL_DIR", "CLAUDE_CONFIG_DIR", "NPM_CONFIG_PREFIX", "NVM_SYMLINK", "PROCESSOR_ARCHITEW6432"} {
		t.Setenv(key, "")
	}
	t.Setenv("PROCESSOR_ARCHITECTURE", "AMD64")
	return dir
}
func writeTestTool(t *testing.T, path, content string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(content), 0700); err != nil {
		t.Fatal(err)
	}
}

func TestInstallerSelection(t *testing.T) {
	root := isolatedTools(t)
	if _, cmd := installer("codex"); cmd != nil {
		t.Fatal("installer unexpectedly found")
	}
	writeTestTool(t, filepath.Join(root, "winget.exe"), "")
	for _, tt := range []struct{ name, method, id string }{
		{"codex", "node", "OpenJS.NodeJS.LTS"}, {"claude", "winget", "Anthropic.ClaudeCode"},
	} {
		method, cmd := installer(tt.name)
		if method != tt.method || cmd == nil || strings.Join(cmd.Args[1:], " ") != "install --id "+tt.id+" --exact --source winget" {
			t.Fatal("incorrect WinGet package", tt.name)
		}
	}
	writeTestTool(t, filepath.Join(root, "nodejs", "node.exe"), "")
	writeTestTool(t, filepath.Join(root, "nodejs", "node_modules", "npm", "bin", "npm-cli.js"), "")
	method, cmd := installer("codex")
	if method != "npm" || cmd == nil || strings.Join(cmd.Args[2:], " ") != "install --global @openai/codex" {
		t.Fatal("Codex package mismatch")
	}
	writeTestTool(t, filepath.Join(root, "npm", "node_modules", "@openai", "codex", "bin", "codex.js"), "")
	writeTestTool(t, filepath.Join(root, "Microsoft", "WinGet", "Links", "claude.exe"), "")
	for _, name := range []string{"codex", "claude"} {
		if path, _ := providerPath(name); path == "" {
			t.Fatal("standard install not found", name)
		}
	}
	if _, cmd := installer("other"); cmd != nil {
		t.Fatal("unknown provider")
	}
}

func TestToolPanelLaunch(t *testing.T) {
	root := isolatedTools(t)
	t.Setenv("OPENAI_API_KEY", "not-forwarded")
	writeTestTool(t, filepath.Join(root, "winget.exe"), "")
	var launched []*exec.Cmd
	release := make(chan struct{})
	defer close(release)
	panel := newToolPanel(func(cmd *exec.Cmd) (func(), error) {
		launched = append(launched, cmd)
		if !filepath.IsAbs(cmd.Path) || strings.Contains(strings.Join(cmd.Env, " "), "not-forwarded") {
			t.Fatal("unsafe launch")
		}
		return func() { <-release }, nil
	})
	send := func(name, action string) string {
		t.Helper()
		req := httptest.NewRequest("POST", "/tools?model="+name, strings.NewReader(action))
		rec := httptest.NewRecorder()
		panel.ServeHTTP(rec, req)
		var result map[string]string
		if rec.Code != 200 || json.Unmarshal(rec.Body.Bytes(), &result) != nil || len(result) != 2 {
			t.Fatal("unexpected response")
		}
		return result["state"]
	}
	if send("codex", "check") != "missing" || send("codex", "install") != "missing" || send("claude", "login") != "missing" || len(launched) > 0 {
		t.Fatal("implicit launch")
	}
	if send("codex", "install-node") != "running" || send("codex", "install-node") != "running" || len(launched) != 1 {
		t.Fatal("duplicate launch")
	}
	if send("claude", "install") != "running" || len(launched) != 2 {
		t.Fatal("wrong provider")
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if panel.run(ctx, "other", launched[0]) {
		t.Fatal("cancelled operation launched")
	}
}

func TestProviderLogin(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("fixture uses /bin/sh")
	}
	root := isolatedTools(t)
	writeTestTool(t, filepath.Join(root, "codex.exe"), "#!/bin/sh\necho 'Not logged in'\nexit 1\n")
	writeTestTool(t, filepath.Join(root, "claude.exe"), "#!/bin/sh\n[ \"$4 $5 $6\" = 'auth status --json' ] || exit 2\necho '{\"loggedIn\":false,\"email\":\"sensitive-account\"}'\nexit 1\n")
	var launched []*exec.Cmd
	panel := newToolPanel(func(c *exec.Cmd) (func(), error) { launched = append(launched, c); return func() {}, nil })
	for _, tt := range []struct{ name, args string }{{"codex", "login"}, {"claude", "auth login --claudeai"}} {
		for _, action := range []string{"check", "login"} {
			req := httptest.NewRequest("POST", "/tools?model="+tt.name, strings.NewReader(action))
			rec := httptest.NewRecorder()
			panel.ServeHTTP(rec, req)
			if rec.Code != 200 || strings.Contains(rec.Body.String(), "sensitive-account") {
				t.Fatal("unsafe response")
			}
			if action == "check" && !strings.Contains(rec.Body.String(), `"state":"login"`) {
				t.Fatal("not signed out")
			}
		}
		if len(launched) == 0 || strings.Join(launched[len(launched)-1].Args[1:], " ") != tt.args {
			t.Fatal("incorrect login command")
		}
	}
}

func TestClaudeManualCommands(t *testing.T) {
	script, err := ui.ReadFile("web/settings.mjs")
	if err != nil {
		t.Fatal(err)
	}
	for _, command := range []string{"claude auth login --claudeai", "claude auth status --json"} {
		if !strings.Contains(string(script), command) {
			t.Fatal("manual command missing", command)
		}
	}
}
