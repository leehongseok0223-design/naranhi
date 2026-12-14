package library

import (
	"database/sql"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
)

const (
	one = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
	two = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdea"
)

func requireOK(t *testing.T, err error) {
	t.Helper()
	if err != nil {
		t.Fatal(err)
	}
}

func openStore(t *testing.T, path string) *Store {
	t.Helper()
	db, err := Open(path)
	requireOK(t, err)
	t.Cleanup(func() { requireOK(t, db.Close()) })
	return db
}

func TestReopenAndRelink(t *testing.T) {
	dbPath := filepath.Join(t.TempDir(), "논문 #1 %2f & 고찰", "library.db")
	s := openStore(t, dbPath)
	list, err := s.List()
	requireOK(t, err)
	if list == nil || len(list) != 0 {
		t.Fatal("initial list must encode as []")
	}
	p, err := s.Register(one, "private path", "연구 A", 4)
	requireOK(t, err)
	if p.Page != 1 || p.Pages != 4 || p.ID != one {
		t.Fatalf("unexpected initial paper %+v", p)
	}
	_, err = s.Register(two, "other", "연구 A", 9)
	requireOK(t, err)
	memo := "  수업 자료 📖\n'문장' 100%\n"
	requireOK(t, s.SetMemo(one, memo))
	requireOK(t, s.SetPage(one, 4))
	requireOK(t, s.SaveTranslation(one, 4, "claude", "source", "번역"))
	requireOK(t, s.Close())
	info, err := os.Stat(dbPath)
	requireOK(t, err)
	if info.Size() == 0 {
		t.Fatal("SQLite wrote to a different path")
	}
	reopened := openStore(t, dbPath)
	list, err = reopened.List()
	requireOK(t, err)
	if len(list) != 2 || list[0].ID != one || list[0].Page != 4 || list[0].Memo != memo || list[1].Memo != "" {
		t.Fatalf("lost order, memo or page: %+v", list)
	}
	_, err = reopened.Register(two, "other", "연구 A", 9)
	requireOK(t, err)
	relinked := filepath.Join("new private path", "연구 B.pdf")
	p, err = reopened.Register(one, relinked, "연구 B", 4)
	requireOK(t, err)
	if p.Path != relinked || p.Filename != "연구 B.pdf" || p.Title != "연구 B" || p.Memo != memo || p.Page != 4 {
		t.Fatalf("relink failed: %+v", p)
	}
	data, err := json.Marshal(p)
	requireOK(t, err)
	if strings.Contains(string(data), "private path") || strings.Contains(string(data), "path") {
		t.Fatal("path leaked to UI")
	}
	list, err = reopened.List()
	requireOK(t, err)
	if len(list) != 2 || list[0] != p {
		t.Fatalf("duplicate entry: %+v", list)
	}
	checkBody(t, reopened, one, 4, "claude", "source", "번역")
}

func checkBody(t *testing.T, s *Store, id string, n int, provider, hash, expected string) {
	t.Helper()
	got, err := s.Translation(id, n, provider, hash)
	requireOK(t, err)
	if got != expected {
		t.Fatalf("got %q, want %q", got, expected)
	}
}

func TestRecountAndCanonicalID(t *testing.T) {
	s := openStore(t, ":memory:")
	_, err := s.Register(strings.ToUpper(one), "name", "title", 3)
	requireOK(t, err)
	requireOK(t, s.SetPage(one, 3))
	requireOK(t, s.SaveTranslation(one, 1, "claude", "hash", "기존 번역"))
	requireOK(t, s.SaveTranslation(one, 1, "claude", "hash", "수정한 번역"))
	requireOK(t, s.SaveTranslation(one, 3, "claude", "hash", "제3쪽"))
	p, err := s.Register(one, "name", "title", 2)
	requireOK(t, err)
	if p.ID != one || p.Page != 2 || p.Pages != 2 {
		t.Fatalf("invalid position after recount: %+v", p)
	}
	checkBody(t, s, one, 1, "claude", "hash", "수정한 번역")
	checkBody(t, s, one, 3, "claude", "hash", "")
}

