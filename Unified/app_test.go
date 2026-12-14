package main

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

// Exercise startup and shutdown against the real on-disk catalog. Verify that
// os.UserConfigDir follows the override before letting startup open anything.
func testLibrary(t *testing.T) string {
	t.Helper()
	dir := t.TempDir()
	for _, key := range []string{"HOME", "AppData", "XDG_CONFIG_HOME"} {
		t.Setenv(key, dir)
	}
	root, err := os.UserConfigDir()
	if err != nil {
		t.Fatal(err)
	}
	if rel, err := filepath.Rel(dir, root); err != nil || !filepath.IsLocal(rel) {
		t.Fatalf("config directory is not isolated: %s", root)
	}
	sample, err := os.ReadFile("../Resources/Example.pdf")
	if err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(dir, "읽기 연구.pdf")
	if err := os.WriteFile(path, sample, 0600); err != nil {
		t.Fatal(err)
	}
	return path
}

func startReader(t *testing.T) *App {
	t.Helper()
	a := &App{}
	a.startup(t.Context())
	t.Cleanup(func() { a.shutdown(context.Background()) })
	a.translate = func(context.Context, string, string) (string, error) {
		t.Error("unexpected provider call")
		return "", errors.New("provider disabled in tests")
	}
	if _, err := a.List(); err != nil {
		t.Fatal(err)
	}
	return a
}

func openPaper(t *testing.T, a *App, path string) *View {
	t.Helper()
	v, err := a.openFile(path, "")
	if err != nil {
		t.Fatal(err)
	}
	if v.Paper.Path != path || v.Paper.Pages != 3 || v.Paper.Page != v.Page.Number || v.Page.Text == "" {
		t.Fatalf("unexpected paper %+v, displayed page %d", v.Paper, v.Page.Number)
	}
	return v
}

func checkCache(t *testing.T, a *App, v *View, provider, want string) {
	t.Helper()
	got, err := a.Cached(v.Paper.ID, v.Page.Number, provider)
	if err != nil || got != want {
		t.Fatalf("page %d %s cache = %q, %v, want %q", v.Page.Number, provider, got, err, want)
	}
}

func TestReaderRestartAndRelink(t *testing.T) {
	path := testLibrary(t)
	a := startReader(t)
	first := openPaper(t, a, path)
	id := first.Paper.ID
	if first.Page.Number != 1 || !strings.Contains(first.Page.Text, "Reading Time and Recall") {
		t.Fatal("unexpected first page")
	}
	second, err := a.Read(id, 2)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(second.Page.Text, "Interpreting the Scores") {
		t.Fatal("unexpected second page")
	}
	if _, err := a.Read(id, 4); err == nil {
		t.Error("nonexistent page accepted")
	}
	const memo = "읽기 시간과 회상\n표 1 대조"
	if err := a.SaveMemo(id, memo); err != nil {
		t.Fatal(err)
	}

	if _, err := a.Translate(id, 1, "chatgpt"); err == nil {
		t.Error("translated a hidden page")
	}
	if _, err := a.Translate(id, 2, "other"); err == nil {
		t.Error("accepted an unknown provider")
	}
	var calls int
	a.translate = func(ctx context.Context, service, text string) (string, error) {
		calls++
		if ctx.Err() != nil || text != second.Page.Text {
			t.Error("wrong translation source")
		}
		return service + " 결과", nil
	}
	for _, service := range []string{"chatgpt", "claude"} {
		checkCache(t, a, second, service, "")
		for range 2 {
			if got, err := a.Translate(id, 2, service); err != nil || got != service+" 결과" {
				t.Fatalf("translate %s: %q, %v", service, got, err)
			}
		}
	}
	if calls != 2 {
		t.Fatalf("provider calls = %d, want 2", calls)
	}
	a.shutdown(context.Background())

	b := startReader(t)
	papers, err := b.List()
	if err != nil || len(papers) != 1 || papers[0].ID != id || papers[0].Memo != memo || papers[0].Page != 2 {
		t.Fatalf("catalog after restart: %+v, %v", papers, err)
	}
	resumed, err := b.Resume(id)
	if err != nil {
		t.Fatal(err)
	}
	if resumed.Page.Number != 2 || resumed.Page.Text != second.Page.Text || resumed.Paper.Memo != memo {
		t.Fatal("wrong page or memo after restart")
	}
	for _, service := range []string{"chatgpt", "claude"} {
		checkCache(t, b, resumed, service, service+" 결과")
		if got, err := b.Translate(id, 2, service); err != nil || got != service+" 결과" {
			t.Fatalf("reuse %s: %q, %v", service, got, err)
		}
	}

	// Reuse a filename for a distinct, still valid PDF. The visible text is
	// deliberately identical, so only the document fingerprint distinguishes it.
	moved := filepath.Join(filepath.Dir(path), "연구 사본.pdf")
	if err := os.Rename(path, moved); err != nil {
		t.Fatal(err)
	}
	if _, err := b.Resume(id); !errors.Is(err, errMoved) {
		t.Errorf("missing file: %v", err)
	}
	src, err := os.ReadFile(moved)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, append(src, []byte("\n% different edition\n")...), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := b.Resume(id); !errors.Is(err, errMoved) {
		t.Errorf("changed file: %v", err)
	}
	replacement := openPaper(t, b, path)
	if replacement.Paper.ID == id || replacement.Paper.Memo != "" || replacement.Page.Number != 1 {
		t.Fatal("wrong document inherited reading state")
	}
	replacement, err = b.Read(replacement.Paper.ID, 2)
	if err != nil {
		t.Fatal(err)
	}
	checkCache(t, b, replacement, "chatgpt", "")
	if _, err := b.Read(id, 2); err == nil {
		t.Error("stale document id accepted")
	}
	relinked := openPaper(t, b, moved)
	if relinked.Paper.ID != id || relinked.Page.Number != 2 || relinked.Paper.Memo != memo {
		t.Fatal("relink lost original reading state")
	}
	checkCache(t, b, relinked, "chatgpt", "chatgpt 결과")
	if papers, err := b.List(); err != nil || len(papers) != 2 {
		t.Fatalf("relink duplicated papers: %v, %v", papers, err)
	}
}

