package main

import (
	"context"
	"errors"
	"reflect"
	"testing"
	"time"

	"naranhi/unified/internal/provider"
)

func batchResult(t *testing.T, a *App) TranslationProgress {
	t.Helper()
	return waitForBatch(t, a, 20*time.Second)
}

func waitForBatch(t *testing.T, a *App, limit time.Duration) TranslationProgress {
	t.Helper()
	for end := time.Now().Add(limit); time.Now().Before(end); {
		p := a.TranslationProgress()
		if !p.Running {
			return p
		}
		time.Sleep(5 * time.Millisecond)
	}
	p := a.TranslationProgress()
	a.StopTranslation()
	t.Fatalf("batch still running after %v at page %d of %d, %d saved, %d skipped", limit, p.Page, p.Total, p.Done, p.Skipped)
	return TranslationProgress{}
}

func TestAutoQueueCacheAndOptions(t *testing.T) {
	path := testLibrary(t)
	a := startReader(t)
	id := openPaper(t, a, path).Paper.ID
	if _, err := a.Read(id, 2); err != nil {
		t.Fatal(err)
	}
	var expected []string
	for _, number := range []int{1, 2, 3} {
		source, err := a.engine.Text(number)
		if err != nil {
			t.Fatal(err)
		}
		expected = append(expected, source)
	}
	var calls []string
	a.translate = func(ctx context.Context, service, text string) (string, error) {
		calls = append(calls, text)
		return "번역 " + text, nil
	}
	var defaults provider.Options
	for range 2 {
		if err := a.StartAuto(id, "chatgpt", defaults); err != nil {
			t.Fatal(err)
		}
		p := batchResult(t, a)
		if p.Error != "" || p.Done != 3 || p.Stopped || p.Skipped != 0 || p.Page != 3 {
			t.Fatalf("batch progress %#v", p)
		}
	}
	if !reflect.DeepEqual(calls, expected) {
		t.Fatal("wrong sequence or unnecessary network call")
	}
	if a.page != 2 || a.text != expected[1] {
		t.Fatal("automatic translation moved the reader")
	}
	saved, err := a.SavedPages(id, "chatgpt", defaults)
	if err != nil || len(saved) != 3 || saved[2] != "번역 "+expected[1] {
		t.Fatal("saved-page snapshot mismatch")
	}
	if elsewhere, err := a.SavedPages(id, "claude", defaults); err != nil || len(elsewhere) > 0 {
		t.Fatal("another provider saw cached pages")
	}

	custom := provider.Options{Source: "en", Target: "fr", Glossary: "learning = apprentissage\nAI = IA"}
	var customCalls int
	a.translateWith = func(ctx context.Context, service, text string, o provider.Options) (string, error) {
		customCalls++
		if o.Target != "fr" || o.Glossary != "AI=IA\nlearning=apprentissage" {
			t.Errorf("unexpected normalized options %#v", o)
		}
		return "traduction", nil
	}
	if err := a.RetryPage(id, 3, "chatgpt", custom); err != nil {
		t.Fatal(err)
	}
	if p := batchResult(t, a); p.Done != 1 || p.Page != 3 || customCalls != 1 || a.page != 2 {
		t.Fatalf("retry %#v", p)
	}
	custom.Glossary = "AI=IA\nlearning=apprentissage"
	if pages, err := a.SavedPages(id, "chatgpt", custom); err != nil || len(pages) != 1 || pages[3] != "traduction" {
		t.Fatal("option-scoped lookup failed")
	}
	custom.Glossary = "AI=AI"
	if pages, err := a.SavedPages(id, "chatgpt", custom); err != nil || len(pages) != 0 {
		t.Fatal("different glossary reused translation")
	}
	if _, err := a.TranslateWith(id, 2, "chatgpt", provider.Options{Target: "other"}); err == nil {
		t.Fatal("unsupported language accepted")
	}
	if err := a.RetryPage(id, 4, "chatgpt", custom); err == nil {
		t.Fatal("invalid page accepted")
	}
}

