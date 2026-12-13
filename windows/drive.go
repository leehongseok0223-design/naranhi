package main

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
)

// The device remembers its selection outside of the synced library. A volume
// mounted later at the same drive letter must never receive the previous data.
const driveDirectory = "Naranhi-Windows"
const driveIdentity = "naranhi-library.id"

type driveLocation struct {
	Path string `json:"path"`
	ID   string `json:"id"`
}
type driveStatus struct {
	driveLocation
	Available bool   `json:"available"`
	Local     bool   `json:"local"`
	Existing  bool   `json:"existing"`
	Selection string `json:"selection,omitempty"`
}
type driveManager struct {
	sync.RWMutex
	home    string
	pending driveStatus
	choose  func() (string, error)
}

func (m *driveManager) preference() string { return filepath.Join(m.home, "drive.json") }

func inspectDrive(path string) (driveStatus, error) {
	status := driveStatus{driveLocation: driveLocation{Path: path}}
	st, err := os.Lstat(path)
	if os.IsNotExist(err) {
		return status, nil
	}
	if err != nil || !st.IsDir() {
		return status, os.ErrInvalid
	}
	// Only recognize complete app-owned directories. Never merge, replace or
	// silently initialize an unknown, partly synced or interrupted directory.
	marker := filepath.Join(path, driveIdentity)
	st, err = os.Lstat(marker)
	if err != nil || !st.Mode().IsRegular() || st.Size() != 32 {
		return status, os.ErrInvalid
	}
	raw, err := os.ReadFile(marker)
	if err != nil {
		return status, err
	}
	if _, err = hex.DecodeString(string(raw)); err != nil {
		return status, err
	}
	index, err := os.Lstat(filepath.Join(path, "library.dat"))
	if err != nil || !index.Mode().IsRegular() {
		return status, os.ErrInvalid
	}
	status.ID = string(raw)
	status.Available = true
	status.Existing = true
	return status, nil
}

func (m *driveManager) current() driveStatus {
	if st, err := os.Lstat(m.home); err != nil || !st.IsDir() {
		return driveStatus{}
	}
	raw, err := os.ReadFile(m.preference())
	if os.IsNotExist(err) {
		return driveStatus{driveLocation: driveLocation{Path: m.home}, Available: true, Local: true, Existing: true}
	}
	var loc driveLocation
	if err != nil || json.Unmarshal(raw, &loc) != nil || !filepath.IsAbs(loc.Path) || filepath.Base(loc.Path) != driveDirectory || loc.ID == "" {
		return driveStatus{}
	}
	actual, err := inspectDrive(loc.Path)
	if err != nil || actual.ID != loc.ID {
		return driveStatus{driveLocation: loc}
	}
	return actual
}

// The body of a library request belongs to the library loaded by this tab.
// Reject stale tabs even if they were left open while another tab switched.
func (m *driveManager) withLibrary(w http.ResponseWriter, r *http.Request, next func(string, http.ResponseWriter, *http.Request)) {
	m.RLock()
	defer m.RUnlock()
	current := m.current()
	if !current.Available || current.ID != r.Header.Get("X-Library") {
		w.WriteHeader(http.StatusConflict)
		return
	}
	next(current.Path, w, r)
}

