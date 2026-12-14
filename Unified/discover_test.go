package main

import (
	"encoding/json"
	"net/netip"
	"net/url"
	"os"
	"strings"
	"testing"
)

func TestCrossrefArticleNumber(t *testing.T) {
	var r record
	if err := json.Unmarshal([]byte(`{"article-number":"56","volume":"21"}`), &r); err != nil {
		t.Fatal(err)
	}
	if r.work().Metadata.Pages != "56" {
		t.Fatal("missing article number")
	}
	r.Page = "4-7"
	if r.work().Metadata.Pages != "4-7" {
		t.Fatal("article number replaced pages")
	}
}

func TestBibliographyMapping(t *testing.T) {
	var r record
	if err := json.Unmarshal([]byte(`{"title":["Reading & Recall"],"issued":{"date-parts":[[2022,2]]},"DOI":"10.1111/test","author":[{"family":"Lee","given":"M."}],"container-title":["Reading"],"link":[{"URL":"https://example.org/paper","content-type":"application/pdf"}]}`), &r); err != nil {
		t.Fatal(err)
	}
	w := r.work()
	if w.Metadata.Authors != "Lee, M." || w.Metadata.Year != "2022" || w.PDF == "" || w.Metadata.Journal != "Reading" {
		t.Fatal(w)
	}
	if doi("https://doi.org/10.1111/test") != "10.1111/test" {
		t.Fatal("doi")
	}
	for _, s := range []string{"file:///tmp/test", "https://127.0.0.1/foo", "https://a:b@example.org", "https://x.local/"} {
		if publicURL(s) {
			t.Fatal(s)
		}
	}
	for _, s := range []string{"127.0.0.1", "192.168.0.1", "fe80::1", "::ffff:10.1.1.1", "::1"} {
		if allowedIP(netip.MustParseAddr(s)) {
			t.Fatal(s)
		}
	}
}

func TestWorkExactDOI(t *testing.T) {
	calls := 0
	fetch := func(raw string, limit int64) ([]byte, error) {
		calls++
		if raw != "https://api.crossref.org/works/10.1111%2Fa" || limit != 4<<20 {
			t.Fatalf("wrong DOI lookup %q", raw)
		}
		return []byte(`{"status":"ok","message":{"DOI":"10.1111/A","title":["<i>Test</i> &amp; study"],"link":[{"content-type":"application/pdf","URL":"https://journal.example.org/paper.pdf"}]}}`), nil
	}
	rows, err := searchWorks(Criteria{Query: "https://doi.org/10.1111%2Fa", Extended: true}, fetch, func(string) []Work { t.Fatal("DOI sent to tool"); return nil })
	if err != nil || len(rows) != 1 || rows[0].Metadata.Title != "Test & study" || rows[0].Source != "Crossref" || rows[0].PDF == "" || calls != 1 {
		t.Fatalf("%+v %v", rows, err)
	}
	if _, err := lookupWork("10.1111/z", func(string, int64) ([]byte, error) {
		return []byte(`{"status":"ok","message":{"DOI":"10.1111/x","title":["wrong"]}}`), nil
	}); err == nil {
		t.Fatal("accepted mismatched DOI")
	}
}

