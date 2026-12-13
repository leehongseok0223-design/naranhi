package main

import (
	"context"
	"net/http"
	"net/http/httptest"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

func TestWindowsStatusFormats(t *testing.T) {
	for _, tc := range []struct {
		name, raw string
		ok        bool
		want      string
	}{
		{"codex", "\ufeffWARN: new version available\r\n\x1b[32mLogged in using ChatGPT\x1b[0m\r\n", true, "connected"},
		{"codex", "Notice: Logged in using ChatGPT", true, "unknown"},
		{"codex", "Logged in using ChatGPT\nLogged in using an API key", true, "login"},
		{"codex", "Logged in using ChatGPT\nNot logged in", true, "login"},
		{"codex", "Logged in using ChatGPT", false, "unknown"},
		{"codex", "Logged in using access token", true, "login"},
		{"claude", "\ufeff" + `{"loggedIn":true,"authMethod":"claude.ai","apiProvider":"firstParty","subscriptionType":"Max","apiKeySource":null}`, true, "connected"},
		{"claude", `{"loggedIn":true,"authMethod":"claude.ai","apiProvider":"firstParty","subscriptionType":"free"}`, true, "login"},
		{"claude", `{"loggedIn":true,"authMethod":"api_key","apiProvider":"firstParty","subscriptionType":"pro"}`, true, "login"},
	} {
		if got := authState(tc.name, []byte(tc.raw), tc.ok); got != tc.want {
			t.Errorf("%s: got %q, want %q", tc.name, got, tc.want)
		}
	}
}

func TestProfileDirectoryIsolation(t *testing.T) {
	for _, name := range []string{"codex", "claude"} {
		dir := t.TempDir()
		t.Setenv("OPENAI_API_KEY", "never-forward")
		t.Setenv("ANTHROPIC_AUTH_TOKEN", "never-forward")
		t.Setenv("CLAUDE_CODE_OAUTH_TOKEN", "never-forward")
		t.Setenv("CLAUDE_CONFIG_DIR", dir)
		t.Setenv("CODEX_HOME", dir)
		own, other := "CODEX_HOME", "CLAUDE_CONFIG_DIR"
		if name == "claude" {
			own, other = other, own
		}
		env := strings.Join(toolEnvironment(name), "\n")
		if !strings.Contains(env, own+"="+dir) || strings.Contains(env, other+"=") || strings.Contains(env, "never-forward") {
			t.Errorf("%s config scope", name)
		}
		t.Setenv(own, "relative-account-folder")
		if strings.Contains(strings.Join(toolEnvironment(name), "\n"), own+"=") {
			t.Error("relative config should not depend on working directory")
		}
	}
}

func TestWindowsCheckAndTranslateAgree(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("fixture uses /bin/sh")
	}
	root := isolatedTools(t)
	t.Setenv("CLAUDE_CONFIG_DIR", root)
	t.Setenv("CODEX_HOME", root)
	writeTestTool(t, filepath.Join(root, "codex.exe"), "#!/bin/sh\n[ \"$CODEX_HOME\" = \"$APPDATA\" ] || exit 5\nif [ \"$1\" = login ]; then echo 'WARN: optional warning' >&2;echo 'Logged in using ChatGPT' >&2;else echo translated;fi\n")
	writeTestTool(t, filepath.Join(root, "claude.exe"), "#!/bin/sh\n[ \"$CLAUDE_CONFIG_DIR\" = \"$APPDATA\" ] || exit 5\nif [ \"$4\" = auth ]; then echo 'Optional warning' >&2;echo '{\"loggedIn\":true,\"authMethod\":\"claude.ai\",\"apiProvider\":\"firstParty\",\"subscriptionType\":\"team\",\"email\":\"must-not-leak\"}';else echo translated;fi\n")
	tools := newToolPanel(func(*exec.Cmd) (func(), error) { t.Fatal("login must not run on check"); return nil, nil })
	for _, name := range []string{"codex", "claude"} {
		rec := httptest.NewRecorder()
		tools.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/tools?model="+name, strings.NewReader("check")))
		if !strings.Contains(rec.Body.String(), "connected") || strings.Contains(rec.Body.String(), "must-not-leak") || strings.Contains(rec.Body.String(), "warning") {
			t.Errorf("%s check failed", name)
		}
		if connectionState(context.Background(), name) != "connected" {
			t.Errorf("%s not connected", name)
		}
		if out, err := translate(context.Background(), name, "ko", "fixture"); err != nil || out != "translated" {
			t.Errorf("%s profile differs in translation", name)
		}
	}
}
