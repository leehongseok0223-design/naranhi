package main

import (
	"database/sql"
	"errors"
	"os"
	"path/filepath"

	"naranhi/unified/internal/library"
	"naranhi/unified/internal/pdf"
)

// SaveRelatedWork adds a public PDF without opening it in the reader or
// touching its translation queue, selection, memo or current page.
func (a *App) SaveRelatedWork(w Work) (library.Paper, error) {
	return a.saveRelatedWork(w, a.fetch)
}

func (a *App) saveRelatedWork(w Work, fetch workFetch) (library.Paper, error) {
	if a.isPrivate() {
		return library.Paper{}, blocked
	}
	if !publicURL(w.PDF) {
		return library.Paper{}, errNotPDF
	}
	w.Metadata.Title = truncate(flatten(w.Metadata.Title), 512)
	if w.Metadata.Title == "" {
		return library.Paper{}, errors.New("논문 제목을 확인해 주세요.")
	}
	// Keep the destination stable while awaiting the download, and limit
	// background imports to a single in-memory PDF. Reading remains unlocked.
	if !a.storage.TryLock() {
		return library.Paper{}, errors.New("보관함 작업이 끝나면 다시 저장해 주세요.")
	}
	defer a.storage.Unlock()
	a.lockReady()
	db, ctx := a.db, a.ctx
	a.mu.Unlock()
	if db == nil || ctx.Err() != nil {
		return library.Paper{}, errLibrary
	}
	data, err := fetch(w.PDF, maxPDF)
	if err != nil {
		return library.Paper{}, err
	}
	if a.isPrivate() {
		return library.Paper{}, blocked
	}
	if !validDownload(data) {
		return library.Paper{}, errNotPDF
	}
	id := digest(data)
	if prior, err := db.Get(id); err == nil {
		return prior, nil
	} else if !errors.Is(err, sql.ErrNoRows) {
		return library.Paper{}, errLibrary
	}

	// Validate the document with a temporary PDFium instance. FrontPage
	// extracts text and geometry only, without allocating the reader bitmaps.
	engine, err := pdf.New()
	if err != nil {
		return library.Paper{}, errors.New("PDF 엔진을 시작하지 못했습니다.")
	}
	defer engine.Close()
	pages, err := engine.Open(data)
	if err != nil {
		return library.Paper{}, errNotPDF
	}
	first, err := engine.FrontPage()
	if err != nil {
		return library.Paper{}, errNotPDF
	}
	m := w.Metadata.WithMissing(readMetadata(engine, first, pages))
	path, err := storeDownloadedPDF(id, data)
	if err != nil {
		return library.Paper{}, err
	}
	saved := false
	defer func() {
		if !saved {
			os.Remove(path)
		}
	}()
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.isPrivate() {
		return library.Paper{}, blocked
	}
	if a.db != db || ctx.Err() != nil {
		return library.Paper{}, errLibrary
	}
	p := library.Paper{ID: id, Title: m.Title, Path: path, Filename: filepath.Base(path), Page: 1, Pages: pages}
	saved, err = db.SaveRelated(p, m, a.current)
	if err != nil {
		return library.Paper{}, errLibrary
	}
	if !saved {
		// The reader may have opened the same file during validation.
		return db.Get(id)
	}
	return p, nil
}
