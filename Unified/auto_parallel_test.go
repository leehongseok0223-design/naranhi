package main

import (
	"context"
	"errors"
	"reflect"
	"slices"
	"testing"
	"time"

	"naranhi/unified/internal/ocr"
	"naranhi/unified/internal/provider"
)

// Keep each provider call blocked until the test explicitly completes it.
// No real subscriptions, speed thresholds or model output are involved.
func blockedTranslations(t *testing.T, a *App) (chan int, map[int]chan error) {
	t.Helper()
	pages := make(map[string]int)
	replies := make(map[int]chan error)
	for n := 1; n <= 3; n++ {
		text, err := a.engine.Text(n)
		if err != nil {
			t.Fatal(err)
		}
		pages[text] = n
		replies[n] = make(chan error, 1)
	}
	starts := make(chan int, 6)
	a.translate = func(ctx context.Context, service, text string) (string, error) {
		n := pages[text]
		starts <- n
		select {
		case err := <-replies[n]:
			return "결과 " + text, err
		case <-ctx.Done():
			return "취소 뒤 도착한 결과", nil
		}
	}
	return starts, replies
}

func nextRequest(t *testing.T, calls chan int) int {
	t.Helper()
	select {
	case n := <-calls:
		return n
	case <-time.After(10 * time.Second):
		t.Fatal("missing page request")
	}
	return 0
}

func TestFastAutoOutOfOrderAndResume(t *testing.T) {
	path := testLibrary(t)
	a := startReader(t)
	id := openPaper(t, a, path).Paper.ID
	starts, replies := blockedTranslations(t, a)
	events := make(chan struct{}, 8)
	a.onProgress = func(context.Context) { events <- struct{}{} }
	var opts provider.Options
	if err := a.StartFastAuto(id, "chatgpt", opts); err != nil {
		t.Fatal(err)
	}
	first := []int{nextRequest(t, starts), nextRequest(t, starts)}
	slices.Sort(first)
	if !slices.Equal(first, []int{1, 2}) {
		t.Fatal("expected first two pages", first)
	}
	p := a.TranslationProgress()
	active := []int{p.Page, p.OtherPage}
	slices.Sort(active)
	if !slices.Equal(active, first) || !p.Running || p.Done != 0 {
		t.Fatal("incorrect in-flight state", p)
	}
	if err := a.StartAuto(id, "claude", opts); !errors.Is(err, errBusy) {
		t.Fatal("second job admitted", err)
	}
	// A later result is available while page 1 is still in flight.
	replies[2] <- nil
	select {
	case <-events:
	case <-time.After(10 * time.Second):
		t.Fatal("no save notification")
	}
	if n := nextRequest(t, starts); n != 3 {
		t.Fatal("expected third page", n)
	}
	view, err := a.Read(id, 2)
	if err != nil {
		t.Fatal(err)
	}
	checkCache(t, a, view, "chatgpt", "결과 "+view.Page.Text)
	if pages, err := a.SavedPageNumbers(id, "chatgpt", opts); err != nil || !slices.Equal(pages, []int{2}) {
		t.Fatal(pages, err)
	}
	a.StopTranslation()
	if p := batchResult(t, a); !p.Stopped || p.Done != 1 || p.Error != "" || p.OtherPage != 0 {
		t.Fatal("stop", p)
	}
	if err := a.StartFastAuto(id, "claude", opts); err != nil {
		t.Fatal(err)
	}
	restarted := []int{nextRequest(t, starts), nextRequest(t, starts)}
	slices.Sort(restarted)
	if !slices.Equal(restarted, []int{1, 3}) {
		t.Fatal("resent cached page", restarted)
	}
	replies[3] <- nil
	replies[1] <- nil
	if p := batchResult(t, a); p.Error != "" || p.Stopped || p.Done != 3 || p.Page != 3 || a.page != 2 {
		t.Fatal("resume", p)
	}
	bodies, err := a.ReadingPages(id, "claude", opts)
	if err != nil || len(bodies) != 3 {
		t.Fatal(bodies, err)
	}
	for n := 1; n <= 3; n++ {
		source, err := a.engine.Text(n)
		if err != nil || bodies[n] != "결과 "+source {
			t.Fatal("mixed responses", n, err)
		}
	}
}

func TestFastAutoFailureStopsSibling(t *testing.T) {
	path := testLibrary(t)
	a := startReader(t)
	id := openPaper(t, a, path).Paper.ID
	starts, replies := blockedTranslations(t, a)
	var opts provider.Options
	if err := a.StartFastAuto(id, "chatgpt", opts); err != nil {
		t.Fatal(err)
	}
	nextRequest(t, starts)
	nextRequest(t, starts)
	replies[2] <- errors.New("service unavailable")
	p := batchResult(t, a)
	if len(starts) != 0 || p.Error != "service unavailable" || p.Stopped || p.Done != 0 || !reflect.DeepEqual(p.Failed, []int{2}) {
		t.Fatal("wrong failure state", p)
	}
	if pages, err := a.SavedPages(id, "chatgpt", opts); err != nil || len(pages) != 0 {
		t.Fatal("late save", pages, err)
	}

	// A failed write must keep the result available without a paid retry.
	restore := rejectInsert(t, "translations")
	if err := a.StartFastAuto(id, "chatgpt", opts); err != nil {
		t.Fatal(err)
	}
	nextRequest(t, starts)
	nextRequest(t, starts)
	replies[1] <- nil
	p = batchResult(t, a)
	if p.Error == "" || len(starts) != 0 || a.unsaved == nil || a.unsaved.page != 1 {
		t.Fatal("lost pending save", p)
	}
	restore()
	if err := a.StartFastAuto(id, "chatgpt", opts); err != nil {
		t.Fatal(err)
	}
	got := []int{nextRequest(t, starts), nextRequest(t, starts)}
	slices.Sort(got)
	if !slices.Equal(got, []int{2, 3}) {
		t.Fatal("sent unsaved response again", got)
	}
	a.StopTranslation()
	batchResult(t, a)
}