func TestAutoOrderSurvivesTurningPages(t *testing.T) {
	path := testLibrary(t)
	a := startReader(t)
	id := openPaper(t, a, path).Paper.ID
	var want, got []string
	for number := 1; number <= 3; number++ {
		v, err := a.Read(id, number)
		if err != nil {
			t.Fatal(err)
		}
		want = append(want, v.Page.Text)
	}
	// Start at the last page and turn pages while each request is in flight.
	a.translate = func(_ context.Context, _, text string) (string, error) {
		got = append(got, text)
		return "번역", nil
	}
	if _, err := a.Translate(id, 3, "chatgpt"); err != nil { // Pre-cache page 3.
		t.Fatal(err)
	}
	got = nil
	a.translate = func(_ context.Context, _, text string) (string, error) {
		got = append(got, text)
		_, err := a.Read(id, 3-len(got))
		return "번역", err
	}
	if err := a.StartAuto(id, "chatgpt", provider.Options{}); err != nil {
		t.Fatal(err)
	}
	if p := batchResult(t, a); p.Done != 3 || !reflect.DeepEqual(got, want[:2]) || a.page != 1 {
		t.Fatalf("reading position interfered with sequential translation %#v", p)
	}
}

func TestBatchStopsAndResumes(t *testing.T) {
	path := testLibrary(t)
	a := startReader(t)
	id := openPaper(t, a, path).Paper.ID
	calls := 0
	a.translate = func(context.Context, string, string) (string, error) {
		calls++
		if calls == 2 {
			return "", errors.New("service failed")
		}
		return "ok", nil
	}
	var o provider.Options
	if err := a.StartAuto(id, "chatgpt", o); err != nil {
		t.Fatal(err)
	}
	if p := batchResult(t, a); calls != 2 || p.Done != 1 || !reflect.DeepEqual(p.Failed, []int{2}) || p.Error == "" {
		t.Fatalf("wrong stop state %#v", p)
	}
	if err := a.StartAuto(id, "chatgpt", o); err != nil {
		t.Fatal(err)
	}
	if p := batchResult(t, a); calls != 4 || p.Done != 3 || p.Error != "" {
		t.Fatalf("unexpected resend %#v", p)
	}
	started := make(chan struct{})
	a.translateWith = func(ctx context.Context, _, _ string, _ provider.Options) (string, error) {
		close(started)
		<-ctx.Done()
		return "late success", nil
	}
	// A new translation direction has no compatible cache and can be cancelled.
	cancelOptions := provider.Options{Target: "ja"}
	if err := a.StartAuto(id, "claude", cancelOptions); err != nil {
		t.Fatal(err)
	}
	select {
	case <-started:
	case <-time.After(5 * time.Second):
		t.Fatal("unstarted")
	}
	if err := a.StartAuto(id, "claude", o); !errors.Is(err, errBusy) {
		t.Fatal("concurrent batch accepted")
	}
	if _, err := a.Read(id, 2); err != nil {
		t.Fatal(err)
	}
	a.StopTranslation()
	if p := batchResult(t, a); !p.Stopped || p.Done != 0 || p.Error != "" {
		t.Fatalf("unexpected cancellation state %#v", p)
	}
	if pages, err := a.SavedPages(id, "claude", cancelOptions); err != nil || len(pages) != 0 {
		t.Fatal("saved cancelled result")
	}

	local.Lock()
	before := local.Private
	local.Private = true
	local.Unlock()
	t.Cleanup(func() { local.Lock(); local.Private = before; local.Unlock() })
	if err := a.StartAuto(id, "claude", o); !errors.Is(err, errProtected) {
		t.Error("private mode allowed automatic translation")
	}
	if _, err := a.Translate(id, 2, "claude"); !errors.Is(err, errProtected) {
		t.Error("private mode allowed manual translation")
	}
	if got, err := a.Translate(id, 2, "chatgpt"); err != nil || got != "ok" {
		t.Error("private mode hid cached text")
	}
	if err := a.ConfigureProvider("claude", "login"); !errors.Is(err, errProtected) {
		t.Error("private mode allowed setup")
	}
}

