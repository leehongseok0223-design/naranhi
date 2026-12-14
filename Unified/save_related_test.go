package main

import (
	"bytes"
	"errors"
	"os"
	"path/filepath"
	"testing"

	"naranhi/unified/internal/library"
)

func TestSaveRelatedWorkKeepsReading(t *testing.T) {
	a := storageFixture(t)
	if err := a.SetPrivacy(false); err != nil {
		t.Fatal(err)
	}
	data, err := os.ReadFile("../Resources/Example.pdf")
	if err != nil {
		t.Fatal(err)
	}
	if _, err = a.open(data, demoID, "", "Current", false); err != nil {
		t.Fatal(err)
	}
	job := &translationJob{id: demoID, auto: true, cancel: func() { t.Error("cancelled active translation") }}
	a.job = job
	engine := a.engine
	work := Work{PDF: "https://example.org/paper.pdf", Metadata: library.Metadata{
		Title: "Related test", DOI: "10.1234/test", Authors: "Kim", Year: "2024",
	}}
	fetch := func(raw string, limit int64) ([]byte, error) {
		if raw != work.PDF || limit != maxPDF {
			t.Fatal("unexpected download request")
		}
		// Reading can continue while the download is in flight.
		if _, err := a.Read(demoID, 2); err != nil {
			t.Fatal(err)
		}
		return data, nil
	}
	p, err := a.saveRelatedWork(work, fetch)
	if err != nil || p.ID != digest(data) || p.Pages != 3 || p.Page != 1 || p.Title != work.Metadata.Title {
		t.Fatalf("added %+v, %v", p, err)
	}
	if a.engine != engine || a.current != demoID || a.page != 2 || a.job != job {
		t.Fatal("replaced reader or automatic translation")
	}
	if text, err := a.PageText(demoID, 2); err != nil || text != a.text {
		t.Fatal("reader lost current page", err)
	}
	if saved, err := bytesOf(p); err != nil || !bytes.Equal(saved, data) {
		t.Fatal("download not saved intact", err)
	}
	metadata, err := a.Metadata(p.ID)
	if err != nil || metadata.Authors != "Kim" || metadata.DOI != work.Metadata.DOI {
		t.Fatal(metadata, err)
	}
	metadata.Title = "수정한 제목"
	if err := a.SaveMetadata(p.ID, metadata); err != nil {
		t.Fatal(err)
	}
	if err := a.SaveMemo(p.ID, "기존 메모"); err != nil {
		t.Fatal(err)
	}
	again, err := a.saveRelatedWork(work, fetch)
	if err != nil || again.Path != p.Path || again.Title != metadata.Title || again.Memo != "기존 메모" {
		t.Fatalf("duplicate replaced edits %+v, %v", again, err)
	}
	if files, err := os.ReadDir(filepath.Dir(p.Path)); err != nil || len(files) != 1 {
		t.Fatal("unexpected extra files", err)
	}
	list, err := a.List()
	if err != nil || len(list) != 2 || list[0].ID != demoID || list[0].Page != 2 {
		t.Fatal("startup would open a different paper", list, err)
	}
}

func TestSaveRelatedWorkGuards(t *testing.T) {
	a := storageFixture(t)
	work := Work{PDF: "https://example.org/paper.pdf", Metadata: library.Metadata{Title: "Example"}}
	unexpected := func(string, int64) ([]byte, error) { t.Fatal("unexpected external request"); return nil, nil }
	if _, err := a.saveRelatedWork(work, unexpected); !errors.Is(err, blocked) {
		t.Fatal("privacy mode did not block save", err)
	}
	if err := a.SetPrivacy(false); err != nil {
		t.Fatal(err)
	}
	for _, raw := range []string{"", "file:///tmp/paper.pdf", "https://localhost/test"} {
		bad := work
		bad.PDF = raw
		if _, err := a.saveRelatedWork(bad, unexpected); !errors.Is(err, errNotPDF) {
			t.Fatal("invalid URL accepted", raw, err)
		}
	}
	for _, body := range []string{"<html>Log in</html>", "%PDF-1.4\nmissing document\n%%EOF"} {
		if _, err := a.saveRelatedWork(work, func(string, int64) ([]byte, error) {
			return []byte(body), nil
		}); !errors.Is(err, errNotPDF) {
			t.Fatal("invalid PDF accepted", err)
		}
	}
	if _, err := a.saveRelatedWork(work, func(string, int64) ([]byte, error) {
		return nil, a.SetPrivacy(true)
	}); !errors.Is(err, blocked) {
		t.Fatal("continued after privacy mode enabled", err)
	}
	info, err := a.StorageInfo()
	if err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(info.Path, "Downloads")); !os.IsNotExist(err) {
		t.Fatal("created Downloads for rejected study")
	}
	if list, err := a.List(); err != nil || len(list) != 1 {
		t.Fatal("registered rejected study", err)
	}
}
