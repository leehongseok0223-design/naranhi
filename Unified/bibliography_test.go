package main

import (
	"context"
	"errors"
	"fmt"
	"net/url"
	"strings"
	"testing"
)

func TestBibliography(t *testing.T) {
	pages := []string{"private 10.1000/body\nReferences\nA https://doi.org/10.1000/First.\n10.1000/seed", "10.1000/first\n10.1000/b\nAppendix A\n10.1000/other"}
	fetch := func(raw string, _ int64) ([]byte, error) {
		u, _ := url.Parse(raw)
		switch {
		case u.Path == "/works/10.1000/seed":
			return []byte(`{"status":"ok","message":{"DOI":"10.1000/SEED","reference":[{"DOI":"10.1000/c","unstructured":"Third work"},{"DOI":"10.1000/b"}]}}`), nil
		case u.Host == "api.openalex.org" && (u.Query().Get("filter") == "doi:10.1000/b" || u.Query().Get("filter") == "doi:10.1000/c"):
			return []byte(`{"results":[]}`), nil
		case u.Host == "api.openalex.org" && u.Query().Get("filter") == "doi:10.1000/first|10.1000/b|10.1000/c":
			return []byte(`{"results":[{"title":"First","doi":"https://doi.org/10.1000/First","abstract_inverted_index":{"test":[1],"First":[0]}},{"title":"Wrong","doi":"10.1000/not-cited"}]}`), nil
		case u.Host == "api.crossref.org" && u.Query().Get("filter") == "doi:10.1000/b,doi:10.1000/c":
			return []byte(`{"status":"ok","message":{"items":[{"DOI":"10.1000/b","title":["Second"],"abstract":"<p>Raw abstract</p>"},{"DOI":"10.1000/wrong","title":["Wrong"],"abstract":"Wrong abstract"}]}}`), nil
		case u.Path == "/works/10.1000/b":
			return []byte(`{"status":"ok","message":{"DOI":"10.1000/b","title":["Second"],"abstract":"<p>Raw abstract</p>"}}`), nil
		case u.Path == "/works/10.1000/c":
			return []byte(`{"status":"ok","message":{"DOI":"10.1000/wrong","abstract":"Wrong abstract"}}`), nil
		}
		t.Errorf("unexpected request %s", raw)
		return nil, errors.New("unexpected")
	}
	r, err := bibliography(pages, "10.1000/seed", fetch)
	if err != nil || r.Total != 3 || len(r.Works) != 3 || r.Works[2].Metadata.Title != "Third work" || r.Works[2].URL != "https://doi.org/10.1000/c" {
		t.Fatal(r, err)
	}
	rows, err := referenceDetails([]string{"10.1000/first", "10.1000/b", "10.1000/c"}, fetch)
	if err != nil || len(rows) != 2 || rows[0].Abstract != "First test" || rows[1].Abstract != "Raw abstract" {
		t.Fatal(rows, err)
	}
	rows, err = referenceDetails([]string{"10.1000/b"}, fetch)
	if err != nil || len(rows) != 1 || rows[0].Abstract != "Raw abstract" {
		t.Fatal(rows, err)
	}
	rows, _ = referenceDetails([]string{"10.1000/c"}, fetch)
	if len(rows) != 0 {
		t.Fatal("mismatched DOI")
	}
	var list strings.Builder
	list.WriteString("참고문헌\n")
	for i := 1; i <= 91; i++ {
		fmt.Fprintf(&list, "10.1000/%d\n", i)
	}
	r, err = bibliography([]string{list.String()}, "", fetch)
	if err != nil || len(r.Works) != 91 || r.Works[90].Metadata.DOI != "10.1000/91" {
		t.Fatal(r, err)
	}
	local.Lock()
	old := local.Private
	local.Private = true
	local.Unlock()
	defer func() { local.Lock(); local.Private = old; local.Unlock() }()
	if _, err := (&App{}).Bibliography("demo"); !errors.Is(err, blocked) {
		t.Fatal(err)
	}
}

func TestReferenceDetailsCrossrefBatch(t *testing.T) {
	calls := 0
	fetch := func(raw string, _ int64) ([]byte, error) {
		calls++
		u, _ := url.Parse(raw)
		if u.Host == "api.openalex.org" {
			return nil, errIndexRateLimited
		}
		q := u.Query()
		if u.Host != "api.crossref.org" || u.Path != "/works" || q.Get("filter") != "doi:10.1000/a,doi:10.1000/b,doi:10.1000/c" || q.Get("rows") != "3" || !strings.Contains(q.Get("select"), "abstract") {
			t.Fatalf("unexpected request %s", raw)
		}
		return []byte(`{"status":"ok","message":{"items":[
			{"DOI":"10.1000/B","title":["B"],"abstract":"<jats:p>Second</jats:p>"},
			{"DOI":"10.1000/c","title":["C"],"author":"invalid","abstract":"Malformed"},
			{"DOI":"10.1000/a","title":["A"],"abstract":"First"}
		]}}`), nil
	}
	rows, err := referenceDetails([]string{"10.1000/A", "10.1000/b", "10.1000/a", "10.1000/c"}, fetch)
	if err != nil || calls != 2 || len(rows) != 2 || rows[0].Abstract != "First" || rows[1].Abstract != "Second" || rows[1].Source != "Crossref" {
		t.Fatal(calls, rows, err)
	}
}

