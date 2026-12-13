package main

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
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

// Copy this test executable into an isolated PATH so Windows exercises the
// same process, argument and stream handling as other platforms.
func TestMain(m *testing.M) {
	signedOut := func() bool {
		_, err := os.Stat(filepath.Join(os.Getenv("APPDATA"), "fixture-signed-out"))
		return err == nil
	}
	switch filepath.Base(os.Args[0]) {
	case "codex.exe":
		if os.Getenv("CODEX_HOME") != os.Getenv("APPDATA") {
			os.Exit(5)
		}
		if strings.Join(os.Args[1:], " ") == "login status" {
			if signedOut() {
				fmt.Fprintln(os.Stderr, "Not logged in")
				os.Exit(1)
			}
			fmt.Fprint(os.Stdout, "Optional warning without newline")
			fmt.Fprintln(os.Stderr, "Logged in using ChatGPT")
		} else if len(os.Args) > 3 && os.Args[3] == "exec" {
			fmt.Println("translated")
		} else {
			os.Exit(6)
		}
	case "claude.exe":
		if os.Getenv("CLAUDE_CONFIG_DIR") != os.Getenv("APPDATA") {
			os.Exit(5)
		}
		if len(os.Args) > 4 && strings.Join(os.Args[4:], " ") == "auth status --json" {
			if signedOut() {
				fmt.Println(`{"loggedIn":false,"email":"sensitive-account"}`)
				os.Exit(1)
			}
			fmt.Fprintln(os.Stderr, "Optional warning")
			fmt.Println(`{"loggedIn":true,"authMethod":"claude.ai","apiProvider":"firstParty","subscriptionType":"team","email":"must-not-leak"}`)
		} else if len(os.Args) > 4 && os.Args[4] == "--print" {
			fmt.Println("translated")
		} else {
			os.Exit(6)
		}
	default:
		os.Exit(m.Run())
	}
}

func installFixtureTools(t *testing.T, signedIn bool) {
	t.Helper()
	root := isolatedTools(t)
	t.Setenv("CLAUDE_CONFIG_DIR", root)
	t.Setenv("CODEX_HOME", root)
	exe, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	binary, err := os.ReadFile(exe)
	if err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"codex", "claude"} {
		if err := os.WriteFile(filepath.Join(root, name+".exe"), binary, 0700); err != nil {
			t.Fatal(err)
		}
	}
	if !signedIn {
		writeTestTool(t, filepath.Join(root, "fixture-signed-out"), "")
	}
}

func TestWindowsCheckAndTranslateAgree(t *testing.T) {
	installFixtureTools(t, true)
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
