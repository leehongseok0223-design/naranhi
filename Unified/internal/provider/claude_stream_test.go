package provider

import (
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"slices"
	"strings"
	"testing"
	"time"
)

const (
	claudeDeltaFixture = `{"type":"stream_event","event":{"type":"content_block_delta","delta":{"type":"text_delta","text":"미리 보기"}}}`
	claudeFinalFixture = `{"type":"result","subtype":"success","is_error":false,"result":"[[20,\"결과\"],\"NRH_COMPLETE\"]"}`
	claudeFinalBody    = `[[20,"결과"],"NRH_COMPLETE"]`
)

func TestClaudeStreamFiltersEvents(t *testing.T) {
	lines := []string{
		`{"type":"system","subtype":"init","session_id":"private"}`,
		`{"type":"stream_event","event":{"type":"content_block_delta","delta":{"type":"thinking_delta","text":"private"}}}`,
		`{"type":"stream_event","event":{"type":"message_start","delta":{"type":"text_delta","text":"private"}}}`,
		`{"type":"assistant","message":{"content":[{"type":"text","text":"copy"}]}}`,
		`{"type":"stream_event","parent_tool_use_id":"subagent","event":{"type":"content_block_delta","delta":{"type":"text_delta","text":"private"}}}`,
		claudeDeltaFixture,
		`{"type":"stream_event","event":{"type":"content_block_delta","delta":{"type":"text_delta","text":"\t문단\n"}}}`,
		claudeFinalFixture,
		`{"type":"system","subtype":"task_notification"}`,
	}
	var got []string
	out, err := readClaudeStream(t.Context(), strings.NewReader(strings.Join(lines, "\r\n")), func(b []byte) {
		got = append(got, string(b))
	})
	if err != nil || string(out) != claudeFinalBody || !slices.Equal(got, []string{"미리 보기", "\t문단\n"}) {
		t.Fatalf("unexpected preview %q, result %q, error %v", got, out, err)
	}
}

func TestClaudeStreamRequiresSuccessfulResult(t *testing.T) {
	for _, raw := range []string{
		claudeDeltaFixture,
		claudeFinalFixture + "\n" + claudeDeltaFixture,
		claudeFinalFixture + "\n" + `{"type":"result","subtype":"error_max_turns","is_error":true}`,
		claudeFinalFixture + "\nprivate diagnostic",
		`{"type":"result","subtype":"success","is_error":true,"result":"private"}`,
		`{"type":"result","subtype":"success","result":"private"}`,
		`{"type":"result","subtype":"error_during_execution","is_error":false,"result":"private"}`,
		`{"type":"result","subtype":"success","is_error":false,"result":"  "}`,
		strings.Replace(claudeFinalFixture, "결과", "\xff", 1),
	} {
		out, err := readClaudeStream(t.Context(), strings.NewReader(raw), nil)
		if out != nil || !errors.Is(err, errClaudeStream) {
			t.Fatalf("accepted unsafe response or exposed diagnostics: %v", err)
		}
	}
}

func TestClaudeStreamBounds(t *testing.T) {
	text := strings.Repeat("x", claudeTextLimit)
	encode := func(body string) string {
		return `{"type":"result","subtype":"success","is_error":false,"result":"` + body + `"}`
	}
	if out, err := readClaudeStream(t.Context(), strings.NewReader(encode(text)), nil); err != nil || string(out) != text {
		t.Fatal("failed on a valid large result event")
	}
	for _, raw := range []string{
		encode(text + "x"),
		strings.Replace(claudeDeltaFixture, "미리 보기", text, 1) + "\n" + claudeDeltaFixture + "\n" + claudeFinalFixture,
		strings.Repeat(" ", claudeEventLimit+1) + "\n" + claudeFinalFixture,
	} {
		if out, err := readClaudeStream(t.Context(), strings.NewReader(raw), nil); out != nil || !errors.Is(err, errClaudeStream) {
			t.Fatal("accepted oversized output")
		}
	}
}

// Exercise the real process and pipe lifecycle with this test binary only.
func TestClaudeStreamHelper(t *testing.T) {
	if os.Getenv("NARANHI_CLAUDE_STREAM_TEST") != "1" {
		return
	}
	want := arguments(claude, false)
	want[slices.Index(want, "--output-format")+1] = "stream-json"
	want = append(want, "--include-partial-messages", "--verbose")
	i := slices.Index(os.Args, "--")
	if i < 0 || !slices.Equal(os.Args[i+1:], want) || os.Getenv("CLAUDE_CODE_SAFE_MODE") != "1" {
		os.Exit(2)
	}
	raw, err := io.ReadAll(os.Stdin)
	if err != nil {
		os.Exit(2)
	}
	fmt.Fprintln(os.Stderr, "private diagnostic")
	fmt.Fprintln(os.Stdout, claudeDeltaFixture)
	if string(raw) == "cancel" {
		time.Sleep(10 * time.Second)
	}
	fmt.Fprintln(os.Stdout, claudeFinalFixture)
	if string(raw) != "success" {
		os.Exit(1)
	}
	os.Exit(0)
}

func TestClaudeStreamProcess(t *testing.T) {
	exe, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	work := t.TempDir()
	env := append(environment(claude, work), "NARANHI_CLAUDE_STREAM_TEST=1")
	args := append([]string{"-test.run=^TestClaudeStreamHelper$", "--"}, arguments(claude, false)...)
	original := slices.Clone(args)
	for _, input := range []string{"success", "failed exit", "cancel"} {
		ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
		var preview string
		out, err := streamClaude(ctx, exe, work, env, args, input, func(b []byte) {
			preview += string(b)
			if input == "cancel" {
				cancel()
			}
		})
		cancel()
		if preview != "미리 보기" || !slices.Equal(args, original) {
			t.Fatalf("%s: preview %q or arguments changed", input, preview)
		}
		if input == "success" {
			if err != nil || string(out) != claudeFinalBody {
				t.Fatalf("unexpected result %q, %v", out, err)
			}
		} else if out != nil || err == nil || strings.Contains(err.Error(), "private") {
			t.Fatalf("%s: accepted failed process or exposed diagnostics", input)
		}
		if input == "cancel" && !errors.Is(err, context.Canceled) {
			t.Fatalf("cancellation lost: %v", err)
		}
	}
}
