// Package library owns the unified reader's local SQLite catalog.
// A paper points to an existing PDF. No operation writes to a PDF path.
package library

import (
	"database/sql"
	"encoding/hex"
	"errors"
	"net/url"
	"os"
	"path/filepath"
	"strings"

	_ "modernc.org/sqlite"
)

type Paper struct {
	ID       string `json:"id"`
	Title    string `json:"title"`
	Filename string `json:"filename"`
	Path     string `json:"-"`
	Memo     string `json:"memo"`
	Page     int    `json:"page"`
	Pages    int    `json:"pages"`
}

type Store struct {
	db *sql.DB
}

const (
	applicationID = 0x4e524c42 // NRLB
	schemaVersion = 1
)

const schema = `
CREATE TABLE papers (
	id TEXT PRIMARY KEY COLLATE NOCASE,
	path TEXT NOT NULL,
	title TEXT NOT NULL,
	memo TEXT NOT NULL DEFAULT '',
	page INTEGER NOT NULL DEFAULT 1 CHECK(page BETWEEN 1 AND pages),
	pages INTEGER NOT NULL CHECK(pages >= 1),
	opened INTEGER NOT NULL
) STRICT;
CREATE INDEX recent ON papers(opened DESC);

CREATE TABLE translations (
	paper_id TEXT COLLATE NOCASE REFERENCES papers(id) ON DELETE CASCADE,
	page INTEGER NOT NULL CHECK(page >= 1),
	provider TEXT NOT NULL,
	source_hash TEXT NOT NULL,
	body TEXT NOT NULL,
	PRIMARY KEY(paper_id, page, provider, source_hash)
) STRICT, WITHOUT ROWID;
PRAGMA application_id = 0x4e524c42;
PRAGMA user_version = 1;
`

func Open(dbPath string) (*Store, error) {
	return connectCatalog(dbPath, false)
}

func connectCatalog(dbPath string, existing bool) (*Store, error) {
	if dbPath == "" {
		return nil, errors.New("보관함 경로가 비어 있습니다.")
	}
	dsn := dbPath
	if dbPath != ":memory:" {
		path, err := filepath.Abs(dbPath)
		if err != nil {
			return nil, err
		}
		if !existing {
			if err := os.MkdirAll(filepath.Dir(path), 0700); err != nil {
				return nil, err
			}
			// Give a new catalog owner-only permissions without changing an existing file.
			f, err := os.OpenFile(path, os.O_CREATE|os.O_EXCL|os.O_RDWR, 0600)
			if err == nil {
				if err := f.Close(); err != nil {
					return nil, err
				}
			} else if !os.IsExist(err) {
				return nil, err
			}
		}
		if info, err := os.Lstat(path); err != nil {
			return nil, err
		} else if !info.Mode().IsRegular() {
			return nil, errors.New("보관함 경로가 일반 파일이 아닙니다.")
		}
		// Escape filenames containing ?, # or % and use file:///C:/... on Windows.
		path = filepath.ToSlash(path)
		if !strings.HasPrefix(path, "/") {
			path = "/" + path
		}
		dsn = (&url.URL{Scheme: "file", Path: path}).String()
	}
	dsn += "?_foreign_keys=on&_busy_timeout=5000&_txlock=immediate&_pragma=trusted_schema(OFF)"
	if existing {
		dsn += "&mode=rw"
	}
	db, err := sql.Open("sqlite", dsn)
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(1)
	if existing {
		if err := checkSnapshot(db); err != nil {
			db.Close()
			return nil, err
		}
	}
	if err := initialize(db); err != nil {
		db.Close()
		return nil, err
	}
	return &Store{db: db}, nil
}

func initialize(db *sql.DB) error {
	tx, err := db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	var app, version int
	if err := tx.QueryRow("PRAGMA application_id").Scan(&app); err != nil {
		return err
	}
	if err := tx.QueryRow("PRAGMA user_version").Scan(&version); err != nil {
		return err
	}
	if app != applicationID || version != schemaVersion {
		var empty bool
		if err := tx.QueryRow("SELECT NOT EXISTS(SELECT 1 FROM sqlite_schema)").Scan(&empty); err != nil {
			return err
		}
		if app != 0 || version != 0 || !empty {
			return errors.New("이 버전에서 열 수 없는 보관함입니다.")
		}
		if _, err := tx.Exec(schema); err != nil {
			return err
		}
	}
	if _, err := tx.Exec(metadataSchema); err != nil {
		return err
	}
	return tx.Commit()
}