func TestCacheScopeAndRemoval(t *testing.T) {
	dir := t.TempDir()
	s := openStore(t, filepath.Join(dir, "library.db"))
	path := filepath.Join(dir, "original.pdf")
	requireOK(t, os.WriteFile(path, []byte("original"), 0600))
	for _, id := range []string{one, two} {
		_, err := s.Register(id, path, "same title", 2)
		requireOK(t, err)
	}
	requireOK(t, s.SaveTranslation(one, 1, "claude", "h1", "  제1장\n"))
	checkBody(t, s, one, 1, "claude", "h1", "  제1장\n")
	checkBody(t, s, one, 2, "claude", "h1", "")
	checkBody(t, s, two, 1, "claude", "h1", "")
	checkBody(t, s, one, 1, "chatgpt", "h1", "")
	checkBody(t, s, one, 1, "claude", "h2", "")
	requireOK(t, s.SaveTranslation(one, 1, "chatgpt", "h1", "다른 번역"))
	requireOK(t, s.SaveTranslation(two, 1, "claude", "h1", "다른 문서"))
	checkBody(t, s, one, 1, "claude", "h1", "  제1장\n")
	requireOK(t, s.Remove(one))
	if _, err := s.Get(one); !errors.Is(err, sql.ErrNoRows) {
		t.Fatalf("deleted entry: %v", err)
	}
	_, err := s.Register(one, path, "reopened", 2)
	requireOK(t, err)
	checkBody(t, s, one, 1, "claude", "h1", "")
	checkBody(t, s, one, 1, "chatgpt", "h1", "")
	checkBody(t, s, two, 1, "claude", "h1", "다른 문서")
	data, err := os.ReadFile(path)
	requireOK(t, err)
	if string(data) != "original" {
		t.Fatal("modified original document")
	}
}

func TestRejectedInput(t *testing.T) {
	s := openStore(t, ":memory:")
	for _, id := range []string{"", "not-an-id", strings.Repeat("z", 64)} {
		if _, err := s.Register(id, "x", "title", 1); err == nil {
			t.Fatalf("accepted %q", id)
		}
	}
	if _, err := s.Register(one, "x", "title", 0); err == nil {
		t.Fatal("accepted zero-page document")
	}
	p, err := s.Register("demo", "", "예제 논문", 3)
	requireOK(t, err)
	for _, err := range []error{
		s.SetPage("demo", 0), s.SetPage("demo", 4), s.SetMemo(two, "missing"),
		s.SaveTranslation(one, 1, "claude", "hash", "missing"),
		s.SaveTranslation("demo", 4, "claude", "hash", "invalid"),
		s.SaveTranslation("demo", 3, "", "hash", "invalid"),
		s.SaveTranslation("demo", 3, "claude", "", "invalid"),
		s.SaveTranslation("demo", 3, "claude", "hash", "  "),
	} {
		if err == nil {
			t.Fatal("invalid write succeeded")
		}
	}
	got, err := s.Get("demo")
	requireOK(t, err)
	if p != got {
		t.Fatalf("demo entry changed: %+v", got)
	}
}

func TestConcurrentUpdates(t *testing.T) {
	s := openStore(t, filepath.Join(t.TempDir(), "library.db"))
	_, err := s.Register(one, "paper", "논문", 10)
	requireOK(t, err)
	var wg sync.WaitGroup
	for i := 1; i <= 10; i++ {
		wg.Go(func() {
			if err := s.SaveTranslation(one, i, "claude", "hash", "한국어"); err != nil {
				t.Error(err)
			}
		})
	}
	wg.Go(func() {
		if err := s.SetMemo(one, "보관"); err != nil {
			t.Error(err)
		}
	})
	wg.Go(func() {
		if err := s.SetPage(one, 10); err != nil {
			t.Error(err)
		}
	})
	wg.Wait()
	for i := 1; i <= 10; i++ {
		checkBody(t, s, one, i, "claude", "hash", "한국어")
	}
	p, err := s.Get(one)
	requireOK(t, err)
	if p.Memo != "보관" || p.Page != 10 {
		t.Fatalf("lost update %+v", p)
	}
}

func TestRejectOtherDatabase(t *testing.T) {
	path := filepath.Join(t.TempDir(), "other.db")
	db, err := sql.Open("sqlite", path)
	requireOK(t, err)
	_, err = db.Exec("CREATE TABLE unrelated(value TEXT)")
	requireOK(t, err)
	requireOK(t, db.Close())
	if store, err := Open(path); err == nil {
		store.Close()
		t.Fatal("accepted unrelated database")
	}
	db, err = sql.Open("sqlite", path)
	requireOK(t, err)
	defer db.Close()
	var count int
	requireOK(t, db.QueryRow("SELECT count(*) FROM sqlite_schema WHERE type='table'").Scan(&count))
	if count != 1 {
		t.Fatal("changed unrelated database")
	}
}
