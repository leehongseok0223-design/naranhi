package main

import (
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"time"

	"naranhi/unified/internal/library"
)

func (a *App) LookupBibliography(value string) (Work, error) {
	return lookupBibliography(doi(value), a.fetch)
}

// The caller opts in for newly added PDFs. Never send a filename or a title.
func (a *App) CompleteNewReference(id string) bool {
	if a.isPrivate() || id == "demo" {
		return false
	}
	a.lockReady()
	db := a.db
	a.mu.Unlock()
	if db == nil {
		return false
	}
	before, err := db.Metadata(id)
	if err != nil || doi(before.DOI) == "" {
		return false
	}
	w, err := a.LookupBibliography(before.DOI)
	if err != nil || a.isPrivate() {
		return false
	}
	a.lockReady()
	defer a.mu.Unlock()
	if db != a.db {
		return false
	}
	current, err := db.Metadata(id)
	if err != nil || current != before {
		return false
	}
	next := current.WithMissing(w.Metadata)
	if next == current || db.SaveMetadata(id, next) != nil {
		return false
	}
	if raw, err := db.Data("evidence", id); err == nil && raw == "" {
		stamp, _ := json.Marshal(map[string]string{"bibSource": w.Source, "bibDate": time.Now().UTC().Format(time.RFC3339)})
		_ = db.SetData("evidence", id, string(stamp))
	}
	return true
}

func lookupBibliography(id string, fetch workFetch) (Work, error) {
	if id == "" {
		return Work{}, errors.New("DOI 형식을 확인해 주세요.")
	}
	for _, lookup := range []func(string, workFetch) (Work, error){lookupWork, lookupDataCite, lookupAlexDOI} {
		w, err := lookup(id, fetch)
		if errors.Is(err, blocked) {
			return Work{}, err
		}
		if err == nil && strings.EqualFold(w.Metadata.DOI, id) {
			return w, nil
		}
	}
	return Work{}, errors.New("일치하는 DOI를 조회하지 못했습니다.")
}

var zoteroYear = regexp.MustCompile(`\b[12][0-9]{3}\b`)

// Only read top-level citation fields from the local personal library.
// No cookies, proxy, redirects, library credentials or caller-defined URLs.
func (a *App) ZoteroPage(start int) ([]library.Metadata, error) {
	if start < 0 || start%100 != 0 || start > 1000000 {
		return nil, errors.New("잘못된 서지 범위입니다.")
	}
	return zoteroPage(a.appContext(), start, &http.Transport{DisableKeepAlives: true})
}

func zoteroPage(ctx context.Context, start int, transport http.RoundTripper) ([]library.Metadata, error) {
	client := http.Client{Transport: transport, Timeout: 12 * time.Second,
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	path := "http://127.0.0.1:23119/api/users/0/items/top?format=json&limit=100&start=" + strconv.Itoa(start)
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, path, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Zotero-API-Version", "3")
	resp, err := client.Do(req)
	if err != nil {
		return nil, errors.New("Zotero를 실행하고 설정의 고급 탭에서 외부 프로그램 통신을 허용하세요.")
	}
	defer resp.Body.Close()
	var items []struct {
		Data struct {
			ItemType, Title, PublicationTitle, BookTitle, ProceedingsTitle string
			Date, DOI, Volume, Issue, Pages, ArticleNumber                 string
			Creators                                                     []struct{ FirstName, LastName, Name, CreatorType string }
		}
	}
	const max = 16 << 20
	raw, err := io.ReadAll(io.LimitReader(resp.Body, max+1))
	if resp.StatusCode != 200 || err != nil || len(raw) > max || json.Unmarshal(raw, &items) != nil || items == nil || len(items) > 100 {
		return nil, errors.New("Zotero 로컬 API 연결을 확인하세요.")
	}
	out := make([]library.Metadata, len(items))
	for i, item := range items {
		d := item.Data
		switch d.ItemType {
		case "attachment", "annotation", "note":
			continue
		}
		var authors []string
		for _, c := range d.Creators {
			if c.CreatorType == "author" {
				name := c.Name
				if name == "" {
					name = strings.Trim(c.LastName+", "+c.FirstName, ", ")
				}
				if name != "" {
					authors = append(authors, name)
				}
			}
		}
		out[i] = library.Metadata{Title: d.Title, Authors: strings.Join(authors, "; "), Year: zoteroYear.FindString(d.Date),
			Journal: cmp.Or(d.PublicationTitle, d.BookTitle, d.ProceedingsTitle), DOI: doi(d.DOI),
			Volume: d.Volume, Issue: d.Issue, Pages: cmp.Or(d.Pages, d.ArticleNumber)}
	}
	return out, nil
}
