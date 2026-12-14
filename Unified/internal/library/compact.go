package library

import (
	"bytes"
	"compress/zlib"
	"encoding/base64"
	"errors"
	"io"
	"strings"
)

// Keep old plain TEXT rows readable and never store a full-page bitmap.
// A versioned text envelope works with the original STRICT SQLite schema.
const zPrefix = "\x1fNRZ1:"
const textPrefix = "\x1fNRT1:"
const maxExpanded = 16 << 20

func pack(body string) string {
	if len(body) >= 1024 && len(body) <= maxExpanded {
		var buf bytes.Buffer
		w := zlib.NewWriter(&buf)
		_, _ = io.WriteString(w, body)
		if w.Close() == nil && len(zPrefix)+base64.RawStdEncoding.EncodedLen(buf.Len()) < len(body)*9/10 {
			return zPrefix + base64.RawStdEncoding.EncodeToString(buf.Bytes())
		}
	}
	if strings.HasPrefix(body, zPrefix) || strings.HasPrefix(body, textPrefix) {
		return textPrefix + body
	}
	return body
}

func unpack(raw string) (string, error) {
	encoded, ok := strings.CutPrefix(raw, zPrefix)
	if !ok {
		return strings.TrimPrefix(raw, textPrefix), nil
	}
	malformed := errors.New("저장된 번역을 압축 해제할 수 없습니다.")
	z, err := zlib.NewReader(base64.NewDecoder(base64.RawStdEncoding, strings.NewReader(encoded)))
	if err != nil {
		return "", malformed
	}
	defer z.Close()
	buf, err := io.ReadAll(io.LimitReader(z, maxExpanded+1))
	if err != nil || len(buf) > maxExpanded {
		return "", malformed
	}
	return string(buf), nil
}

// An explicit cleanup can shrink records from earlier versions. Read one
// paper and page at a time and leave all logical keys, user notes and marks intact.
func (s *Store) Compact() error {
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	rows, err := tx.Query("SELECT paper_id,page,provider,source_hash FROM translations WHERE length(CAST(body AS BLOB))>=1024 AND substr(body,1,6) NOT IN(?,?)", zPrefix, textPrefix)
	if err != nil {
		return err
	}
	type key struct {
		id, provider, hash string
		page               int
	}
	var keys []key
	for rows.Next() {
		var k key
		if err := rows.Scan(&k.id, &k.page, &k.provider, &k.hash); err != nil {
			rows.Close()
			return err
		}
		keys = append(keys, k)
	}
	if err := rows.Close(); err != nil {
		return err
	}
	if err := rows.Err(); err != nil {
		return err
	}
	const match = " WHERE paper_id=? AND page=? AND provider=? AND source_hash=?"
	for _, k := range keys {
		var body string
		if err := tx.QueryRow("SELECT body FROM translations"+match, k.id, k.page, k.provider, k.hash).Scan(&body); err != nil {
			return err
		}
		if v := pack(body); v != body {
			if _, err := tx.Exec("UPDATE translations SET body=?"+match, v, k.id, k.page, k.provider, k.hash); err != nil {
				return err
			}
		}
	}
	if err := tx.Commit(); err != nil {
		return err
	}
	_, err = s.db.Exec("VACUUM")
	return err
}
