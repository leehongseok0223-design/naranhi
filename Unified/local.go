package main

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"sync"
)

type localSettings struct {
	Private  bool   `json:"private"`
	Drive    string `json:"drive,omitempty"`
	Updates  bool   `json:"updates"`
	Notified string `json:"notifiedVersion,omitempty"`
}

var local struct {
	sync.RWMutex
	localSettings
	path string
}

func configPath(root string) string {
	local.RLock()
	defer local.RUnlock()
	if local.Drive != "" {
		return filepath.Join(local.Drive, "library.db")
	}
	return filepath.Join(root, "NaranhiUnified", "library.db")
}
func loadLocalSettings() {
	root, err := os.UserConfigDir()
	if err != nil {
		return
	}
	local.Lock()
	defer local.Unlock()
	// A missing preference means the default. Serialize explicit false too.
	local.localSettings = localSettings{Updates: true}
	local.path = filepath.Join(root, "NaranhiUnified", "settings.json")
	b, err := os.ReadFile(local.path)
	if os.IsNotExist(err) {
		return
	}
	if err != nil || json.Unmarshal(b, &local.localSettings) != nil {
		local.localSettings = localSettings{Private: true}
	}
}

func changeSettings(change func(*localSettings)) error {
	local.Lock()
	defer local.Unlock()
	v := local.localSettings
	change(&v)
	b, err := json.Marshal(v)
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(local.path), 0700); err != nil {
		return err
	}
	tmp, err := os.CreateTemp(filepath.Dir(local.path), ".settings-")
	if err != nil {
		return err
	}
	defer os.Remove(tmp.Name())
	_, err = tmp.Write(b)
	closeErr := tmp.Close()
	if err != nil || closeErr != nil || os.Rename(tmp.Name(), local.path) != nil {
		return errors.New("설정을 저장하지 못했습니다.")
	}
	local.localSettings = v
	return nil
}
func (a *App) isPrivate() bool {
	local.RLock()
	defer local.RUnlock()
	return local.Private
}
func (a *App) Privacy() bool { return a.isPrivate() }
func (a *App) SetPrivacy(on bool) error {
	if err := changeSettings(func(v *localSettings) { v.Private = on }); err != nil {
		return err
	}
	if on {
		a.StopTranslation()
		a.CancelChat()
		a.CancelInsights()
		a.audio.stop(true)
	}
	return nil
}
