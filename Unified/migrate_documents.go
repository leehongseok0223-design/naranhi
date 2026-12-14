package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"io/fs"
	"regexp"
	"slices"
	"strings"

	"naranhi/unified/internal/library"
)

// Match inspect() in researchData.ts. Unrecognized variants deliberately stay
// unchecked; the reader also enforces its normal completeness checks.
func legacyFingerprint(meta library.Metadata) string {
	clean := func(s string) string { return strings.Join(strings.Fields(s), " ") }
	authors := []string{}
	for _, a := range strings.FieldsFunc(meta.Authors, func(r rune) bool { return r == ';' || r == '\n' }) {
		if name := clean(a); name != "" {
			authors = append(authors, name)
		}
	}
	pages := regexp.MustCompile(`([0-9])\s*[-—]\s*([a-zA-Z]*[0-9])`).ReplaceAllString(clean(meta.Pages), "$1–$2")
	doi := regexp.MustCompile(`(?i)^(https?://(dx\.)?doi\.org/|doi:\s*)`).ReplaceAllString(clean(meta.DOI), "")
	var buf bytes.Buffer
	enc := json.NewEncoder(&buf)
	enc.SetEscapeHTML(false)
	_ = enc.Encode([]string{clean(meta.Title), strings.Join(authors, "; "), clean(meta.Year), clean(meta.Journal), clean(meta.Volume), clean(meta.Issue), pages, doi})
	return strings.TrimSpace(buf.String())
}

func (m *migration) mergeFolders(incoming []legacyFolder) error {
	m.app.mu.Lock()
	defer m.app.mu.Unlock()
	if m.db != m.app.db {
		return errLibrary
	}
	body, err := m.db.Data("folders", "")
	var existing []legacyFolder
	if err != nil || body != "" && json.Unmarshal([]byte(body), &existing) != nil {
		return errors.New("기존 폴더를 읽을 수 없어 가져오기를 중지했습니다.")
	}
	m.folders = make(map[string]bool)
	parents := map[string]string{}
	for _, f := range existing {
		m.folders[f.ID] = true
		parents[f.ID] = f.ParentID
	}
	var added []legacyFolder
	for _, f := range incoming {
		f.Name = strings.TrimSpace(f.Name)
		if strings.TrimSpace(f.ID) == "" || f.Name == "" {
			m.issue("이름 또는 식별자가 없는 폴더를 제외했습니다.")
			continue
		}
		if m.folders[f.ID] {
			continue
		}
		added = append(added, f)
		m.folders[f.ID] = true
		parents[f.ID] = f.ParentID
	}
	for i, f := range added {
		parent := f.ParentID
		for depth := 1; parent != ""; depth++ {
			if !m.folders[parent] || parent == f.ID || depth > 100 {
				added[i].ParentID = ""
				parents[f.ID] = ""
				m.issue("상위 폴더 연결을 확인할 수 없어 최상위에 두었습니다.")
				break
			}
			parent = parents[parent]
		}
	}
	if len(added) > 0 {
		return m.db.SetData("folders", "", legacyJSON(append(existing, added...)))
	}
	return nil
}

func (m *migration) mergeGroups() {
	if len(m.groups) == 0 {
		return
	}
	m.app.mu.Lock()
	defer m.app.mu.Unlock()
	type group struct {
		Primary string   `json:"primary"`
		IDs     []string `json:"ids"`
	}
	var groups []group
	body, err := m.db.Data("duplicates", "")
	if err != nil || m.db != m.app.db || body != "" && json.Unmarshal([]byte(body), &groups) != nil {
		m.issue("기존 중복 문헌 연결을 확인할 수 없습니다.")
		return
	}
	used := map[string]bool{}
	for _, g := range groups {
		for _, id := range g.IDs {
			used[id] = true
		}
	}
	added := false
	for primary, ids := range m.groups {
		if !slices.Contains(ids, primary) || len(ids) < 2 || slices.ContainsFunc(ids, func(id string) bool { return used[id] }) {
			m.issue("중복 문헌 일부가 이미 등록되었거나 누락되어 대표 문헌 연결을 건너뛰었습니다.")
			continue
		}
		groups = append(groups, group{primary, ids})
		added = true
	}
	if added && m.db.SetData("duplicates", "", legacyJSON(groups)) != nil {
		m.issue("대표 문헌 연결을 저장할 수 없습니다.")
	}
}
func (m *migration) loadGlossary() {
	b, err := readLegacy(m.root, "UserGlossary.json", legacyMaxData)
	if errors.Is(err, fs.ErrNotExist) {
		return
	}
	var terms []struct{ English, Korean string }
	if err != nil || json.Unmarshal(b, &terms) != nil {
		m.issue("이전 용어집을 읽을 수 없습니다.")
		return
	}
	seen := map[string]bool{}
	var text strings.Builder
	omitted := false
	for _, term := range terms {
		from, to := strings.TrimSpace(term.English), strings.TrimSpace(term.Korean)
		if from == "" || to == "" || strings.ContainsAny(from, "=\r\n") || strings.ContainsAny(to, "\r\n") || seen[from] ||
			text.Len()+len(from)+len(to)+3 > 8192 {
			omitted = true
			continue
		}
		seen[from] = true
		text.WriteString(from + " = " + to + "\n")
	}
	if omitted {
		m.issue("용어집에 중복·형식 오류 또는 8KB 한도를 넘은 항목이 있어 일부 용어를 제외했습니다.")
	}
	m.report.Glossary = strings.TrimSpace(text.String())
}

