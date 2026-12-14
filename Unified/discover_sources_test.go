package main

import (
	"context"
	"errors"
	"net/url"
	"os"
	"strings"
	"testing"
	"testing/synctest"
	"time"
)

func TestLiveKoreanSearch(t *testing.T) {
	if os.Getenv("NARANHI_TEST_LIVE_DISCOVER") != "1" {
		t.Skip("manual public API smoke test")
	}
	a := &App{ctx: t.Context()}
	for _, c := range []Criteria{
		{Query: "교육공학회"}, {Query: "한국교육공학회"}, {Query: "교육공학"},
		{Query: "자기조절학습"}, {Query: "기후변화"}, {Query: "한국기후변화학회"},
		{Author: "김민주"}, {Title: "자기조절학습"}, {Journal: "교육공학연구", From: "2021", To: "2025"},
		{Query: "learning analytics"}, {Query: "인공지능 연구"}, {Query: "교육 연구"},
		{Query: "인공지능연구", Keyword: true}, {Query: "재생에너지"}, {Query: "quantum computing"},
	} {
		rows, err := a.SearchWorks(c)
		if err != nil || len(rows) == 0 {
			t.Errorf("query %+v %d rows: %v", c, len(rows), err)
		} else {
			journals := map[string]bool{}
			for _, w := range rows {
				if w.Metadata.Journal != "" {
					journals[w.Metadata.Journal] = true
				}
			}
			t.Logf("%s %d rows, %d journals", c.Query+c.Title+c.Journal+c.Author, len(rows), len(journals))
		}
	}
}

func TestSearchPacing(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		var app App
		request := func(p *searchPacer) {
			if err := p.begin(t.Context()); err != nil {
				t.Fatal(err)
			}
			p.end()
		}
		start := time.Now()
		request(&app.crossref)
		request(&app.openAlex)
		ctx, cancel := context.WithCancel(t.Context())
		cancel()
		if err := app.crossref.begin(ctx); !errors.Is(err, context.Canceled) {
			t.Fatal("cancelled request was allowed", err)
		}
		if time.Since(start) != 0 {
			t.Fatal("unrelated or cancelled request stalled")
		}
		request(&app.crossref)
		if time.Since(start) < time.Second {
			t.Fatal("second request to the same service was not paced")
		}
	})
}

func TestJournalResolution(t *testing.T) {
	for _, term := range []string{"교육공학회", "한국교육공학회", "한국 교육 공학회", "교육공학연구", "ISSN 1225-424x", "1225424X"} {
		c, ids := resolveJournal(Criteria{Query: term})
		if c.Query != "" || len(ids) == 0 || ids[0] != "1225-424X" {
			t.Errorf("%s: %v %#v", term, c, ids)
		}
	}
	for _, term := range []string{"교육공학", "자기조절학습", "기후변화", "인공지능 연구", "교육 연구", "인공지능연구 동향", "machine learning", "who", "12254245"} {
		c, ids := resolveJournal(Criteria{Query: term})
		if len(ids) != 0 || c.Query != term {
			t.Errorf("keyword %q turned into journal %v", term, ids)
		}
	}
	_, journal := resolveJournal(Criteria{Journal: "인공지능 연구"})
	if len(journal) != 1 || journal[0] != "2508-7894" {
		t.Fatalf("explicit journal lost its ISSN: %v", journal)
	}
	for _, term := range []string{"인공지능연구", "교육공학회", "한국기후변화학회 온실가스"} {
		if c, ids := resolveJournal(Criteria{Query: term, Keyword: true}); len(ids) != 0 || c.Query != term {
			t.Errorf("explicit keyword %q restricted to %v", term, ids)
		}
	}
	c, ids := resolveJournal(Criteria{Query: "한국기후변화학회 온실가스"})
	if c.Query != "온실가스" || len(ids) != 1 || ids[0] != "2093-5919" {
		t.Errorf("mixed lookup %v %v", c, ids)
	}
}

func TestWorkOpenAlexFallback(t *testing.T) {
	fetch := func(raw string, limit int64) ([]byte, error) {
		u, err := url.Parse(raw)
		if err != nil {
			t.Fatal(err)
		}
		switch u.Host {
		case "api.crossref.org":
			if !strings.Contains(u.Query().Get("filter"), "issn:1225-424X") {
				t.Fatal(raw)
			}
			return nil, errors.New("quota")
		case "api.openalex.org":
			query := u.Query()
			if query.Get("search") != "학습 김민주" || query.Get("filter") != "primary_location.source.issn:1225-424X,from_publication_date:2018-01-01,to_publication_date:2025-12-31,has_pdf_url:true" {
				t.Fatal(raw)
			}
			return []byte(`{"results":[
    {"title":"학습 전략","doi":"https://doi.org/10.1111/abc","publication_year":2022,"primary_location":{"source":{"display_name":"Journal of Educational Technology"}},"authorships":[{"author":{"display_name":"김민주"}}],"best_oa_location":{"is_oa":true,"pdf_url":"https://example.org/read.pdf"},"biblio":{"volume":"3","first_page":"16","last_page":"23"}},
    {"title":"학습 전략","doi":"https://doi.org/10.1111/DEF","publication_year":2012,"authorships":[{"author":{"display_name":"김민주"}}],"best_oa_location":{"is_oa":true,"pdf_url":"https://example.org/read.pdf"}},
    {"title":"학습 전략","doi":"https://doi.org/10.1111/GHI","publication_year":2023,"authorships":[{"author":{"display_name":"김민주"}}],"best_oa_location":{"is_oa":true,"pdf_url":"https://127.0.0.1/read.pdf"}}
   ]}`), nil
		default:
			t.Fatal(raw)
			return nil, nil
		}
	}
	rows, err := searchWorks(Criteria{Title: "학습", Journal: "교육공학연구", Author: "김민주", From: "2018", To: "2025", Open: true}, fetch, nil)
	if err != nil || len(rows) != 1 || rows[0].Source != "OpenAlex" || rows[0].Metadata.Pages != "16-23" || rows[0].Metadata.DOI != "10.1111/abc" {
		t.Fatalf("%v %v", rows, err)
	}
}

