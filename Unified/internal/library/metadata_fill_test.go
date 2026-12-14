package library

import (
	"path/filepath"
	"testing"
)

func TestFillMetadataPreservesManualFieldsAndConflictingIdentity(t *testing.T) {
	path := filepath.Join(t.TempDir(), "library.db")
	s := openStore(t, path)
	_, err := s.Register(one, "raw.pdf", "raw", 1)
	requireOK(t, err)
	_, err = s.Register(two, "stale.pdf", "stale", 1)
	requireOK(t, err)
	pending, err := s.PendingMetadata()
	requireOK(t, err)
	if len(pending) != 2 {
		t.Fatal("missing pending papers")
	}
	// Interleaved edit deliberately preserves the filename as title.
	before := Metadata{Title: "raw", Authors: "직접 쓴 이름", Year: "2015"}
	requireOK(t, s.SaveMetadata(one, before))
	suggestion := Metadata{Title: "논문 제목", Authors: "자동", Year: "2016", DOI: "10.1234/paper", Journal: "교육 연구"}
	m, changed, err := s.FillMetadata(one, suggestion)
	requireOK(t, err)
	if !changed || m.Title != before.Title || m.Authors != before.Authors || m.Year != before.Year || m.Journal != suggestion.Journal || m.DOI != suggestion.DOI {
		t.Fatalf("overwrote user edit: %+v", m)
	}
	manual := Metadata{Title: "수정", DOI: "10.1234/other"}
	requireOK(t, s.SaveMetadata(two, manual))
	m, changed, err = s.FillMetadata(two, suggestion)
	requireOK(t, err)
	if m != manual || changed {
		t.Fatalf("mixed different DOIs: %+v", m)
	}
	requireOK(t, s.Close())
	s = openStore(t, path)
	pending, err = s.PendingMetadata()
	requireOK(t, err)
	if len(pending) != 0 {
		t.Fatal("scan flags lost")
	}
	requireOK(t, s.Remove(one))
	_, err = s.Register(one, "raw.pdf", "raw", 1)
	requireOK(t, err)
	m, changed, err = s.FillMetadata(one, suggestion)
	requireOK(t, err)
	if !changed || m != suggestion {
		t.Fatalf("old scan blocked new registration: %+v", m)
	}
}
