package library

import (
	"cmp"
	"database/sql"
	"errors"
	"path/filepath"
	"strings"
)

type Metadata struct {
	Title   string `json:"title"`
	Authors string `json:"authors"`
	Year    string `json:"year"`
	Journal string `json:"journal"`
	Volume  string `json:"volume"`
	Issue   string `json:"issue"`
	Pages   string `json:"pages"`
	DOI     string `json:"doi"`
}

// Title is kept in papers so catalog entries and citation data cannot diverge.
// The optional row also marks a title as user-edited on future PDF relinks.
const metadataSchema = `
CREATE TABLE IF NOT EXISTS metadata (
    paper_id TEXT PRIMARY KEY COLLATE NOCASE REFERENCES papers(id) ON DELETE CASCADE,
    authors TEXT NOT NULL,
    year TEXT NOT NULL,
    journal TEXT NOT NULL,
    volume TEXT NOT NULL,
    issue TEXT NOT NULL,
    pages TEXT NOT NULL,
    doi TEXT NOT NULL
) STRICT, WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS metadata_scan (
    paper_id TEXT PRIMARY KEY COLLATE NOCASE REFERENCES papers(id) ON DELETE CASCADE
) STRICT, WITHOUT ROWID;`

const metadataQuery = `
        SELECT p.title, coalesce(m.authors,''), coalesce(m.year,''), coalesce(m.journal,''),
            coalesce(m.volume,''), coalesce(m.issue,''), coalesce(m.pages,''), coalesce(m.doi,''),
            p.path, m.paper_id IS NOT NULL
        FROM papers p LEFT JOIN metadata m ON p.id=m.paper_id
        WHERE p.id=?`

func scanMetadata(row *sql.Row) (m Metadata, path string, edited bool, err error) {
	err = row.Scan(&m.Title, &m.Authors, &m.Year, &m.Journal, &m.Volume, &m.Issue, &m.Pages, &m.DOI, &path, &edited)
	return
}

func (s *Store) Metadata(id string) (Metadata, error) {
	m, _, _, err := scanMetadata(s.db.QueryRow(metadataQuery, id))
	return m, err
}

func (s *Store) SaveMetadata(id string, m Metadata) error {
	title := strings.TrimSpace(m.Title)
	if title == "" {
		return errors.New("논문 제목을 입력해 주세요.")
	}
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	m.Title = title
	if err = writeMetadata(tx, id, m); err != nil {
		return err
	}
	return tx.Commit()
}

func writeMetadata(tx *sql.Tx, id string, m Metadata) error {
	if _, err := tx.Exec(`
        INSERT INTO metadata(paper_id,authors,year,journal,volume,issue,pages,doi)
        VALUES(?,?,?,?,?,?,?,?)
        ON CONFLICT(paper_id) DO UPDATE SET
            authors=excluded.authors,year=excluded.year,journal=excluded.journal,
            volume=excluded.volume,issue=excluded.issue,pages=excluded.pages,doi=excluded.doi`,
		id, m.Authors, m.Year, m.Journal, m.Volume, m.Issue, m.Pages, m.DOI); err != nil {
		return err
	}
	_, err := tx.Exec("UPDATE papers SET title=? WHERE id=?", m.Title, id)
	return err
}

func (s *Store) PendingMetadata() ([]Paper, error) {
	rows, err := s.db.Query(`SELECT id,path FROM papers p
        WHERE id!='demo' AND NOT EXISTS(SELECT 1 FROM metadata_scan WHERE paper_id=p.id)
        ORDER BY opened DESC`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var result []Paper
	for rows.Next() {
		var p Paper
		if err = rows.Scan(&p.ID, &p.Path); err != nil {
			return nil, err
		}
		result = append(result, p)
	}
	return result, rows.Err()
}

// Fill blanks once per document. Read the current values in the transaction
// because the user may have edited the record while PDFium was working.
func (s *Store) FillMetadata(id string, suggestion Metadata) (Metadata, bool, error) {
	tx, err := s.db.Begin()
	if err != nil {
		return Metadata{}, false, err
	}
	defer tx.Rollback()
	current, path, edited, err := scanMetadata(tx.QueryRow(metadataQuery, id))
	if err != nil {
		return current, false, err
	}
	result, err := tx.Exec("INSERT OR IGNORE INTO metadata_scan(paper_id) VALUES(?)", id)
	if err != nil {
		return current, false, err
	}
	if n, err := result.RowsAffected(); err != nil || n == 0 {
		return current, false, err
	}
	next := current.WithMissing(suggestion)
	name := filepath.Base(path)
	if !edited && current.Title == strings.TrimSuffix(name, filepath.Ext(name)) && suggestion.Title != "" {
		next.Title = suggestion.Title
	}
	if next != current {
		if err = writeMetadata(tx, id, next); err != nil {
			return current, false, err
		}
	}
	if err = tx.Commit(); err != nil {
		return current, false, err
	}
	return next, next != current, nil
}

func (m Metadata) WithMissing(other Metadata) Metadata {
	if m.DOI != "" && other.DOI != "" && !strings.EqualFold(m.DOI, other.DOI) {
		return m
	}
	m.Authors = cmp.Or(m.Authors, other.Authors)
	m.DOI = cmp.Or(m.DOI, other.DOI)
	m.Journal = cmp.Or(m.Journal, other.Journal)
	m.Year = cmp.Or(m.Year, other.Year)
	m.Volume = cmp.Or(m.Volume, other.Volume)
	m.Issue = cmp.Or(m.Issue, other.Issue)
	m.Pages = cmp.Or(m.Pages, other.Pages)
	return m
}