func TestWorkPreprint(t *testing.T) {
	records, err := searchWorks(Criteria{Query: "arXiv:1706.03762"}, func(raw string, limit int64) ([]byte, error) {
		if raw != "https://api.datacite.org/dois/10.48550%2Farxiv.1706.03762" {
			t.Fatalf("unexpected preprint request %s", raw)
		}
		return []byte(`{"data":{"id":"10.48550/arxiv.1706.03762","attributes":{"doi":"10.48550/arxiv.1706.03762","creators":[{"name":"Author"}],"titles":[{"title":"Preprint"}],"publicationYear":2017}}}`), nil
	}, nil)
	if err != nil || len(records) != 1 || records[0].Metadata.Year != "2017" || records[0].PDF != "https://arxiv.org/pdf/1706.03762" {
		t.Fatalf("%+v %v", records, err)
	}
	if _, err := lookupPreprint("../file", nil); err == nil {
		t.Error("invalid arXiv path accepted")
	}
}
func TestWorkFiltersAndFallback(t *testing.T) {
	c := Criteria{Query: "learning C++", Title: "school", From: "2022", To: "2023", Author: "Lee", Journal: "Education", Extended: true, Open: true}
	called := false
	fetch := func(raw string, limit int64) ([]byte, error) {
		u, err := url.Parse(raw)
		if err != nil {
			t.Fatal(err)
		}
		if u.Host == "api.openalex.org" {
			return []byte(`{"results":[]}`), nil
		}
		if c.Title != "" {
			q := u.Query()
			if q.Get("query.bibliographic") != "learning C++ school" || q.Get("filter") != "from-pub-date:2022-01-01,until-pub-date:2023-12-31" || q.Get("query.author") != "Lee" || q.Get("query.container-title") != "Education" {
				t.Fatalf("query %s", raw)
			}
		}
		return []byte(`{"status":"ok","message":{"items":[
            {"title":["School"],"author":[{"family":"Lee"}],"issued":{"date-parts":[[2023]]},"container-title":["Education"],"DOI":"10.1000/1","link":[{"content-type":"application/pdf","URL":"https://journals.example.org/a.pdf"}]},
            {"title":["School"],"author":[{"family":"Lee"}],"issued":{"date-parts":[[2023]]},"container-title":["Education"],"DOI":"10.1000/1","link":[{"content-type":"application/pdf","URL":"https://journals.example.org/other.pdf"}]},
            {"title":["No PDF"],"DOI":"10.1000/2"}]}}`), nil
	}
	extended := func(s string) []Work { called = true; return nil }
	rows, err := searchWorks(c, fetch, extended)
	if err != nil || len(rows) != 1 || called {
		t.Fatalf("advanced %+v %v", rows, err)
	}
	c = Criteria{Query: "term", Extended: true}
	if rows, err = searchWorks(c, fetch, extended); err != nil || len(rows) != 2 || !called {
		t.Fatalf("fallback %+v %v", rows, err)
	}
	for _, invalid := range []Criteria{{}, {Query: "x", From: "2024", To: "2021"}, {Query: "x", From: "02444"}, {Query: "x", To: "x"}} {
		if _, err := searchWorks(invalid, fetch, nil); err == nil {
			t.Errorf("accepted %+v", invalid)
		}
	}
}
func TestPaperSearchProEnvelope(t *testing.T) {
	rows := parseExtended([]byte(`{"ok":true,"meta":{"source_used":"openalex"},"data":[
        {"title":"Example","doi_url":"https://doi.org/10.9999/s","year":2024,"authors":[{"name":"Lee"}],"is_oa":true,"pdf_url":"https://example.org/a.pdf"},
        {"title":"No public PDF","doi":"10.9999/q","pdf_url":"https://example.org/x.pdf","is_oa":false},
        {"title":"Bad","arxiv_id":"../a.pdf","pdf_url":"https://127.0.0.1/file.pdf"},
        {"title":"Preprint","arxiv_id":"1706.03762"}
    ]}`))
	if len(rows) != 3 || rows[0].Metadata.Authors != "Lee" || rows[0].Metadata.DOI != "10.9999/s" || rows[0].PDF == "" || rows[1].PDF != "" || rows[2].PDF != "https://arxiv.org/pdf/1706.03762" {
		t.Fatalf("%+v", rows)
	}
	dir := t.TempDir()
	f := dir + "/tool.py"
	b := []byte("# test\n")
	if err := os.WriteFile(f, b, 0600); err != nil {
		t.Fatal(err)
	}
	sum := digest([]byte(digest(b) + "  tool.py\n"))
	if checkedSources(dir, []string{"tool.py"}, sum) == nil {
		t.Fatal("valid manifest rejected")
	}
	if err := os.WriteFile(f, []byte("# changed\n"), 0600); err != nil {
		t.Fatal(err)
	}
	if checkedSources(dir, []string{"tool.py"}, sum) != nil {
		t.Fatal("changed code accepted")
	}
}
func TestWorkDownloadGuard(t *testing.T) {
	for _, raw := range []string{"https://127.1/file.pdf", "https://x.localhost/test", "http://x.org/", "https://x.org:8080/a", "https://x.org@host.com", "https://a.internal/", "https://[::1]/file.pdf", "https://example.org./a"} {
		if publicURL(raw) {
			t.Errorf("unsafe URL permitted %q", raw)
		}
	}
	for _, ip := range []string{"100.65.2.3", "192.0.2.4", "198.18.0.1", "203.0.113.8", "2001:db8::123", "64:ff9b::7f00:1"} {
		if allowedIP(netip.MustParseAddr(ip)) {
			t.Errorf("non-public address permitted %s", ip)
		}
	}
	for _, data := range []string{"<!DOCTYPE html>", "%PDF-1.4\n<html>login required", "%%EOF\n%PDF-1.3"} {
		if validDownload([]byte(data)) {
			t.Errorf("wrong content accepted")
		}
	}
	b, err := os.ReadFile("../Resources/Example.pdf")
	if err != nil || !validDownload(b) {
		t.Fatalf("expected sample PDF %v", err)
	}
}