func TestKoreanSpacingRetry(t *testing.T) {
	for _, pair := range [][2]string{{"인공지능연구", "인공지능 연구"}, {"학습분석", "학습 분석"}, {"재생에너지", "재생 에너지"}} {
		for _, titleOnly := range []bool{false, true} {
			c := Criteria{Query: pair[0], Keyword: true, From: "2021", Author: "Kim"}
			if titleOnly {
				c.Title, c.Query = c.Query, ""
			}
			calls := 0
			rows, err := searchWorks(c, func(raw string, _ int64) ([]byte, error) {
				u, _ := url.Parse(raw)
				if u.Host == "api.openalex.org" {
					return nil, errors.New("quota")
				}
				q := u.Query()
				if calls >= 2 || q.Get("query.bibliographic") != pair[calls] || q.Get("filter") != "from-pub-date:2021-01-01" || q.Get("query.author") != "Kim" {
					t.Fatalf("wrong retry %s", raw)
				}
				calls++
				if calls == 1 {
					return []byte(`{"status":"ok","message":{"items":[]}}`), nil
				}
				return []byte(`{"status":"ok","message":{"items":[{"title":["` + pair[1] + `"],"author":[{"family":"Kim"}],"issued":{"date-parts":[[2025]]}}]}}`), nil
			}, nil)
			if err != nil || len(rows) != 1 || calls != 2 {
				t.Fatalf("retry %v title=%v, calls=%d, rows=%v err=%v", pair, titleOnly, calls, rows, err)
			}
		}
	}
}

func TestWorkProviderMergeAndFailure(t *testing.T) {
	calls := 0
	fetch := func(raw string, limit int64) ([]byte, error) {
		calls++
		switch {
		case strings.HasPrefix(raw, "https://api.crossref.org/works?"):
			return []byte(`{"status":"ok","message":{"items":[{"title":["Example"],"DOI":"10.1111/A"}]}}`), nil
		case strings.HasPrefix(raw, "https://api.openalex.org/works?"):
			return []byte(`{"results":[{"title":"Example","doi":"https://doi.org/10.1111/a","best_oa_location":{"pdf_url":"https://example.org/read.pdf","is_oa":true}},{"title":"Second","doi":"https://doi.org/10.1111/B"}]}`), nil
		}
		t.Fatal(raw)
		return nil, nil
	}
	rows, err := searchWorks(Criteria{Query: "a sample"}, fetch, nil)
	if err != nil || calls != 2 || len(rows) != 2 || rows[0].PDF == "" || !strings.Contains(rows[0].Source, "OpenAlex") || rows[1].Metadata.Title != "Second" {
		t.Fatal(rows, err)
	}
	calls = 0
	_, err = searchWorks(Criteria{Query: "private"}, func(string, int64) ([]byte, error) { calls++; return nil, blocked }, nil)
	if !errors.Is(err, blocked) || calls != 1 {
		t.Fatal("provider fallback after privacy mode", calls, err)
	}
	_, err = searchWorks(Criteria{Query: "missing"}, func(raw string, limit int64) ([]byte, error) {
		if strings.HasPrefix(raw, "https://api.crossref.org/") {
			return []byte(`{"status":"ok","message":{"items":[]}}`), nil
		}
		return nil, errors.New("quota")
	}, nil)
	if err == nil || !strings.Contains(err.Error(), "quota") {
		t.Fatal("provider outage hidden", err)
	}
}

func TestWorkExactOpenAlexDOI(t *testing.T) {
	for _, id := range []string{"10.1111/match", "10.1111/mismatch"} {
		rows, err := searchWorks(Criteria{Query: "https://doi.org/10.1111/match"}, func(raw string, limit int64) ([]byte, error) {
			if strings.HasPrefix(raw, "https://api.crossref.org/") {
				return nil, errors.New("not found")
			}
			if !strings.HasPrefix(raw, "https://api.openalex.org/works/https://doi.org/10.1111%2Fmatch?") {
				t.Fatal(raw)
			}
			return []byte(`{"title":"Example","doi":"https://doi.org/` + id + `"}`), nil
		}, nil)
		if id == "10.1111/match" {
			if err != nil || len(rows) != 1 || rows[0].Source != "OpenAlex" || rows[0].Metadata.DOI != id {
				t.Fatal(rows, err)
			}
		} else if err == nil || len(rows) != 0 {
			t.Fatal("accepted wrong alternate DOI")
		}
	}
}
