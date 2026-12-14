package provider

import (
	"bytes"
	"context"
	"errors"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"
)

func disabledTools() []string {
	return []string{"shell_tool", "unified_exec", "unified_exec_tty", "shell_snapshot", "apps", "hooks", "plugins",
		"remote_plugin", "image_generation", "multi_agent", "multi_agent_v2", "memories", "code_mode_host"}
}

func arguments(id string, status bool) []string {
	switch id {
	case chatGPT:
		if status {
			return []string{"login", "status"}
		}
		args := []string{"--ask-for-approval", "never", "exec", "--sandbox", "read-only", "--ignore-user-config",
			"--skip-git-repo-check", "--ephemeral", "--color", "never",
			"-c", `forced_login_method="chatgpt"`, "-c", `model_provider="openai"`,
			"-c", `web_search="disabled"`, "-c", "mcp_servers={}", "-c", "project_doc_max_bytes=0",
			"-c", `history.persistence="none"`}
		for _, feature := range disabledTools() {
			args = append(args, "--disable", feature)
		}
		return append(args, "-")
	case claude:
		args := []string{"--safe-mode", "--setting-sources", ""}
		if status {
			return append(args, "auth", "status", "--json")
		}
		return append(args, "--print", "--output-format", "text", "--no-session-persistence", "--tools", "", "--permission-mode", "dontAsk",
			"--strict-mcp-config", "--disable-slash-commands")
	}
	return nil
}

func localPath(path string) bool {
	return filepath.IsAbs(path) && !strings.HasPrefix(path, `\\`) && !strings.HasPrefix(path, "//")
}

// Environment allowlist deliberately excludes API tokens, proxy overrides,
// shell startup files and user-controlled language runtime options.
func environment(id, work string) []string {
	env := platformEnv(work)
	if id == claude {
		env = append(env, "CLAUDE_CODE_SAFE_MODE=1")
	}
	key := "CODEX_HOME"
	if id == claude {
		key = "CLAUDE_CONFIG_DIR"
	}
	if value := os.Getenv(key); localPath(value) {
		env = append(env, key+"="+value)
	}
	return env
}

type boundedOutput struct {
	data  bytes.Buffer
	limit int
}

func (o *boundedOutput) Write(p []byte) (int, error) {
	if len(p) > o.limit-o.data.Len() {
		return 0, io.ErrShortBuffer
	}
	return o.data.Write(p)
}

func runCLI(ctx context.Context, path, id, input string) ([]byte, error) {
	return invoke(ctx, path, id, input, false)
}

// Keep the default model and full output budget. These per-process settings
// never affect account checks, research chat or the user's CLI configuration.
func runTranslationCLI(ctx context.Context, path, id, input string) ([]byte, error) {
	return invoke(ctx, path, id, input, input != "")
}

func invoke(ctx context.Context, path, id, input string, translate bool) ([]byte, error) {
	status := input == ""
	args := arguments(id, status)
	if args == nil || !localPath(path) {
		return nil, errors.New("invalid provider")
	}
	work, err := os.MkdirTemp("", "naranhi-")
	if err != nil {
		return nil, err
	}
	defer os.RemoveAll(work)
	env := environment(id, work)
	if translate {
		switch id {
		case chatGPT:
			args = append(args[:len(args)-1], "-c", `model_reasoning_effort="low"`, "-")
		case claude:
			// Older CLIs ignore this environment variable instead of rejecting a flag.
			env = append(env, "CLAUDE_CODE_EFFORT_LEVEL=low")
		}
		if feed := previewWriter(ctx); feed != nil {
			switch id {
			case claude:
				return streamClaude(ctx, path, work, env, args, input, feed)
			case chatGPT:
				// Older installations can still use exec. Never resend a
				// turn after its contents have been handed to the CLI.
				out, submitted, err := streamCodex(ctx, path, work, env, input, feed)
				if submitted || ctx.Err() != nil {
					return out, err
				}
				if notice, _ := ctx.Value(batchOnlyKey{}).(func()); notice != nil {
					notice()
				}
			}
		}
	}
	cmd := exec.CommandContext(ctx, path, args...)
	cmd.Dir = work
	cmd.Env = env
	cmd.Stdin = strings.NewReader(input)
	cmd.WaitDelay = 2 * time.Second
	configureProcess(cmd)
	out := &boundedOutput{limit: 1 << 20}
	if status {
		out.limit = 64 << 10
		// Codex uses stderr for login status. Never return diagnostics to the UI.
		if id == chatGPT {
			cmd.Stderr = out
		}
	}
	cmd.Stdout = out
	if err := cmd.Run(); err != nil {
		return nil, err
	}
	return out.data.Bytes(), nil
}
