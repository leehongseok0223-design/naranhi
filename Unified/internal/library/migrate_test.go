package library

import (
	"database/sql"
	"errors"
	"strings"
	"testing"
)

func TestImportPaperAtomicAndNoOverwrite(t *testing.T) {
	s, err := Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	if err := s.Initialize(); err != nil {
		t.Fatal(err)
	}
	id := strings.Repeat("c", 64)
	row := ImportedTranslation{Page: 1, Service: "chatgpt", Hash: "source", Text: "이전 번역"}
	item := ImportedPaper{
		Paper:        Paper{ID: id, Path: "local.pdf", Title: "논문", Pages: 1, Page: 1, Memo: "메모"},
		Metadata:     Metadata{Authors: "Kim"},
		Data:         map[string]string{"marks": "[]"},
		Translations: []ImportedTranslation{row, row},
	}
	if added, err := s.ImportPaper(item); err == nil || added {
		t.Fatal("duplicate cache key should roll back entire paper")
	}
	if _, err := s.Get(id); !errors.Is(err, sql.ErrNoRows) {
		t.Fatalf("partial data committed: %v", err)
	}
	item.Translations = item.Translations[:1]
	if added, err := s.ImportPaper(item); err != nil || !added {
		t.Fatalf("add %v %v", added, err)
	}
	item.Paper.Path = "other.pdf"
	item.Paper.Memo = "다른 메모"
	item.Data["marks"] = "[{}]"
	item.Metadata.Authors = "Lee"
	item.Translations[0].Text = "다른 번역"
	if added, err := s.ImportPaper(item); err != nil || added {
		t.Fatalf("repeat %v %v", added, err)
	}
	if p, err := s.Get(id); err != nil || p.Path != "local.pdf" || p.Memo != "메모" {
		t.Errorf("overwrote paper %+v %v", p, err)
	}
	if m, err := s.Metadata(id); err != nil || m.Authors != "Kim" {
		t.Errorf("overwrote metadata %+v %v", m, err)
	}
	if b, err := s.Data("marks", id); err != nil || b != "[]" {
		t.Errorf("overwrote marks %q %v", b, err)
	}
	if b, err := s.Translation(id, 1, "chatgpt", "source"); err != nil || b != "이전 번역" {
		t.Errorf("overwrote translation %q %v", b, err)
	}
}

func TestSaveRelatedPreservesResumeOrder(t *testing.T) {
	s, err := Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	if err := s.Initialize(); err != nil {
		t.Fatal(err)
	}
	if err := s.SetPage("demo", 2); err != nil {
		t.Fatal(err)
	}
	p := Paper{ID: strings.Repeat("d", 64), Path: "study.pdf", Title: "Study", Pages: 3, Page: 1}
	for _, want := range []bool{true, false} {
		if added, err := s.SaveRelated(p, Metadata{Authors: "Kim"}, "demo"); err != nil || added != want {
			t.Fatal("unexpected import result", added, err)
		}
	}
	list, err := s.List()
	if err != nil || len(list) != 2 || list[0].ID != "demo" || list[0].Page != 2 || list[1].ID != p.ID {
		t.Fatalf("unexpected resume order %+v %v", list, err)
	}
	if pending, err := s.PendingMetadata(); err != nil || len(pending) != 0 {
		t.Fatal("queued an already scanned PDF", pending, err)
	}
}
