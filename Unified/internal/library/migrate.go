package library

import (
	"encoding/hex"
	"encoding/json"
	"errors"
)

// ImportedPaper is a validated, content-addressed snapshot. Nothing is
// published until the paper, its notes, and all its child rows have committed.
type ImportedPaper struct {
	Paper        Paper
	Metadata     Metadata
	Data         map[string]string
	Translations []ImportedTranslation
}
type ImportedTranslation struct {
	Page                int
	Service, Hash, Text string
}

func (s *Store) ImportPaper(item ImportedPaper) (bool, error) {
	return s.importPaper(item, "")
}

// SaveRelated registers a scanned download and keeps the current paper first
// in the recent list. The reader resumes the first item on next startup.
func (s *Store) SaveRelated(p Paper, m Metadata, current string) (bool, error) {
	return s.importPaper(ImportedPaper{Paper: p, Metadata: m}, current)
}

func (s *Store) importPaper(item ImportedPaper, current string) (bool, error) {
	p := item.Paper
	if _, err := hex.DecodeString(p.ID); err != nil || len(p.ID) != 64 || p.Path == "" || p.Title == "" || p.Page < 1 || p.Page > p.Pages {
		return false, errors.New("잘못된 이전 문헌 정보입니다.")
	}
	tx, err := s.db.Begin()
	if err != nil {
		return false, err
	}
	defer tx.Rollback()
	// A relink here could silently erase an edit or restore a removed mark.
	result, err := tx.Exec(`INSERT INTO papers(id,path,title,memo,page,pages,opened)
 VALUES(?,?,?,?,?,?,(SELECT coalesce(max(opened),0)+1 FROM papers)) ON CONFLICT(id) DO NOTHING`,
		p.ID, p.Path, p.Title, p.Memo, p.Page, p.Pages)
	if err != nil {
		return false, err
	}
	if n, err := result.RowsAffected(); err != nil || n == 0 {
		return false, err
	}
	if current != "" {
		// Background saves already read the PDF before adding it. Skipping a
		// second scan at startup also preserves intentionally cleared fields.
		if _, err := tx.Exec("INSERT INTO metadata_scan(paper_id) VALUES(?)", p.ID); err != nil {
			return false, err
		}
		if _, err := tx.Exec("UPDATE papers SET opened=(SELECT max(opened)+1 FROM papers) WHERE id=?", current); err != nil {
			return false, err
		}
	}
	m := item.Metadata
	if _, err := tx.Exec(`INSERT INTO metadata(paper_id,authors,year,journal,volume,issue,pages,doi) VALUES(?,?,?,?,?,?,?,?)`,
		p.ID, m.Authors, m.Year, m.Journal, m.Volume, m.Issue, m.Pages, m.DOI); err != nil {
		return false, err
	}
	for scope, body := range item.Data {
		limit := 8 << 20
		if scope == "marks" {
			limit = 64 << 20
		}
		if !allowed(scope, p.ID) || len(body) > limit || !json.Valid([]byte(body)) {
			return false, errors.New("가져올 자료 형식이나 크기를 확인하세요.")
		}
		if _, err := tx.Exec("INSERT INTO paper_data(scope,paper_id,body) VALUES(?,?,?)", scope, p.ID, body); err != nil {
			return false, err
		}
	}
	for _, row := range item.Translations {
		if row.Page < 1 || row.Page > p.Pages || row.Service == "" || row.Hash == "" || row.Text == "" {
			return false, errors.New("이전 번역 쪽이 유효하지 않습니다.")
		}
		if _, err := tx.Exec("INSERT INTO translations(paper_id,page,provider,source_hash,body) VALUES(?,?,?,?,?)", p.ID, row.Page, row.Service, row.Hash, pack(row.Text)); err != nil {
			return false, err
		}
	}
	return true, tx.Commit()
}

// SupplementTranslations handles a PDF opened before its old Mac library
// was imported. Only add missing cache entries. Keep existing versions and
// the rest of the document unchanged, even on a repeated import.
func (s *Store) SupplementTranslations(item ImportedPaper) (int, error) {
	p := item.Paper
	raw := item.Data["legacy"]
	if raw == "" {
		return 0, nil
	}
	var incoming map[int]string
	if err := json.Unmarshal([]byte(raw), &incoming); err != nil {
		return 0, err
	}
	tx, err := s.db.Begin()
	if err != nil {
		return 0, err
	}
	defer tx.Rollback()
	var previous string
	if err := tx.QueryRow(`SELECT coalesce((SELECT body FROM paper_data
 WHERE scope='legacy' AND paper_id=p.id),'{}') FROM papers p WHERE p.id=? AND p.pages=?`,
		p.ID, p.Pages).Scan(&previous); err != nil {
		return 0, err
	}
	var archive map[int]string
	if err := json.Unmarshal([]byte(previous), &archive); err != nil || archive == nil {
		return 0, errors.New("이전 번역 기록을 확인할 수 없습니다.")
	}
	added := map[int]bool{}
	for n, body := range incoming {
		if n < 1 || n > p.Pages || body == "" {
			return 0, errors.New("이전 번역 쪽 번호가 올바르지 않습니다.")
		}
		if archive[n] == "" {
			archive[n] = body
			added[n] = true
		}
	}
	if len(added) > 0 {
		b, err := json.Marshal(archive)
		if err != nil || len(b) > 8<<20 {
			return 0, errors.New("이전 번역 기록 크기를 확인하세요.")
		}
		if _, err := tx.Exec(`INSERT INTO paper_data(scope,paper_id,body) VALUES('legacy',?,?)
 ON CONFLICT(scope,paper_id) DO UPDATE SET body=excluded.body`, p.ID, string(b)); err != nil {
			return 0, err
		}
	}
	for _, row := range item.Translations {
		if row.Page < 1 || row.Page > p.Pages || row.Service == "" || row.Hash == "" || row.Text == "" {
			return 0, errors.New("이전 번역 쪽이 유효하지 않습니다.")
		}
		result, err := tx.Exec(`INSERT INTO translations(paper_id,page,provider,source_hash,body)
 VALUES(?,?,?,?,?) ON CONFLICT DO NOTHING`, p.ID, row.Page, row.Service, row.Hash, pack(row.Text))
		if err != nil {
			return 0, err
		}
		n, err := result.RowsAffected()
		if err != nil {
			return 0, err
		}
		if n > 0 {
			added[row.Page] = true
		}
	}
	return len(added), tx.Commit()
}
