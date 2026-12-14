package main

import (
	"context"
	"slices"
	"testing"

	"naranhi/unified/internal/provider"
)

func TestWholeRequestAndLocalSaveRecovery(t *testing.T) {
	path := testLibrary(t)
	a := startReader(t)
	id := openPaper(t, a, path).Paper.ID
	var opts provider.Options
	calls := 0
	var requested []int
	a.translatePages = func(_ context.Context, _ string, pages []provider.BatchPage, _ provider.Options) (map[int]string, error) {
		calls++
		out := make(map[int]string)
		for _, p := range pages {
			requested = append(requested, p.Number)
			out[p.Number] = "번역 결과 " + p.Text
		}
		return out, nil
	}
	restore := rejectInsert(t, "translations")
	if err := a.StartWholeAuto(id, "chatgpt", opts); err != nil {
		t.Fatal(err)
	}
	p := batchResult(t, a)
	if p.Error == "" || p.Submitted != 3 || !p.Whole || calls != 1 || !slices.Equal(requested, []int{1, 2, 3}) {
		t.Fatal(p, calls, requested)
	}
	restore()
	if err := a.StartWholeAuto(id, "chatgpt", opts); err != nil {
		t.Fatal(err)
	}
	p = batchResult(t, a)
	if p.Error != "" || p.Done != 3 || calls != 1 || a.unsaved != nil {
		t.Fatal("unexpected retransmission", p, calls)
	}
	if saved, err := a.SavedPages(id, "chatgpt", opts); err != nil || len(saved) != 3 {
		t.Fatal("incomplete save", err)
	}
}

func TestWholeRejectsMissingPagesAndLateReplies(t *testing.T) {
	path := testLibrary(t)
	a := startReader(t)
	id := openPaper(t, a, path).Paper.ID
	var opts provider.Options
	a.translatePages = func(_ context.Context, _ string, _ []provider.BatchPage, _ provider.Options) (map[int]string, error) {
		return map[int]string{1: "첫째", 3: "셋째"}, nil
	}
	if err := a.StartWholeAuto(id, "claude", opts); err != nil {
		t.Fatal(err)
	}
	if p := batchResult(t, a); p.Error == "" || p.Done != 0 {
		t.Fatal("missing result accepted", p)
	}
	start := make(chan int, 1)
	a.translatePages = func(ctx context.Context, _ string, _ []provider.BatchPage, _ provider.Options) (map[int]string, error) {
		start <- 1
		<-ctx.Done()
		return map[int]string{1: "첫째", 2: "둘째", 3: "셋째"}, nil
	}
	if err := a.StartWholeAuto(id, "claude", opts); err != nil {
		t.Fatal(err)
	}
	nextRequest(t, start)
	a.StopTranslation()
	if p := batchResult(t, a); !p.Stopped || p.Done != 0 || p.Error != "" {
		t.Fatal("late response accepted", p)
	}
	if saved, err := a.SavedPages(id, "claude", opts); err != nil || len(saved) != 0 {
		t.Fatal("partial write", err)
	}
}
