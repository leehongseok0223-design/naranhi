package main

import (
	"context"
	"encoding/json"
	"fmt"
	"slices"
	"strings"
	"testing"
	"time"

	"naranhi/unified/internal/provider"
)

// A real PDF page tree lets the reader use its normal extraction and cache
// paths. Supply the text via saved OCR so the fixture needs no fonts or CLI.
func blankBookPDF(pages int) []byte {
	var doc, kids, xref strings.Builder
	doc.WriteString("%PDF-1.4\n")
	fmt.Fprintf(&xref, "xref\n0 %d\n0000000000 65535 f \n", pages+3)
	object := func(n int, body string) {
		fmt.Fprintf(&xref, "%010d 00000 n \n", doc.Len())
		fmt.Fprintf(&doc, "%d 0 obj\n<< %s >>\nendobj\n", n, body)
	}
	for i := range pages {
		fmt.Fprintf(&kids, "%d 0 R ", i+3)
	}
	object(1, "/Type /Catalog /Pages 2 0 R")
	object(2, fmt.Sprintf("/Type /Pages /Count %d /Kids [%s] /MediaBox [0 0 300 400] /Resources << >>", pages, kids.String()))
	for i := range pages {
		object(i+3, "/Type /Page /Parent 2 0 R")
	}
	fmt.Fprintf(&doc, "%strailer\n<< /Size %d /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n", xref.String(), pages+3, doc.Len())
	return []byte(doc.String())
}

func TestLongBookResumesAfterReferencesAndInterruptedRequests(t *testing.T) {
	testLibrary(t)
	a := startReader(t)
	const total = 242
	data := blankBookPDF(total)
	id := digest(data)
	if _, err := a.open(data, id, "book.pdf", "Book", false); err != nil {
		t.Fatal(err)
	}
	source := func(n int) string {
		switch {
		case n == 16:
			return "References\n[1] A. Author (2021). Original paper."
		case n >= 17 && n <= 19:
			return fmt.Sprintf("[%d] B. Author (2022). Cited paper.", n)
		case n == 20:
			return "SECTION 1\nMethods & Techniques"
		default:
			return fmt.Sprintf("Page %d", n) + strings.Repeat("\nStudents learn from feedback.", 32)
		}
	}
	for n := 1; n <= total; n++ {
		r := Region{Key: regionKey(wholePage, true), Area: wholePage, Forced: true, OCR: true, Text: source(n)}
		body, err := json.Marshal(r)
		if err != nil {
			t.Fatal(err)
		}
		if err := a.db.SaveTranslation(id, n, regionSourceScope("auto"), r.Key, string(body)); err != nil {
			t.Fatal(err)
		}
		if n <= 15 {
			if err := a.db.SaveTranslation(id, n, "chatgpt", sourceHash(r.Text), "저장한 번역"); err != nil {
				t.Fatal(err)
			}
		}
	}

	calls, next := 0, 20
	a.translatePages = func(_ context.Context, _ string, pages []provider.BatchPage, opts provider.Options) (map[int]string, error) {
		calls++
		if err := provider.ValidatePages(pages, opts); err != nil {
			t.Error(err)
			return nil, err
		}
		replies := make(map[int]string)
		for i, page := range pages {
			if page.Number != next+i || page.Text != source(next+i) {
				t.Errorf("requested page %d, want %d with intact source", page.Number, next+i)
			}
			replies[page.Number] = fmt.Sprintf("번역 %d", page.Number)
		}
		switch calls {
		case 2:
			return nil, provider.ErrInvalidBatchResponse
		case 3:
			a.StopTranslation() // A late answer must not enter the cache.
		default:
			next += len(pages)
		}
		return replies, nil
	}
	var opts provider.Options
	if err := a.StartWholeAuto(id, "chatgpt", opts); err != nil {
		t.Fatal(err)
	}
	// The 242-page fixture does hundreds of PDF and SQLite operations on
	// shared CI runners. Retain the short deadline for ordinary paper tests.
	if p := waitForBatch(t, a, 90*time.Second); p.Error != provider.ErrBatchTooLarge.Error() || calls != 0 {
		t.Fatal("single request exceeded the budget", p, calls)
	}
	resume := func() TranslationProgress {
		t.Helper()
		if err := a.StartBookAuto(id, "chatgpt", opts); err != nil {
			t.Fatal(err)
		}
		return waitForBatch(t, a, 90*time.Second)
	}
	if p := resume(); p.Error == "" || calls != 2 || next == 20 {
		t.Fatal("failed request did not halt the book", p, calls, next)
	}
	if p := resume(); !p.Stopped || p.Error != "" || calls != 3 {
		t.Fatal("cancellation was ignored", p, calls)
	}
	if saved, err := a.SavedPages(id, "chatgpt", opts); err != nil || len(saved) != 15+next-20 || saved[20] != "번역 20" {
		t.Fatal("completed pages lost or late result stored", len(saved), next, err)
	}
	if p := resume(); p.Error != "" || p.Stopped || p.Done != total-4 || p.Skipped != 4 || next != total+1 {
		t.Fatal("unfinished book", p, next)
	}
	saved, err := a.SavedPages(id, "chatgpt", opts)
	if err != nil || len(saved) != total-4 || saved[15] != "저장한 번역" || saved[total] != "번역 242" {
		t.Fatal("incorrect saved pages", len(saved), err)
	}
}

