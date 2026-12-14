package main

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"unicode/utf8"

	"github.com/wailsapp/wails/v2/pkg/runtime"

	"naranhi/unified/internal/library"
	"naranhi/unified/internal/pdf"
)

type MigrationReport struct {
	Added        int      `json:"added"`
	Skipped      int      `json:"skipped"`
	Memos        int      `json:"memos"`
	Marks        int      `json:"marks"`
	Translations int      `json:"translations"`
	Issues       []string `json:"issues"`
	Glossary     string   `json:"glossary,omitempty"`
}

type legacyFolder struct {
	ID       string `json:"id"`
	Name     string `json:"name"`
	ParentID string `json:"parentID,omitempty"`
}
type legacyPaper struct {
	ID, Title, URL, FolderID, Folder, MarkKey, CitationGroup string
	Tags, AdditionalFolderIDs                                []string
	Count, Page                                              int
	ReadPages                                                []int
	Author, DOI, StudyCategory, StudyNote                    string
	Entry                                                    struct {
		library.Metadata
		Checked bool
	}
	Info struct {
		library.Metadata
		Author string
	}
}
type migration struct {
	ctx        context.Context
	app        *App
	db         *library.Store
	root       *os.Root
	engine     *pdf.Engine
	report     MigrationReport
	win        bool
	cacheFiles map[string][]string
	folders    map[string]bool
	aliases    map[string]int
	groups     map[string][]string
	label      string
	omitted    int
}

var paperKey = regexp.MustCompile(`^[a-f0-9]{64}$`)

const legacyMaxData = 8 << 20

func (a *App) ImportLegacy() (MigrationReport, error) {
	ctx := a.appContext()
	folder, err := runtime.OpenDirectoryDialog(ctx, runtime.OpenDialogOptions{Title: "이전 나란히 보관함 폴더 선택"})
	if err != nil {
		return MigrationReport{}, errors.New("보관함 선택 창을 열 수 없습니다.")
	}
	if folder == "" {
		return MigrationReport{Issues: []string{}}, nil
	}
	return a.importLegacy(ctx, folder)
}

func (a *App) importLegacy(ctx context.Context, folder string) (MigrationReport, error) {
	m := &migration{ctx: ctx, app: a, groups: map[string][]string{}, aliases: map[string]int{}, report: MigrationReport{Issues: []string{}}}
	a.lockReady()
	m.db = a.db
	a.mu.Unlock()
	if m.db == nil || m.db.Initialize() != nil {
		return m.report, errLibrary
	}
	root, err := os.OpenRoot(folder)
	if err != nil {
		return m.report, errors.New("이전 보관함을 열 수 없습니다.")
	}
	defer root.Close()
	m.root = root
	papers, folders, err := m.index()
	if err != nil {
		return m.report, err
	}
	if len(papers) > 0 {
		m.engine, err = pdf.New()
		if err != nil {
			return m.report, err
		}
		defer m.engine.Close()
	}
	if err = m.mergeFolders(folders); err != nil {
		return m.report, err
	}
	if !m.win {
		m.loadGlossary()
		m.loadDrafts()
	}
	for _, p := range papers {
		m.aliases[strings.ToLower(p.ID)]++
		if p.MarkKey != "" && !strings.EqualFold(p.MarkKey, p.ID) {
			m.aliases[strings.ToLower(p.MarkKey)]++
		}
	}
	// The oldest entry goes in first to preserve the reader's recent order.
	for i := len(papers) - 1; i >= 0; i-- {
		if ctx.Err() != nil {
			return m.report, ctx.Err()
		}
		p := papers[i]
		p.ID = strings.ToLower(p.ID)
		m.label = fmt.Sprintf("%d번째 논문 · ", i+1)
		if paperKey.MatchString(p.ID) {
			m.label = p.ID[:8] + " · "
		}
		if !m.paper(p) {
			m.report.Skipped++
		}
	}
	m.label = ""
	m.mergeGroups()
	if m.omitted > 0 {
		m.report.Issues = append(m.report.Issues, fmt.Sprintf("추가 확인 사항 %d건은 생략했습니다.", m.omitted))
	}
	return m.report, nil
}

