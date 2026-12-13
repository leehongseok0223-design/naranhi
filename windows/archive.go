package main

import (
	"bytes"
	"crypto/aes"
	"crypto/cipher"
	"crypto/pbkdf2"
	"crypto/rand"
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"
	"unicode/utf8"
)

const (
	archiveVersion = "Naranhi-Windows-1\x00"
	maxBackup      = 1 << 30
	chunkSize      = 1 << 20
	metadataSize   = 128
	maxFiles       = 50000
)

const providers = `(codex|claude)_(ko|en|ja|zh|de|fr|es|pt|it|ru|vi)`

var paperKey = regexp.MustCompile(`^[0-9a-f]{64}(-(notes|` + providers + `_(pages|layout)))?$`)
var modelLanguage = regexp.MustCompile("^" + providers + "$")

// Each archive gets a new salt and hence a new key. Consecutive GCM nonces
// authenticate the ordering of metadata, content chunks and the end marker.
type archiveCipher struct {
	cipher.AEAD
	counter uint64
}

func newArchiveCipher(pass string, salt []byte) (*archiveCipher, error) {
	key, e := pbkdf2.Key(sha256.New, pass, salt, 600000, 32)
	if e != nil {
		return nil, e
	}
	defer clear(key)
	block, e := aes.NewCipher(key)
	if e != nil {
		return nil, e
	}
	a, e := cipher.NewGCM(block)
	if e != nil {
		return nil, e
	}
	return &archiveCipher{AEAD: a}, nil
}
func (a *archiveCipher) nonce() []byte {
	a.counter++
	n := make([]byte, a.NonceSize())
	binary.BigEndian.PutUint64(n[4:], a.counter)
	return n
}
func (a *archiveCipher) write(w io.Writer, b []byte) error {
	_, e := w.Write(a.Seal(nil, a.nonce(), b, []byte(archiveVersion)))
	return e
}
func (a *archiveCipher) read(r io.Reader, n int) ([]byte, error) {
	buf := make([]byte, n+a.Overhead())
	if _, e := io.ReadFull(r, buf); e != nil {
		return nil, e
	}
	return a.Open(buf[:0], a.nonce(), buf, []byte(archiveVersion))
}

type paperInfo struct {
	ID     string   `json:"id"`
	Title  string   `json:"title"`
	Page   int      `json:"page"`
	Count  int      `json:"count"`
	Folder string   `json:"folder,omitempty"`
	Info   *pdfInfo `json:"info,omitempty"`
}
type pdfInfo struct {
	Title    string `json:"title,omitempty"`
	Author   string `json:"author,omitempty"`
	DOI      string `json:"doi,omitempty"`
	Year     string `json:"year,omitempty"`
	Journal  string `json:"journal,omitempty"`
	Volume   string `json:"volume,omitempty"`
	Issue    string `json:"issue,omitempty"`
	Pages    string `json:"pages,omitempty"`
	Tags     string `json:"tags,omitempty"`
	Abstract string `json:"abstract,omitempty"`
	KCI      string `json:"kci,omitempty"`
	Source   string `json:"source,omitempty"`
	Edited   bool   `json:"edited,omitempty"`
	Size     int64  `json:"size"`
}
type libraryIndex struct {
	Papers  []paperInfo `json:"papers"`
	Folders []string    `json:"folders,omitempty"`
	Lang    string      `json:"lang"`
	Model   string      `json:"model"`
}

func readIndex(dir string) ([]byte, libraryIndex, error) {
	var lib libraryIndex
	file := filepath.Join(dir, "library.dat")
	st, e := os.Lstat(file)
	if e != nil {
		return nil, lib, e
	}
	if !st.Mode().IsRegular() || st.Size() > 32<<20 {
		return nil, lib, os.ErrInvalid
	}
	raw, e := os.ReadFile(file)
	if e != nil {
		return nil, lib, e
	}
	// Refuse newer formats instead of silently dropping unrecognized fields.
	dec := json.NewDecoder(bytes.NewReader(raw))
	dec.DisallowUnknownFields()
	if !json.Valid(raw) || dec.Decode(&lib) != nil || lib.Papers == nil || !modelLanguage.MatchString(lib.Model+"_"+lib.Lang) {
		return nil, lib, os.ErrInvalid
	}
	seen := map[string]bool{}
	for _, p := range lib.Papers {
		if len(p.ID) != 64 || !paperKey.MatchString(p.ID) || seen[p.ID] || p.Page < 1 || p.Count < p.Page {
			return nil, lib, os.ErrInvalid
		}
		seen[p.ID] = true
	}
	return raw, lib, nil
}