// The earlier chapter can already be in the cache when a book is resumed.
// Scan its citations locally, but only attach them to explicit matches when
// the user has enabled the option. No reference list becomes a paid page.
func TestBookContextAcrossCachedAndMixedPages(t *testing.T) {
	testLibrary(t)
	a := startReader(t)
	const first = "[1] Smith, J. (2020). Why recall matters."
	const second = "Park, K. (2022). Practice schedules."
	const unrelated = "Choi, E. (2018). Other methods."
	sources := []string{
		"Chapter 1: Memory\nOld body.\nReferences\n" + first,
		unrelated,
		"[3] Another work.\nChapter 2: Recall\nSmith (2020) compared two methods.\nReferences\n" + second + "\nChapter 3: Practice\nPark (2022) used a third.",
		"Practice helps (Park, 2022).",
		"References\n[4] Final citation.",
		"제4장 다음 주제\n다음 본문.",
	}
	data := blankBookPDF(len(sources))
	id := digest(data)
	if _, err := a.open(data, id, "manual.pdf", "Handbook", false); err != nil {
		t.Fatal(err)
	}
	for i, text := range sources {
		r := Region{Key: regionKey(wholePage, true), Area: wholePage, Forced: true, OCR: true, Text: text}
		body, err := json.Marshal(r)
		if err != nil {
			t.Fatal(err)
		}
		if err := a.db.SaveTranslation(id, i+1, regionSourceScope("auto"), r.Key, string(body)); err != nil {
			t.Fatal(err)
		}
	}
	for _, use := range []bool{false, true} {
		opts := provider.Options{}
		start := a.StartBookAuto
		if use {
			opts.Target = "ja" // New translation scope, same document.
			start = a.StartBookWithReferences
		}
		spec, err := newSpec("chatgpt", opts)
		if err != nil {
			t.Fatal(err)
		}
		if err := a.db.SaveTranslation(id, 1, spec.scope, sourceHash(sources[0]), "기존 번역\nReferences\n"+first); err != nil {
			t.Fatal(err)
		}
		calls := 0
		a.translatePages = func(_ context.Context, _ string, pages []provider.BatchPage, opts provider.Options) (map[int]string, error) {
			calls++
			if len(pages) != 3 || pages[0].Number != 3 || pages[1].Number != 4 || pages[2].Number != 6 {
				return nil, fmt.Errorf("unexpected page numbers %v", pages)
			}
			if pages[0].Text != "Chapter 2: Recall\nSmith (2020) compared two methods.\n[[NRH_1]]\nChapter 3: Practice\nPark (2022) used a third." {
				t.Error("incorrect range", pages[0].Text)
			}
			want := [][]string{nil, nil, nil}
			if use {
				want[0], want[1] = []string{first, second}, []string{second}
			}
			for i, p := range pages {
				if !slices.Equal(p.References, want[i]) {
					t.Error("context", p.Number, p.References)
				}
			}
			return map[int]string{3: "제2장\n회상.\n[[NRH_1]]\n제3장\n연습.", 4: "효과.", 6: "다음 장."}, nil
		}
		for range 2 {
			if err := start(id, "chatgpt", opts); err != nil {
				t.Fatal(err)
			}
			if p := batchResult(t, a); p.Error != "" || p.Skipped != 2 || p.Done != 4 || calls != 1 {
				t.Fatal("unexpected requests", p, calls)
			}
		}
		saved, err := a.SavedPages(id, "chatgpt", opts)
		want := "[3] Another work.\n제2장\n회상.\nReferences\n" + second + "\n제3장\n연습."
		if err != nil || saved[3] != want || saved[6] != "다음 장." || len(saved) != 4 {
			t.Fatal("lost or leaked content", saved, err)
		}
	}
}
