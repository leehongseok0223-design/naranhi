package main

import (
	"bytes"
	"crypto/sha256"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"testing/iotest"
)

const sourceFixture = "%PDF-1.7\noriginal\n%%EOF\n"

func renderedFixture(revision string) string {
	return "%PDF-1.7\n%Naranhi-Revision: " + revision + "\n1 0 obj\n한글\x00\xff\nendobj\n%%EOF\n"
}

func pdfRequest(t *testing.T, manager *driveManager, action, key, revision, data string, want int) *httptest.ResponseRecorder {
	t.Helper()
	r := httptest.NewRequest(http.MethodPost, "/pdf-"+action+"?key="+key, strings.NewReader(data))
	r.Header.Set("X-PDF-Revision", revision)
	r.Header.Set("X-Library", manager.current().ID)
	w := httptest.NewRecorder()
	manager.withLibrary(w, r, translatedPDF)
	if w.Code != want {
		t.Fatalf("%s key %q got %d, want %d", action, key, w.Code, want)
	}
	return w
}

func TestTranslatedPDF(t *testing.T) {
	root := t.TempDir()
	manager := &driveManager{home: root}
	id, revision, next := strings.Repeat("a", 64), strings.Repeat("b", 64), strings.Repeat("c", 64)
	key := id + "-codex_ko_pdf"
	path := filepath.Join(root, key+".pdf")
	pdf := renderedFixture(revision)
	pdfRequest(t, manager, "write", key, revision, pdf, 404)
	if err := os.WriteFile(filepath.Join(root, id+".dat"), []byte(sourceFixture), 0600); err != nil {
		t.Fatal(err)
	}
	for _, invalid := range []string{"", "../" + key, strings.ToUpper(id) + "-codex_ko_pdf", id + "-codex_ko_pages", id + "-other_ko_pdf", id + "-codex_xx_pdf", key + ".pdf"} {
		pdfRequest(t, manager, "write", invalid, revision, pdf, 400)
	}
	for _, invalid := range []string{"", revision[1:], strings.ToUpper(revision)} {
		pdfRequest(t, manager, "info", key, invalid, "", 400)
	}
	pdfRequest(t, manager, "info", key, revision, "", 204)
	pdfRequest(t, manager, "write", key, revision, pdf, 200)
	manager = &driveManager{home: root}
	if b, err := os.ReadFile(path); err != nil || string(b) != pdf {
		t.Fatal("persistent PDF", err)
	}
	if w := pdfRequest(t, manager, "info", key, revision, "", 200); w.Body.Len() != 0 {
		t.Fatal("unexpected info payload")
	}
	for _, action := range []string{"info", "read"} {
		if w := pdfRequest(t, manager, action, key, next, "", 204); w.Body.Len() != 0 {
			t.Fatal("returned stale revision")
		}
	}
	for _, bad := range []string{"", pdf, strings.Replace(renderedFixture(next), "1.7", "1.4", 1), strings.Replace(renderedFixture(next), "Revision", "Comment", 1), renderedFixture(next) + "junk", strings.TrimSuffix(renderedFixture(next), "%%EOF\n")} {
		pdfRequest(t, manager, "write", key, next, bad, 400)
	}
	r := httptest.NewRequest(http.MethodPost, "/pdf-write?key="+key, strings.NewReader(renderedFixture(next)))
	r.Header.Set("X-PDF-Revision", next)
	r.ContentLength = maxTranslatedPDF + 1
	w := httptest.NewRecorder()
	manager.withLibrary(w, r, translatedPDF)
	if w.Code != 413 {
		t.Fatal("oversize", w.Code)
	}
	r.Body = io.NopCloser(io.MultiReader(strings.NewReader(renderedFixture(next)), iotest.ErrReader(io.ErrUnexpectedEOF)))
	r.ContentLength = -1
	w = httptest.NewRecorder()
	manager.withLibrary(w, r, translatedPDF)
	if w.Code != 500 {
		t.Fatal("interrupted write", w.Code)
	}
	if files, err := os.ReadDir(root); err != nil || len(files) != 2 {
		t.Fatal("staging cleanup", files, err)
	}
	w = pdfRequest(t, manager, "read", key, revision, "", 200)
	if w.Header().Get("Content-Type") != "application/pdf" || w.Body.String() != pdf {
		t.Fatal("bad write replaced existing PDF")
	}
	pdfRequest(t, manager, "write", key, next, renderedFixture(next), 200)
	pdfRequest(t, manager, "read", key, revision, "", 204)
	pdfRequest(t, manager, "read", key, next, "", 200)
	if err := os.WriteFile(path, []byte(renderedFixture(next)+"truncated"), 0600); err != nil {
		t.Fatal(err)
	}
	pdfRequest(t, manager, "info", key, next, "", 204)
	pdfRequest(t, manager, "read", key, next, "", 204)
}

