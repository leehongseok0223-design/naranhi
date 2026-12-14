package library

import (
	"path/filepath"
	"testing"
)

func TestSeedDeleteAndRestore(t *testing.T) {
	path := filepath.Join(t.TempDir(), "test.db")
	s, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	if err := s.Initialize(); err != nil {
		t.Fatal(err)
	}
	if doc, err := s.Get("demo"); err != nil || doc.Pages != 3 {
		t.Fatal(err)
	}
	if s.SetData("writing", "", `["첫 원고"]`) != nil || s.SetData("marks", "demo", `[1]`) != nil {
		t.Fatal("write failed")
	}
	if s.SetData("writing", "demo", "{}") == nil || s.SetData("initialized", "", "false") == nil || s.SetData("marks", "demo", "oops") == nil {
		t.Fatal("invalid write")
	}
	if err := s.Remove("demo"); err != nil {
		t.Fatal(err)
	}
	s.Close()
	s, err = Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	if err := s.Initialize(); err != nil {
		t.Fatal(err)
	}
	if papers, _ := s.List(); len(papers) != 0 {
		t.Fatal("sample reappeared")
	}
	if v, _ := s.Data("marks", "demo"); v != "" {
		t.Fatal("marks remained")
	}
	if v, _ := s.Data("writing", ""); v != `["첫 원고"]` {
		t.Fatal("draft lost")
	}
}
