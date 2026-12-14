package main

import (
	"testing"

	"naranhi/unified/internal/provider"
)

func TestReadingPreviewIsLocalAndDoesNotNavigate(t *testing.T) {
	path := testLibrary(t)
	a := startReader(t)
	v := openPaper(t, a, path)
	id := v.Paper.ID
	current, err := a.Read(id, 2)
	if err != nil {
		t.Fatal(err)
	}
	a.applePages = map[int]string{1: "저장된 첫 쪽"}
	preview, err := a.ReadingPreview(id, 1, "chatgpt", provider.Options{})
	if err != nil || preview.Page.Number != 1 || preview.Page.Image == "" ||
		preview.Saved.Body != "저장된 첫 쪽" || preview.Saved.Service != "apple" {
		t.Fatalf("missing local preview, page %d, service %q, error %v", preview.Page.Number, preview.Saved.Service, err)
	}
	other, err := a.ReadingPreview(id, 1, "chatgpt", provider.Options{Target: "ja"})
	if err != nil || other.Saved.Body != "" {
		t.Fatal("incompatible translation in preview", err)
	}
	if _, err := a.ReadingPreview("different", 1, "chatgpt", provider.Options{}); err == nil {
		t.Fatal("preview crossed documents")
	}
	for _, number := range []int{0, v.Paper.Pages + 1} {
		if _, err := a.ReadingPreview(id, number, "chatgpt", provider.Options{}); err == nil {
			t.Fatal("invalid page was accepted", number)
		}
	}
	p, err := a.paper(id)
	if err != nil || p.Page != 2 || a.page != 2 || a.text != current.Page.Text || a.job != nil {
		t.Fatal("preview changed the bookmark, current text or translation queue", err)
	}
	if err := a.FocusReading(id, 1); err != nil {
		t.Fatal(err)
	}
	if a.FocusReading(id, 0) == nil || a.FocusReading("different", 2) == nil {
		t.Fatal("accepted an invalid page or document")
	}
	p, err = a.paper(id)
	if err != nil || p.Page != 1 || a.page != 1 || a.text != preview.Page.Text {
		t.Fatal("visible page and bookmark diverged", err)
	}
}
