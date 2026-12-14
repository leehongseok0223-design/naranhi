package library

import (
	"database/sql"
	"errors"
	"path/filepath"
	"testing"
)

func TestMetadataUpgradeRelinkAndDelete(t *testing.T) {
	path := filepath.Join(t.TempDir(), "library.db")
	legacy := openStore(t, path)
	_, err := legacy.db.Exec("DROP TABLE metadata")
	requireOK(t, err)
	_, err = legacy.db.Exec("INSERT INTO papers(id,title,path,pages,opened) VALUES(?,?,?,1,1)", one, "Filename", "old.pdf")
	requireOK(t, err)
	requireOK(t, legacy.Close())
	s := openStore(t, path)
	m, err := s.Metadata(one)
	requireOK(t, err)
	if m != (Metadata{Title: "Filename"}) {
		t.Fatal("metadata invented for legacy paper")
	}
	_, err = s.Register(one, "renamed.pdf", "Renamed", 4)
	requireOK(t, err)
	m, err = s.Metadata(one)
	requireOK(t, err)
	if m.Title != "Renamed" {
		t.Fatal("untouched title should follow filename")
	}
	want := Metadata{Title: "교육 연구", Authors: "Kim, J.\n이순신", Year: "2025", Journal: "Journal", Volume: "9", Issue: "1", Pages: "101–119", DOI: "10.1000/example"}
	requireOK(t, s.SaveMetadata(one, want))
	if s.SaveMetadata(two, want) == nil || s.SaveMetadata(one, Metadata{Title: " "}) == nil {
		t.Fatal("invalid edit allowed")
	}
	p, err := s.Register(one, "another.pdf", "Another", 4)
	requireOK(t, err)
	if p.Title != want.Title {
		t.Fatal("relink replaced citation title")
	}
	requireOK(t, s.Close())
	s = openStore(t, path)
	list, err := s.List()
	requireOK(t, err)
	if len(list) != 1 || list[0].Title != want.Title {
		t.Fatal("catalog did not show edited title")
	}
	got, err := s.Metadata(one)
	requireOK(t, err)
	if got != want {
		t.Fatalf("metadata not persisted: %+v", got)
	}
	requireOK(t, s.Remove(one))
	if _, err = s.Metadata(one); !errors.Is(err, sql.ErrNoRows) {
		t.Fatal("metadata visible after removal")
	}
	_, err = s.Register(one, "fresh.pdf", "Fresh", 5)
	requireOK(t, err)
	m, err = s.Metadata(one)
	requireOK(t, err)
	if m != (Metadata{Title: "Fresh"}) {
		t.Fatal("metadata recovered after deletion")
	}
}

func TestMetadataRollback(t *testing.T) {
	s := openStore(t, ":memory:")
	_, err := s.Register("demo", "", "Reading Time and Recall", 3)
	requireOK(t, err)
	_, err = s.db.Exec("CREATE TRIGGER fail_title BEFORE UPDATE OF title ON papers BEGIN SELECT RAISE(ABORT,'test'); END")
	requireOK(t, err)
	if s.SaveMetadata("demo", Metadata{Title: "changed", Journal: "example"}) == nil {
		t.Fatal("expected title write failure")
	}
	m, err := s.Metadata("demo")
	requireOK(t, err)
	if m != (Metadata{Title: "Reading Time and Recall"}) {
		t.Fatal("partial metadata persisted")
	}
}
