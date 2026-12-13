package main

import (
	"bytes"
	"errors"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
)

const maxTranslatedPDF = 250 << 20

var (
	translatedPDFKey = regexp.MustCompile(`^[0-9a-f]{64}-` + providers + `_pdf$`)
	pdfFingerprint   = regexp.MustCompile(`^[0-9a-f]{64}$`)
	pdfHeader        = regexp.MustCompile(`^%PDF-1\.7\r?\n%Naranhi-Revision: ([0-9a-f]{64})\r?\n`)
)

func isTranslatedPDF(name string) bool {
	key, ok := strings.CutSuffix(name, ".pdf")
	return ok && translatedPDFKey.MatchString(key)
}

func pdfSource(root, id string) error {
	if st, err := os.Lstat(root); err != nil || !st.IsDir() {
		return os.ErrInvalid
	}
	st, err := os.Lstat(filepath.Join(root, id+".dat"))
	if err != nil {
		return err
	}
	if !st.Mode().IsRegular() || st.Size() <= 0 || st.Size() > maxEntry(id) {
		return os.ErrInvalid
	}
	return nil
}

// A missing rendering is a normal cache miss. A missing paper precludes a write.
func pdfTarget(root, key string) (os.FileInfo, error) {
	if err := pdfSource(root, key[:64]); err != nil {
		return nil, err
	}
	st, err := os.Lstat(filepath.Join(root, key+".pdf"))
	if os.IsNotExist(err) {
		return nil, nil
	}
	if err != nil || !st.Mode().IsRegular() {
		return nil, os.ErrInvalid
	}
	return st, nil
}

// Inspect only the two identification lines and the end marker. ReadAt leaves
// the file positioned at byte zero for streaming to the reader or another drive.
func pdfRevision(f *os.File, size int64) string {
	var head [96]byte
	var tail [64]byte
	if size < int64(len(head)) || size > maxTranslatedPDF {
		return ""
	}
	if _, err := f.ReadAt(head[:], 0); err != nil {
		return ""
	}
	match := pdfHeader.FindSubmatch(head[:])
	if match == nil {
		return ""
	}
	if _, err := f.ReadAt(tail[:], size-int64(len(tail))); err != nil ||
		!bytes.HasSuffix(bytes.TrimRight(tail[:], " \t\r\n"), []byte("\n%%EOF")) {
		return ""
	}
	return string(match[1])
}

func translatedPDF(root string, w http.ResponseWriter, r *http.Request) {
	key := r.URL.Query().Get("key")
	revision := r.Header.Get("X-PDF-Revision")
	if !translatedPDFKey.MatchString(key) || !pdfFingerprint.MatchString(revision) {
		w.WriteHeader(http.StatusBadRequest)
		return
	}
	st, err := pdfTarget(root, key)
	if err != nil {
		switch {
		case !os.IsNotExist(err):
			w.WriteHeader(http.StatusInternalServerError)
		case r.URL.Path == "/pdf-write":
			w.WriteHeader(http.StatusNotFound)
		default:
			w.WriteHeader(http.StatusNoContent)
		}
		return
	}
	if r.URL.Path == "/pdf-write" {
		w.WriteHeader(saveTranslatedPDF(w, r, root, key, revision))
		return
	}
	if st == nil {
		w.WriteHeader(http.StatusNoContent)
		return
	}
	f, err := os.Open(filepath.Join(root, key+".pdf"))
	if os.IsNotExist(err) {
		w.WriteHeader(http.StatusNoContent)
		return
	}
	if err != nil {
		w.WriteHeader(http.StatusInternalServerError)
		return
	}
	defer f.Close()
	actual, err := f.Stat()
	if err != nil || !os.SameFile(st, actual) || !actual.Mode().IsRegular() {
		w.WriteHeader(http.StatusInternalServerError)
		return
	}
	if pdfRevision(f, actual.Size()) != revision {
		w.WriteHeader(http.StatusNoContent)
		return
	}
	if r.URL.Path == "/pdf-info" {
		w.WriteHeader(http.StatusOK)
		return
	}
	w.Header().Set("Content-Type", "application/pdf")
	w.Header().Set("Content-Length", strconv.FormatInt(actual.Size(), 10))
	io.CopyN(w, f, actual.Size())
}

func saveTranslatedPDF(w http.ResponseWriter, r *http.Request, root, key, revision string) int {
	if r.ContentLength > maxTranslatedPDF {
		return http.StatusRequestEntityTooLarge
	}
	tmp, err := os.CreateTemp(root, ".naranhi-pdf-*.tmp")
	if err != nil {
		return http.StatusInternalServerError
	}
	defer os.Remove(tmp.Name())
	defer tmp.Close()
	n, err := io.Copy(tmp, http.MaxBytesReader(w, r.Body, maxTranslatedPDF))
	if err != nil {
		var tooLarge *http.MaxBytesError
		if errors.As(err, &tooLarge) {
			return http.StatusRequestEntityTooLarge
		}
		return http.StatusInternalServerError
	}
	if r.ContentLength >= 0 && r.ContentLength != n || pdfRevision(tmp, n) != revision {
		return http.StatusBadRequest
	}
	if tmp.Sync() != nil || tmp.Close() != nil {
		return http.StatusInternalServerError
	}
	// Allow notes and other papers to be saved during a large upload. Recheck
	// under the deletion lock so a late upload cannot recreate a removed paper.
	writes.Lock()
	defer writes.Unlock()
	if _, err := pdfTarget(root, key); err != nil {
		if os.IsNotExist(err) {
			return http.StatusNotFound
		}
		return http.StatusInternalServerError
	}
	if r.Context().Err() != nil || os.Rename(tmp.Name(), filepath.Join(root, key+".pdf")) != nil {
		return http.StatusInternalServerError
	}
	return http.StatusOK
}
