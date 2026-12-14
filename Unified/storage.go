package main

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"time"

	wails "github.com/wailsapp/wails/v2/pkg/runtime"
	"naranhi/unified/internal/library"
)

type StorageStatus struct {
	Path     string `json:"path"`
	Bytes    int64  `json:"bytes"`
	External bool   `json:"external"`
}

func currentDrive() string {
	local.RLock()
	defer local.RUnlock()
	return local.Drive
}

func openConfigured(root string) (*library.Store, error) {
	if dir := currentDrive(); dir != "" {
		return library.OpenExisting(filepath.Join(dir, "library.db"))
	}
	return library.Open(configPath(root))
}

func (a *App) StorageInfo() (StorageStatus, error) {
	a.lockReady()
	defer a.mu.Unlock()
	root, err := os.UserConfigDir()
	if err != nil {
		return StorageStatus{}, errLibrary
	}
	path := configPath(root)
	info := StorageStatus{Path: filepath.Dir(path), External: currentDrive() != ""}
	for _, suffix := range []string{"", "-wal", "-journal", "-shm"} {
		if f, err := os.Lstat(path + suffix); err == nil && f.Mode().IsRegular() {
			info.Bytes += f.Size()
		}
	}
	return info, nil
}

var errStorageBusy = errors.New("진행 중인 작업이 끝나면 다시 시도하세요. 자동 번역은 먼저 일시정지해 주세요.")
var errStorageWrite = errors.New("보관함을 저장하지 못했습니다. 드라이브 연결, 쓰기 권한과 여유 공간을 확인하세요.")
var errDrive = errors.New("저장 폴더를 확인할 수 없습니다. 드라이브를 연결하거나 이 기기의 보관함을 선택하세요.")

// Never hold the app mutex while showing a native dialog. Re-check the job
// after selection so a translation cannot start halfway through a switch.
func (a *App) storageAction(choose func(context.Context) (string, error), action func(string) error) (bool, error) {
	if !a.storage.TryLock() {
		return false, errStorageBusy
	}
	defer a.storage.Unlock()
	a.lockReady()
	ctx, busy := a.ctx, a.job != nil
	a.mu.Unlock()
	if busy {
		return false, errStorageBusy
	}
	path, err := choose(ctx)
	if err != nil || path == "" {
		return false, err
	}
	a.lockReady()
	defer a.mu.Unlock()
	if a.job != nil || ctx.Err() != nil {
		return false, errStorageBusy
	}
	if err := a.flushTranslation(); err != nil {
		return false, err
	}
	if err := action(path); err != nil {
		return false, err
	}
	return true, nil
}

func (a *App) CompactLibrary() error {
	_, err := a.storageAction(func(context.Context) (string, error) { return "compact", nil }, func(string) error {
		if a.db == nil {
			return errDrive
		}
		if a.db.Compact() != nil {
			return errStorageWrite
		}
		return nil
	})
	return err
}

var backupFilter = []wails.FileFilter{{DisplayName: "나란히 암호화 백업", Pattern: "*.naranhi"}}

func (a *App) BackupLibrary(password string) (bool, error) {
	if err := library.ValidatePassword(password); err != nil {
		return false, err
	}
	return a.storageAction(func(ctx context.Context) (string, error) {
		return wails.SaveFileDialog(ctx, wails.SaveDialogOptions{
			Title: "암호화 백업을 새 파일로 저장", DefaultFilename: time.Now().Format("Naranhi-20060102-150405.naranhi"),
			CanCreateDirectories: true, Filters: backupFilter,
		})
	}, func(path string) error {
		if a.db == nil {
			return errDrive
		}
		if filepath.Ext(path) == "" {
			path += ".naranhi"
		}
		if !filepath.IsAbs(path) || !strings.EqualFold(filepath.Ext(path), ".naranhi") || !validExportName(filepath.Base(path)) {
			return errExportName
		}
		if _, err := os.Lstat(path); err == nil {
			return errExportExists
		}
		if err := a.db.Backup(path, password); err != nil {
			if os.IsExist(err) {
				return errExportExists
			}
			return errStorageWrite
		}
		return nil
	})
}

