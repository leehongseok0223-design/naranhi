package main

import (
	"encoding/json"
	"errors"
	"net/url"
	"regexp"
	"slices"
	"sort"
	"strings"
	"sync"

	"naranhi/unified/internal/library"
)

type RelatedWork struct {
	Work
	Abstract string `json:"abstract"`
	Relation string `json:"relation"`
}

type RelatedResult struct {
	Works   []RelatedWork `json:"works"`
	Warning string        `json:"warning,omitempty"`
}

// Only the editable topic and a normalized DOI leave the reader. Never
// send the PDF, filename, local ID or the surrounding passage to an index.
func (a *App) RelatedWorks(id, query string) (RelatedResult, error) {
	if a.isPrivate() {
		return RelatedResult{}, blocked
	}
	meta, err := a.Metadata(id)
	if err != nil {
		return RelatedResult{}, err
	}
	ctx, finish := a.beginInsight()
	defer finish()
	result, err := relatedWorks(meta, query, func(raw string, limit int64) ([]byte, error) {
		return a.fetchWithContext(ctx, raw, limit)
	})
	if ctx.Err() != nil {
		return RelatedResult{}, errInsightStopped
	}
	if a.isPrivate() {
		return RelatedResult{}, blocked
	}
	return result, err
}

func relatedWorks(meta library.Metadata, query string, fetch workFetch) (RelatedResult, error) {
	query = flatten(query)
	if !validProposal(query, 120, false) || searchKey(query) == "" {
		return RelatedResult{}, errors.New("검색할 주제를 120자 이내로 입력해 주세요.")
	}
	seed := doi(meta.DOI)
	var graph []RelatedWork
	var graphErr error
	var group sync.WaitGroup
	if seed != "" {
		group.Go(func() { graph, graphErr = relatedGraph(seed, fetch) })
	}
	topics, topicErr := relatedTopics(query, fetch)
	if topicErr == nil && len(topics) == 0 {
		if spaced, ok := spacedTopic(Criteria{Query: query}); ok {
			topics, topicErr = relatedTopics(spaced.Query, fetch)
		}
	}
	group.Wait()
	if errors.Is(topicErr, blocked) || errors.Is(graphErr, blocked) {
		return RelatedResult{}, blocked
	}
	// OpenAlex keyword search can be unavailable even when its citation
	// filters work. Use it only when Crossref cannot supply usable abstracts.
	if len(topics) < 3 || !slices.ContainsFunc(topics, func(w RelatedWork) bool { return w.Abstract != "" }) {
		more, err := relatedAlex(url.Values{"search": {query}}, fetch)
		if errors.Is(err, blocked) {
			return RelatedResult{}, blocked
		}
		if err == nil && len(more) > 0 {
			topicErr = nil
			for _, r := range more {
				topics = append(topics, r.related("similar"))
			}
		} else if len(topics) == 0 && topicErr == nil {
			topicErr = err
		}
	}

	result := RelatedResult{Works: rankRelated(meta, query, append(graph, topics...))}
	switch {
	case topicErr != nil && len(result.Works) == 0:
		return RelatedResult{}, topicErr
	case topicErr != nil:
		result.Warning = "주제 검색에 연결하지 못해 인용 관계가 확인된 논문만 표시합니다."
	case seed == "":
		result.Warning = "이 논문의 DOI를 서지에 추가하면 인용 관계도 확인할 수 있습니다."
	case graphErr != nil:
		result.Warning = "OpenAlex에서 인용 관계를 모두 확인하지 못했습니다."
	}
	return result, nil
}

func relatedTopics(query string, fetch workFetch) ([]RelatedWork, error) {
	values := url.Values{"query.bibliographic": {query}, "rows": {"25"},
		"select": {"title,author,issued,container-title,volume,issue,page,DOI,URL,link,abstract"}}
	body, err := fetch("https://api.crossref.org/works?"+values.Encode(), 6<<20)
	if err != nil {
		return nil, err
	}
	var data struct {
		Status  string
		Message struct {
			Items []struct {
				record
				Abstract string
			}
		}
	}
	if json.Unmarshal(body, &data) != nil || data.Status != "ok" || data.Message.Items == nil {
		return nil, errors.New("Crossref 검색 결과를 해석할 수 없습니다.")
	}
	var topics []RelatedWork
	for _, item := range data.Message.Items[:min(25, len(data.Message.Items))] {
		topics = append(topics, RelatedWork{item.work(), relatedAbstract(item.Abstract), "similar"})
	}
	return topics, nil
}

type relatedRecord struct {
	alexRecord
	References []string         `json:"referenced_works"`
	Index      map[string][]int `json:"abstract_inverted_index"`
}

func relatedAbstract(input string) string {
	return truncate(firstString([]string{input}), 2999)
}

func (r relatedRecord) related(relation string) RelatedWork {
	return RelatedWork{Work: r.work(), Relation: relation, Abstract: truncate(r.preview(), 2999)}
}

