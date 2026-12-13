package main

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

// Recheck standard install directories on every request. A running Windows app
// doesn't inherit PATH changes made by a newly installed tool.
func installedFile(path string) bool {
	if !filepath.IsAbs(path) {
		return false
	}
	st, err := os.Stat(path)
	return err == nil && st.Mode().IsRegular()
}

func findTool(name string, fallback ...string) string {
	if path, err := exec.LookPath(name); err == nil && filepath.IsAbs(path) {
		return path
	}
	for _, path := range fallback {
		if installedFile(path) {
			return path
		}
	}
	return ""
}

func nodePath() string {
	return findTool("node.exe", filepath.Join(os.Getenv("ProgramFiles"), "nodejs", "node.exe"))
}

func npmScript(name string) string {
	dir := filepath.Join(os.Getenv("APPDATA"), "npm")
	var parts []string
	switch name {
	case "codex":
		parts = []string{"node_modules", "@openai", "codex", "bin", "codex.js"}
	case "npm":
		dir = filepath.Dir(nodePath())
		parts = []string{"node_modules", "npm", "bin", "npm-cli.js"}
	default:
		return ""
	}
	if script, err := exec.LookPath(name + ".cmd"); err == nil && filepath.IsAbs(script) {
		path := filepath.Join(append([]string{filepath.Dir(script)}, parts...)...)
		if installedFile(path) {
			return path
		}
	}
	path := filepath.Join(append([]string{dir}, parts...)...)
	if installedFile(path) {
		return path
	}
	return ""
}

func providerPath(name string) (string, []string) {
	local := os.Getenv("LOCALAPPDATA")
	switch name {
	case "codex":
		if path := findTool("codex.exe", filepath.Join(local, "Programs", "OpenAI", "Codex", "bin", "codex.exe")); path != "" {
			return path, nil
		}
		if node, script := nodePath(), npmScript("codex"); node != "" && script != "" {
			return node, []string{script}
		}
	case "claude":
		return findTool("claude.exe", filepath.Join(os.Getenv("USERPROFILE"), ".local", "bin", "claude.exe"),
			filepath.Join(local, "Microsoft", "WinGet", "Links", "claude.exe"),
			filepath.Join(os.Getenv("ProgramFiles"), "WinGet", "Links", "claude.exe")), nil
	}
	return "", nil
}

// Only a small state label leaves the server. Never pass CLI output, account
// identifiers, tokens, or other credentials to the browser.
func authState(name string, raw []byte, ok bool) string {
	switch name {
	case "codex":
		output := strings.TrimSpace(string(raw))
		if ok && output == "Logged in using ChatGPT" {
			return "connected"
		}
		if strings.Contains(strings.ToLower(output), "not logged in") || strings.HasPrefix(output, "Logged in using ") {
			return "login"
		}
	case "claude":
		var a struct {
			LoggedIn                                                *bool
			AuthMethod, APIProvider, SubscriptionType, APIKeySource string
		}
		if json.Unmarshal(raw, &a) != nil || a.LoggedIn == nil {
			return "unknown"
		}
		if ok && *a.LoggedIn && a.AuthMethod == "claude.ai" && a.APIProvider == "firstParty" && (a.SubscriptionType == "pro" || a.SubscriptionType == "max" || a.SubscriptionType == "team" || a.SubscriptionType == "enterprise") && (a.APIKeySource == "" || a.APIKeySource == "none") {
			return "connected"
		}
		return "login"
	}
	return "unknown"
}

func connectionState(ctx context.Context, name string) string {
	if path, _ := providerPath(name); path == "" {
		return "missing"
	}
	ctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	args := []string{"login", "status"}
	if name == "claude" {
		args = []string{"--safe-mode", "--setting-sources", "", "auth", "status", "--json"}
	}
	raw, err := run(ctx, name, "", args...)
	if ctx.Err() != nil {
		return "unknown"
	}
	return authState(name, raw, err == nil)
}

// The app chooses fixed executables and arguments. No command, path, or
// package name supplied by the browser is executed.
func installer(name string) (string, *exec.Cmd) {
	if name != "claude" && name != "codex" {
		return "", nil
	}
	winget := findTool("winget.exe", filepath.Join(os.Getenv("LOCALAPPDATA"), "Microsoft", "WindowsApps", "winget.exe"))
	if name == "codex" {
		if node, script := nodePath(), npmScript("npm"); node != "" && script != "" {
			return "npm", exec.Command(node, script, "install", "--global", "@openai/codex")
		}
		if winget != "" {
			return "node", exec.Command(winget, "install", "--id", "OpenJS.NodeJS.LTS", "--exact", "--source", "winget")
		}
	} else if winget != "" {
		return "winget", exec.Command(winget, "install", "--id", "Anthropic.ClaudeCode", "--exact", "--source", "winget")
	}
	return "", nil
}

type toolPanel struct {
	launch  func(*exec.Cmd) (func(), error)
	mu      sync.Mutex
	running map[string]bool
}

func newToolPanel(launch func(*exec.Cmd) (func(), error)) *toolPanel {
	return &toolPanel{launch: launch, running: make(map[string]bool)}
}

func (t *toolPanel) run(ctx context.Context, name string, cmd *exec.Cmd) bool {
	t.mu.Lock()
	defer t.mu.Unlock()
	if t.running[name] || ctx.Err() != nil {
		return false
	}
	dir, err := os.MkdirTemp("", "naranhi-setup-")
	if err != nil {
		return false
	}
	cmd.Dir = dir
	cmd.Env = toolEnvironment(name)
	wait, err := t.launch(cmd)
	if err != nil {
		os.Remove(dir)
		return false
	}
	t.running[name] = true
	go func() {
		wait()
		os.Remove(dir)
		t.mu.Lock()
		delete(t.running, name)
		t.mu.Unlock()
	}()
	return true
}

func (t *toolPanel) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	name := r.URL.Query().Get("model")
	raw, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 12))
	action := string(raw)
	if err != nil || (name != "codex" && name != "claude") || (action != "check" && action != "install" && action != "install-node" && action != "login") {
		w.WriteHeader(http.StatusBadRequest)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	reply := func(state, method string) {
		json.NewEncoder(w).Encode(map[string]string{"state": state, "installer": method})
	}
	t.mu.Lock()
	running := t.running[name]
	t.mu.Unlock()
	if running {
		reply("running", "")
		return
	}
	state := connectionState(r.Context(), name)
	var cmd *exec.Cmd
	method := ""
	if state == "missing" {
		method, cmd = installer(name)
		// A Node.js install needs its own explicit click.
		if action == "check" || action == "login" || (method == "node") != (action == "install-node") {
			reply(state, method)
			return
		}
	} else if state == "login" && action == "login" {
		args := []string{"login"}
		if name == "claude" {
			args = []string{"auth", "login", "--claudeai"}
		}
		cmd, _ = command(r.Context(), name, args...)
	} else {
		reply(state, method)
		return
	}
	if cmd == nil || !t.run(r.Context(), name, cmd) {
		reply("unavailable", method)
		return
	}
	reply("running", "")
}
