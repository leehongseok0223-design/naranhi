package main

import (
	"context"
	"encoding/json"
	"errors"
	"net/url"
	"os"
	"strings"
	"testing"
	"unicode/utf8"

	"naranhi/unified/internal/library"
)

func TestRelatedWorks(t *testing.T) {
	meta := library.Metadata{Title: "private title", DOI: "https://doi.org/10.1111/Seed"}
	fetch := func(raw string, limit int64) ([]byte, error) {
		u, err := url.Parse(raw)
		if err != nil || u.Scheme != "https" || limit > 8<<20 || strings.Contains(raw, "private") {
			t.Errorf("unexpected request %s", raw)
			return nil, errors.New("unexpected")
		}
		q := u.Query()
		switch {
		case u.Host == "api.crossref.org" && q.Get("query.bibliographic") == "학습 분석":
			return []byte(`{"status":"ok","message":{"items":[
			{"title":["private title"],"DOI":"10.1111/SEED"},
			{"title":["다른 제목"],"DOI":"10.1111/seed"},
			{"title":["선행연구"],"DOI":"10.1111/a","abstract":"<jats:p>인용 초록</jats:p>"},
			{"title":["학습 분석 모형"],"DOI":"10.1111/b","issued":{"date-parts":[[2024]]},"abstract":"<jats:p>학습 &amp; 분석</jats:p>"},
			{"title":["학습 분석 동향"],"DOI":"10.1111/c","issued":{"date-parts":[[2025]]},"abstract":"새로운 분석"},
			{"title":["학습 분석 연구"],"DOI":"10.1111/d"},
			{"title":["다른 연구"],"DOI":"10.1111/e"},
			{"title":["학습 분석 연구"],"URL":"http://127.0.0.1/paper"}
			]}}`), nil
		case u.Host != "api.openalex.org":
		case u.Path == "/works/https://doi.org/10.1111/Seed":
			return []byte(`{"id":"https://openalex.org/W1","doi":"https://doi.org/10.1111/seed","referenced_works":["https://openalex.org/W2"],"cited_by_count":2}`), nil
		case q.Get("filter") == "cited_by:W1":
			return []byte(`{"results":[
			{"id":"https://openalex.org/W2","title":"선행연구","doi":"https://doi.org/10.1111/A","best_oa_location":{"is_oa":true,"pdf_url":"https://example.org/a.pdf"}},
			{"id":"https://openalex.org/W5","title":"인용하지 않은 연구"}
			]}`), nil
		case q.Get("filter") == "cites:W1" && q.Get("sort") == "publication_date:desc":
			return []byte(`{"results":[
			{"id":"https://openalex.org/W3","title":"후속연구","referenced_works":["https://openalex.org/W1"],"abstract_inverted_index":{"학습":[0,2],"방법":[1],"결과":[3]}},
			{"id":"https://openalex.org/W4","title":"잘못된 인용","referenced_works":["https://openalex.org/W2"]}
			]}`), nil
		}
		t.Errorf("unexpected request %s", raw)
		return nil, errors.New("unexpected")
	}
	result, err := relatedWorks(meta, "  학습   분석 ", fetch)
	rows := result.Works
	if err != nil || result.Warning != "" || len(rows) != 5 {
		t.Fatalf("unexpected results %+v %v", result, err)
	}
	if w := rows[0]; w.Relation != "reference" || w.Abstract != "인용 초록" || w.PDF != "https://example.org/a.pdf" || w.Metadata.Title != "선행연구" {
		t.Fatalf("citation lost after duplicate topic hit %+v", w)
	}
	if w := rows[1]; w.Relation != "citing" || w.Abstract != "학습 방법 학습 결과" || w.URL != "https://openalex.org/W3" {
		t.Fatalf("citing paper %+v", w)
	}
	if rows[2].Relation != "similar" || rows[2].Metadata.Year != "2025" || rows[3].Abstract != "학습 & 분석" || rows[4].Metadata.DOI != "10.1111/d" {
		t.Fatalf("topic sorting %+v", rows[2:])
	}
	raw, _ := json.Marshal(result)
	if !strings.Contains(string(raw), `"meta":{"title":"선행연구"`) || strings.Contains(string(raw), `"Work"`) {
		t.Fatal("nested work in Wails result", string(raw))
	}
}