func (r relatedRecord) preview() string {
	// Never allocate based on untrusted positions, or present an incomplete
	// or ambiguous reconstruction as an abstract.
	count, remaining := 0, 64<<10
	for word, positions := range r.Index {
		count += len(positions)
		if count > 8192 || len(positions) > remaining/(len(word)+1) {
			return ""
		}
		remaining -= len(positions) * (len(word) + 1)
	}
	if count == 0 {
		return ""
	}
	words := make([]string, count)
	for word, positions := range r.Index {
		for _, n := range positions {
			if n < 0 || n >= count || words[n] != "" || word == "" {
				return ""
			}
			words[n] = word
		}
	}
	return searchAbstract(strings.Join(words, " "))
}

func relatedAlex(values url.Values, fetch workFetch) ([]relatedRecord, error) {
	values.Set("select", alexFields+",referenced_works,abstract_inverted_index")
	values.Set("per_page", "30")
	body, err := fetch("https://api.openalex.org/works?"+values.Encode(), 8<<20)
	if err != nil {
		return nil, err
	}
	var data struct{ Results []relatedRecord }
	if json.Unmarshal(body, &data) != nil || data.Results == nil {
		return nil, errors.New("OpenAlex 검색 결과를 해석할 수 없습니다.")
	}
	return data.Results[:min(30, len(data.Results))], nil
}

var alexWorkID = regexp.MustCompile(`^https://openalex\.org/W[0-9]{1,16}$`)

func relatedGraph(seed string, fetch workFetch) ([]RelatedWork, error) {
	body, err := fetch("https://api.openalex.org/works/https://doi.org/"+url.PathEscape(seed)+"?select=id,doi,referenced_works,cited_by_count", 4<<20)
	if err != nil {
		return nil, err
	}
	var parent struct {
		ID, DOI    string
		References []string `json:"referenced_works"`
		CitedBy    int      `json:"cited_by_count"`
	}
	if json.Unmarshal(body, &parent) != nil || !strings.EqualFold(doi(parent.DOI), seed) || !alexWorkID.MatchString(parent.ID) {
		return nil, errors.New("원 논문의 DOI를 확인할 수 없습니다.")
	}
	// Verify both directions against actual reference lists. The API's
	// cited_by filter returns references; cites returns subsequent works.
	key := strings.TrimPrefix(parent.ID, "https://openalex.org/")
	var graph []RelatedWork
	var failed error
	if len(parent.References) > 0 {
		rows, err := relatedAlex(url.Values{"filter": {"cited_by:" + key}}, fetch)
		if errors.Is(err, blocked) {
			return nil, err
		}
		failed = err
		for _, r := range rows {
			if alexWorkID.MatchString(r.ID) && slices.Contains(parent.References, r.ID) {
				graph = append(graph, r.related("reference"))
			}
		}
	}
	if parent.CitedBy > 0 {
		rows, err := relatedAlex(url.Values{"filter": {"cites:" + key}, "sort": {"publication_date:desc"}}, fetch)
		if err != nil {
			failed = err
		}
		for _, r := range rows {
			if alexWorkID.MatchString(r.ID) && slices.Contains(r.References, parent.ID) {
				graph = append(graph, r.related("citing"))
			}
		}
	}
	return graph, failed
}

func rankRelated(meta library.Metadata, query string, candidates []RelatedWork) []RelatedWork {
	type scored struct {
		RelatedWork
		score int
	}
	title, seed := searchKey(meta.Title), doi(meta.DOI)
	terms := searchTerms(query)
	phrase := searchKey(query)
	var ranked []scored
	seen := map[string]int{}
	// Graph rows precede topic hits so a duplicate can add an abstract
	// or PDF, but never erase a verified citation relationship.
	for _, w := range candidates {
		m := w.Metadata
		if len(m.Title) > 8192 || !validProposal(m.Title, 2000, false) {
			continue
		}
		name := searchKey(m.Title)
		if name == "" || w.URL == "" || name == title || seed != "" && strings.EqualFold(m.DOI, seed) {
			continue
		}
		key := "title:" + name + " " + m.Year
		if m.DOI != "" {
			key = "doi:" + strings.ToLower(m.DOI)
		}
		if i, exists := seen[key]; exists {
			prior := &ranked[i]
			if prior.Abstract == "" && w.Abstract != "" {
				prior.Abstract = w.Abstract
				prior.score += 4
				if prior.Source != w.Source {
					prior.Source += " · " + w.Source
				}
			}
			if prior.PDF == "" {
				prior.PDF = w.PDF
			}
			continue
		}
		score := 0
		if w.Abstract != "" {
			score += 4
		}
		if strings.Contains(name, phrase) {
			score += 6
		}
		text := strings.ToLower(m.Title + " " + w.Abstract)
		for _, term := range terms {
			if strings.Contains(text, term) {
				score += 2
			}
		}
		seen[key] = len(ranked)
		ranked = append(ranked, scored{w, score})
	}
	sort.SliceStable(ranked, func(i, j int) bool {
		if ranked[i].score != ranked[j].score {
			return ranked[i].score > ranked[j].score
		}
		return ranked[i].Metadata.Year > ranked[j].Metadata.Year
	})
	result := []RelatedWork{}
	for _, kind := range []string{"reference", "citing", "similar"} {
		count := 0
		for _, r := range ranked {
			if r.Relation == kind && count < 3 {
				result = append(result, r.RelatedWork)
				count++
			}
		}
	}
	return result
}
