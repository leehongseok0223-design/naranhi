package provider

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"os/exec"
	"slices"
	"strings"
	"time"
	"unicode/utf8"
)

var errClaudeStream = errors.New("invalid Claude translation stream")

// Preserve the isolated translation command and change only its output mode.
func streamClaude(ctx context.Context, path, work string, env, args []string, input string, feed func([]byte)) ([]byte, error) {
	i := slices.Index(args, "--output-format")
	if !localPath(path) || i < 0 || i+1 >= len(args) || args[i+1] != "text" {
		return nil, errClaudeStream
	}
	args = slices.Clone(args)
	args[i+1] = "stream-json"
	args = append(args, "--include-partial-messages", "--verbose")

	ctx, cancel := context.WithTimeout(ctx, 30*time.Minute)
	cmd := exec.CommandContext(ctx, path, args...)
	cmd.Dir = work
	cmd.Env = env
	cmd.Stdin = strings.NewReader(input)
	cmd.WaitDelay = 2 * time.Second
	configureProcess(cmd)

	// Run owns the OS pipes and reaps the process even if a child inherits
	// stdout. Forward a failed exit as a read error, never expose stderr.
	r, w := io.Pipe()
	cmd.Stdout = w
	done := make(chan struct{})
	go func() {
		defer close(done)
		w.CloseWithError(cmd.Run())
	}()
	defer func() {
		cancel()
		r.Close()
		<-done
	}()
	return readClaudeStream(ctx, r, feed)
}

// A JSON event may include an escaped copy of the full answer plus metadata.
// Bound each line and the wire stream separately from decoded translation text.
const (
	claudeTextLimit   = 1 << 20
	claudeEventLimit  = 8 << 20
	claudeStreamLimit = 64 << 20
)

func readClaudeStream(ctx context.Context, r io.Reader, feed func([]byte)) ([]byte, error) {
	wire := &io.LimitedReader{R: r, N: claudeStreamLimit + 1}
	scanner := bufio.NewScanner(wire)
	scanner.Buffer(make([]byte, 64<<10), claudeEventLimit)
	remaining := claudeTextLimit
	var result string
	for scanner.Scan() {
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		line := bytes.TrimSpace(scanner.Bytes())
		if len(line) == 0 {
			continue
		}
		var msg struct {
			Type    string
			Subtype string
			IsError *bool   `json:"is_error"`
			Parent  *string `json:"parent_tool_use_id"`
			Result  string
			Event   struct {
				Type  string
				Delta struct{ Type, Text string }
			}
		}
		if !utf8.Valid(line) || json.Unmarshal(line, &msg) != nil || msg.Type == "" {
			return nil, errClaudeStream
		}
		if msg.Parent != nil {
			continue
		}
		switch msg.Type {
		case "stream_event":
			delta := msg.Event.Delta
			if msg.Event.Type != "content_block_delta" || delta.Type != "text_delta" || delta.Text == "" {
				continue
			}
			result = ""
			if len(delta.Text) > remaining {
				return nil, errClaudeStream
			}
			remaining -= len(delta.Text)
			if feed != nil {
				feed([]byte(delta.Text))
			}
		case "result":
			// Notifications may follow a result. Only a successful final
			// result can proceed to parsePages, even if previews looked valid.
			if msg.Subtype != "success" || msg.IsError == nil || *msg.IsError ||
				len(msg.Result) > claudeTextLimit || strings.TrimSpace(msg.Result) == "" {
				return nil, errClaudeStream
			}
			result = msg.Result
		}
	}
	if ctx.Err() != nil {
		return nil, ctx.Err()
	}
	if scanner.Err() != nil || wire.N == 0 || result == "" {
		return nil, errClaudeStream
	}
	return []byte(result), nil
}
