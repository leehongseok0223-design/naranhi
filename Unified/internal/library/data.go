package library

import (
	"database/sql"
	"encoding/json"
	"errors"
)

// Separate per-paper data from workspace-wide drafts. Deleting a paper must
// remove the former and leave manuscripts referencing that paper intact.
func (s *Store) Initialize() error {
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err = tx.Exec(`CREATE TABLE IF NOT EXISTS workspace_data (
       scope TEXT PRIMARY KEY, body TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS paper_data (
       scope TEXT NOT NULL,
       paper_id TEXT COLLATE NOCASE REFERENCES papers(id) ON DELETE CASCADE,
       body TEXT NOT NULL, PRIMARY KEY(scope,paper_id)
    ) STRICT, WITHOUT ROWID;`); err != nil {
		return err
	}
	// Never repopulate a catalog the reader deliberately emptied.
	inserted, err := tx.Exec("INSERT OR IGNORE INTO workspace_data VALUES('initialized','true')")
	if err != nil {
		return err
	}
	if n, _ := inserted.RowsAffected(); n == 1 {
		if _, err = tx.Exec(`INSERT INTO papers(id,path,title,pages,opened)
          SELECT 'demo','','Reading Time and Recall',3,1 WHERE NOT EXISTS(SELECT 1 FROM papers)`); err != nil {
			return err
		}
	}
	return tx.Commit()
}

func allowed(scope, id string) bool {
	switch scope {
	case "evidence", "marks", "reading", "organization", "review", "regions", "legacy":
		return id != ""
	case "writing", "folders", "review-project", "preferences", "duplicates":
		return id == ""
	}
	return false
}

func (s *Store) Data(scope, id string) (string, error) {
	if !allowed(scope, id) {
		return "", errors.New("잘못된 저장 항목입니다.")
	}
	var b string
	var err error
	if id == "" {
		err = s.db.QueryRow("SELECT body FROM workspace_data WHERE scope=?", scope).Scan(&b)
	} else {
		err = s.db.QueryRow("SELECT body FROM paper_data WHERE scope=? AND paper_id=?", scope, id).Scan(&b)
	}
	if errors.Is(err, sql.ErrNoRows) {
		return "", nil
	}
	return b, err
}

func (s *Store) SetData(scope, id, b string) error {
	limit := 8 << 20
	if scope == "writing" {
		limit = 32 << 20
	}
	if scope == "marks" {
		limit = 64 << 20
	}
	if !allowed(scope, id) || len(b) > limit || !json.Valid([]byte(b)) {
		return errors.New("저장 형식이나 크기를 확인해 주세요.")
	}
	if id == "" {
		_, err := s.db.Exec(`INSERT INTO workspace_data VALUES(?,?) ON CONFLICT(scope)
              DO UPDATE SET body=excluded.body`, scope, b)
		return err
	}
	return s.update(`INSERT INTO paper_data VALUES(?,?,?) ON CONFLICT(scope,paper_id)
        DO UPDATE SET body=excluded.body`, scope, id, b)
}

func (s *Store) Usage(id string) (int64, error) {
	var n int64
	err := s.db.QueryRow(`SELECT
      (SELECT coalesce(sum(length(CAST(body AS BLOB))),0) FROM translations WHERE paper_id=?) +
      (SELECT coalesce(sum(length(CAST(body AS BLOB))),0) FROM paper_data WHERE paper_id=?) +
      (SELECT length(CAST(memo AS BLOB)) FROM papers WHERE id=?)`, id, id, id).Scan(&n)
	return n, err
}
