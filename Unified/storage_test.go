package main

import (
	"context"
	"errors"
	"naranhi/unified/internal/library"
	"os"
	"path/filepath"
	"testing"
)

func storageFixture(t *testing.T) *App {
	t.Helper()
	testLibrary(t)
	root, err := os.UserConfigDir()
	if err != nil {
		t.Fatal(err)
	}
	local.Lock()
	saved, old := local.localSettings, local.path
	local.localSettings = localSettings{Private: true}
	local.path = filepath.Join(root, "NaranhiUnified", "settings.json")
	local.Unlock()
	t.Cleanup(func() { local.Lock(); local.localSettings = saved; local.path = old; local.Unlock() })
	a := startReader(t)
	if _, err = a.db.Register("demo", "", "Example", 3); err != nil {
		t.Fatal(err)
	}
	if err = a.db.SetMemo("demo", "on this device"); err != nil {
		t.Fatal(err)
	}
	return a
}

func TestLibrarySwitchRestore(t *testing.T) {
	a := storageFixture(t)
	info, err := a.StorageInfo()
	if err != nil || info.External || info.Bytes == 0 || info.Path == "" {
		t.Fatal("bad initial status", err)
	}
	external := t.TempDir()
	change := func(dir string) error {
		_, err := a.storageAction(func(context.Context) (string, error) { return dir, nil }, func(p string) error { return a.switchAt(p, false) })
		return err
	}
	memo := func(want string) {
		t.Helper()
		p, err := a.db.Get("demo")
		if err != nil || p.Memo != want {
			t.Fatalf("wrong library: %q %v", p.Memo, err)
		}
	}
	a.unsaved = &pendingTranslation{id: "demo", page: 2, service: "chatgpt", hash: "hash", body: "pending"}
	if err := change(external); err != nil {
		t.Fatal(err)
	}
	if value, err := a.db.Translation("demo", 2, "chatgpt", "hash"); err != nil || value != "pending" {
		t.Fatal("lost unsaved translation")
	}
	memo("on this device")
	if err := a.db.SetMemo("demo", "on drive"); err != nil {
		t.Fatal(err)
	}
	if err := a.CompactLibrary(); err != nil {
		t.Fatal(err)
	}
	if got, err := a.StorageInfo(); err != nil || !got.External || got.Path != external {
		t.Fatal("wrong drive")
	}
	loadLocalSettings()
	if currentDrive() != external || !a.isPrivate() {
		t.Fatal("storage settings not persisted")
	}
	if ok, err := a.SwitchLibrary(true); err != nil || !ok {
		t.Fatal(err)
	}
	memo("on this device")
	if err := change(external); err != nil {
		t.Fatal(err)
	}
	memo("on drive")
	backup := filepath.Join(t.TempDir(), "example.naranhi")
	const password = "통합판 백업 테스트!"
	if err := a.db.Backup(backup, password); err != nil {
		t.Fatal(err)
	}
	if err := a.db.SetMemo("demo", "modified drive"); err != nil {
		t.Fatal(err)
	}
	if err := a.restoreAt(backup, "incorrect password"); !errors.Is(err, library.ErrBackupFormat) {
		t.Fatal("wrong password activated")
	}
	memo("modified drive")
	if err := a.restoreAt(backup, password); err != nil {
		t.Fatal(err)
	}
	restored := currentDrive()
	if restored == "" || restored == external || restored == info.Path {
		t.Fatal("restore not isolated")
	}
	memo("on drive")
	if err := change(external); err != nil {
		t.Fatal(err)
	}
	memo("modified drive")
	invalid := t.TempDir()
	if err := os.WriteFile(filepath.Join(invalid, "library.db"), []byte("unrelated"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := change(invalid); err == nil {
		t.Fatal("invalid database activated")
	}
	memo("modified drive")
	if currentDrive() != external {
		t.Fatal("old drive not preserved")
	}
	if ok, err := a.SwitchLibrary(true); err != nil || !ok {
		t.Fatal(err)
	}
	memo("on this device")
}

func TestStorageCancellationAndDetachedDrive(t *testing.T) {
	a := storageFixture(t)
	cancelled := func(context.Context) (string, error) { return "", nil }
	action := func(string) error { t.Fatal("unexpected action"); return nil }
	if ok, err := a.storageAction(cancelled, action); ok || err != nil {
		t.Fatal("cancelled dialog ignored")
	}
	a.job = &translationJob{}
	if ok, err := a.SwitchLibrary(true); ok || !errors.Is(err, errStorageBusy) {
		t.Fatal("switched during translation", err)
	}
	a.job = nil
	if ok, err := a.storageAction(func(context.Context) (string, error) { a.job = &translationJob{}; return "local", nil }, action); ok || !errors.Is(err, errStorageBusy) {
		t.Fatal("switched during new translation")
	}
	a.job = nil
	detached := filepath.Join(t.TempDir(), "detached", "catalog")
	if err := changeSettings(func(v *localSettings) { v.Drive = detached }); err != nil {
		t.Fatal(err)
	}
	missing := &App{}
	missing.startup(t.Context())
	defer missing.shutdown(context.Background())
	if missing.db != nil {
		t.Fatal("opened missing database")
	}
	if _, err := os.Stat(filepath.Dir(detached)); !os.IsNotExist(err) {
		t.Fatal("created missing drive")
	}
	if info, err := missing.StorageInfo(); err != nil || !info.External || info.Bytes != 0 {
		t.Fatal("wrong detached status", err)
	}
	if ok, err := missing.SwitchLibrary(true); err != nil || !ok {
		t.Fatal("failed recovery", err)
	}
	p, err := missing.db.Get("demo")
	if err != nil || p.Memo != "on this device" {
		t.Fatal("did not recover local catalog")
	}
}