func (a *App) RestoreLibrary(password string) (bool, error) {
	if err := library.ValidatePassword(password); err != nil {
		return false, err
	}
	return a.storageAction(func(ctx context.Context) (string, error) {
		return wails.OpenFileDialog(ctx, wails.OpenDialogOptions{Title: "나란히 백업 파일 열기", Filters: backupFilter})
	}, func(path string) error { return a.restoreAt(path, password) })
}

// Caller holds a.mu. A failed restore leaves both the old handle and the
// persisted location intact, even if there is no connected drive.
func (a *App) restoreAt(path, password string) error {
	if !filepath.IsAbs(path) || !strings.EqualFold(filepath.Ext(path), ".naranhi") {
		return library.ErrBackupFormat
	}
	root, err := os.UserConfigDir()
	if err != nil {
		return errLibrary
	}
	parent := filepath.Join(root, "NaranhiUnified")
	if os.MkdirAll(parent, 0700) != nil {
		return errStorageWrite
	}
	dir, err := os.MkdirTemp(parent, time.Now().Format("Restored-20060102-150405-"))
	if err != nil {
		return errStorageWrite
	}
	next, err := library.Restore(path, filepath.Join(dir, "library.db"), password)
	if err == nil {
		err = a.activateLibrary(next, dir)
	}
	if err != nil {
		_ = os.RemoveAll(dir)
		if errors.Is(err, library.ErrBackupFormat) || errors.Is(err, library.ErrCatalog) || errors.Is(err, library.ErrBackupPassword) {
			return err
		}
		return errStorageWrite
	}
	return nil
}

func (a *App) SwitchLibrary(useLocal bool) (bool, error) {
	return a.storageAction(func(ctx context.Context) (string, error) {
		if useLocal {
			return "local", nil
		}
		return wails.OpenDirectoryDialog(ctx, wails.OpenDialogOptions{Title: "사용할 보관함 폴더 선택", CanCreateDirectories: true})
	}, func(path string) error { return a.switchAt(path, useLocal) })
}

func (a *App) switchAt(dir string, useLocal bool) error {
	root, err := os.UserConfigDir()
	if err != nil {
		return errLibrary
	}
	base := filepath.Join(root, "NaranhiUnified")
	if useLocal {
		dir = base
	}
	if !filepath.IsAbs(dir) {
		return errDrive
	}
	dir = filepath.Clean(dir)
	if !useLocal {
		if info, err := os.Lstat(dir); err != nil || !info.IsDir() {
			return errDrive
		}
	}
	path := filepath.Join(dir, "library.db")
	old := configPath(root)
	if info, err := os.Lstat(path); err == nil {
		if !info.Mode().IsRegular() {
			return library.ErrCatalog
		}
		if prior, e := os.Stat(old); e == nil && os.SameFile(info, prior) && a.db != nil {
			return nil
		}
	} else if !os.IsNotExist(err) {
		return errDrive
	}
	drive := dir
	if dir == base {
		drive = ""
	}
	var next *library.Store
	if drive == "" {
		next, err = library.Open(path)
	} else {
		if _, e := os.Lstat(path); os.IsNotExist(e) {
			if a.db == nil {
				return errDrive
			}
			if a.db.Snapshot(path) != nil {
				return errStorageWrite
			}
		}
		next, err = library.OpenExisting(path)
	}
	if err != nil {
		return library.ErrCatalog
	}
	return a.activateLibrary(next, drive)
}

func (a *App) activateLibrary(next *library.Store, drive string) error {
	if err := changeSettings(func(v *localSettings) { v.Drive = drive }); err != nil {
		next.Close()
		return errStorageWrite
	}
	a.CancelChat()
	a.CancelInsights()
	if a.engine != nil {
		a.engine.Close()
		a.engine = nil
	}
	prior := a.db
	a.db = next
	a.current, a.page, a.text = "", 0, ""
	a.applePages = nil
	a.progress = TranslationProgress{}
	if prior != nil {
		_ = prior.Close()
	}
	return nil
}
