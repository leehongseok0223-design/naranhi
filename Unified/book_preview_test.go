package main

import (
	"context"
	"testing"

	"naranhi/unified/internal/provider"
)

func TestBookPreviewIsNotAnExportOrCacheEntry(t *testing.T) {
	path := testLibrary(t)
	a := startReader(t)
	id := openPaper(t, a, path).Paper.ID
	var opts provider.Options
	spec, err := newSpec("chatgpt", opts)
	if err != nil {
		t.Fatal(err)
	}
	a.translatePages = func(ctx context.Context, _ string, pages []provider.BatchPage, _ provider.Options) (map[int]string, error) {
		original := pages[0].Text
		identity := func(s string) string { return s }
		a.mu.Lock()
		emit := a.bookPreview(ctx, id, spec, []wholePageResult{{number: 1, body: original, preview: identity, restore: func(s string) string { return s + "\nReferences" }}})
		a.mu.Unlock()
		emit(1, "첫 문단", false)
		p := a.TranslationProgress()
		if len(p.Preview) != 1 || p.Preview[0].Complete || p.Preview[0].Body != "첫 문단" {
			t.Error("missing first paragraph")
		}
		emit(1, "첫 문단\n마지막 문단", true)
		q := a.TranslationProgress()
		if len(q.Preview) != 1 || !q.Preview[0].Complete || q.Preview[0].Body != "첫 문단\n마지막 문단\nReferences" || len(p.Preview) != 1 || p.Preview[0].Complete {
			t.Error("incorrect completed page or mutable snapshot")
		}
		a.StopTranslation()
		emit(1, "취소 후 응답", true)
		return nil, context.Canceled
	}
	if err := a.StartBookAuto(id, "chatgpt", opts); err != nil {
		t.Fatal(err)
	}
	if p := batchResult(t, a); !p.Stopped || len(p.Preview) != 0 {
		t.Fatal("preview survived cancellation")
	}
	if saved, err := a.SavedPages(id, "chatgpt", opts); err != nil || len(saved) != 0 {
		t.Fatal("provisional text was saved", err)
	}
}