func backup(root string, w io.Writer, pass string) error {
	writes.Lock()
	defer writes.Unlock()
	_, lib, e := readIndex(root)
	if e != nil {
		return e
	}
	keys := []string{"library"}
	ids := map[string]bool{}
	for _, p := range lib.Papers {
		ids[p.ID] = true
		keys = append(keys, p.ID)
	}
	entries, e := os.ReadDir(root)
	if e != nil {
		return e
	}
	for _, entry := range entries {
		key, ok := strings.CutSuffix(entry.Name(), ".dat")
		if ok && len(key) > 64 && paperKey.MatchString(key) && ids[key[:64]] {
			keys = append(keys, key)
		}
	}
	if len(keys) > maxFiles {
		return os.ErrInvalid
	}
	salt := make([]byte, 32)
	rand.Read(salt)
	a, e := newArchiveCipher(pass, salt)
	if e != nil {
		return e
	}
	header := append([]byte(archiveVersion), salt...)
	if _, e = w.Write(header); e != nil {
		return e
	}
	total := int64(len(header) + metadataSize + a.Overhead())
	buffer := make([]byte, chunkSize)
	for _, key := range keys {
		name := filepath.Join(root, key+".dat")
		st, e := os.Lstat(name)
		if e != nil {
			return e
		}
		size := st.Size()
		if !st.Mode().IsRegular() || size <= 0 || size > maxEntry(key) {
			return os.ErrInvalid
		}
		total += metadataSize + size + (1+(size+chunkSize-1)/chunkSize)*int64(a.Overhead())
		if total > maxBackup {
			return os.ErrInvalid
		}
		meta := make([]byte, metadataSize)
		binary.BigEndian.PutUint64(meta, uint64(size))
		copy(meta[8:], key)
		if e = a.write(w, meta); e != nil {
			return e
		}
		f, e := os.Open(name)
		if e != nil {
			return e
		}
		digest := sha256.New()
		for size > 0 {
			part := buffer[:min(int64(len(buffer)), size)]
			if _, e = io.ReadFull(f, part); e != nil {
				break
			}
			if len(key) == 64 {
				digest.Write(part)
			}
			if e = a.write(w, part); e != nil {
				break
			}
			size -= int64(len(part))
		}
		f.Close()
		if len(key) == 64 && key != hex.EncodeToString(digest.Sum(nil)) {
			return os.ErrInvalid
		}
		if e != nil {
			return e
		}
	}
	return a.write(w, make([]byte, metadataSize))
}

func maxEntry(key string) int64 {
	if len(key) == 64 {
		return 250 << 20
	}
	return 32 << 20
}

