package main

import (
	"context"
	"encoding/json"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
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
	if _, cmd := installationPlan("codex", ""); cmd != nil {
		t.Fatal("installer unexpectedly found")
	}
	writeTestTool(t, filepath.Join(root, "winget.exe"), "")
	for _, tt := range []struct{ name, method, id string }{
		{"codex", "winget", "OpenAI.Codex"}, {"claude", "winget", "Anthropic.ClaudeCode"},
	} {
		method, cmd := installationPlan(tt.name, "")
		if method != tt.method || cmd == nil || strings.Join(cmd.Args[1:], " ") != "install --id "+tt.id+" --exact --source winget" {
			t.Fatal("incorrect WinGet package", tt.name)
		}
	}
	writeTestTool(t, filepath.Join(root, "nodejs", "node.exe"), "")
	writeTestTool(t, filepath.Join(root, "nodejs", "node_modules", "npm", "bin", "npm-cli.js"), "")
	if err := os.Remove(filepath.Join(root, "winget.exe")); err != nil {
		t.Fatal(err)
	}
	method, cmd := installationPlan("codex", "")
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
	if send("codex", "check") != "missing" || send("codex", "login") != "missing" || send("claude", "login") != "missing" || len(launched) > 0 {
		t.Fatal("implicit launch")
	}
	if send("codex", "install") != "running" || send("codex", "install") != "running" || len(launched) != 1 {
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
	installFixtureTools(t, false)
	var launched []*exec.Cmd
	panel := newToolPanel(func(c *exec.Cmd) (func(), error) { launched = append(launched, c); return func() {}, nil })
	for _, tt := range []struct{ name, args string }{{"codex", "login"}, {"claude", "auth login --claudeai"}} {
		previous := len(launched)
		for _, action := range []string{"check", "login"} {
			req := httptest.NewRequest("POST", "/tools?model="+tt.name, strings.NewReader(action))
			rec := httptest.NewRecorder()
			panel.ServeHTTP(rec, req)
			if rec.Code != 200 || strings.Contains(rec.Body.String(), "sensitive-account") {
				t.Fatal("unsafe response")
			}
			if action == "check" && (len(launched) != previous || !strings.Contains(rec.Body.String(), `"state":"login"`)) {
				t.Fatal("not signed out")
			}
		}
		if len(launched) != previous+1 || strings.Join(launched[len(launched)-1].Args[1:], " ") != tt.args {
			t.Fatal("incorrect login command")
		}
	}
}

func TestPowerShellInstallPlan(t *testing.T) {
	for _, tc := range []struct{ name, id, pkg string }{
		{"codex", "OpenAI.Codex", "@openai/codex"},
		{"claude", "Anthropic.ClaudeCode", "@anthropic-ai/claude-code"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			root := isolatedTools(t)
			ps := filepath.Join(root, "System32", "WindowsPowerShell", "v1.0", "powershell.exe")
			writeTestTool(t, ps, "fixture")
			t.Setenv("SystemRoot", root)
			assertPlan := func(want string, env ...string) {
				t.Helper()
				method, c := installer(tc.name)
				if method != want || c == nil || c.Path != ps || len(c.Args) != 5 ||
					strings.Join(c.Args[1:4], " ") != "-NoLogo -NoProfile -Command" || c.Args[4] != installScript {
					t.Fatal("unexpected installer", method)
				}
				if strings.Join(c.Env, "|") != strings.Join(env, "|") || strings.Contains(c.Args[4], root) {
					t.Fatal("package or path not passed separately", c.Env)
				}
			}
			alias := filepath.Join(root, "Microsoft", "WindowsApps", "winget.exe")
			assertPlan("store", "NARANHI_WINGET="+alias, "NARANHI_ID="+tc.id, "NARANHI_STORE=1")
			prefix := filepath.Join(root, "도구 & test's (local)")
			t.Setenv("PATH", prefix)
			node := filepath.Join(prefix, "node.exe")
			script := filepath.Join(prefix, "node_modules", "npm", "bin", "npm-cli.js")
			writeTestTool(t, node, "fixture")
			writeTestTool(t, script, "fixture")
			assertPlan("npm", "NARANHI_NODE="+node, "NARANHI_NPM="+script, "NARANHI_PACKAGE="+tc.pkg)
			path := filepath.Join(prefix, "winget.exe")
			writeTestTool(t, path, "fixture")
			assertPlan("winget", "NARANHI_WINGET="+path, "NARANHI_ID="+tc.id)
			writeTestTool(t, alias, "fixture")
			assertPlan("winget", "NARANHI_WINGET="+alias, "NARANHI_ID="+tc.id)
		})
	}
}

func TestInvalidToolActionsCannotOpenConsole(t *testing.T) {
	isolatedTools(t)
	panel := newToolPanel(func(*exec.Cmd) (func(), error) { t.Fatal("unexpected launch"); return nil, nil })
	for _, tt := range []struct{ model, action string }{{"codex", "install-node"}, {"claude", "install test"}, {"codex", "install;foo"}, {"other", "install"}} {
		rec := httptest.NewRecorder()
		panel.ServeHTTP(rec, httptest.NewRequest("POST", "/tools?model="+tt.model, strings.NewReader(tt.action)))
		if rec.Code != 400 {
			t.Errorf("unexpected status %d", rec.Code)
		}
	}
}

func TestInstallRelaunchAfterError(t *testing.T) {
	root := isolatedTools(t)
	writeTestTool(t, filepath.Join(root, "winget.exe"), "fixture")
	attempts := 0
	panel := newToolPanel(func(c *exec.Cmd) (func(), error) {
		attempts++
		if attempts == 1 {
			return nil, os.ErrPermission
		}
		return func() {}, nil
	})
	for _, state := range []string{"unavailable", "running"} {
		rec := httptest.NewRecorder()
		panel.ServeHTTP(rec, httptest.NewRequest("POST", "/tools?model=codex", strings.NewReader("install")))
		if rec.Code != 200 || !strings.Contains(rec.Body.String(), state) {
			t.Fatal(rec.Body.String())
		}
	}
}