func (s *Store) Close() error { return s.db.Close() }

const columns = "id, title, path, memo, page, pages"

func scanPaper(row interface{ Scan(...any) error }) (Paper, error) {
	var p Paper
	err := row.Scan(&p.ID, &p.Title, &p.Path, &p.Memo, &p.Page, &p.Pages)
	if err == nil && p.Path != "" {
		p.Filename = filepath.Base(p.Path)
	}
	return p, err
}

func (s *Store) List() ([]Paper, error) {
	rows, err := s.db.Query("SELECT " + columns + " FROM papers ORDER BY opened DESC")
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	list := []Paper{}
	for rows.Next() {
		p, err := scanPaper(rows)
		if err != nil {
			return nil, err
		}
		list = append(list, p)
	}
	return list, rows.Err()
}

func (s *Store) Get(id string) (Paper, error) {
	return scanPaper(s.db.QueryRow("SELECT "+columns+" FROM papers WHERE id=?", id))
}

// Register inserts or relinks the same content. Never replace an existing row,
// because a replacement would cascade-delete its translations.
func (s *Store) Register(id, path, title string, pages int) (Paper, error) {
	if id != "demo" {
		if len(id) != 64 || path == "" {
			return Paper{}, errors.New("논문 식별자 또는 경로를 확인하세요.")
		}
		if _, err := hex.DecodeString(id); err != nil {
			return Paper{}, errors.New("논문 식별자가 잘못되었습니다.")
		}
		id = strings.ToLower(id)
	}
	if pages < 1 {
		return Paper{}, errors.New("논문에 표시할 쪽이 없습니다.")
	}
	return scanPaper(s.db.QueryRow(`
		INSERT INTO papers(id,path,title,pages,opened)
		VALUES(?,?,?,?,(SELECT coalesce(max(opened),0)+1 FROM papers))
		ON CONFLICT(id) DO UPDATE SET
			path=excluded.path, pages=excluded.pages,
			title=CASE WHEN EXISTS(SELECT 1 FROM metadata WHERE paper_id=excluded.id)
				THEN papers.title ELSE excluded.title END,
			page=min(page,excluded.pages), opened=excluded.opened
		RETURNING `+columns, id, path, title, pages))
}

// Reject a stale write from a previously closed or deleted document.
func (s *Store) update(query string, args ...any) error {
	result, err := s.db.Exec(query, args...)
	if err != nil {
		return err
	}
	n, err := result.RowsAffected()
	if err == nil && n == 0 {
		return sql.ErrNoRows
	}
	return err
}

func (s *Store) SetPage(id string, page int) error {
	return s.update(`UPDATE papers SET page=?,
		opened=(SELECT max(opened)+1 FROM papers)
		WHERE id=? AND ? BETWEEN 1 AND pages`, page, id, page)
}

func (s *Store) SetMemo(id, memo string) error {
	return s.update("UPDATE papers SET memo=? WHERE id=?", memo, id)
}

func (s *Store) Remove(id string) error {
	return s.update("DELETE FROM papers WHERE id=?", id)
}

// Translation is keyed to the exact provider and source revision. The caller
// includes language direction and any translation options in the cache key.
func (s *Store) Translation(id string, page int, provider, sourceHash string) (string, error) {
	var body string
	err := s.db.QueryRow(`SELECT body FROM translations t
		JOIN papers p ON p.id=t.paper_id AND t.page<=p.pages
		WHERE t.paper_id=? AND t.page=? AND provider=? AND source_hash=?`,
		id, page, provider, sourceHash).Scan(&body)
	if errors.Is(err, sql.ErrNoRows) {
		return "", nil
	}
	if err != nil {
		return "", err
	}
	return unpack(body)
}

func (s *Store) SaveTranslation(id string, page int, provider, sourceHash, body string) error {
	if strings.TrimSpace(provider) == "" || strings.TrimSpace(sourceHash) == "" || strings.TrimSpace(body) == "" {
		return errors.New("번역 서비스, 원문 식별자 또는 번역문이 비어 있습니다.")
	}
	return s.update(`
		INSERT INTO translations(paper_id,page,provider,source_hash,body)
		SELECT id,?,?,?,? FROM papers WHERE id=? AND ? BETWEEN 1 AND pages
		ON CONFLICT(paper_id,page,provider,source_hash) DO UPDATE SET body=excluded.body`,
		page, provider, sourceHash, pack(body), id, page)
}