func TestTranslatedPDFSourceRemovedDuringUpload(t *testing.T) {
	root := t.TempDir()
	manager := &driveManager{home: root}
	id, revision := strings.Repeat("a", 64), strings.Repeat("1", 64)
	source := filepath.Join(root, id+".dat")
	if err := os.WriteFile(source, []byte(sourceFixture), 0600); err != nil {
		t.Fatal(err)
	}
	reader, writer := io.Pipe()
	defer writer.Close()
	r := httptest.NewRequest(http.MethodPost, "/pdf-write?key="+id+"-codex_ko_pdf", reader)
	r.Header.Set("X-PDF-Revision", revision)
	w := httptest.NewRecorder()
	done := make(chan struct{})
	go func() {
		defer close(done)
		defer reader.Close()
		manager.withLibrary(w, r, translatedPDF)
	}()
	if _, err := io.WriteString(writer, renderedFixture(revision)); err != nil {
		t.Fatal(err)
	}
	if err := os.Remove(source); err != nil {
		t.Fatal(err)
	}
	writer.Close()
	<-done
	if entries, err := os.ReadDir(root); err != nil || w.Code != 404 || len(entries) != 0 {
		t.Fatal("late upload", w.Code, entries, err)
	}
}

func TestTranslatedPDFDriveDeleteAndBackup(t *testing.T) {
	root := t.TempDir()
	manager := &driveManager{home: root}
	id, revision := fmt.Sprintf("%x", sha256.Sum256([]byte(sourceFixture))), strings.Repeat("1", 64)
	index := `{"papers":[{"id":"` + id + `","page":1,"count":1}],"model":"claude","lang":"en"}`
	key, other := id+"-claude_en_pdf", id+"-codex_ko_pdf"
	pdf := renderedFixture(revision)
	for file, content := range map[string]string{"library.dat": index, id + ".dat": sourceFixture, id + "-claude_en_pages.dat": `{"1":"번역"}`, id + "-misc.pdf": pdf, id + "-codex_es_pdf.pdf": "damaged"} {
		if err := os.WriteFile(filepath.Join(root, file), []byte(content), 0600); err != nil {
			t.Fatal(err)
		}
	}
	pdfRequest(t, manager, "write", key, revision, pdf, 200)
	pdfRequest(t, manager, "write", other, revision, pdf, 200)
	var archive bytes.Buffer
	if err := backup(root, &archive, "sample-password"); err != nil {
		t.Fatal(err)
	}
	restored := t.TempDir()
	if count, err := restore(restored, &archive, "sample-password"); err != nil || count != 1 {
		t.Fatal("restore", count, err)
	}
	if files, err := os.ReadDir(restored); err != nil || len(files) != 3 {
		t.Fatal("backup should contain index, original and text only", files, err)
	}
	dest := filepath.Join(t.TempDir(), driveDirectory)
	if err := manager.switchTo(manager.current(), driveStatus{driveLocation: driveLocation{Path: dest}}); err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{id + "-misc.pdf", id + "-codex_es_pdf.pdf"} {
		if _, err := os.Lstat(filepath.Join(dest, name)); !os.IsNotExist(err) {
			t.Fatal("copied unrecognized PDF", name, err)
		}
	}
	stale := httptest.NewRequest(http.MethodPost, "/pdf-write?key="+key, strings.NewReader(pdf))
	stale.Header.Set("X-PDF-Revision", revision)
	w := httptest.NewRecorder()
	manager.withLibrary(w, stale, translatedPDF)
	if w.Code != 409 {
		t.Fatal("stale library accepted", w.Code)
	}
	for _, k := range []string{key, other} {
		if w := pdfRequest(t, manager, "read", k, revision, "", 200); w.Body.String() != pdf {
			t.Fatal("copy changed PDF")
		}
	}
	unrelated := []string{id + "-misc.pdf", other + ".pdf.bak", strings.Repeat("f", 64) + "-claude_en_pdf.pdf"}
	for _, name := range unrelated {
		if err := os.WriteFile(filepath.Join(dest, name), []byte("keep"), 0600); err != nil {
			t.Fatal(err)
		}
	}
	r := httptest.NewRequest(http.MethodPost, "/remove?key="+id, nil)
	r.Header.Set("X-Library", manager.current().ID)
	w = httptest.NewRecorder()
	manager.withLibrary(w, r, store)
	if w.Code != 200 {
		t.Fatal("delete", w.Code)
	}
	for _, name := range []string{key + ".pdf", other + ".pdf", id + ".dat"} {
		if _, err := os.Lstat(filepath.Join(dest, name)); !os.IsNotExist(err) {
			t.Fatal("left paper files", name, err)
		}
		if _, err := os.Stat(filepath.Join(root, name)); err != nil {
			t.Fatal("local library modified", name, err)
		}
	}
	for _, name := range unrelated {
		if b, err := os.ReadFile(filepath.Join(dest, name)); err != nil || string(b) != "keep" {
			t.Fatal("removed unrelated file", name, err)
		}
	}
	pdfRequest(t, manager, "write", key, revision, pdf, 404)
}