func TestSinglePageAutoPreparesNextScanLocally(t *testing.T) {
	path := testLibrary(t)
	a := startReader(t)
	openPaper(t, a, path)
	data := scanFixture(t, a)
	id := digest(data)
	if _, err := a.open(data, id, "scan.pdf", "scan", false); err != nil {
		t.Fatal(err)
	}
	if err := a.db.Initialize(); err != nil {
		t.Fatal(err)
	}
	started, prepared := make(chan struct{}), make(chan struct{})
	scans, calls := 0, 0
	a.readOCR = func(ctx context.Context, _ []byte, _ string) (ocr.Result, error) {
		scans++
		if scans == 2 {
			select {
			case <-started:
				close(prepared)
			case <-ctx.Done():
				return ocr.Result{}, ctx.Err()
			}
		}
		return ocr.Result{Text: "A paper about student outcomes."}, nil
	}
	a.translate = func(ctx context.Context, _, text string) (string, error) {
		calls++
		if calls == 1 {
			close(started)
			select {
			case <-prepared:
			case <-ctx.Done():
				return "", ctx.Err()
			}
		}
		return "연구", nil
	}
	if err := a.StartAuto(id, "chatgpt", provider.Options{}); err != nil {
		t.Fatal(err)
	}
	if p := batchResult(t, a); p.Error != "" || p.Done != 2 || calls != 2 || scans != 2 {
		t.Fatal(p, calls, scans)
	}
}

func TestLookaheadFailurePreservesEarlierPage(t *testing.T) {
	path := testLibrary(t)
	a := startReader(t)
	id := openPaper(t, a, path).Paper.ID
	spec, err := newSpec("chatgpt", provider.Options{})
	if err != nil {
		t.Fatal(err)
	}
	a.translate = func(context.Context, string, string) (string, error) {
		return "앞쪽 번역", nil
	}
	// Simulate a damaged final page by walking past the three-page fixture.
	// The invalid lookup races only with work already handed to the worker.
	ctx, cancel := context.WithCancel(a.ctx)
	defer cancel()
	a.job = &translationJob{id: id, cancel: cancel, auto: true}
	a.progress = TranslationProgress{ID: id, Service: spec.service, Running: true, Page: 3, Total: 2}
	a.runBatch(ctx, id, spec, 3, 2, 1, false)
	if p := a.TranslationProgress(); p.Done != 1 || p.Error == "" || !slices.Equal(p.Failed, []int{4}) || p.Stopped {
		t.Fatal("lookahead lost completed work", p)
	}
	if pages, err := a.SavedPages(id, spec.service, spec.options); err != nil || pages[3] != "앞쪽 번역" {
		t.Fatal(pages, err)
	}
}

func TestFastAutoStopsOnPrivacyOrDocumentChange(t *testing.T) {
	path := testLibrary(t)
	local.Lock()
	prev, prevPath := local.localSettings, local.path
	local.Unlock()
	t.Cleanup(func() {
		local.Lock()
		local.localSettings, local.path = prev, prevPath
		local.Unlock()
	})
	loadLocalSettings() // testLibrary points the platform config directory at t.TempDir().
	a := startReader(t)
	id := openPaper(t, a, path).Paper.ID
	starts, _ := blockedTranslations(t, a)
	var opts provider.Options
	for _, reason := range []string{"privacy", "document"} {
		if err := a.StartFastAuto(id, "chatgpt", opts); err != nil {
			t.Fatal(err)
		}
		nextRequest(t, starts)
		nextRequest(t, starts)
		if reason == "privacy" {
			if err := a.SetPrivacy(true); err != nil {
				t.Fatal(err)
			}
		} else if _, err := a.Sample(); err != nil {
			t.Fatal(err)
		}
		if p := batchResult(t, a); !p.Stopped || p.Done != 0 || p.Error != "" || len(starts) > 0 {
			t.Fatal(reason, p)
		}
		if pages, err := a.SavedPages(id, "chatgpt", opts); err != nil || len(pages) > 0 {
			t.Fatal("stored cancelled pages", err)
		}
		if reason == "privacy" {
			if err := a.StartFastAuto(id, "chatgpt", opts); !errors.Is(err, errProtected) {
				t.Fatal("privacy allowed fast batch", err)
			}
			if err := a.SetPrivacy(false); err != nil {
				t.Fatal(err)
			}
		}
	}
}
