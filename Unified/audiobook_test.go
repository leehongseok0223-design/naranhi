package main

import (
	"context"
	"errors"
	"strings"
	"testing"

	"naranhi/unified/internal/audiobook"
	"naranhi/unified/internal/provider"
)

func TestAudiobookReadOnlySource(t *testing.T) {
	path := testLibrary(t)
	a := startReader(t)
	view := openPaper(t, a, path)
	id := view.Paper.ID
	a.applePages = map[int]string{2: "저장된 번역"}
	page := func(number int, translated bool) string {
		text, err := a.AudiobookPage(id, number, "chatgpt", provider.Options{}, translated)
		if err != nil {
			t.Fatal(err)
		}
		return text
	}
	if !strings.Contains(page(2, false), "Interpreting the Scores") || page(2, true) != "저장된 번역" || page(1, true) != "" {
		t.Fatal("source or translation mismatch")
	}
	if _, err := a.AudiobookPage("other", 1, "chatgpt", provider.Options{}, false); err == nil {
		t.Fatal("read the wrong paper")
	}
	if a.page != 1 || a.text != view.Page.Text || a.job != nil {
		t.Fatal("reader state changed")
	}
}

func TestAudioJobPrivacyAndCancellation(t *testing.T) {
	a := &App{}
	ctx, end, err := a.audio.begin(t.Context(), false)
	if err != nil {
		t.Fatal(err)
	}
	if _, _, err := a.audio.begin(t.Context(), true); err == nil {
		t.Fatal("overlap accepted")
	}
	a.audio.stop(true)
	if ctx.Err() != nil {
		t.Fatal("local narration should run in privacy mode")
	}
	a.audio.update(audiobook.Progress{Done: 1, Total: 2, Chapter: "본문"})
	if p := a.AudiobookProgress(); p.Done != 1 || p.Chapter != "본문" {
		t.Fatal(p)
	}
	a.CancelAudiobook()
	end()
	if ctx.Err() != context.Canceled || a.AudiobookProgress().Total != 0 {
		t.Fatal("cancel did not reset the job")
	}
	ctx, end, err = a.audio.begin(t.Context(), true)
	if err != nil {
		t.Fatal(err)
	}
	defer end()
	a.audio.stop(true)
	if !errors.Is(ctx.Err(), context.Canceled) {
		t.Fatal("setup not stopped")
	}
	if _, err := a.AudiobookChapter("other", 0); err == nil {
		t.Fatal("read without a selected folder")
	}
}

func TestAudioShutdownWaitsForCleanup(t *testing.T) {
	var job audioJob
	ctx, end, err := job.begin(t.Context(), false)
	if err != nil {
		t.Fatal(err)
	}
	clean := make(chan struct{})
	go func() {
		<-ctx.Done()
		close(clean)
		end()
	}()
	job.shutdown()
	select {
	case <-clean:
	default:
		t.Fatal("shutdown returned before worker cleanup")
	}
}