func extractArchive(stage string, r io.Reader, pass string) ([]string, error) {
	hdr := make([]byte, len(archiveVersion)+32)
	if _, e := io.ReadFull(r, hdr); e != nil || !bytes.HasPrefix(hdr, []byte(archiveVersion)) {
		return nil, os.ErrInvalid
	}
	a, e := newArchiveCipher(pass, hdr[len(archiveVersion):])
	if e != nil {
		return nil, e
	}
	keys := []string{}
	for {
		meta, e := a.read(r, metadataSize)
		if e != nil {
			return nil, e
		}
		size := int64(binary.BigEndian.Uint64(meta))
		key := string(bytes.TrimRight(meta[8:], "\x00"))
		if size == 0 && key == "" {
			if _, err := io.ReadFull(r, make([]byte, 1)); err != io.EOF {
				return nil, os.ErrInvalid
			}
			return keys, nil
		}
		if (key != "library" && !paperKey.MatchString(key)) || size <= 0 || size > maxEntry(key) || len(keys) >= maxFiles {
			return nil, os.ErrInvalid
		}
		path := filepath.Join(stage, key+".dat")
		f, e := os.OpenFile(path, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
		if e != nil {
			return nil, e
		}
		digest := sha256.New()
		for size > 0 {
			part, err := a.read(r, int(min(size, chunkSize)))
			if err != nil {
				f.Close()
				return nil, err
			}
			if _, err = f.Write(part); err != nil {
				f.Close()
				return nil, err
			}
			digest.Write(part)
			size -= int64(len(part))
		}
		if e = f.Close(); e != nil {
			return nil, e
		}
		if len(key) == 64 {
			if key != hex.EncodeToString(digest.Sum(nil)) {
				return nil, os.ErrInvalid
			}
		} else if key != "library" {
			b, e := os.ReadFile(path)
			if e != nil || !validSidecar(key, b) {
				return nil, os.ErrInvalid
			}
		}
		keys = append(keys, key)
	}
}

func validSidecar(key string, b []byte) bool {
	if strings.HasSuffix(key, "-notes") {
		var n struct {
			Memo  string
			Clips []struct {
				Page        int
				Text, Image string
				Box         map[string]string
			}
		}
		if json.Unmarshal(b, &n) != nil || n.Clips == nil {
			return false
		}
		for _, c := range n.Clips {
			if c.Page < 1 || (c.Image != "" && !strings.HasPrefix(c.Image, "data:image/png;base64,")) {
				return false
			}
		}
		return true
	}
	var cache map[string]string
	return json.Unmarshal(b, &cache) == nil && cache != nil
}

// Stage and authenticate the entire archive first. Only add missing PDFs,
// using the index as the final commit point. Never replace an existing paper.
func restore(root string, r io.Reader, pass string) (int, error) {
	stage, e := os.MkdirTemp(root, "restore-")
	if e != nil {
		return 0, e
	}
	defer os.RemoveAll(stage)
	keys, e := extractArchive(stage, r, pass)
	if e != nil {
		return 0, e
	}
	index, incoming, e := readIndex(stage)
	if e != nil {
		return 0, e
	}
	writes.Lock()
	defer writes.Unlock()
	_, lib, e := readIndex(root)
	fresh := os.IsNotExist(e)
	if e != nil && !fresh {
		return 0, e
	}
	known := map[string]bool{}
	for _, p := range lib.Papers {
		known[p.ID] = true
	}
	add := map[string]bool{}
	for _, p := range incoming.Papers {
		if _, e = os.Stat(filepath.Join(stage, p.ID+".dat")); e != nil {
			return 0, e
		}
		if !known[p.ID] {
			add[p.ID] = true
			lib.Papers = append(lib.Papers, p)
		}
	}
	if len(add) == 0 {
		return 0, nil
	}
	if !fresh {
		folders := make(map[string]bool)
		for _, name := range lib.Folders {
			folders[name] = true
		}
		for _, name := range incoming.Folders {
			if name != "" && !folders[name] {
				lib.Folders = append(lib.Folders, name)
				folders[name] = true
			}
		}
		index, e = json.Marshal(lib)
		if e != nil || len(index) > 32<<20 {
			return 0, os.ErrInvalid
		}
	}
	idx := filepath.Join(stage, "library.dat")
	if e = os.WriteFile(idx, index, 0600); e != nil {
		return 0, e
	}
	var linked []string
	committed := false
	defer func() {
		if !committed {
			for _, path := range linked {
				os.Remove(path)
			}
		}
	}()
	for _, key := range keys {
		if key == "library" || !add[key[:64]] {
			continue
		}
		dest := filepath.Join(root, key+".dat")
		if e = os.Link(filepath.Join(stage, key+".dat"), dest); e != nil {
			return 0, e
		}
		linked = append(linked, dest)
	}
	if e = os.Rename(idx, filepath.Join(root, "library.dat")); e != nil {
		return 0, e
	}
	committed = true
	return len(add), nil
}

// Passwords stay in the authenticated loopback request body, never a URL.
// The first two bytes are the big-endian byte count of the UTF-8 password.
func archiveRequest(root string, w http.ResponseWriter, r *http.Request) {
	body := http.MaxBytesReader(w, r.Body, maxBackup+1026)
	var size uint16
	if binary.Read(body, binary.BigEndian, &size) != nil || size < 10 || size > 1024 {
		w.WriteHeader(400)
		return
	}
	pass := make([]byte, size)
	defer clear(pass)
	if _, e := io.ReadFull(body, pass); e != nil || !utf8.Valid(pass) || utf8.RuneCount(pass) < 10 {
		w.WriteHeader(400)
		return
	}
	if r.URL.Path == "/restore" {
		n, e := restore(root, body, string(pass))
		if e != nil {
			w.WriteHeader(422)
			return
		}
		json.NewEncoder(w).Encode(n)
		return
	}
	f, e := os.CreateTemp(root, "backup-")
	if e != nil {
		w.WriteHeader(500)
		return
	}
	defer os.Remove(f.Name())
	defer f.Close()
	if backup(root, f, string(pass)) != nil {
		w.WriteHeader(500)
		return
	}
	w.Header().Set("Content-Type", "application/octet-stream")
	http.ServeContent(w, r, "Naranhi.narwin", time.Time{}, f)
}