func TestRelatedFallback(t *testing.T) {
	offline := errors.New("offline")
	topic := []byte(`{"results":[{"id":"https://openalex.org/W2","title":"learn","abstract_inverted_index":{"text":[0]}}]}`)
	fetch := func(raw string, _ int64) ([]byte, error) {
		u, _ := url.Parse(raw)
		if u.Query().Get("search") == "learn" {
			return topic, nil
		}
		if strings.Contains(u.Path, "/doi.org/") {
			return []byte(`{"id":"https://openalex.org/W1","doi":"10.1111/wrong","referenced_works":["https://openalex.org/W2"]}`), nil
		}
		if u.Query().Get("filter") != "" {
			t.Errorf("trusted mismatched DOI %s", raw)
		}
		return nil, offline
	}
	for _, seed := range []string{"", "10.1111/right", "bad/../id"} {
		got, err := relatedWorks(library.Metadata{DOI: seed}, "learn", fetch)
		if err != nil || got.Warning == "" || len(got.Works) != 1 || got.Works[0].Relation != "similar" {
			t.Fatalf("fallback %s %+v %v", seed, got, err)
		}
	}
	if _, err := relatedWorks(library.Metadata{}, "learn", func(string, int64) ([]byte, error) { return nil, offline }); !errors.Is(err, offline) {
		t.Fatal("API outage presented as zero hits", err)
	}
}

func TestRelatedPartialOutage(t *testing.T) {
	fetch := func(raw string, _ int64) ([]byte, error) {
		u, _ := url.Parse(raw)
		q := u.Query()
		switch {
		case q.Get("query.bibliographic") == "학습분석":
			return []byte(`{"status":"ok","message":{"items":[]}}`), nil
		case q.Get("query.bibliographic") == "학습 분석":
			return []byte(`{"status":"ok","message":{"items":[{"title":["분석 사례"],"DOI":"10.1111/case"}]}}`), nil
		case strings.Contains(u.Path, "/doi.org/"):
			return []byte(`{"id":"https://openalex.org/W1","doi":"10.1111/seed","referenced_works":["https://openalex.org/W2"],"cited_by_count":1}`), nil
		case q.Get("filter") == "cites:W1":
			return []byte(`{"results":[{"id":"https://openalex.org/W3","title":"후속 연구","referenced_works":["https://openalex.org/W1"]}]}`), nil
		default:
			return nil, errors.New("service unavailable")
		}
	}
	result, err := relatedWorks(library.Metadata{DOI: "10.1111/seed"}, "학습분석", fetch)
	if err != nil || result.Warning == "" || len(result.Works) != 2 || result.Works[0].Relation != "citing" || result.Works[1].Relation != "similar" {
		t.Fatalf("lost usable results %+v %v", result, err)
	}
}

func TestRelatedGuards(t *testing.T) {
	for _, q := range []string{"", " * ", strings.Repeat("가", 121), "abc\x00def", "abc\u202edef"} {
		_, err := relatedWorks(library.Metadata{}, q, func(string, int64) ([]byte, error) { t.Fatal("unexpected request"); return nil, nil })
		if err == nil {
			t.Fatal(q)
		}
	}
	for _, index := range []map[string][]int{
		{"bad": {-1}}, {"huge": {1 << 30}}, {"dup": {0, 0}}, {"gap": {0, 2}},
		{strings.Repeat("x", 32<<10): {0, 1}},
	} {
		if text := (relatedRecord{Index: index}).related("similar").Abstract; text != "" {
			t.Fatal("malformed abstract", text)
		}
	}
	if text := relatedAbstract(strings.Repeat("한", 4000)); utf8.RuneCountInString(text) != 3000 || !strings.HasSuffix(text, "…") {
		t.Fatal("unbounded abstract")
	}
	if _, err := relatedWorks(library.Metadata{}, "topic", func(string, int64) ([]byte, error) { return nil, blocked }); !errors.Is(err, blocked) {
		t.Fatal(err)
	}
	local.Lock()
	old := local.Private
	local.Private = true
	local.Unlock()
	t.Cleanup(func() { local.Lock(); local.Private = old; local.Unlock() })
	if _, err := (&App{}).RelatedWorks("demo", "topic"); !errors.Is(err, blocked) {
		t.Fatal("privacy mode", err)
	}
}

func TestRelatedCancelStopsFollowupRequests(t *testing.T) {
	a := &App{ctx: t.Context()}
	ctx, finish := a.beginInsight()
	defer finish()
	a.CancelInsights()
	_, err := a.fetchWithContext(ctx, "https://api.openalex.org/works", 1024)
	if !errors.Is(err, context.Canceled) {
		t.Fatal("unexpected network attempt after cancellation", err)
	}
}

func TestRelatedLive(t *testing.T) {
	if os.Getenv("NARANHI_TEST_LIVE_DISCOVER") != "1" {
		t.Skip("manual public API smoke test")
	}
	a := &App{ctx: t.Context()}
	result, err := relatedWorks(library.Metadata{DOI: "10.3389/fpsyg.2022.813514"}, "self-regulated learning", a.fetch)
	if err != nil || len(result.Works) == 0 {
		t.Fatal(err, result.Warning)
	}
	for _, w := range result.Works {
		t.Log(w.Relation, w.Metadata.Year, w.Metadata.Title, utf8.RuneCountInString(w.Abstract))
	}
	if result.Warning != "" {
		t.Log(result.Warning)
	}
}