type legacyDraft struct {
	Title    string `json:"title"`
	Sections []struct {
		Title string `json:"title"`
		Body  string `json:"body"`
	} `json:"sections"`
	Sources []legacySource `json:"sources"`
}
type legacySource struct {
	ID        string `json:"id"`
	Marker    string `json:"marker"`
	Reference string `json:"reference"`
	Citation  string `json:"citation"`
}

func (m *migration) loadDrafts() {
	names, err := legacyList(m.root, "WritingDrafts")
	if errors.Is(err, fs.ErrNotExist) {
		return
	}
	if err != nil {
		m.issue("이전 원고 폴더를 확인할 수 없습니다.")
		return
	}
	var drafts []legacyDraft
	usedBytes := 0
	for _, file := range names {
		if !strings.HasSuffix(file, ".json") {
			continue
		}
		b, err := readLegacy(m.root, "WritingDrafts/"+file, legacyMaxData)
		var d struct {
			legacyDraft
			ID                 string
			ReviewedParagraphs []string
		}
		if err != nil || json.Unmarshal(b, &d) != nil || !strings.EqualFold(file, d.ID+".json") || len(d.Sections) == 0 {
			m.issue("형식이 맞지 않는 원고가 있습니다.")
			continue
		}
		if len(d.ReviewedParagraphs) > 0 {
			m.issue("원고의 문단 검토 완료 표시는 다시 확인해 주세요.")
		}
		sources := []legacySource{}
		seen := map[string]bool{}
		for _, s := range d.Sources {
			cite := strings.TrimSuffix(strings.TrimPrefix(s.Citation, "("), ")")
			if s.ID == "" || seen[s.ID] || cite == "" || strings.ContainsAny(cite, "⟦⟧") {
				m.issue("원고의 일부 인용 연결은 확인이 필요합니다.")
				continue
			}
			seen[s.ID] = true
			s.Marker = "⟦" + cite + " · " + digest([]byte(s.ID))[:8] + "⟧"
			sources = append(sources, s)
		}
		d.Sources = sources
		usedBytes += len(legacyJSON(d.legacyDraft))
		if usedBytes > legacyMaxData {
			m.issue("원고 합계가 8MB를 넘어 남은 원고를 제외했습니다.")
			break
		}
		drafts = append(drafts, d.legacyDraft)
	}
	if len(drafts) == 0 {
		return
	}
	m.app.mu.Lock()
	defer m.app.mu.Unlock()
	body, err := m.db.Data("writing", "")
	var stored []json.RawMessage
	if err != nil || m.db != m.app.db || body != "" && json.Unmarshal([]byte(body), &stored) != nil {
		m.issue("기존 원고를 확인할 수 없습니다.")
		return
	}
	seen := map[string]bool{}
	for _, row := range stored {
		var d legacyDraft
		if json.Unmarshal(row, &d) != nil || len(d.Sections) == 0 {
			m.issue("기존 원고를 확인할 수 없습니다.")
			return
		}
		seen[digest([]byte(legacyJSON(d)))] = true
	}
	added := false
	usedBytes = len(body)
	for _, d := range drafts {
		row := []byte(legacyJSON(d))
		key := digest(row)
		if seen[key] {
			continue
		}
		if usedBytes+len(row)+2 > legacyMaxData {
			m.issue("원고 저장 한도 8MB를 넘어 일부 원고를 제외했습니다.")
			continue
		}
		usedBytes += len(row) + 2
		seen[key] = true
		stored = append(stored, row)
		added = true
	}
	if added && m.db.SetData("writing", "", legacyJSON(stored)) != nil {
		m.issue("원고를 저장할 수 없습니다.")
	}
}
