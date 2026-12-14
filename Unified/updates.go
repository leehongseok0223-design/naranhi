package main

import (
	"context"
	"encoding/json"
	"errors"
	"regexp"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode"

	wails "github.com/wailsapp/wails/v2/pkg/runtime"
)

const (
	unifiedVersion  = "2.0.10"
	releaseEndpoint = "https://api.github.com/repos/leehongseok0223-design/naranhi/releases?per_page=20"
	releaseSite     = "https://github.com/leehongseok0223-design/naranhi/releases/"
)

type UpdateInfo struct {
	Install bool     `json:"install,omitempty"`
	Setup   bool     `json:"setup,omitempty"`
	digest  string
	size    int64
	Version string   `json:"version"`
	URL     string   `json:"url"`
	Notes   []string `json:"notes,omitempty"`
}

var releaseTag = regexp.MustCompile(`^v(0|[1-9][0-9]{0,5})\.(0|[1-9][0-9]{0,5})(\.(0|[1-9][0-9]{0,5}))?$`)

func newerRelease(tag, current string) bool {
	if !releaseTag.MatchString(tag) || !releaseTag.MatchString("v"+current) {
		return false
	}
	a, b := strings.Split(tag[1:]+".0", "."), strings.Split(current+".0", ".")
	for i := 0; i < 3; i++ {
		x, _ := strconv.Atoi(a[i])
		y, _ := strconv.Atoi(b[i])
		if x != y {
			return x > y
		}
	}
	return false
}

func unifiedAsset(osName, arch string) string {
	switch {
	case osName == "darwin":
		return "Naranhi-Unified-Mac.zip"
	case osName == "windows" && arch == "amd64":
		return "Naranhi-Unified-Windows-x64.exe"
	}
	return ""
}

var errRelease = errors.New("공식 배포 정보를 확인하지 못했습니다. 잠시 후 다시 시도해 주세요.")

var releaseBullet = regexp.MustCompile(`^(?:[-*•]|[0-9]{1,2}[.)])\s+(.+)$`)
var unsafeNote = regexp.MustCompile("(?i)(?:https?:|www[.]|://|mailto:|[<>\\[\\]`]|[\\p{Cc}\\p{Cf}])")

// Use at most four short, plain-text highlights from the release's change
// list. Installation instructions and links stay on the official release page.
func releaseHighlights(body string) []string {
	var notes []string
	inList, code := false, false
	for line := range strings.SplitSeq(body, "\n") {
		line = strings.TrimSpace(line)
		if strings.HasPrefix(line, "```") || strings.HasPrefix(line, "~~~") {
			code = !code
			continue
		}
		if code || line == "" {
			continue
		}
		if strings.HasPrefix(line, "#") {
			if inList {
				break
			}
			heading := strings.ToLower(line)
			if strings.Contains(heading, "설치") || strings.Contains(heading, "다운로드") ||
				strings.Contains(heading, "install") || strings.Contains(heading, "download") {
				break
			}
			continue
		}
		match := releaseBullet.FindStringSubmatch(line)
		if match == nil {
			if inList {
				break
			}
			continue
		}
		s := strings.ReplaceAll(match[1], "**", "")
		if unsafeNote.MatchString(s) {
			continue
		}
		if end := strings.Index(s, ". "); end >= 0 {
			s = s[:end+1]
		}
		s = strings.TrimSpace(s)
		if strings.IndexFunc(s, unicode.IsLetter) < 0 {
			continue
		}
		if runes := []rune(s); len(runes) > 84 {
			s = strings.TrimSpace(string(runes[:83])) + "…"
		}
		notes = append(notes, s)
		inList = true
		if len(notes) == 4 {
			break
		}
	}
	return notes
}

// Validate a published release and its platform asset. Never pass a remote
// URL, arbitrary release notes or an automatic installer to the webview.
func readRelease(raw []byte, asset string) (UpdateInfo, error) {
	var release struct {
		Tag        string `json:"tag_name"`
		HTML       string `json:"html_url"`
		Body       string `json:"body"`
		Draft      *bool  `json:"draft"`
		Prerelease *bool  `json:"prerelease"`
		Assets     []struct {
			Name     string `json:"name"`
			State    string `json:"state"`
			Size     int64  `json:"size"`
			Download string `json:"browser_download_url"`
			Digest   string `json:"digest"`
		} `json:"assets"`
	}
	if json.Unmarshal(raw, &release) != nil || release.Draft == nil || release.Prerelease == nil {
		return UpdateInfo{}, errRelease
	}
	if asset == "" || *release.Draft || *release.Prerelease || !newerRelease(release.Tag, unifiedVersion) {
		return UpdateInfo{}, nil
	}
	expected := releaseSite + "tag/" + release.Tag
	if release.HTML != expected {
		return UpdateInfo{}, errRelease
	}
	var fallback UpdateInfo
	for _, item := range release.Assets {
		legacy := asset == unifiedAsset("windows", "amd64") && item.Name == "Naranhi-Unified-Windows-x64.zip"
		if item.Name != asset && !legacy {
			continue
		}
		if item.State != "uploaded" || item.Size <= 0 || item.Download != releaseSite+"download/"+release.Tag+"/"+item.Name {
			return UpdateInfo{}, errRelease
		}
		info := UpdateInfo{Version: release.Tag[1:], URL: expected, Notes: releaseHighlights(release.Body)}
		if legacy {
			fallback = info
			continue
		}
		if asset == "Naranhi-Unified-Windows-x64.exe" && item.Size <= 128<<20 && validDigest.MatchString(item.Digest) {
			info.digest, info.size = item.Digest, item.Size
		}
		return info, nil
	}
	return fallback, nil
}

