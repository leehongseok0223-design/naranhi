package main

import (
	"context"
	"encoding/json"
	"errors"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"unicode/utf8"

	"naranhi/unified/internal/library"
)

type BibliographyResult struct {
	Works   []RelatedWork `json:"works"`
	Total   int           `json:"total"`
	Warning string        `json:"warning,omitempty"`
}

func (a *App) Bibliography(id string) (BibliographyResult, error) {
	if a.isPrivate() {
		return BibliographyResult{}, blocked
	}
	meta, err := a.Metadata(id)
	if err != nil {
		return BibliographyResult{}, err
	}
	ctx, finish := a.beginInsight()
	defer finish()
	pages, err := a.texts(ctx, id)
	if err != nil && doi(meta.DOI) == "" {
		return BibliographyResult{}, err
	}
	result, err := bibliography(pages, doi(meta.DOI), func(raw string, limit int64) ([]byte, error) {
		if ctx.Err() != nil {
			return nil, errInsightStopped
		}
		return a.fetchWithContext(ctx, raw, limit)
	})
	if a.isPrivate() {
		return BibliographyResult{}, blocked
	}
	if ctx.Err() != nil {
		return BibliographyResult{}, errInsightStopped
	}
	return result, err
}

// Only normalized identifiers are sent to the indexes. Keep the order in
// the PDF, then append any additional DOIs registered by its publisher.
func bibliography(pages []string, seed string, fetch workFetch) (BibliographyResult, error) {
	var result BibliographyResult
	descriptions := map[string]library.Metadata{}
	var ids []string
	seen := map[string]bool{strings.ToLower(seed): true, "": true}
	add := func(raw string) {
		key := strings.ToLower(doi(raw))
		if !seen[key] {
			seen[key] = true
			ids = append(ids, key)
		}
	}
	active := false
	for _, page := range pages {
		sections := scanSections(page, active)
		active = sections.continues
		for i, ref := range sections.refs {
			if ref {
				for _, raw := range headDOI.FindAllString(sections.lines[i], -1) {
					add(documentDOI(library.Metadata{}, raw))
				}
			}
		}
	}
	if seed != "" {
		parent, err := crossrefReference(seed, fetch)
		if errors.Is(err, blocked) {
			return result, err
		}
		if err != nil && len(ids) == 0 {
			return result, errors.New("참고문헌 목록을 조회하지 못했습니다. 잠시 후 다시 시도해 주세요.")
		}
		if err != nil {
			result.Warning = "출판사 목록을 불러오지 못해 PDF에서 찾은 DOI만 표시합니다."
		}
		for _, ref := range parent.Reference {
			add(ref.DOI)
			key := strings.ToLower(doi(ref.DOI))
			title := firstString([]string{ref.Title})
			if title == "" {
				title = firstString([]string{ref.Unstructured})
			}
			if title != "" {
				descriptions[key] = library.Metadata{Title: truncate(title, 500), Authors: flatten(ref.Author), Year: flatten(ref.Year), DOI: key}
			}
		}
	}
	result.Total = len(ids)
	for _, key := range ids {
		m := descriptions[key]
		source := "Crossref"
		if m.Title == "" {
			m = library.Metadata{Title: key, DOI: key}
			source = "DOI"
		}
		result.Works = append(result.Works, RelatedWork{Work: Work{Metadata: m, URL: "https://doi.org/" + key, Source: source}, Relation: "reference"})
	}
	return result, nil
}

// The list and DOI links are usable before any abstract or AI request.
// Enrich in batches, falling back to paced DOI lookups if a batch fails.
func (a *App) ReferenceDetails(ids []string) ([]RelatedWork, error) {
	if a.isPrivate() {
		return nil, blocked
	}
	ctx, finish := a.beginInsight()
	defer finish()
	rows, err := referenceDetails(ids, func(raw string, limit int64) ([]byte, error) {
		body, err := a.fetchWithContext(ctx, raw, limit)
		if ctx.Err() != nil {
			return nil, errInsightStopped
		}
		return body, err
	})
	if ctx.Err() != nil {
		return nil, errInsightStopped
	}
	if a.isPrivate() {
		return nil, blocked
	}
	return rows, err
}

func referenceDetails(ids []string, fetch workFetch) ([]RelatedWork, error) {
	if len(ids) == 0 || len(ids) > 30 {
		return nil, errors.New("참고문헌 조회 범위를 확인해 주세요.")
	}
	var keys []string
	for _, key := range ids {
		if key == "" || doi(key) != key {
			return nil, errors.New("DOI를 확인해 주세요.")
		}
		key = strings.ToLower(key)
		if !slices.Contains(keys, key) {
			keys = append(keys, key)
		}
	}

	found := map[string]RelatedWork{}
	var lookupErr error
	alexLimited, crossrefLimited := false, false
	for _, batch := range referenceBatches(keys) {
		if !alexLimited {
			rows, err := relatedAlex(url.Values{"filter": {"doi:" + strings.Join(batch, "|")}}, fetch)
			if referenceStopped(err) {
				return nil, err
			}
			alexLimited = errors.Is(err, errIndexRateLimited)
			for _, row := range rows {
				w := row.related("reference")
				key := strings.ToLower(w.Metadata.DOI)
				if w.Metadata.Title != "" && slices.Contains(batch, key) && found[key].Abstract == "" {
					found[key] = w
				}
			}
		}

		var missing []string
		for _, key := range batch {
			// GroupAbstracts requires at least eight characters of evidence.
			if utf8.RuneCountInString(found[key].Abstract) < 8 {
				missing = append(missing, key)
			}
		}
		if len(missing) == 0 || crossrefLimited {
			continue
		}
		if err := supplementReferences(missing, found, fetch); err != nil {
			if referenceStopped(err) {
				return nil, err
			}
			lookupErr = err
			crossrefLimited = errors.Is(err, errIndexRateLimited)
		}
	}

	var works []RelatedWork
	for _, key := range keys {
		if w, ok := found[key]; ok {
			works = append(works, w)
		}
	}
	// A rejected bridge call discards its entire return value.
	if len(works) > 0 {
		return works, nil
	}
	return nil, lookupErr
}