func TestLiveWorkSearch(t *testing.T) {
	if os.Getenv("NARANHI_TEST_LIVE_DISCOVER") != "1" {
		t.Skip("manual public API smoke test")
	}
	a := &App{ctx: t.Context()}
	rows, err := a.SearchWorks(Criteria{Query: "learning analytics"})
	if err != nil || len(rows) == 0 || rows[0].Source != "Crossref" {
		t.Fatalf("Crossref search: %v (%d)", err, len(rows))
	}
	t.Logf("Crossref search: %d results", len(rows))
	const id = "10.18608/jla.2014.11.2"
	rows, err = a.SearchWorks(Criteria{Query: "https://doi.org/" + id})
	if err != nil || len(rows) != 1 || !strings.EqualFold(rows[0].Metadata.DOI, id) {
		t.Fatalf("Crossref exact query: %v (%d)", err, len(rows))
	}
	t.Log("Crossref exact DOI matched")
	rows, err = a.SearchWorks(Criteria{Query: "10.48550/arXiv.1706.03762"})
	if err != nil || len(rows) != 1 || rows[0].PDF != "https://arxiv.org/pdf/1706.03762" {
		t.Fatalf("DataCite exact query: %v (%d)", err, len(rows))
	}
	t.Log("DataCite exact DOI matched")

	if tool := installedSearch(); tool != nil {
		works := a.extendedSearch("learning analytics")
		t.Logf("Verified paper-search-pro returned %d results", len(works))
		if len(works) > 0 {
			t.Logf("source %q", works[0].Source)
		}
	} else {
		t.Log("paper-search-pro unavailable, using Crossref")
	}
}

func TestSearchAbstractPreview(t *testing.T) {
	r := record{Title: []string{"Title"}, DOI: "10.1234/abc", Abstract: "<jats:p>First &amp; last</jats:p>"}
	if got := r.work().Preview; got != "First & last" {
		t.Fatal(got)
	}
	a, err := lookupAlexDOI(r.DOI, func(raw string, _ int64) ([]byte, error) {
		if !strings.Contains(raw, "abstract_inverted_index") {
			t.Fatal(raw)
		}
		return []byte(`{"doi":"10.1234/abc","title":"Title","abstract_inverted_index":{"Second":[1],"First":[0]}}`), nil
	})
	if err != nil || a.Preview != "First Second" {
		t.Fatal(a, err)
	}
	r.Abstract = ""
	merged := filterWorks([]Work{r.work(), a}, false)
	if len(merged) != 1 || merged[0].Preview != a.Preview || merged[0].URL != "https://doi.org/10.1234/abc" {
		t.Fatal(merged)
	}
}
