package provider

import (
	"bytes"
	"context"
	"io"
	"slices"
	"strings"
	"testing"
)

const streamStart = `{"id":1,"result":{}}
{"id":2,"result":{"config":{"model_provider":"openai","forced_login_method":"chatgpt","web_search":"disabled","chatgpt_base_url":"https://chatgpt.com/backend-api/","mcp_servers":{"test":{"enabled":true}}}}}
{"id":3,"result":{"thread":{"id":"t","ephemeral":true},"modelProvider":"openai","sandbox":{"type":"readOnly","networkAccess":false},"approvalPolicy":"never","serviceTier":"default"}}
`

func TestCodexPreviewAndFinalAreSeparate(t *testing.T) {
	frames := streamStart + `{"id":4,"result":{"turn":{"id":"q"}}}
{"method":"item/started","params":{"threadId":"t","turnId":"q","item":{"type":"agentMessage","id":"a","phase":"final_answer"}}}
{"method":"item/reasoning/textDelta","params":{"threadId":"t","turnId":"q","itemId":"a","delta":"private"}}
{"method":"item/agentMessage/delta","params":{"threadId":"other","turnId":"q","itemId":"a","delta":"other"}}
{"method":"item/agentMessage/delta","params":{"threadId":"t","turnId":"q","itemId":"a","delta":"첫 문단"}}
{"method":"item/completed","params":{"threadId":"t","turnId":"q","item":{"type":"agentMessage","id":"a","text":"검증할 최종 답변"}}}
{"method":"turn/completed","params":{"threadId":"t","turn":{"id":"q","status":"completed"}}}
`
	var request, preview bytes.Buffer
	body, sent, err := codexExchange(strings.NewReader(frames), &request, "test", "payload", func(b []byte) {
		preview.Write(b)
	}, func() bool { return true })
	if err != nil || !sent || string(body) != "검증할 최종 답변" || preview.String() != "첫 문단" {
		t.Fatal("incorrect response", sent, err)
	}
	if strings.Count(request.String(), "payload") != 1 || !strings.Contains(request.String(), `"test":{"enabled":false}`) {
		t.Fatal("duplicate request or enabled server")
	}
}

func TestCodexFallbackEndsBeforeSubmission(t *testing.T) {
	for _, test := range []struct {
		input string
		sent  bool
	}{
		{strings.Replace(streamStart, "readOnly", "workspaceWrite", 1), false},
		{strings.Replace(streamStart, "https://chatgpt.com/", "https://example.com/", 1), false},
		{strings.Replace(streamStart, `"ephemeral":true`, `"ephemeral":false`, 1), false},
		{strings.Replace(streamStart, `"default"`, `"fast"`, 1), false},
		{strings.Replace(streamStart, `"model_provider"`, `"features":{"codex_hooks":true},"model_provider"`, 1), false},
		{strings.Replace(streamStart, `"model_provider"`, `"features":{"shell_tool":{}},"model_provider"`, 1), false},
		{streamStart + `{"id":4,"error":{"code":-1}}`, true},
		{streamStart, true},
	} {
		var request bytes.Buffer
		body, sent, err := codexExchange(strings.NewReader(test.input), &request, "test", "payload", nil, func() bool { return true })
		if err == nil || body != nil || sent != test.sent || strings.Contains(request.String(), "payload") != sent {
			t.Fatal("incorrect fallback", sent, err)
		}
	}
}

func TestCodexCompatibilityOnlyBeforeSubmission(t *testing.T) {
	for _, tc := range []struct {
		log            string
		sent, canceled bool
		want           int
	}{
		{"Error: Unknown feature flag: code_mode_host", false, false, 2},
		{"Unknown feature flag: computer_use", true, false, 1},
		{"Unknown feature flag: unified_exec_tty", false, true, 1},
		{"invalid config", false, false, 1},
	} {
		ctx, cancel := context.WithCancel(t.Context())
		calls := 0
		out, sent, err := tryCodexStream(ctx, func(compat bool, log io.Writer) ([]byte, bool, error) {
			calls++
			if compat {
				return []byte("translation"), true, nil
			}
			io.WriteString(log, tc.log)
			if tc.canceled {
				cancel()
			}
			return nil, tc.sent, errCodexStream
		})
		cancel()
		if calls != tc.want || (tc.want == 2 && (!sent || err != nil || string(out) != "translation")) {
			t.Fatalf("incorrect startup retry count %d for %+v", calls, tc)
		}
	}
	args := codexStreamArgs(true)
	for _, key := range append(disabledTools(), "computer_use", "code_mode", "codex_hooks") {
		if !slices.Contains(args, "features."+key+"=false") {
			t.Fatal("missing feature restriction", key)
		}
	}
}

func TestCodexBookStreamsConsecutivePages(t *testing.T) {
	pages := []BatchPage{{Number: 106, Text: "First\nSecond"}, {Number: 107, Text: "Next"}}
	var got []previewEvent
	ctx := WithPagePreview(t.Context(), func(n int, body string, complete bool) {
		got = append(got, previewEvent{n, body, complete})
	})
	start := strings.Replace(streamStart, `"model_provider"`, `"features":{"shell_tool":false,"other":{}},"model_provider"`, 1)
	frames := start + `{"id":4,"error":null,"result":{"turn":{"id":"q"}}}
{"method":"item/started","params":{"threadId":"t","turnId":"q","item":{"type":"agentMessage","id":"a"}}}
{"method":"item/agentMessage/delta","params":{"threadId":"t","turnId":"q","itemId":"a","delta":"[[106,\"첫 문단\\n"}}
{"method":"item/agentMessage/delta","params":{"threadId":"t","turnId":"q","itemId":"a","delta":"둘째 문단\"],"}}
{"method":"item/agentMessage/delta","params":{"threadId":"t","turnId":"q","itemId":"a","delta":"[107,\"다음 쪽\"],\"NRH_COMPLETE\"]"}}
{"method":"item/completed","params":{"threadId":"t","turnId":"q","item":{"type":"agentMessage","id":"a","text":"[[106,\"첫 문단\\n둘째 문단\"],[107,\"다음 쪽\"],\"NRH_COMPLETE\"]"}}}
{"method":"turn/completed","params":{"threadId":"t","turn":{"id":"q","status":"completed"}}}
`
	body, sent, err := codexExchange(strings.NewReader(frames), io.Discard, "test", "input", previewWriter(watchPages(ctx, pages)), func() bool { return true })
	if err != nil || !sent {
		t.Fatal("translation failed", err)
	}
	saved, err := parsePages(string(body), pages)
	want := []previewEvent{{106, "첫 문단", false}, {106, "첫 문단\n둘째 문단", true}, {107, "다음 쪽", true}}
	if err != nil || !slices.Equal(got, want) || saved[106] != want[1].body || saved[107] != want[2].body {
		t.Fatal(got, saved, err)
	}
}