func copyDriveFile(source, dest string) error {
	src, err := os.Open(source)
	if err != nil {
		return err
	}
	defer src.Close()
	st, err := src.Stat()
	if err != nil || !st.Mode().IsRegular() {
		return os.ErrInvalid
	}
	// A damaged rendering can be rebuilt from the paper and translated pages.
	if isTranslatedPDF(st.Name()) && pdfRevision(src, st.Size()) == "" {
		return nil
	}
	out, err := os.OpenFile(dest, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	if err != nil {
		return err
	}
	n, err := io.Copy(out, src)
	if err == nil {
		err = out.Sync()
	}
	closeErr := out.Close()
	if err != nil {
		return err
	}
	if n != st.Size() {
		return io.ErrShortWrite
	}
	return closeErr
}

func checkDriveFiles(dir string) error {
	_, lib, err := readIndex(dir)
	if err != nil {
		return err
	}
	for _, p := range lib.Papers {
		st, err := os.Lstat(filepath.Join(dir, p.ID+".dat"))
		if err != nil || !st.Mode().IsRegular() || st.Size() == 0 {
			return os.ErrInvalid
		}
	}
	return nil
}

func initializeDrive(source, dest string) error {
	entries, err := os.ReadDir(source)
	if err != nil {
		return err
	}
	// Stage beside the destination, never inside an existing library.
	stage, err := os.MkdirTemp(filepath.Dir(dest), ".naranhi-copy-")
	if err != nil {
		return err
	}
	defer os.RemoveAll(stage)
	hasIndex := false
	for _, entry := range entries {
		key, ok := strings.CutSuffix(entry.Name(), ".dat")
		if isTranslatedPDF(entry.Name()) {
			if err := pdfSource(source, entry.Name()[:64]); os.IsNotExist(err) {
				continue
			} else if err != nil {
				return err
			}
		} else if !ok || !keyPattern.MatchString(key) {
			continue
		}
		if !entry.Type().IsRegular() {
			return os.ErrInvalid
		}
		if err = copyDriveFile(filepath.Join(source, entry.Name()), filepath.Join(stage, entry.Name())); err != nil {
			return err
		}
		hasIndex = hasIndex || key == "library"
	}
	if !hasIndex {
		if err = os.WriteFile(filepath.Join(stage, "library.dat"), []byte(`{"papers":[],"model":"codex","lang":"ko"}`), 0600); err != nil {
			return err
		}
	}
	if err = checkDriveFiles(stage); err != nil {
		return err
	}
	token := make([]byte, 16)
	if _, err = rand.Read(token); err != nil {
		return err
	}
	if err = os.WriteFile(filepath.Join(stage, driveIdentity), []byte(hex.EncodeToString(token)), 0600); err != nil {
		return err
	}
	if _, err = os.Lstat(dest); !os.IsNotExist(err) {
		return os.ErrExist
	}
	return os.Rename(stage, dest)
}

func (m *driveManager) switchTo(from driveStatus, to driveStatus) error {
	if to.Local {
		if err := os.Remove(m.preference()); err != nil && !os.IsNotExist(err) {
			return err
		}
		return nil
	}
	if to.Path == "" {
		return os.ErrInvalid
	}
	actual, err := inspectDrive(to.Path)
	if err != nil || actual.ID != to.ID {
		return os.ErrInvalid
	}
	if !actual.Existing {
		if !from.Available {
			return os.ErrNotExist
		}
		if err = initializeDrive(from.Path, to.Path); err != nil {
			return err
		}
		actual, err = inspectDrive(to.Path)
		if err != nil || !actual.Available {
			return os.ErrInvalid
		}
	} else if err = checkDriveFiles(to.Path); err != nil {
		return err
	}
	tmp, err := os.CreateTemp(m.home, "drive-*.tmp")
	if err != nil {
		return err
	}
	defer os.Remove(tmp.Name())
	err = json.NewEncoder(tmp).Encode(actual.driveLocation)
	if err == nil {
		err = tmp.Sync()
	}
	closeErr := tmp.Close()
	if err != nil {
		return err
	}
	if closeErr != nil {
		return closeErr
	}
	return os.Rename(tmp.Name(), m.preference())
}

func (m *driveManager) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	b, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 16))
	if err != nil {
		w.WriteHeader(400)
		return
	}
	action := string(b)
	w.Header().Set("Content-Type", "application/json")
	// Keep the filesystem accessible while Windows displays its own dialog.
	var path string
	if action == "choose" {
		path, err = m.choose()
		if err != nil {
			w.WriteHeader(500)
			return
		}
		if path == "" {
			w.WriteHeader(204)
			return
		}
		if !filepath.IsAbs(path) {
			w.WriteHeader(400)
			return
		}
		path = filepath.Clean(path)
		if filepath.Base(path) != driveDirectory {
			path = filepath.Join(path, driveDirectory)
		}
	}
	m.Lock()
	defer m.Unlock()
	current := m.current()
	if action != "" && r.Header.Get("X-Library") != current.ID {
		w.WriteHeader(409)
		return
	}
	switch action {
	case "":
		json.NewEncoder(w).Encode(current)
	case "choose":
		m.pending, err = inspectDrive(path)
		if err != nil || (!m.pending.Existing && !current.Available) {
			m.pending = driveStatus{}
			w.WriteHeader(422)
			return
		}
		nonce := make([]byte, 16)
		if _, err = rand.Read(nonce); err != nil {
			w.WriteHeader(500)
			return
		}
		m.pending.Selection = hex.EncodeToString(nonce)
		json.NewEncoder(w).Encode(m.pending)
	case "use", "local":
		target := m.pending
		m.pending = driveStatus{}
		if action == "local" {
			target = driveStatus{Local: true}
		} else if target.Path == "" || target.Selection == "" || target.Selection != r.Header.Get("X-Selected-Folder") {
			w.WriteHeader(400)
			return
		}
		if err = m.switchTo(current, target); err != nil {
			w.WriteHeader(500)
			return
		}
		json.NewEncoder(w).Encode(m.current())
	default:
		w.WriteHeader(400)
	}
}
