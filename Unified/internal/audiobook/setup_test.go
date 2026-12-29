package audiobook

import (
	"context"
	"crypto/sha256"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestSetupExistingModel(t *testing.T) {
	root := os.Getenv("NARANHI_AUDIO_SETUP_TEST_ROOT")
	if root == "" {
		t.Skip("optional PyPI integration test")
	}
	before := Inspect(root)
	if before.Model == "" {
		t.Fatal("integration test needs a local pinned model")
	}
	r, err := Setup(t.Context(), root, func(s string) { t.Log(s) })
	if err != nil || !r.Ready || r.Model != before.Model || r.Python != venvPython(root) {
		t.Fatal(r, err)
	}
	again, err := Setup(t.Context(), root, func(s string) { t.Fatalf("setup repeated: %s", s) })
	if err != nil || r != again {
		t.Fatal(again, err)
	}
}

func TestInspectEmptyOffline(t *testing.T) {
	home := t.TempDir()
	t.Setenv("HOME", home)
	t.Setenv("USERPROFILE", home)
	root := filepath.Join(home, "absent")
	if r := Inspect(root); r.Ready || r.Model != "" || r.Python != "" || r.Message == "" {
		t.Fatal(r)
	}
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	if _, err := Setup(ctx, root, nil); err != context.Canceled {
		t.Fatal(err)
	}
	if _, err := os.Stat(root); !os.IsNotExist(err) {
		t.Error("setup wrote on early cancellation")
	}
}

type testDownload func(r *http.Request) (*http.Response, error)

func (f testDownload) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func TestModelFileRequiresExactContent(t *testing.T) {
	root := t.TempDir()
	dir := filepath.Join(root, "supertonic-3")
	f := modelFile{"onnx/test", 4, fmt.Sprintf("%x", sha256.Sum256([]byte("good")))}
	var data string
	client := &http.Client{Transport: testDownload(func(r *http.Request) (*http.Response, error) {
		if r.URL.String() != modelURL+f.name {
			t.Fatal(r.URL)
		}
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(data))}, nil
	})}
	data = "good"
	if err := f.download(t.Context(), root, client); err != nil || !f.valid(dir) {
		t.Fatal(err)
	}
	for _, data = range []string{"fail", "goo", "goodx"} {
		if f.download(t.Context(), root, client) == nil || !f.valid(dir) {
			t.Errorf("accepted invalid download %q", data)
		}
	}
	files, err := os.ReadDir(filepath.Join(dir, "onnx"))
	if err != nil || len(files) != 1 {
		t.Fatal("stale partial files", files, err)
	}
	path := filepath.Join(dir, f.name)
	if err := os.Remove(path); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte("oops"), 0600); err != nil {
		t.Fatal(err)
	}
	if f.valid(dir) {
		t.Fatal("accepted a replaced file")
	}
	other := t.TempDir()
	cache := t.TempDir()
	if os.Symlink(cache, filepath.Join(other, "supertonic-3")) == nil {
		data = "good"
		if f.download(t.Context(), other, client) == nil || f.valid(cache) {
			t.Fatal("wrote outside runtime directory")
		}
	}
}

func TestModelRedirect(t *testing.T) {
	for raw, accept := range map[string]bool{
		"https://cas-bridge.xethub.hf.co/": true, "https://huggingface.co/": true,
		"http://huggingface.co": false, "https://bad-huggingface.co/": false, "https://hf.co.evil.example/": false,
	} {
		u, _ := url.Parse(raw)
		if ok := modelClient.CheckRedirect(&http.Request{URL: u}, nil) == nil; ok != accept {
			t.Error(raw)
		}
	}
}
