package main

import (
	"context"
	"errors"
	"io"
	"net/http"
	"strings"
	"testing"
)

type zoteroMock func(*http.Request) (*http.Response, error)

func (m zoteroMock) RoundTrip(req *http.Request) (*http.Response, error) { return m(req) }

func TestZoteroLocalMetadata(t *testing.T) {
	items, err := zoteroPage(context.Background(), 100, zoteroMock(func(r *http.Request) (*http.Response, error) {
		if r.Method != "GET" || r.URL.Host != "127.0.0.1:23119" || r.URL.Path != "/api/users/0/items/top" ||
			r.URL.Query().Get("start") != "100" || r.Header.Get("Authorization") != "" {
			t.Fatal("unexpected local request")
		}
		body := `[{"data":{"itemType":"note","title":"private note"}},{"data":{"itemType":"bookSection","title":"Chapter","bookTitle":"Book","date":"March 2023","creators":[{"creatorType":"author","firstName":"J","lastName":"Lee"},{"creatorType":"editor","name":"Other"}],"articleNumber":"2"}}]`
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(body))}, nil
	}))
	if err != nil || len(items) != 2 || items[0].Title != "" || items[1].Journal != "Book" ||
		items[1].Year != "2023" || items[1].Authors != "Lee, J" || items[1].Pages != "2" {
		t.Fatal(items, err)
	}
}

func TestImportLookupFallback(t *testing.T) {
	calls := 0
	w, err := lookupBibliography("10.1234/edu", func(raw string, _ int64) ([]byte, error) {
		calls++
		if strings.HasPrefix(raw, "https://api.crossref.org/") {
			return nil, errors.New("not found")
		}
		if raw != "https://api.datacite.org/dois/10.1234%2Fedu" {
			t.Fatal(raw)
		}
		return []byte(`{"data":{"id":"10.1234/edu","attributes":{"doi":"10.1234/edu","titles":[{"title":"Study"}],"publicationYear":2020,"container":{"title":"Journal","firstPage":"10","lastPage":"15"}}}}`), nil
	})
	if err != nil || calls != 2 || w.Source != "DataCite" || w.Metadata.Pages != "10–15" {
		t.Fatal(w, err)
	}
	calls = 0
	_, err = lookupBibliography("10.1234/edu", func(string, int64) ([]byte, error) {
		calls++
		return nil, blocked
	})
	if err != blocked || calls != 1 {
		t.Fatal("privacy block must stop all lookups")
	}
}
