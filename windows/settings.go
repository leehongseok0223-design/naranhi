package main

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"time"
)

func installedFile(path string) bool {
	if !localToolPath(path) {
		return false
	}
	st, err := os.Stat(path)
	if err != nil || st.IsDir() {
		return false
	}
	// Windows app execution aliases appear as irregular files in Go. Only
	// accept the expected WinGet alias at its registered WindowsApps path.
	alias := filepath.Join(os.Getenv("LOCALAPPDATA"), "Microsoft", "WindowsApps", "winget.exe")
	return st.Mode().IsRegular() || (st.Mode().Type() == os.ModeIrregular && strings.EqualFold(path, alias))
}

func findTool(name string, fallback ...string) string {
	return toolDirs().find(name, fallback...)
}

func (roots toolRoots) find(name string, fallback ...string) string {
	for _, dir := range roots.path {
		if path := filepath.Join(dir, name); installedFile(path) {
			return path
		}
	}
	for _, path := range fallback {
		if installedFile(path) {
			return path
		}
	}
	return ""
}

func nodePath() string {
	return toolDirs().node()
}

func (roots toolRoots) node() string {
	return roots.find("node.exe",
		filepath.Join(os.Getenv("ProgramFiles"), "nodejs", "node.exe"),
		filepath.Join(os.Getenv("LOCALAPPDATA"), "Programs", "nodejs", "node.exe"),
		filepath.Join(os.Getenv("NVM_SYMLINK"), "node.exe"),
		filepath.Join(os.Getenv("NPM_CONFIG_PREFIX"), "node.exe"))
}

func npmScript(name string) string {
	var script string
	switch name {
	case "npm":
		script = filepath.Join("npm", "bin", "npm-cli.js")
	case "codex":
		script = filepath.Join("@openai", "codex", "bin", "codex.js")
	case "claude":
		script = filepath.Join("@anthropic-ai", "claude-code", "cli.js")
	default:
		return ""
	}
	roots := toolDirs()
	for _, dir := range roots.npmPrefixes(roots.node()) {
		if path := filepath.Join(dir, "node_modules", script); installedFile(path) {
			return path
		}
	}
	return ""
}

func providerPath(name string) (string, []string) {
	if name != "codex" && name != "claude" {
		return "", nil
	}
	roots := toolDirs()
	if path := roots.find(name+".exe", nativeProviderPaths(name)...); path != "" {
		return path, nil
	}
	return roots.npmProvider(name)
}

var terminalStyle = regexp.MustCompile(`\x1b\[[0-9;]*m`)

// Only a small state label leaves the server. Never pass CLI output, account
// identifiers, tokens, or other credentials to the browser.
func authState(name string, raw []byte, ok bool) string {
	output := strings.TrimSpace(strings.TrimPrefix(strings.TrimSpace(string(raw)), "\ufeff"))
	switch name {
	case "codex":
		// Warnings can precede or follow the status on Windows. Require a
		// complete sign-in line and reject conflicting auth methods.
		chat := false
		for _, line := range strings.Split(terminalStyle.ReplaceAllString(output, ""), "\n") {
			line = strings.TrimSpace(line)
			switch {
			case line == "Logged in using ChatGPT":
				chat = true
			case strings.EqualFold(line, "Not logged in"), strings.HasPrefix(line, "Logged in using "):
				return "login"
			}
		}
		if ok && chat {
			return "connected"
		}
	case "claude":
		var a struct {
			LoggedIn                                                *bool
			AuthMethod, APIProvider, SubscriptionType, APIKeySource string
		}
		if json.Unmarshal([]byte(output), &a) != nil || a.LoggedIn == nil {
			return "unknown"
		}
		if !*a.LoggedIn || a.AuthMethod != "claude.ai" || a.APIProvider != "firstParty" || (a.APIKeySource != "" && a.APIKeySource != "none") {
			return "login"
		}
		if !ok {
			return "unknown"
		}
		switch strings.ToLower(strings.TrimSpace(a.SubscriptionType)) {
		case "pro", "max", "team", "enterprise":
			return "connected"
		case "":
			return "unknown"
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
