package main

import (
	"encoding/json"
	"naranhi/unified/internal/report"
	"net/http"
	"runtime"
	"testing"
)

type reportTransport func(*http.Request) (*http.Response, error)

func (f reportTransport) RoundTrip(q *http.Request) (*http.Response, error) { return f(q) }

func TestBugReport(t *testing.T) {
	a := new(App)
	old := reportEndpoint
	defer func() { reportEndpoint = old }()
	reportEndpoint = "http://example.invalid/reports"
	if a.BugReportInfo() != "" || a.SubmitBugReport("기타", "설명", "", "", "", "", false, false) == nil {
		t.Fatal("insecure endpoint")
	}
	reportEndpoint = "https://example.invalid/reports"
	if a.BugReportInfo() == "" {
		t.Fatal("missing metadata")
	}
	local.Lock()
	previous := local.Private
	local.Private = true
	local.Unlock()
	blocked := a.SubmitBugReport("기타", "설명", "", "", "0123456789abcdef0123456789abcdef", "", false, false)
	local.Lock()
	local.Private = previous
	local.Unlock()
	if blocked == nil || blocked.Error() != "개인정보 보호 모드에서는 신고를 보낼 수 없습니다." {
		t.Fatal("privacy guard")
	}
	r := report.Report{Kind: "기타", Description: "설명", OS: runtime.GOOS, Version: unifiedVersion}
	for _, status := range []int{204, 200, 307, 424, 400, 429, 502} {
		calls := 0
		err := sendReport(reportEndpoint, r, reportTransport(func(q *http.Request) (*http.Response, error) {
			calls++
			var fields map[string]any
			if json.NewDecoder(q.Body).Decode(&fields) != nil || len(fields) != 10 || fields["Description"] != "설명" || fields["OS"] != runtime.GOOS || fields["Version"] != unifiedVersion {
				t.Fatal("unexpected fields")
			}
			return &http.Response{StatusCode: status, Header: http.Header{"Location": {"https://other.invalid"}}}, nil
		}))
		if calls != 1 || (err == nil) != (status == 204) {
			t.Fatal(status)
		}
	}
}