func TestSkipReferences(t *testing.T) {
	if head, tail := splitReferences("Figure 2. Study groups\nReferences\nA cited work"); head != "Figure 2. Study groups" || tail == "" {
		t.Fatal("a short caption before references must still be translated")
	}
	if head, _ := splitReferences("Study findings\nReferences\nA cited work"); head != "Study findings" {
		t.Fatal("a short unpunctuated paragraph before references was dropped")
	}
	mixed := "The result was not statistically significant.\n\n6. References\n[1] Author (2022)."
	body, tail := splitReferences(mixed)
	if body != "The result was not statistically significant." || body+tail != mixed {
		t.Fatal("mixed page lost text")
	}
	for _, text := range []string{"References\n[1] author", "참고문헌\n[1] 원문", "References\r\n[2] author", "BIBLIOGRAPHY\nA."} {
		if !referencesOnly(text) {
			t.Errorf("reference page not skipped: %q", text)
		}
	}
	for _, text := range []string{"References\tOriginal items\tGMS", "References to theory are necessary.", "Results\nNumbers and statistics."} {
		if head, tail := splitReferences(text); head != text || tail != "" {
			t.Fatalf("false references: %q", text)
		}
	}
}

// The reader can be ahead of the queue. A previously translated page must
// remain available even when its original subscription is disconnected.
func TestAutoReuseAcrossSubscriptions(t *testing.T) {
	path := testLibrary(t)
	a := startReader(t)
	id := openPaper(t, a, path).Paper.ID
	var defaults provider.Options
	var source [4]string
	for n := 1; n <= 3; n++ {
		v, err := a.Read(id, n)
		if err != nil {
			t.Fatal(err)
		}
		source[n] = v.Page.Text
	}
	if err := a.db.SaveTranslation(id, 3, "claude", sourceHash(source[3]), "저장한 번역"); err != nil {
		t.Fatal(err)
	}
	if err := a.db.SaveTranslation(id, 2, "claude", sourceHash("이전 원문"), "오래된 번역"); err != nil {
		t.Fatal(err)
	}
	for _, other := range []provider.Options{{Target: "ja"}, {Source: "en"}, {Glossary: "AI=인공지능"}} {
		if r, err := a.ReadingTranslation(id, 3, "chatgpt", other); err != nil || r.Body != "" {
			t.Fatal("incompatible translation reused", r, err)
		}
	}
	if pages, err := a.ReadingPages(id, "chatgpt", defaults); err != nil || len(pages) != 1 || pages[3] != "저장한 번역" {
		t.Fatal("stale extraction used in export", err)
	}
	var calls []string
	a.translate = func(_ context.Context, service, text string) (string, error) {
		calls = append(calls, text)
		if service != "chatgpt" {
			return "", errors.New("incorrect provider")
		}
		v, err := a.ReadingTranslation(id, 3, service, defaults)
		if err != nil || v.Body != "저장한 번역" || v.Service != "claude" {
			return "", errors.New("cached page hidden while translating earlier pages")
		}
		return "신규 번역", nil
	}
	if err := a.StartAuto(id, "chatgpt", defaults); err != nil {
		t.Fatal(err)
	}
	if p := batchResult(t, a); p.Error != "" || p.Done != 3 || !reflect.DeepEqual(calls, source[1:3]) {
		t.Fatalf("unexpected requests %#v", p)
	}
	if saved, err := a.SavedPageNumbers(id, "chatgpt", defaults); err != nil || !reflect.DeepEqual(saved, []int{1, 2}) {
		t.Fatal("copied another service's text")
	}
	if numbers, err := a.ReadingPageNumbers(id, "chatgpt", defaults); err != nil || !reflect.DeepEqual(numbers, []int{1, 2, 3}) {
		t.Fatal("double-counted pages", numbers, err)
	}
	if err := a.RetryPage(id, 3, "chatgpt", defaults); err != nil {
		t.Fatal(err)
	}
	if p := batchResult(t, a); p.Error != "" || len(calls) != 3 {
		t.Fatal("explicit retry did not run", p)
	}
	for service, expected := range map[string]string{"chatgpt": "신규 번역", "claude": "저장한 번역"} {
		if pages, err := a.ReadingPages(id, service, defaults); err != nil || pages[3] != expected || len(pages) != 3 {
			t.Fatal("wrong export", pages, err)
		}
	}
	a.translate = func(context.Context, string, string) (string, error) { return "", errors.New("실패") }
	if err := a.RetryPage(id, 3, "chatgpt", defaults); err != nil {
		t.Fatal(err)
	}
	if p := batchResult(t, a); p.Error == "" {
		t.Fatal("explicit retry was skipped")
	}
	if v, err := a.ReadingTranslation(id, 3, "chatgpt", defaults); err != nil || v.Body != "신규 번역" {
		t.Fatal("retry failure erased saved result")
	}
}
