package main

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"errors"
	"net/http"
	"net/url"
	"runtime"
	"strings"
	"time"

	"naranhi/unified/internal/report"
)

// Public intake endpoint. No mail addresses or service credentials belong in the app.
var reportEndpoint = "https://naranhi-reports.leehongseok-0223.workers.dev/reports"

func (a *App) BugReportInfo() string {
	u, err := url.Parse(reportEndpoint)
	if err != nil || u.Scheme != "https" || u.Hostname() == "" || u.User != nil || u.RawQuery != "" || u.Fragment != "" {
		return ""
	}
	return unifiedVersion + " · " + runtime.GOOS
}

func (a *App) SubmitBugReport(kind, description, reply, screenshot, id, symptom string, consent, storeConsent bool) error {
	if a.isPrivate() {
		return errors.New("개인정보 보호 모드에서는 신고를 보낼 수 없습니다.")
	}
	if a.BugReportInfo() == "" {
		return errors.New("신고 서버가 설정되지 않았습니다.")
	}
	invalid := errors.New("유형, 설명, 회신 주소와 PNG 크기를 확인해 주세요.")
	if len(screenshot) > 700<<10 {
		return invalid
	}
	data, err := base64.StdEncoding.DecodeString(screenshot)
	r := report.Report{ID: id, Symptom: symptom, StoreConsent: storeConsent, Consent: consent, Kind: kind, Description: strings.TrimSpace(description), Reply: strings.TrimSpace(reply), Screenshot: data, Version: unifiedVersion, OS: runtime.GOOS}
	if err != nil || !r.Clean() {
		return invalid
	}
	return sendReport(reportEndpoint, r, http.DefaultTransport)
}

func sendReport(endpoint string, r report.Report, transport http.RoundTripper) error {
	body, _ := json.Marshal(r)
	client := http.Client{Transport: transport, Timeout: 45 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	res, err := client.Post(endpoint, "application/json", bytes.NewReader(body))
	failed := errors.New("접수를 확인하지 못했습니다. 잠시 후 다시 시도해 주세요.")
	if err != nil {
		return failed
	}
	defer res.Body.Close()
	switch res.StatusCode {
	case 204:
		return nil
	case 424:
		return errors.New("내용은 보관됐지만 GitHub 등록을 확인하지 못했습니다. 내용을 그대로 두고 다시 시도해 주세요.")
	case 429:
		return errors.New("신고가 많습니다. 나중에 다시 시도해 주세요.")
	case 400:
		return errors.New("입력 내용과 스크린샷을 확인해 주세요. 이미지가 크면 크기를 줄여 주세요.")
	}
	return failed
}