func (m *migration) issue(text string) {
	if len(m.report.Issues) < 100 {
		m.report.Issues = append(m.report.Issues, m.label+text)
	} else {
		m.omitted++
	}
}
func (m *migration) index() ([]legacyPaper, []legacyFolder, error) {
	var old struct {
		Papers  []json.RawMessage
		Folders []legacyFolder
	}
	b, err := readLegacy(m.root, "Library-v1.json", 32<<20)
	corrupt := errors.New("보관함 목록의 형식과 크기를 확인해 주세요.")
	if errors.Is(err, fs.ErrNotExist) {
		b, err = readLegacy(m.root, "library.dat", 32<<20)
		if err != nil {
			return nil, nil, errors.New("Library-v1.json 또는 library.dat가 있는 이전 보관함 폴더를 선택해 주세요.")
		}
		m.win = true
		var w struct {
			Papers  []json.RawMessage
			Folders []string
		}
		if json.Unmarshal(b, &w) != nil {
			return nil, nil, corrupt
		}
		old.Papers = w.Papers
		for _, n := range w.Folders {
			old.Folders = append(old.Folders, winFolder(n))
		}
		m.cacheFiles = map[string][]string{}
		names, err := legacyList(m.root, ".")
		if err != nil {
			return nil, nil, corrupt
		}
		for _, name := range names {
			if parts := winTranslations.FindStringSubmatch(name); parts != nil {
				m.cacheFiles[parts[1]] = append(m.cacheFiles[parts[1]], name)
			}
		}
	} else if err != nil || json.Unmarshal(b, &old) != nil {
		return nil, nil, corrupt
	}
	if old.Papers == nil || len(old.Papers) > 100000 || len(old.Folders) > 10000 {
		return nil, nil, corrupt
	}
	var papers []legacyPaper
	for i, raw := range old.Papers {
		var p legacyPaper
		if json.Unmarshal(raw, &p) != nil {
			m.report.Skipped++
			m.issue(fmt.Sprintf("%d번째 논문의 목록 형식을 확인하세요.", i+1))
			continue
		}
		if m.win && strings.TrimSpace(p.Folder) != "" {
			f := winFolder(p.Folder)
			p.FolderID = f.ID
			old.Folders = append(old.Folders, f)
		}
		papers = append(papers, p)
	}
	return papers, old.Folders, nil
}
func winFolder(name string) legacyFolder {
	n := strings.TrimSpace(name)
	return legacyFolder{ID: digest([]byte("legacy-folder:" + n)), Name: n}
}