func TestTranslatedPDFRejectsLinksAndDirectories(t *testing.T) {
	root := t.TempDir()
	manager := &driveManager{home: root}
	id, revision := strings.Repeat("b", 64), strings.Repeat("d", 64)
	key := id + "-codex_ko_pdf"
	source, path := filepath.Join(root, id+".dat"), filepath.Join(root, key+".pdf")
	pdf := renderedFixture(revision)
	if err := os.WriteFile(source, []byte(sourceFixture), 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.Mkdir(path, 0700); err != nil {
		t.Fatal(err)
	}
	pdfRequest(t, manager, "write", key, revision, pdf, 500)
	pdfRequest(t, manager, "read", key, revision, "", 500)
	if err := os.Remove(path); err != nil {
		t.Fatal(err)
	}
	outside := filepath.Join(t.TempDir(), "unrelated.pdf")
	if err := os.WriteFile(outside, []byte(pdf), 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(outside, path); err != nil {
		t.Skip("symlinks unavailable", err)
	}
	pdfRequest(t, manager, "write", key, revision, pdf, 500)
	pdfRequest(t, manager, "read", key, revision, "", 500)
	if err := initializeDrive(root, filepath.Join(t.TempDir(), driveDirectory)); err == nil {
		t.Fatal("copied linked PDF")
	}
	if err := os.Remove(path); err != nil {
		t.Fatal(err)
	}
	if err := os.Remove(source); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(outside, source); err != nil {
		t.Fatal(err)
	}
	pdfRequest(t, manager, "write", key, revision, pdf, 500)
	linked := filepath.Join(t.TempDir(), "linked")
	if err := os.Symlink(root, linked); err != nil {
		t.Fatal(err)
	}
	pdfRequest(t, &driveManager{home: linked}, "write", key, revision, pdf, 409)
}