// Hold a simulated provider response until the test moves or removes the
// paper. Returning success even after cancellation exercises late delivery.
func holdTranslation(t *testing.T, a *App, v *View) func() (string, error) {
	t.Helper()
	started := make(chan struct{})
	release := make(chan struct{})
	unblock := sync.OnceFunc(func() { close(release) })
	t.Cleanup(unblock)
	var calls atomic.Int32
	a.translate = func(_ context.Context, service, text string) (string, error) {
		if calls.Add(1) != 1 {
			t.Error("duplicate provider call")
			return "", errors.New("unexpected second call")
		}
		if service != "chatgpt" || text != v.Page.Text {
			t.Error("wrong provider input")
		}
		close(started)
		select {
		case <-release:
			return "지연된 결과", nil
		case <-time.After(90 * time.Second):
			t.Error("provider was still blocked when its deadline expired")
			return "", errors.New("page operation blocked during translation")
		}
	}
	type reply struct {
		body string
		err  error
	}
	result := make(chan reply, 1)
	go func() {
		body, err := a.Translate(v.Paper.ID, v.Page.Number, "chatgpt")
		result <- reply{body, err}
	}()
	select {
	case <-started:
	case r := <-result:
		t.Fatalf("translation did not start: %q, %v", r.body, r.err)
	case <-time.After(10 * time.Second):
		t.Fatal("translation start timed out")
	}
	return func() (string, error) {
		unblock()
		select {
		case r := <-result:
			return r.body, r.err
		case <-time.After(10 * time.Second):
			t.Error("provider call did not complete")
			return "", errors.New("translation finish timed out")
		}
	}
}

func TestReaderPendingTranslation(t *testing.T) {
	path := testLibrary(t)
	a := startReader(t)
	first := openPaper(t, a, path)
	id := first.Paper.ID
	finish := holdTranslation(t, a, first)
	if _, err := a.Translate(id, 1, "chatgpt"); err == nil {
		t.Error("duplicate request accepted")
	}
	second, err := a.Read(id, 2)
	if err != nil {
		t.Fatal(err)
	}
	if got, err := finish(); err != nil || got != "지연된 결과" {
		t.Fatalf("page turn cancelled translation: %q, %v", got, err)
	}
	checkCache(t, a, second, "chatgpt", "")
	first, err = a.Read(id, 1)
	if err != nil {
		t.Fatal(err)
	}
	checkCache(t, a, first, "chatgpt", "지연된 결과")
	checkCache(t, a, first, "claude", "")

	second, err = a.Read(id, 2)
	if err != nil {
		t.Fatal(err)
	}
	finish = holdTranslation(t, a, second)
	if err := a.Remove(id); err != nil {
		t.Fatal(err)
	}
	if err := a.SaveMemo(id, "late memo"); err == nil {
		t.Error("saved memo after removal")
	}
	if _, err := a.Resume(id); err == nil {
		t.Fatal("removed paper reopened from catalog")
	}
	reopened := openPaper(t, a, path)
	if reopened.Paper.ID != id || reopened.Paper.Memo != "" || reopened.Page.Number != 1 {
		t.Fatal("wrong state after reimport")
	}
	checkCache(t, a, reopened, "chatgpt", "")
	second, err = a.Read(id, 2)
	if err != nil {
		t.Fatal(err)
	}
	if got, err := finish(); err == nil || got != "" {
		t.Fatalf("removed paper accepted late response: %q, %v", got, err)
	}
	checkCache(t, a, second, "chatgpt", "")
	a.translate = func(context.Context, string, string) (string, error) { return "새 결과", nil }
	if got, err := a.Translate(id, 2, "chatgpt"); err != nil || got != "새 결과" {
		t.Fatalf("fresh translation after reimport: %q, %v", got, err)
	}
	checkCache(t, a, second, "chatgpt", "새 결과")
}

func TestCatalogDemoResume(t *testing.T) {
	testLibrary(t)
	a := startReader(t)
	if err := a.InitializeLibrary(); err != nil {
		t.Fatal(err)
	}
	items, err := a.List()
	if err != nil || len(items) != 1 || items[0].ID != demoID {
		t.Fatalf("expected one catalog demo, got %v, %v", items, err)
	}
	view, err := a.Resume(items[0].ID)
	if err != nil {
		t.Fatal(err)
	}
	if view.Page.Number != 1 || view.Page.Image == "" || !strings.Contains(view.Page.Text, "Reading Time and Recall") {
		t.Fatal("opening the catalog demo did not render page one")
	}
}