func (m *migration) paper(p legacyPaper) bool {
	if !paperKey.MatchString(p.ID) {
		m.issue("논문 식별자가 유효하지 않습니다.")
		return false
	}
	existing, err := m.db.Get(p.ID)
	supplement := err == nil
	if supplement && m.win {
		return false
	}
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		m.issue("통합 보관함을 확인할 수 없습니다.")
		return false
	}
	path, b, err := m.original(p)
	if err != nil && supplement {
		// The same content may have been relinked in the new reader. Never
		// register a path from the old catalog over that newer link.
		p.URL = (&url.URL{Scheme: "file", Path: filepath.ToSlash(existing.Path)}).String()
		path, b, err = m.original(p)
	}
	if err != nil {
		m.issue(err.Error())
		return false
	}
	count, err := m.engine.Open(b)
	if err != nil || count < 1 || p.Count != count {
		m.issue("원본 PDF의 쪽수 또는 읽기 권한을 확인하세요.")
		return false
	}
	if supplement {
		// Only fill missing translations. Keep the reader's newer edits,
		// reading position, file link, and any deliberately deleted marks.
		item := library.ImportedPaper{Paper: existing, Data: map[string]string{}}
		if count != existing.Pages || m.translations(&item) == 0 || m.ctx.Err() != nil {
			return false
		}
		m.app.mu.Lock()
		defer m.app.mu.Unlock()
		if m.db != m.app.db {
			m.issue("보관함이 변경되었습니다.")
			return false
		}
		added, err := m.db.SupplementTranslations(item)
		if err != nil {
			m.issue("이전 번역을 추가하지 못했습니다.")
			return false
		}
		if added > 0 && m.app.current == p.ID {
			m.app.loadApplePages()
		}
		m.report.Translations += added
		return added > 0
	}
	page := p.Page
	meta := p.Entry.Metadata
	if m.win {
		meta = p.Info.Metadata
		if meta.Authors == "" {
			meta.Authors = p.Info.Author
		}
	} else {
		page++
		if meta.Authors == "" {
			meta.Authors = p.Author
		}
		if meta.DOI == "" {
			meta.DOI = p.DOI
		}
	}
	if page < 1 || page > count {
		m.issue("마지막 읽은 위치가 유효하지 않아 첫 쪽으로 설정했습니다.")
		page = 1
	}
	if strings.TrimSpace(meta.Title) == "" {
		meta.Title = strings.TrimSpace(p.Title)
	}
	if meta.Title == "" {
		meta.Title = filepath.Base(path)
	}
	item := library.ImportedPaper{Paper: library.Paper{ID: p.ID, Title: meta.Title, Path: path, Pages: count, Page: page}, Metadata: meta, Data: map[string]string{}}
	folders := []string{}
	for _, id := range append([]string{p.FolderID}, p.AdditionalFolderIDs...) {
		if id == "" {
			continue
		}
		if !m.folders[id] {
			m.issue("찾을 수 없는 폴더 연결을 건너뛰었습니다.")
			continue
		}
		if !slices.Contains(folders, id) {
			folders = append(folders, id)
		}
	}
	if len(folders)+len(p.Tags) > 0 {
		item.Data["organization"] = legacyJSON(map[string][]string{"folderIDs": folders, "tags": append([]string{}, p.Tags...)})
	}
	read := []int{}
	for _, n := range p.ReadPages {
		if n >= 0 && n < count {
			read = append(read, n+1)
		} else {
			m.issue("범위를 벗어난 읽음 표시가 있습니다.")
		}
	}
	if len(read) > 0 {
		slices.Sort(read)
		item.Data["reading"] = legacyJSON(map[string][]int{"readPages": slices.Compact(read)})
	}
	if p.StudyCategory != "" || p.StudyNote != "" || p.Entry.Checked {
		fields := map[string]string{"category": p.StudyCategory, "note": p.StudyNote}
		if p.Entry.Checked {
			fields["verified"] = legacyFingerprint(meta)
		}
		item.Data["evidence"] = legacyJSON(fields)
	}
	var marks []Mark
	if m.win {
		item.Paper.Memo, marks = m.windowsNotes(p)
	} else {
		item.Paper.Memo = m.memo(p.ID)
		marks = m.macMarks(p)
	}
	if len(marks) > 0 {
		item.Data["marks"] = legacyJSON(marks)
	}
	translations := m.translations(&item)
	if m.ctx.Err() != nil {
		return false
	}
	m.app.mu.Lock()
	defer m.app.mu.Unlock()
	if m.db != m.app.db {
		m.issue("보관함이 변경되었습니다.")
		return false
	}
	ok, err := m.db.ImportPaper(item)
	if err != nil {
		m.issue("저장 공간, 자료 형식 또는 크기 제한으로 논문을 가져오지 못했습니다.")
		return false
	}
	if !ok {
		return false
	}
	m.report.Added++
	if item.Paper.Memo != "" {
		m.report.Memos++
	}
	m.report.Marks += len(marks)
	m.report.Translations += translations
	if p.CitationGroup != "" {
		key := strings.ToLower(p.CitationGroup)
		m.groups[key] = append(m.groups[key], p.ID)
	}
	return true
}

func legacyJSON(v any) string { b, _ := json.Marshal(v); return string(b) }

func (m *migration) memo(id string) string {
	for _, dir := range []string{"MemoDrafts", "Memos"} {
		b, err := readLegacy(m.root, dir+"/"+id+".txt", legacyMaxData)
		if errors.Is(err, fs.ErrNotExist) {
			continue
		}
		if err != nil || !utf8.Valid(b) {
			m.issue("메모 또는 임시 저장본을 읽을 수 없습니다.")
			continue
		}
		return string(b)
	}
	return ""
}
