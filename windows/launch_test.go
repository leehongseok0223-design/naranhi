package main

import (
	"errors"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestBrowserLaunchOrder(t *testing.T) {
	root := t.TempDir()
	t.Setenv("ProgramFiles(x86)", filepath.Join(root, "Program Files (x86)"))
	t.Setenv("ProgramFiles", filepath.Join(root, "Program Files"))
	t.Setenv("LOCALAPPDATA", filepath.Join(root, "나란히"))
	const address = "http://127.0.0.1:12345/#test"
	for _, test := range []struct {
		name           string
		edgeSuccess    int
		defaultSuccess bool
	}{
		{"first Edge", 1, true},
		{"second Edge", 2, true},
		{"user Edge", 3, true},
		{"default browser", 0, true},
		{"no browser", 0, false},
	} {
		t.Run(test.name, func(t *testing.T) {
			paths := []string{"ProgramFiles(x86)", "ProgramFiles", "LOCALAPPDATA"}
			attempts, defaults := 0, 0
			ok := tryBrowsers(address, func(path, arg string) bool {
				expected := filepath.Join(os.Getenv(paths[attempts]), "Microsoft", "Edge", "Application", "msedge.exe")
				if path != expected || arg != "--app="+address {
					t.Fatalf("unexpected launch %q %q", path, arg)
				}
				attempts++
				return attempts == test.edgeSuccess
			}, func(uri string) bool {
				defaults++
				if uri != address || attempts != len(paths) {
					t.Fatalf("unexpected fallback %q after %d attempts", uri, attempts)
				}
				return test.defaultSuccess
			})
			if ok != (test.edgeSuccess > 0 || test.defaultSuccess) ||
				(test.edgeSuccess > 0 && (attempts != test.edgeSuccess || defaults != 0)) ||
				(test.edgeSuccess == 0 && defaults != 1) {
				t.Fatalf("result %v, edge %d, fallback %d", ok, attempts, defaults)
			}
		})
	}
}

func TestLaunchFailureClosesReader(t *testing.T) {
	root := t.TempDir()
	t.Setenv("APPDATA", root)
	t.Setenv("HOME", root)
	t.Setenv("XDG_CONFIG_HOME", root)
	var host string
	err := runReader(func(address string) bool {
		u, err := url.Parse(address)
		if err != nil || u.Hostname() != "127.0.0.1" || len(u.Fragment) != 64 {
			t.Error("invalid startup address")
			return false
		}
		host = u.Host
		// A handler may issue the first GET before its launch call returns.
		client := http.Client{Timeout: 3 * time.Second, Transport: &http.Transport{DisableKeepAlives: true}}
		response, err := client.Get(address)
		if err != nil {
			t.Error("reader unavailable during launch")
			return false
		}
		response.Body.Close()
		if response.StatusCode != http.StatusOK {
			t.Errorf("startup status %d", response.StatusCode)
		}
		return false
	})
	if !errors.Is(err, errBrowser) || strings.Contains(err.Error(), host) {
		t.Fatal("expected a browser error without the local address")
	}
	if conn, err := net.DialTimeout("tcp4", host, time.Second); err == nil {
		conn.Close()
		t.Fatal("listener survived launch failure")
	}
}

func TestLaunchWithUnavailableConfig(t *testing.T) {
	root := t.TempDir()
	t.Setenv("APPDATA", root)
	t.Setenv("HOME", root)
	t.Setenv("XDG_CONFIG_HOME", root)
	config, err := os.UserConfigDir()
	if err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(config, 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(config, "Naranhi"), []byte("occupied"), 0600); err != nil {
		t.Fatal(err)
	}
	var called bool
	err = serve(func(string) { called = true })
	if called || err == nil || !strings.Contains(err.Error(), "설정 폴더") {
		t.Fatalf("expected startup to stop before browser launch, called=%v err=%v", called, err)
	}
}
