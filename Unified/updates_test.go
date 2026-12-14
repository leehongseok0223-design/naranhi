package main

import (
	"bytes"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestInstallerIntegrity(t *testing.T) {
	data := strings.Repeat("x", 1024)
	hash := fmt.Sprintf("sha256:%x", sha256.Sum256([]byte(data)))
	asset := unifiedAsset("windows", "amd64")
	raw := releaseJSON("v99.1.3", asset)
	info, err := readRelease(raw, asset)
	if err != nil || info.digest != "" {
		t.Fatal("missing digest should leave manual updates available")
	}
	raw = bytes.Replace(raw, []byte(`"size":1024`), []byte(`"size":1024,"digest":"`+hash+`"`), 1)
	info, err = readRelease(raw, asset)
	if err != nil || info.digest != hash {
		t.Fatal("no digest")
	}
	var dst bytes.Buffer
	if verifiedInstaller(&dst, strings.NewReader(data), info) != nil || dst.String() != data {
		t.Fatal("verified download rejected")
	}
	for _, corrupt := range []string{data[1:], data + "y", "z" + data[1:]} {
		if verifiedInstaller(&dst, strings.NewReader(corrupt), info) == nil {
			t.Fatal("incorrect download accepted")
		}
	}
}

func releaseJSON(tag, asset string) []byte {
	result, _ := json.Marshal(map[string]any{
		"tag_name": tag, "html_url": releaseSite + "tag/" + tag, "draft": false, "prerelease": false,
		"assets": []any{map[string]any{"name": asset, "state": "uploaded", "size": 1024,
			"browser_download_url": releaseSite + "download/" + tag + "/" + asset}},
	})
	return result
}

func TestReleaseHighlights(t *testing.T) {
	asset := unifiedAsset("windows", "amd64")
	var raw map[string]any
	if err := json.Unmarshal(releaseJSON("v99.1.3", asset), &raw); err != nil {
		t.Fatal(err)
	}
	raw["body"] = "[다운로드](https://example.com)\r\n### 달라진 점\r\n" +
		"- **문단**을 표시합니다. 두 번째 문장입니다.\n" +
		"- <img src=bad>\n- [이동](url)\n- www.example.com\n- 숨김\u202e문자\n" +
		"~~~\n- 명령 예시\n~~~\n2. 스캔 품질 개선\n" +
		"- " + strings.Repeat("가", 100) + "\n- 넷째\n- 한도 초과"
	data, _ := json.Marshal(raw)
	info, err := readRelease(data, asset)
	if err != nil || len(info.Notes) != 4 || info.Notes[0] != "문단을 표시합니다." ||
		info.Notes[1] != "스캔 품질 개선" || info.Notes[2] != strings.Repeat("가", 83)+"…" || info.Notes[3] != "넷째" {
		t.Fatal(info.Notes, err)
	}
	if notes := releaseHighlights("- 개선 내용\n\n### 설치와 업데이트\n- 설치 안내"); len(notes) != 1 || notes[0] != "개선 내용" {
		t.Fatal(notes)
	}
	if len(releaseHighlights("### 설치\n- 실행 파일")) != 0 {
		t.Fatal("installation notes appeared in change list")
	}
}

func TestVersionMatchesBuild(t *testing.T) {
	data, err := os.ReadFile("wails.json")
	if err != nil {
		t.Fatal(err)
	}
	var config struct {
		Info struct{ ProductVersion string }
	}
	if json.Unmarshal(data, &config) != nil || config.Info.ProductVersion != unifiedVersion {
		t.Fatal("update the version in wails.json and updates.go together")
	}
	if !newerRelease("v1.10", "1.9.99") || newerRelease("v3.1.0", "3.1") || newerRelease("v0.5.1", "1.0.0") {
		t.Fatal("version comparison failed")
	}
}

func TestOnlyUnifiedReleases(t *testing.T) {
	mac := unifiedAsset("darwin", "arm64")
	win := unifiedAsset("windows", "amd64")
	if win != "Naranhi-Unified-Windows-x64.exe" {
		t.Fatal("expected a Windows installer")
	}
	old := releaseJSON("v99.13.1", "Naranhi-Unified-Windows-x64.zip")
	if result, err := readRelease(old, win); err != nil || result.Version != "99.13.1" {
		t.Fatal("legacy Windows package", result, err)
	}
	if mac == "" || win == "" || mac == win || unifiedAsset("windows", "arm64") != "" {
		t.Fatal("wrong packages")
	}
	for _, asset := range []string{mac, win} {
		raw := releaseJSON("v99.13.1", asset)
		got, err := readRelease(raw, asset)
		if err != nil || got.Version != "99.13.1" || got.URL != releaseSite+"tag/v99.13.1" {
			t.Fatal(got, err)
		}
		for _, pair := range [][2]string{
			{"\"draft\":false", "\"draft\":true"}, {"\"prerelease\":false", "\"prerelease\":true"},
			{"\"prerelease\":false", "\"prerelease\":null"}, {"\"draft\":false,", ""},
			{"https://", "http://"}, {"github.com/", "github.com.invalid/"}, {"/download/", "/download/../"},
			{"/tag/", "/tag/not-"}, {"\"uploaded\"", "\"starter\""}, {"\"size\":1024", "\"size\":0"},
		} {
			if result, _ := readRelease([]byte(strings.Replace(string(raw), pair[0], pair[1], 1)), asset); result.Version != "" || result.URL != "" || len(result.Notes) != 0 {
				t.Errorf("accepted altered metadata %v", pair)
			}
		}
		for _, tag := range []string{"v" + unifiedVersion, "v0.0.1", "v99.1.0-beta", "v099.1.0", "v99.1/other", "v99.1#", "v99.1\n", "V99.2", "v99.2.3.4"} {
			if result, _ := readRelease(releaseJSON(tag, asset), asset); result.Version != "" {
				t.Errorf("accepted tag %q", tag)
			}
		}
	}
	for _, other := range []string{win, "Naranhi-Windows-x64.zip", "Naranhi-Mac.zip", mac + ".exe", "other"} {
		if result, _ := readRelease(releaseJSON("v99.13.1", other), mac); result.Version != "" {
			t.Errorf("accepted %q", other)
		}
	}
}

func TestSystemUpdateOncePerVerifiedRelease(t *testing.T) {
	local.Lock()
	saved, old := local.localSettings, local.path
	local.localSettings = localSettings{Updates: true}
	local.path = filepath.Join(t.TempDir(), "settings.json")
	local.Unlock()
	t.Cleanup(func() { local.Lock(); local.localSettings = saved; local.path = old; local.Unlock() })
	var calls []string
	a := &App{sendUpdate: func(v string) error { calls = append(calls, v); return nil }}
	c := releaseChecker{checked: time.Now(), info: UpdateInfo{Version: "99.2", URL: releaseSite + "tag/v99.2"}}
	c.notify(a, "99.3")
	if err := a.SetUpdateEnabled(false); err != nil {
		t.Fatal(err)
	}
	c.notify(a, "99.2")
	if err := changeSettings(func(s *localSettings) { s.Updates, s.Private = true, true }); err != nil {
		t.Fatal(err)
	}
	c.notify(a, "99.2")
	if len(calls) != 0 {
		t.Fatalf("unverified, disabled or private update: %v", calls)
	}
	if err := changeSettings(func(s *localSettings) { s.Private = false }); err != nil {
		t.Fatal(err)
	}
	c.notify(a, "99.2")
	c.notify(a, "99.2")
	c.info = UpdateInfo{Version: "99.3", URL: releaseSite + "tag/v99.3"}
	c.notify(a, "99.3")
	var previous localSettings
	raw, err := os.ReadFile(local.path)
	if err != nil || json.Unmarshal(raw, &previous) != nil || previous.Notified != "99.3" ||
		!previous.Updates || strings.Join(calls, ",") != "99.2,99.3" {
		t.Fatal(calls, previous, err)
	}
}

func TestUpdateConsentAndCache(t *testing.T) {
	local.Lock()
	saved, old := local.localSettings, local.path
	local.localSettings = localSettings{}
	local.path = filepath.Join(t.TempDir(), "settings.json")
	local.Unlock()
	t.Cleanup(func() { local.Lock(); local.localSettings = saved; local.path = old; local.Unlock() })
	a := &App{}
	asset := unifiedAsset("darwin", "arm64")
	calls := 0
	var check releaseChecker
	fetch := func(url string, limit int64) ([]byte, error) {
		calls++
		if url != releaseEndpoint || limit != 1<<20 {
			t.Fatal("wrong endpoint")
		}
		return releaseFeed("v99.2", asset), nil
	}
	run := func(force bool, want string) {
		t.Helper()
		got, err := check.check(force, asset, a.updatesAllowed, fetch)
		if err != nil || got.Version != want {
			t.Fatalf("got %+v %v, want %q", got, err, want)
		}
	}
	run(false, "")
	run(true, "")
	if err := a.SetUpdateEnabled(true); err != nil {
		t.Fatal(err)
	}
	run(false, "99.2")
	run(false, "99.2")
	run(true, "99.2")
	if err := changeSettings(func(s *localSettings) { s.Private = true }); err != nil {
		t.Fatal(err)
	}
	run(true, "")
	run(false, "")
	if calls != 2 {
		t.Fatalf("expected two allowed requests, got %d", calls)
	}
	if err := a.OpenUpdate("unexpected"); err == nil {
		t.Fatal("opened while private")
	}
	if err := changeSettings(func(s *localSettings) { s.Private = false }); err != nil {
		t.Fatal(err)
	}
	run(false, "99.2")
	got, err := check.check(true, asset, a.updatesAllowed, func(string, int64) ([]byte, error) {
		if err := a.SetUpdateEnabled(false); err != nil {
			t.Fatal(err)
		}
		return releaseFeed("v99.3", asset), nil
	})
	if got.Version != "" || err != nil {
		t.Fatal("result displayed after disabling updates")
	}
	run(true, "")
	if calls != 2 {
		t.Fatal("requested after opt-out")
	}
}

func releaseFeed(version, asset string) []byte {
	return []byte("[" + string(releaseJSON(version, asset)) + "]")
}

func TestMixedPlatformUpdateFeed(t *testing.T) {
	mac := unifiedAsset("darwin", "arm64")
	win := unifiedAsset("windows", "amd64")
	items := []json.RawMessage{releaseJSON("v99.7", win), releaseJSON("v99.8", "Naranhi-Mac.zip"), releaseJSON("v99.5", mac), releaseJSON("v99.6", mac)}
	feed, _ := json.Marshal(items)
	for name, want := range map[string]string{win: "99.7", mac: "99.6"} {
		update, err := availableUpdate(feed, name)
		if err != nil || update.Version != want {
			t.Fatal(update, err)
		}
	}
	for _, raw := range []string{"null", "{}", "[false]"} {
		if _, err := availableUpdate([]byte(raw), mac); err == nil {
			t.Fatal("malformed feed")
		}
	}
}

func TestDefaultUpdateAndExplicitOptOut(t *testing.T) {
	testLibrary(t)
	local.Lock()
	saved, path := local.localSettings, local.path
	local.Unlock()
	t.Cleanup(func() { local.Lock(); local.localSettings = saved; local.path = path; local.Unlock() })
	loadLocalSettings()
	a := &App{}
	if !a.updatesAllowed() {
		t.Fatal("first launch should check")
	}
	if err := a.SetUpdateEnabled(false); err != nil {
		t.Fatal(err)
	}
	loadLocalSettings()
	if a.UpdateEnabled() {
		t.Fatal("explicit opt-out lost")
	}
	if err := os.WriteFile(local.path, []byte(`{"private":true}`), 0600); err != nil {
		t.Fatal(err)
	}
	loadLocalSettings()
	if !a.UpdateEnabled() || a.updatesAllowed() {
		t.Fatal("old settings or privacy lost")
	}
	if err := os.WriteFile(local.path, []byte(`{"private":false,"updates":false}`), 0600); err != nil {
		t.Fatal(err)
	}
	loadLocalSettings()
	if a.updatesAllowed() {
		t.Fatal("overwrote opt-out")
	}
}

func TestLivePublicReleaseFeed(t *testing.T) {
	if os.Getenv("NARANHI_TEST_RELEASES") != "1" {
		t.Skip("requires public releases endpoint")
	}
	testLibrary(t)
	a := startReader(t)
	raw, err := a.fetch(releaseEndpoint, 1<<20)
	if err != nil {
		t.Fatal(err)
	}
	for _, asset := range []string{unifiedAsset("windows", "amd64"), unifiedAsset("darwin", "arm64")} {
		info, err := availableUpdate(raw, asset)
		if err != nil {
			t.Fatal(err)
		}
		t.Log(asset, info.Version)
	}
}
