package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestMyDrive(t *testing.T) {
	local, parents := t.TempDir(), t.TempDir()
	selected := filepath.Join(parents, "연구 [공개 전]")
	if err := os.Mkdir(selected, 0700); err != nil {
		t.Fatal(err)
	}
	manager := &driveManager{home: local, choose: func() (string, error) { return selected, nil }}
	id := strings.Repeat("a", 64)
	index := `{"papers":[{"id":"` + id + `","page":1,"count":1,"title":"논문"}],"model":"codex","lang":"ko"}`
	for k, v := range map[string]string{"library.dat": index, id + ".dat": "%PDF-", id + "-notes.dat": "memo", id + "-codex_ko_pages.dat": "번역", "privacy": "", "arbitrary.dat": "not for sync"} {
		if err := os.WriteFile(filepath.Join(local, k), []byte(v), 0600); err != nil {
			t.Fatal(err)
		}
	}
	request := func(action, library, selector string, expected int) driveStatus {
		t.Helper()
		req := httptest.NewRequest("POST", "/drive", strings.NewReader(action))
		req.Header.Set("X-Library", library)
		req.Header.Set("X-Selected-Folder", selector)
		rec := httptest.NewRecorder()
		manager.ServeHTTP(rec, req)
		if rec.Code != expected {
			t.Fatalf("%q got %d, want %d", action, rec.Code, expected)
		}
		var status driveStatus
		if expected == 200 && json.Unmarshal(rec.Body.Bytes(), &status) != nil {
			t.Fatal("drive response")
		}
		return status
	}
	storeRequest := func(library, operation, body string, expected int) string {
		t.Helper()
		req := httptest.NewRequest(http.MethodPost, "/"+operation+"?key="+id+"-notes", strings.NewReader(body))
		req.Header.Set("X-Library", library)
		rec := httptest.NewRecorder()
		manager.withLibrary(rec, req, store)
		if rec.Code != expected {
			t.Fatalf("%q got %d, want %d", operation, rec.Code, expected)
		}
		return rec.Body.String()
	}
	if !request("", "", "", 200).Local {
		t.Fatal("unexpected default")
	}
	request("use", "", "", 400)
	pick := request("choose", "", "", 200)
	if pick.Existing || pick.Selection == "" {
		t.Fatal(pick)
	}
	active := request("use", "", pick.Selection, 200)
	if !active.Available || active.Local || active.ID == "" || active.Path != filepath.Join(selected, driveDirectory) {
		t.Fatal(active)
	}
	for _, k := range []string{"library.dat", id + ".dat", id + "-notes.dat", id + "-codex_ko_pages.dat"} {
		a, err := os.ReadFile(filepath.Join(local, k))
		if err != nil {
			t.Fatal(err)
		}
		b, err := os.ReadFile(filepath.Join(active.Path, k))
		if err != nil || string(a) != string(b) {
			t.Fatal(k, err)
		}
	}
	for _, k := range []string{"privacy", "arbitrary.dat", "drive.json"} {
		if _, err := os.Stat(filepath.Join(active.Path, k)); !os.IsNotExist(err) {
			t.Fatal(k)
		}
	}
	if (&driveManager{home: local}).current().ID != active.ID {
		t.Fatal("selection did not persist")
	}
	storeRequest("", "write", "stale", 409)
	storeRequest(active.ID, "write", "new", 200)
	if err := os.Rename(active.Path, active.Path+"_off"); err != nil {
		t.Fatal(err)
	}
	if request("", "", "", 200).Available {
		t.Fatal("missing drive")
	}
	storeRequest(active.ID, "write", "offline", 409)
	request("local", active.ID, "", 200)
	if storeRequest("", "read", "", 200) != "memo" {
		t.Fatal("changed original")
	}
	if err := os.Rename(active.Path+"_off", active.Path); err != nil {
		t.Fatal(err)
	}
	pick = request("choose", "", "", 200)
	if !pick.Existing {
		t.Fatal(pick)
	}
	request("use", "", pick.Selection, 200)
	if storeRequest(active.ID, "read", "", 200) != "new" {
		t.Fatal("overwrote previous library")
	}
	if err := os.WriteFile(filepath.Join(active.Path, driveIdentity), []byte(strings.Repeat("c", 32)), 0600); err != nil {
		t.Fatal(err)
	}
	storeRequest(active.ID, "write", "wrong disk", 409)
}

func TestDriveLosesNoData(t *testing.T) {
	local, parent := t.TempDir(), t.TempDir()
	m := &driveManager{home: local}
	to := driveStatus{driveLocation: driveLocation{Path: filepath.Join(parent, driveDirectory)}}
	if err := os.WriteFile(filepath.Join(local, "library.dat"), []byte("incomplete"), 0600); err != nil {
		t.Fatal(err)
	}
	if m.switchTo(m.current(), to) == nil || !m.current().Local {
		t.Fatal("broken migration")
	}
	if entries, err := os.ReadDir(parent); err != nil || len(entries) != 0 {
		t.Fatal(entries, err)
	}
	if err := os.Mkdir(to.Path, 0700); err != nil {
		t.Fatal(err)
	}
	if m.switchTo(m.current(), to) == nil {
		t.Fatal("claimed unrelated directory")
	}
}
