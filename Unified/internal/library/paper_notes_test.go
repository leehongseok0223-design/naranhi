package library

import (
	"path/filepath"
	"testing"
)

func TestPaperNotesSurviveReopenAlongsideMemo(t *testing.T) {
	path := filepath.Join(t.TempDir(), "notes.db")
	open := func() *Store {
		s, err := Open(path)
		if err != nil {
			t.Fatal(err)
		}
		if err := s.Initialize(); err != nil {
			s.Close()
			t.Fatal(err)
		}
		return s
	}
	const body = `{"paperNotes":{"fields":{"내 생각":"재검토"},"quotes":[{"page":2,"side":"translated","text":"학생 48명이 참여했다."}]}}`
	s := open()
	if err := s.SetMemo("demo", "기존 메모"); err != nil {
		t.Fatal(err)
	}
	if err := s.SetData("review", "demo", body); err != nil {
		t.Fatal(err)
	}
	if err := s.Close(); err != nil {
		t.Fatal(err)
	}

	s = open()
	defer s.Close()
	if p, err := s.Get("demo"); err != nil || p.Memo != "기존 메모" {
		t.Fatalf("memo changed: %q, %v", p.Memo, err)
	}
	if value, err := s.Data("review", "demo"); err != nil || value != body {
		t.Fatalf("paper notes after reopening: %q, %v", value, err)
	}
	if err := s.Remove("demo"); err != nil {
		t.Fatal(err)
	}
	if value, err := s.Data("review", "demo"); err != nil || value != "" {
		t.Fatalf("paper notes after removal: %q, %v", value, err)
	}
}
