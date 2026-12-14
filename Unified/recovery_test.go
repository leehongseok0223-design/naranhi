package main

import (
	"bytes"
	"context"
	"database/sql"
	"errors"
	"os"
	"path/filepath"
	"runtime"
	"testing"
	"time"

	"naranhi/unified/internal/pdf"
)

func TestBindingBeforeStartup(t *testing.T) {
	testLibrary(t)
	a := &App{}
	listed := make(chan error, 1)
	go func() { _, err := a.List(); listed <- err }()
	deadline := time.Now().Add(5 * time.Second)
	for {
		a.mu.Lock()
		waiting := a.ready != nil
		a.mu.Unlock()
		if waiting {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("List did not wait for startup")
		}
		runtime.Gosched()
	}
	a.startup(t.Context())
	defer a.shutdown(context.Background())
	select {
	case err := <-listed:
		if err != nil {
			t.Fatal(err)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("List did not resume")
	}
}

// Install a transient write error in the isolated test database without
// changing file permissions or relying on timing of external locks.
func rejectInsert(t *testing.T, table string) func() {
	t.Helper()
	root, err := os.UserConfigDir()
	if err != nil {
		t.Fatal(err)
	}
	db, err := sql.Open("sqlite", filepath.Join(root, "NaranhiUnified", "library.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	_, err = db.Exec("CREATE TRIGGER fail_insert BEFORE INSERT ON " + table + " BEGIN SELECT RAISE(ABORT, 'write failed'); END")
	if err != nil {
		t.Fatal(err)
	}
	return func() {
		if _, err := db.Exec("DROP TRIGGER fail_insert"); err != nil {
			t.Fatal(err)
		}
	}
}

func TestKeepActiveOnOpenFailure(t *testing.T) {
	path := testLibrary(t)
	a := startReader(t)
	first := openPaper(t, a, path)
	id := first.Paper.ID
	src, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	// Change the aspect ratio without changing PDF object offsets.
	extreme := bytes.ReplaceAll(src, []byte("/MediaBox [0 0 510 644]"), []byte("/MediaBox [0 0 1 9999 ]"))
	if _, err := a.open(extreme, digest(extreme), "other.pdf", "other", false); !errors.Is(err, pdf.ErrDisplay) {
		t.Fatalf("expected display error, got %v", err)
	}
	checkCache(t, a, first, "chatgpt", "")
	second, err := a.Read(id, 2)
	if err != nil {
		t.Fatal(err)
	}
	restore := rejectInsert(t, "papers")
	if _, err := a.Sample(); !errors.Is(err, errLibrary) {
		t.Fatalf("expected registration error, got %v", err)
	}
	restore()
	checkCache(t, a, second, "chatgpt", "")
	if _, err := a.Read(id, 3); err != nil {
		t.Fatal(err)
	}
	if list, err := a.List(); err != nil || len(list) != 1 || list[0].ID != id {
		t.Fatal("catalog changed during failed open")
	}
}

func TestRetryTranslationWithoutResending(t *testing.T) {
	path := testLibrary(t)
	a := startReader(t)
	id := openPaper(t, a, path).Paper.ID
	calls := 0
	a.translate = func(context.Context, string, string) (string, error) { calls++; return "번역 결과", nil }
	restore := rejectInsert(t, "translations")
	for _, service := range []string{"chatgpt", "chatgpt", "claude"} {
		if _, err := a.Translate(id, 1, service); err == nil {
			t.Fatal("failed save reported success")
		}
	}
	if calls != 1 {
		t.Fatal("sent another request while saving was unavailable")
	}
	restore()
	if got, err := a.Translate(id, 1, "chatgpt"); err != nil || got != "번역 결과" || calls != 1 || a.unsaved != nil {
		t.Fatalf("retry = %q, %v, calls = %d", got, err, calls)
	}
	restore = rejectInsert(t, "translations")
	if _, err := a.Translate(id, 1, "claude"); err == nil {
		t.Fatal("expected save error")
	}
	if err := a.Remove(id); err != nil {
		t.Fatal(err)
	}
	restore()
	if a.unsaved != nil {
		t.Fatal("deleted paper retained a pending translation")
	}
	reopened := openPaper(t, a, path)
	checkCache(t, a, reopened, "claude", "")
}
