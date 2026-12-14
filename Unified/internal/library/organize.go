package library

import (
	"database/sql"
	"encoding/json"
	"errors"
	"reflect"
	"strings"
)

type Classification struct {
	FolderIDs []string `json:"folderIDs"`
	Tags      []string `json:"tags"`
}
type Collection struct {
	ID     string `json:"id"`
	Name   string `json:"name"`
	Parent string `json:"parentID,omitempty"`
}
type EntryState struct {
	Metadata     Metadata       `json:"meta"`
	Organization Classification `json:"organization"`
	Memo         string         `json:"memo"`
}
type Edit struct {
	ID     string     `json:"id"`
	Before EntryState `json:"before"`
	After  EntryState `json:"after"`
}
type BatchEdit struct {
	Before []Collection `json:"before"`
	After  []Collection `json:"after"`
	Edits  []Edit       `json:"edits"`
}

var conflict = errors.New("미리보기 이후 수정된 자료가 있습니다. 최신 내용을 확인해 주세요.")

// Commit a confirmed preview or its inverse as one operation. Compare with
// the persisted version so that an old receipt cannot overwrite later edits.
func (s *Store) ApplyBatch(b BatchEdit) error {
	invalid := errors.New("분류할 논문과 폴더를 다시 확인해 주세요.")
	if len(b.Edits) == 0 || len(b.Edits) > 100 || len(b.After) > 10000 {
		return invalid
	}
	folders := map[string]bool{}
	for _, f := range b.After {
		if f.ID == "" || folders[f.ID] || strings.TrimSpace(f.Name) == "" {
			return invalid
		}
		folders[f.ID] = true
	}
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	var raw string
	if err := tx.QueryRow("SELECT coalesce((SELECT body FROM workspace_data WHERE scope='folders'),'[]')").Scan(&raw); err != nil {
		return err
	}
	var saved []Collection
	if json.Unmarshal([]byte(raw), &saved) != nil || !reflect.DeepEqual(saved, b.Before) {
		return conflict
	}
	changed := map[string]bool{}
	for _, edit := range b.Edits {
		id, old, next := edit.ID, edit.Before, edit.After
		if changed[id] || len(next.Memo) > 8<<20 || strings.TrimSpace(next.Metadata.Title) == "" {
			return invalid
		}
		changed[id] = true
		meta, _, _, err := scanMetadata(tx.QueryRow(metadataQuery, id))
		if err != nil || meta != old.Metadata {
			return conflict
		}
		var memo string
		if err := tx.QueryRow("SELECT memo FROM papers WHERE id=?", id).Scan(&memo); err != nil || memo != old.Memo {
			return conflict
		}
		if err := tx.QueryRow("SELECT body FROM paper_data WHERE scope='organization' AND paper_id=?", id).Scan(&raw); errors.Is(err, sql.ErrNoRows) {
			raw = "{}"
		} else if err != nil {
			return err
		}
		savedOrg := Classification{[]string{}, []string{}}
		if json.Unmarshal([]byte(raw), &savedOrg) != nil || !reflect.DeepEqual(savedOrg, old.Organization) {
			return conflict
		}
		for _, f := range next.Organization.FolderIDs {
			if !folders[f] {
				return invalid
			}
		}
		if next.Metadata != meta {
			if err = writeMetadata(tx, id, next.Metadata); err != nil {
				return err
			}
		}
		if memo != next.Memo {
			if _, err = tx.Exec("UPDATE papers SET memo=? WHERE id=?", next.Memo, id); err != nil {
				return err
			}
		}
		if !reflect.DeepEqual(old.Organization, next.Organization) {
			data, _ := json.Marshal(next.Organization)
			if len(data) > 8<<20 {
				return invalid
			}
			if _, err = tx.Exec("INSERT INTO paper_data VALUES('organization',?,?) ON CONFLICT(scope,paper_id) DO UPDATE SET body=excluded.body", id, string(data)); err != nil {
				return err
			}
		}
	}
	if !reflect.DeepEqual(b.Before, b.After) {
		// Undo may remove only a folder that is still unused by other documents.
		for _, f := range b.Before {
			if folders[f.ID] {
				continue
			}
			var used bool
			err = tx.QueryRow("SELECT EXISTS(SELECT 1 FROM paper_data, json_each(paper_data.body,'$.folderIDs') j WHERE scope='organization' AND j.value=?)", f.ID).Scan(&used)
			if err != nil || used {
				return conflict
			}
		}
		data, _ := json.Marshal(b.After)
		if len(data) > 8<<20 {
			return invalid
		}
		if _, err = tx.Exec("INSERT INTO workspace_data VALUES('folders',?) ON CONFLICT(scope) DO UPDATE SET body=excluded.body", string(data)); err != nil {
			return err
		}
	}
	return tx.Commit()
}