func referenceStopped(err error) bool {
	return errors.Is(err, blocked) || errors.Is(err, errInsightStopped) || errors.Is(err, context.Canceled)
}

// Leave room for both indexes' endpoints and select fields under publicURL's
// 2400-byte limit. A single DOI is at most 512 bytes before URL escaping.
func referenceBatches(keys []string) [][]string {
	var batches [][]string
	start, size := 0, 0
	for i, key := range keys {
		n := len(url.QueryEscape("doi:" + key + ","))
		if size+n > 2000 {
			batches = append(batches, keys[start:i])
			start, size = i, 0
		}
		size += n
	}
	return append(batches, keys[start:])
}

func supplementReferences(keys []string, found map[string]RelatedWork, fetch workFetch) error {
	merge := func(ref referenceRecord) {
		key := strings.ToLower(doi(ref.DOI))
		if !slices.Contains(keys, key) {
			return
		}
		w, ok := found[key]
		if !ok {
			w = RelatedWork{Work: ref.work(), Relation: "reference"}
			if w.Metadata.Title == "" {
				return
			}
		}
		abstract := relatedAbstract(ref.Abstract)
		if utf8.RuneCountInString(abstract) > utf8.RuneCountInString(w.Abstract) {
			w.Abstract = abstract
			if w.Source == "OpenAlex" {
				w.Source += " · Crossref"
			}
		}
		found[key] = w
	}

	if len(keys) > 1 {
		refs, err := crossrefReferences(keys, fetch)
		if referenceStopped(err) || errors.Is(err, errIndexRateLimited) {
			return err
		}
		if err == nil {
			for _, ref := range refs {
				merge(ref)
			}
			return nil
		}
	}

	// An explicit single lookup or a failed batch. fetchWithContext already
	// serializes and paces requests. Stop on throttling or a sustained outage.
	var failed error
	failures := 0
	for _, key := range keys {
		ref, err := crossrefReference(key, fetch)
		if referenceStopped(err) || errors.Is(err, errIndexRateLimited) {
			return err
		}
		if err != nil {
			failed = err
			if errors.Is(err, errIndexUnavailable) {
				failures++
			} else {
				failures = 0
			}
			if failures >= 2 {
				break
			}
			continue
		}
		failures = 0
		merge(ref)
	}
	return failed
}

func crossrefReferences(keys []string, fetch workFetch) ([]referenceRecord, error) {
	values := url.Values{
		"filter": {"doi:" + strings.Join(keys, ",doi:")},
		"rows":   {strconv.Itoa(len(keys))},
		"select": {"title,author,issued,container-title,volume,issue,page,DOI,URL,link,abstract"},
	}
	body, err := fetch("https://api.crossref.org/works?"+values.Encode(), 8<<20)
	if err != nil {
		return nil, err
	}
	var data struct {
		Status  string
		Message struct{ Items []json.RawMessage }
	}
	if json.Unmarshal(body, &data) != nil || data.Status != "ok" || data.Message.Items == nil {
		return nil, errors.New("Crossref 검색 결과를 해석할 수 없습니다.")
	}
	// Decode each hit independently. A malformed author or date in one item
	// must not discard the verified results in the same response.
	var records []referenceRecord
	for _, item := range data.Message.Items {
		var ref referenceRecord
		if json.Unmarshal(item, &ref) == nil && doi(ref.DOI) != "" {
			records = append(records, ref)
		}
	}
	if len(data.Message.Items) > 0 && len(records) == 0 {
		return nil, errors.New("Crossref 검색 결과를 해석할 수 없습니다.")
	}
	return records, nil
}

type referenceRecord struct {
	record
	Abstract  string
	Reference []struct {
		DOI, Author, Year, Unstructured string
		Title                           string `json:"article-title"`
	}
}

func crossrefReference(key string, fetch workFetch) (referenceRecord, error) {
	body, err := fetch("https://api.crossref.org/works/"+url.PathEscape(key), 4<<20)
	if err != nil {
		return referenceRecord{}, err
	}
	var data struct {
		Status  string
		Message referenceRecord
	}
	if json.Unmarshal(body, &data) != nil || data.Status != "ok" || !strings.EqualFold(doi(data.Message.DOI), key) {
		return referenceRecord{}, errors.New("일치하는 DOI를 찾지 못했습니다.")
	}
	return data.Message, nil
}