func TestReferenceDetailsPreserveVerifiedRows(t *testing.T) {
	fetch := func(raw string, _ int64) ([]byte, error) {
		u, _ := url.Parse(raw)
		switch {
		case u.Host == "api.openalex.org":
			return []byte(`{"results":[
				{"doi":"10.1000/a","title":"Index title","abstract_inverted_index":{"Tiny":[0]}},
				{"doi":"10.1000/b","title":"B","abstract_inverted_index":{"Verified":[0]}}
			]}`), nil
		case u.Query().Get("filter") == "doi:10.1000/a,doi:10.1000/c,doi:10.1000/d":
			return nil, errors.New("batch failed")
		case u.Path == "/works/10.1000/a":
			return []byte(`{"status":"ok","message":{"DOI":"10.1000/a","title":["Other title"],"abstract":"<p>Added abstract</p>"}}`), nil
		case u.Path == "/works/10.1000/c":
			return []byte(`{"status":"ok","message":{"DOI":"10.1000/a","title":["C"],"abstract":"Wrong DOI"}}`), nil
		case u.Path == "/works/10.1000/d":
			return []byte(`{"status":"ok","message":{"DOI":"10.1000/d","title":["D"],"abstract":"Last"}}`), nil
		}
		t.Fatalf("unexpected request %s", raw)
		return nil, nil
	}
	rows, err := referenceDetails([]string{"10.1000/a", "10.1000/b", "10.1000/c", "10.1000/d"}, fetch)
	if err != nil || len(rows) != 3 || rows[0].Metadata.Title != "Index title" || rows[0].Source != "OpenAlex · Crossref" || rows[0].Abstract != "Added abstract" || rows[1].Abstract != "Verified" || rows[2].Abstract != "Last" {
		t.Fatal(rows, err)
	}
}

func TestReferenceDetailsStopAndLimit(t *testing.T) {
	ids := []string{"10.1000/a", "10.1000/b", "10.1000/c"}
	for _, failure := range []error{blocked, errInsightStopped, context.Canceled, errIndexRateLimited, errIndexUnavailable} {
		calls := 0
		rows, err := referenceDetails(ids, func(raw string, _ int64) ([]byte, error) {
			calls++
			if strings.Contains(raw, "api.openalex.org") {
				return []byte(`{"results":[]}`), nil
			}
			return nil, failure
		})
		want := 2
		if failure == errIndexUnavailable {
			want = 4 // one batch and two unsuccessful follow-ups
		}
		if len(rows) != 0 || !errors.Is(err, failure) || calls != want {
			t.Fatal(failure, rows, err, calls)
		}
	}
	for _, ids := range [][]string{nil, make([]string, 31), {"10.1000/a", "10.1000/b,doi:10.1000/c"}} {
		if _, err := referenceDetails(ids, func(string, int64) ([]byte, error) {
			t.Fatal("invalid input reached the network")
			return nil, nil
		}); err == nil {
			t.Fatal("expected invalid input error")
		}
	}
}

func TestReferenceDetailsPartialResultsAndPrivacy(t *testing.T) {
	for _, failure := range []error{blocked, errInsightStopped, errIndexRateLimited} {
		rows, err := referenceDetails([]string{"10.1000/a", "10.1000/b"}, func(raw string, _ int64) ([]byte, error) {
			if strings.Contains(raw, "api.openalex.org") {
				return []byte(`{"results":[{"doi":"10.1000/a","title":"A","abstract_inverted_index":{"Kept":[0]}}]}`), nil
			}
			return nil, failure
		})
		if failure == errIndexRateLimited {
			if err != nil || len(rows) != 1 || rows[0].Abstract != "Kept" {
				t.Fatal(rows, err)
			}
		} else if !errors.Is(err, failure) || len(rows) != 0 {
			t.Fatal("cancelled/private lookup leaked results", rows, err)
		}
	}
}

func TestReferenceDetailsLongDOIs(t *testing.T) {
	var ids []string
	for i := 0; i < 30; i++ {
		ids = append(ids, fmt.Sprintf("10.1000/%d%s", i, strings.Repeat("x", 260)))
	}
	counts := map[string]int{}
	_, err := referenceDetails(ids, func(raw string, _ int64) ([]byte, error) {
		if !publicURL(raw) {
			t.Fatalf("oversized request of %d bytes", len(raw))
		}
		u, _ := url.Parse(raw)
		filter := u.Query().Get("filter")
		if u.Host == "api.openalex.org" {
			counts[u.Host] += 1 + strings.Count(filter, "|")
			return []byte(`{"results":[]}`), nil
		}
		counts[u.Host] += strings.Count(filter, "doi:")
		return []byte(`{"status":"ok","message":{"items":[]}}`), nil
	})
	if err != nil || counts["api.crossref.org"] != 30 || counts["api.openalex.org"] != 30 {
		t.Fatal(counts, err)
	}
}
