package main

import (
	"database/sql"
	"encoding/json"
	"errors"

	"naranhi/unified/internal/library"
	"naranhi/unified/internal/pdf"
)

func readMetadata(engine *pdf.Engine, first pdf.Page, pages int) library.Metadata {
	info := engine.Metadata()
	var second string
	if pages > 1 && (hasHangul.MatchString(info.Title) || hasHangul.MatchString(first.Text)) {
		if title, _ := koreanByline(frontLines(first.Text)); title == "" {
			second, _ = engine.Text(2)
		}
	}
	return importedMetadata(info, first, second)
}

// RefreshMetadata fills older records locally. A dedicated, single PDFium
// instance reads the opening text only. Don't hold the UI lock during I/O,
// change the current document, or mark an unavailable file as processed.
func (a *App) RefreshMetadata() (int, error) {
	if !a.metadataScan.TryLock() {
		return 0, nil
	}
	defer a.metadataScan.Unlock()
	a.lockReady()
	db, ctx := a.db, a.ctx
	a.mu.Unlock()
	if db == nil {
		return 0, errLibrary
	}
	papers, err := db.PendingMetadata()
	if err != nil {
		return 0, errLibrary
	}
	if len(papers) == 0 {
		return 0, nil
	}
	engine, err := pdf.New()
	if err != nil {
		return 0, errors.New("서지 정보를 읽을 PDF 엔진을 시작하지 못했습니다.")
	}
	defer engine.Close()
	changed := 0
	for _, p := range papers {
		if ctx.Err() != nil {
			break
		}
		data, err := bytesOf(p)
		if err != nil {
			continue
		}
		pages, err := engine.Open(data)
		if err != nil {
			continue
		}
		front, err := engine.FrontPage()
		if err != nil {
			continue
		}
		suggestion := readMetadata(engine, front, pages)
		a.mu.Lock()
		if a.db != db || ctx.Err() != nil {
			a.mu.Unlock()
			break
		}
		// A verified reference is deliberately frozen, including optional
		// blank fields. This also preserves its verification fingerprint.
		raw, err := db.Data("evidence", p.ID)
		if err != nil {
			a.mu.Unlock()
			return changed, errLibrary
		}
		var proof struct{ Verified string }
		if raw != "" && (json.Unmarshal([]byte(raw), &proof) != nil || proof.Verified != "") {
			suggestion = library.Metadata{}
		}
		_, updated, err := db.FillMetadata(p.ID, suggestion)
		a.mu.Unlock()
		if errors.Is(err, sql.ErrNoRows) {
			continue
		}
		if err != nil {
			return changed, errLibrary
		}
		if updated {
			changed++
		}
	}
	return changed, nil
}