type releaseChecker struct {
	sync.Mutex
	checked time.Time
	info    UpdateInfo
}

var releases releaseChecker

func (a *App) UpdateEnabled() bool {
	local.RLock()
	defer local.RUnlock()
	return local.Updates
}

func (a *App) SetUpdateEnabled(enabled bool) error {
	return changeSettings(func(s *localSettings) { s.Updates = enabled })
}

func (a *App) updatesAllowed() bool {
	return a.UpdateEnabled() && !a.isPrivate()
}

func (a *App) CheckUpdate(force bool) (UpdateInfo, error) {
	info, err := releases.check(force, unifiedAsset(runtime.GOOS, runtime.GOARCH), a.updatesAllowed, a.fetch)
	info.Install = info.digest != ""
	info.Setup = info.Install && !installedWindowsApp()
	return info, err
}

// The repository also publishes separate legacy packages. A later release
// for another platform must not hide an available unified build.
func availableUpdate(raw []byte, asset string) (UpdateInfo, error) {
	var list []json.RawMessage
	if json.Unmarshal(raw, &list) != nil || list == nil {
		return UpdateInfo{}, errRelease
	}
	var best UpdateInfo
	for _, entry := range list {
		update, err := readRelease(entry, asset)
		if err != nil {
			return UpdateInfo{}, err
		}
		if update.Version != "" && (best.Version == "" || newerRelease("v"+update.Version, best.Version)) {
			best = update
		}
	}
	return best, nil
}

// A manual check bypasses the interval, never the privacy setting.
func (c *releaseChecker) check(force bool, asset string, allowed func() bool, fetch func(string, int64) ([]byte, error)) (UpdateInfo, error) {
	if !allowed() || asset == "" {
		return UpdateInfo{}, nil
	}
	if !c.TryLock() {
		return UpdateInfo{}, errors.New("이미 업데이트를 확인하고 있습니다.")
	}
	defer c.Unlock()
	if !force && time.Since(c.checked) < 24*time.Hour {
		return c.info, nil
	}
	raw, err := fetch(releaseEndpoint, 1<<20)
	if !allowed() {
		return UpdateInfo{}, nil
	}
	if err != nil {
		return UpdateInfo{}, errRelease
	}
	info, err := availableUpdate(raw, asset)
	if err != nil {
		return UpdateInfo{}, err
	}
	c.checked = time.Now()
	c.info = info
	return info, nil
}

func (a *App) OpenUpdate(version string) error {
	if !releases.TryLock() {
		return errRelease
	}
	info := releases.info
	releases.Unlock()
	if !a.updatesAllowed() || info.Version != version || !newerRelease("v"+version, unifiedVersion) {
		return errRelease
	}
	wails.BrowserOpenURL(a.appContext(), releaseSite+"tag/v"+version)
	return nil
}

// Defer Windows registration until a published update is actually available.
// Activation restores the reader. Opening a URL still requires a separate click.
func systemUpdateSender(ctx context.Context) func(string) error {
	if runtime.GOOS != "windows" {
		return nil
	}
	initialize := sync.OnceValue(func() error {
		if err := wails.InitializeNotifications(ctx); err != nil {
			return err
		}
		wails.OnNotificationResponse(ctx, func(r wails.NotificationResult) {
			if r.Error != nil || ctx.Err() != nil || !strings.HasPrefix(r.Response.ID, "naranhi-release-") {
				return
			}
			if wails.WindowIsMinimised(ctx) {
				wails.WindowUnminimise(ctx)
			}
			wails.WindowShow(ctx)
			wails.EventsEmit(ctx, "show-available-update")
		})
		return nil
	})
	return func(version string) error {
		if err := initialize(); err != nil {
			return err
		}
		return wails.SendNotification(ctx, wails.NotificationOptions{
			ID:    "naranhi-release-" + version,
			Title: "나란히 " + version + " 업데이트",
			Body:  "새 버전이 나왔습니다. 나란히에서 변경 사항을 확인하세요.",
		})
	}
}

// The renderer supplies only the version, never a message, link or command.
// Keep the in-app card available if Windows notifications are disabled.
func (a *App) NotifyUpdate(version string) {
	releases.notify(a, version)
}

func (c *releaseChecker) notify(a *App, version string) {
	if a.sendUpdate == nil || !c.TryLock() {
		return
	}
	defer c.Unlock()
	if c.info.Version != version || !newerRelease("v"+version, unifiedVersion) ||
		c.info.URL != releaseSite+"tag/v"+version || time.Since(c.checked) >= 24*time.Hour {
		return
	}
	local.RLock()
	settings := local.localSettings
	local.RUnlock()
	if !settings.Updates || settings.Private || settings.Notified == version {
		return
	}
	if a.sendUpdate(version) == nil {
		_ = changeSettings(func(s *localSettings) { s.Notified = version })
	}
}
