package main

import (
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"

	wails "github.com/wailsapp/wails/v2/pkg/runtime"
	"golang.org/x/sys/windows/registry"
)

var installing sync.Mutex

func installedWindowsApp() bool {
	exe, err := os.Executable()
	if err != nil || !strings.EqualFold(filepath.Base(exe), "NaranhiUnified.exe") {
		return false
	}
	key, err := registry.OpenKey(registry.CURRENT_USER, `Software\Microsoft\Windows\CurrentVersion\Uninstall\NaranhiUnified`, registry.QUERY_VALUE)
	if err != nil {
		return false
	}
	defer key.Close()
	dir, _, err := key.GetStringValue("InstallLocation")
	return err == nil && filepath.IsAbs(dir) && !strings.HasPrefix(dir, `\\`) &&
		strings.EqualFold(filepath.Clean(dir), filepath.Dir(exe))
}

func (a *App) updateReady() bool {
	a.lockReady()
	defer a.mu.Unlock()
	return a.job == nil && a.db != nil && a.flushTranslation() == nil
}

// The webview supplies only the version displayed in the dialog. The trusted
// release feed supplies the digest, and the download path is constructed here.
func (a *App) InstallUpdate(version string) error {
	if !installing.TryLock() {
		return errRelease
	}
	defer installing.Unlock()
	if !a.updatesAllowed() || !a.updateReady() {
		return errRelease
	}
	inPlace := installedWindowsApp()
	releases.Lock()
	info := releases.info
	fresh := time.Since(releases.checked) < 24*time.Hour
	releases.Unlock()
	if !fresh || info.Version != version || !newerRelease("v"+version, unifiedVersion) || !validDigest.MatchString(info.digest) {
		return errRelease
	}
	ctx := a.appContext()
	path := releaseSite + "download/v" + version + "/Naranhi-Unified-Windows-x64.exe"
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, path, nil)
	if err != nil {
		return errRelease
	}
	client := http.Client{Timeout: 3 * time.Minute, CheckRedirect: func(r *http.Request, via []*http.Request) error {
		if len(via) > 3 || r.URL.Scheme != "https" || r.URL.User != nil || r.URL.Host != "release-assets.githubusercontent.com" {
			return errRelease
		}
		return nil
	}}
	resp, err := client.Do(req)
	if err != nil {
		return errRelease
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK || (resp.ContentLength >= 0 && resp.ContentLength != info.size) {
		return errRelease
	}
	dir, err := os.MkdirTemp("", "NaranhiUpdate-")
	if err != nil {
		return errRelease
	}
	file := filepath.Join(dir, "setup.exe")
	started := false
	defer func() {
		if !started {
			os.Remove(file)
			os.Remove(dir)
		}
	}()
	f, err := os.OpenFile(file, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600)
	if err != nil {
		return errRelease
	}
	err = verifiedInstaller(f, resp.Body, info)
	if f.Close() != nil || err != nil || !a.updatesAllowed() || installedWindowsApp() != inPlace || !a.updateReady() || ctx.Err() != nil {
		return errRelease
	}
	cmd := updateCommand(file, inPlace)
	cmd.Dir = dir
	if cmd.Start() != nil {
		return errRelease
	}
	started = true
	_ = cmd.Process.Release()
	wails.Quit(ctx)
	return nil
}

// NSIS resolves /UPDATEPID against the registered install directory. A
// standalone copy must never silently replace a different installation.
func updateCommand(file string, inPlace bool) *exec.Cmd {
	if inPlace {
		return exec.Command(file, "/S", "/UPDATEPID="+strconv.Itoa(os.Getpid()))
	}
	return exec.Command(file)
}
