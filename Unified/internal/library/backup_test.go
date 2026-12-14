package library

import (
	"bytes"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

const testPassword = "test-only: 백업 비밀번호"

func TestEncryptedSnapshot(t *testing.T) {
	dir := t.TempDir()
	src := filepath.Join(dir, "library.db")
	s := openStore(t, src)
	requireOK(t, s.Initialize())
	_, err := s.db.Exec("PRAGMA journal_mode=WAL")
	requireOK(t, err)
	_, err = s.Register(one, "source.pdf", "Test document", 3)
	requireOK(t, err)
	memo := strings.Repeat("private notes and long content ", 81000)
	requireOK(t, s.SetMemo(one, memo))
	requireOK(t, s.SaveTranslation(one, 2, "claude", "key", "공개하지 않는 요약"))
	requireOK(t, s.SaveMetadata(one, Metadata{Title: "Article", Authors: "An Author"}))
	requireOK(t, s.SetData("marks", one, `[{"quote":"test"}]`))
	first := filepath.Join(dir, "논문 #1.naranhi")
	second := filepath.Join(dir, "second.naranhi")
	if s.Backup(first, "short") == nil {
		t.Fatal("weak password")
	}
	requireOK(t, s.Backup(first, testPassword))
	if err := s.Backup(first, testPassword); !os.IsExist(err) {
		t.Fatal("overwrote a file", err)
	}
	requireOK(t, s.Backup(second, testPassword))
	original, err := os.ReadFile(first)
	requireOK(t, err)
	also, err := os.ReadFile(second)
	requireOK(t, err)
	if bytes.Equal(original[:headerSize], also[:headerSize]) || bytes.Contains(original, []byte("private notes")) || bytes.Contains(original, []byte(testPassword)) {
		t.Fatal("salt reused or plaintext present")
	}
	out := filepath.Join(dir, "restored.db")
	if _, err := Restore(first, src, testPassword); !os.IsExist(err) {
		t.Fatal("overwriting original was possible")
	}
	requireOK(t, s.SetMemo(one, "newer value"))
	r, err := Restore(first, out, testPassword)
	requireOK(t, err)
	defer r.Close()
	p, err := r.Get(one)
	requireOK(t, err)
	if p.Memo != memo || p.Title != "Article" {
		t.Fatal("restored document changed")
	}
	checkBody(t, r, one, 2, "claude", "key", "공개하지 않는 요약")
	data, err := r.Data("marks", one)
	requireOK(t, err)
	if data != `[{"quote":"test"}]` {
		t.Fatal("marks lost")
	}
	m, err := r.Metadata(one)
	requireOK(t, err)
	if m.Authors != "An Author" {
		t.Fatal("metadata lost")
	}
	p, err = s.Get(one)
	requireOK(t, err)
	if p.Memo != "newer value" {
		t.Fatal("source modified")
	}
	if _, err := Restore(first, filepath.Join(dir, "wrong.db"), "wrong password"); !errors.Is(err, ErrBackupFormat) {
		t.Fatal("wrong password accepted")
	}
	if len(original) < 2*(chunkSize+28)+headerSize {
		t.Fatal("fixture should exercise multiple chunks")
	}
	for _, kind := range []string{"magic", "size", "salt", "final tag", "swap chunks", "truncated", "trailing bytes"} {
		t.Run(kind, func(t *testing.T) {
			raw := bytes.Clone(original)
			switch kind {
			case "magic":
				raw[0] ^= 1
			case "size":
				raw[25] ^= 1
			case "salt":
				raw[9] ^= 1
			case "final tag":
				raw[len(raw)-1] ^= 1
			case "swap chunks":
				const n = chunkSize + 28
				copy(raw[headerSize:], original[headerSize+n:headerSize+2*n])
				copy(raw[headerSize+n:], original[headerSize:headerSize+n])
			case "truncated":
				raw = raw[:len(raw)-1]
			case "trailing bytes":
				raw = append(raw, 0)
			}
			requireOK(t, os.WriteFile(second, raw, 0600))
			dest := filepath.Join(dir, "invalid.db")
			if _, err := Restore(second, dest, testPassword); !errors.Is(err, ErrBackupFormat) {
				t.Fatal("tamper accepted", err)
			}
			if _, err := os.Lstat(dest); !os.IsNotExist(err) {
				t.Fatal("partial plaintext remained")
			}
		})
	}
}

func TestExistingCatalogNotCreated(t *testing.T) {
	dir := t.TempDir()
	missing := filepath.Join(dir, "detached", "library.db")
	if _, err := OpenExisting(missing); err == nil {
		t.Fatal("connected to missing file")
	}
	if _, err := os.Stat(filepath.Dir(missing)); !os.IsNotExist(err) {
		t.Fatal("recreated drive")
	}
	unrelated := filepath.Join(dir, "other.db")
	requireOK(t, os.WriteFile(unrelated, []byte("private"), 0600))
	if _, err := OpenExisting(unrelated); err == nil {
		t.Fatal("connected unrelated file")
	}
	b, err := os.ReadFile(unrelated)
	requireOK(t, err)
	if string(b) != "private" {
		t.Fatal("modified unrelated file")
	}
}
