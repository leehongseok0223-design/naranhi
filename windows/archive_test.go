package main

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"os"
	"path/filepath"
	"testing"
)

func TestArchive(t *testing.T) {
	root, target := t.TempDir(), t.TempDir()
	pdf := bytes.Repeat([]byte("paper"), 250000)
	sum := sha256.Sum256(pdf)
	id := hex.EncodeToString(sum[:])
	index := []byte(`{"papers":[{"id":"` + id + `","title":"my title","page":2,"count":3}],"lang":"ko","model":"codex"}`)
	note := []byte(`{"memo":"secret notes","clips":[{"page":2,"text":"extract"}]}`)
	items := map[string][]byte{"library": index, id: pdf, id + "-notes": note, id + "-codex_ko_pages": []byte(`{"2":"번역"}`)}
	for k, data := range items {
		if err := os.WriteFile(filepath.Join(root, k+".dat"), data, 0600); err != nil {
			t.Fatal(err)
		}
	}
	var buf bytes.Buffer
	if err := backup(root, &buf, "sample-password"); err != nil {
		t.Fatal(err)
	}
	encrypted := buf.Bytes()
	for _, clear := range []string{"my title", "secret notes", id, "sample-password"} {
		if bytes.Contains(encrypted, []byte(clear)) {
			t.Fatal("plaintext in archive")
		}
	}
	altered := bytes.Clone(encrypted)
	altered[len(altered)-5] ^= 1
	for _, v := range []struct {
		data []byte
		pass string
	}{
		{encrypted, "wrong password"}, {encrypted[:len(encrypted)-1], "sample-password"},
		{altered, "sample-password"}, {append(bytes.Clone(encrypted), 0), "sample-password"},
	} {
		if _, err := restore(target, bytes.NewReader(v.data), v.pass); err == nil {
			t.Fatal("invalid archive accepted")
		}
		entries, err := os.ReadDir(target)
		if err != nil || len(entries) != 0 {
			t.Fatal("partial import", entries, err)
		}
	}
	// Conflict after the PDF has been staged must not leave the PDF behind.
	conflict := t.TempDir()
	existing := filepath.Join(conflict, id+"-notes.dat")
	if err := os.WriteFile(existing, []byte("keep"), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := restore(conflict, bytes.NewReader(encrypted), "sample-password"); err == nil {
		t.Fatal("unindexed notes overwritten")
	}
	if entries, err := os.ReadDir(conflict); err != nil || len(entries) != 1 {
		t.Fatal("rollback failed", entries, err)
	}
	if data, err := os.ReadFile(existing); err != nil || string(data) != "keep" {
		t.Fatal("existing notes modified")
	}
	if n, err := restore(target, bytes.NewReader(encrypted), "sample-password"); err != nil || n != 1 {
		t.Fatal(n, err)
	}
	for k, data := range items {
		got, err := os.ReadFile(filepath.Join(target, k+".dat"))
		if err != nil || !bytes.Equal(got, data) {
			t.Fatal(k, err)
		}
	}
	changed := filepath.Join(target, id+"-notes.dat")
	if err := os.WriteFile(changed, []byte("changed"), 0600); err != nil {
		t.Fatal(err)
	}
	if n, err := restore(target, bytes.NewReader(encrypted), "sample-password"); err != nil || n != 0 {
		t.Fatal(n, err)
	}
	if b, _ := os.ReadFile(changed); string(b) != "changed" {
		t.Fatal("overwrote existing notes")
	}
	if _, e := os.Stat(filepath.Join(root, "privacy")); !errors.Is(e, os.ErrNotExist) {
		t.Fatal("privacy changed")
	}
}

func TestCatalogArchiveMerge(t *testing.T) {
	root, target := t.TempDir(), t.TempDir()
	pdf := []byte("sample")
	digest := sha256.Sum256(pdf)
	id := hex.EncodeToString(digest[:])
	index := []byte(`{"papers":[{"id":"` + id + `","title":"file.pdf","page":2,"count":3,"folder":"교육","info":{"title":"Reading","author":"Author","size":6}}],"folders":["교육","비어 있음"],"lang":"ko","model":"codex"}`)
	for k, data := range map[string][]byte{"library": index, id: pdf} {
		if e := os.WriteFile(filepath.Join(root, k+".dat"), data, 0600); e != nil {
			t.Fatal(e)
		}
	}
	if e := os.WriteFile(filepath.Join(target, "library.dat"), []byte(`{"papers":[],"folders":["기존","교육"],"lang":"de","model":"claude"}`), 0600); e != nil {
		t.Fatal(e)
	}
	var buf bytes.Buffer
	if e := backup(root, &buf, "sample-password"); e != nil {
		t.Fatal(e)
	}
	if added, e := restore(target, &buf, "sample-password"); e != nil || added != 1 {
		t.Fatal(added, e)
	}
	_, lib, e := readIndex(target)
	if e != nil || len(lib.Papers) != 1 || lib.Model != "claude" || lib.Lang != "de" || len(lib.Folders) != 3 || lib.Folders[0] != "기존" || lib.Folders[2] != "비어 있음" {
		t.Fatal(lib, e)
	}
	p := lib.Papers[0]
	if p.Folder != "교육" || p.Info == nil || p.Info.Author != "Author" || p.Info.Title != "Reading" || p.Info.Size != 6 {
		t.Fatal(p)
	}
}
