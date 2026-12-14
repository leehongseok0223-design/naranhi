// Package provider delegates page translations to the user's installed CLI.
// Authentication stays with the CLI. Only a readiness flag reaches the UI.
package provider

import (
	"context"
	"encoding/json"
	"errors"
	"regexp"
	"strings"
	"sync"
	"time"
	"unicode/utf8"
)

type Service struct {
	ID        string `json:"id"`
	Name      string `json:"name"`
	Installed bool   `json:"installed"`
	Ready     bool   `json:"ready"`
}

const (
	chatGPT       = "chatgpt"
	claude        = "claude"
	maxPage       = 128 << 10
	statusTimeout = 15 * time.Second
	pageTimeout   = 180 * time.Second
)

type client struct {
	find func(string) string
	run  func(ctx context.Context, path, id, input string) ([]byte, error)
}

// Status checks only local installation and sign-in. It sends no prompt.
func Status(ctx context.Context) []Service {
	return client{findCLI, runCLI}.status(ctx)
}

// StatusFor checks one subscription without waiting for unrelated CLIs.
func StatusFor(ctx context.Context, id string) Service {
	return client{findCLI, runCLI}.statusFor(ctx, id)
}

func (c client) statusFor(ctx context.Context, id string) Service {
	s := Service{ID: id}
	switch id {
	case chatGPT:
		s.Name = "ChatGPT"
	case claude:
		s.Name = "Claude"
	default:
		return Service{}
	}
	if ctx.Err() != nil {
		return s
	}
	if path := c.find(id); path != "" && ctx.Err() == nil {
		s.Installed = true
		s.Ready = c.check(ctx, path, id) == nil
	}
	return s
}

func (c client) status(ctx context.Context) []Service {
	ids := []string{chatGPT, claude}
	services := make([]Service, len(ids))
	var wg sync.WaitGroup
	for i, id := range ids {
		wg.Go(func() {
			services[i] = c.statusFor(ctx, id)
		})
	}
	wg.Wait()
	return services
}

func (c client) check(ctx context.Context, path, id string) error {
	ctx, cancel := context.WithTimeout(ctx, statusTimeout)
	defer cancel()
	out, err := c.run(ctx, path, id, "")
	if ctx.Err() != nil {
		return contextError(ctx)
	}
	if err != nil || !signedIn(id, out) {
		return errors.New("공식 CLI에서 구독 계정으로 로그인했는지 확인해 주세요.")
	}
	return nil
}

var ansiColor = regexp.MustCompile(`\x1b\[[0-9;]*m`)

func signedIn(id string, raw []byte) bool {
	body := strings.TrimPrefix(strings.TrimSpace(string(raw)), "\ufeff")
	switch id {
	case chatGPT:
		// Codex may print warnings alongside its login status on Windows.
		found := false
		for _, line := range strings.Split(ansiColor.ReplaceAllString(body, ""), "\n") {
			line = strings.TrimSpace(line)
			switch {
			case line == "Logged in using ChatGPT":
				found = true
			case strings.EqualFold(line, "Not logged in"), strings.HasPrefix(line, "Logged in using "):
				return false
			}
		}
		return found
	case claude:
		var s struct {
			LoggedIn                                                bool
			AuthMethod, APIProvider, APIKeySource, SubscriptionType string
		}
		if json.Unmarshal([]byte(body), &s) != nil || !s.LoggedIn || s.AuthMethod != "claude.ai" ||
			s.APIProvider != "firstParty" || (s.APIKeySource != "" && s.APIKeySource != "none") {
			return false
		}
		switch strings.ToLower(strings.TrimSpace(s.SubscriptionType)) {
		case "pro", "max", "ultra", "team", "enterprise":
			return true
		}
	}
	return false
}

// Ask sends one application prompt under the same no-tools, subscription-only
// policy as page translation. Only the model's plain text response is returned.
func Ask(ctx context.Context, id, prompt string) (string, error) {
	if len(prompt) > maxPage {
		return "", errors.New("요청이 너무 깁니다. 선택 영역을 줄여 주세요.")
	}
	return client{findCLI, runCLI}.ask(ctx, id, prompt)
}

func (c client) ask(ctx context.Context, id, prompt string) (string, error) {
	return c.request(ctx, id, prompt, nil)
}

func (c client) request(ctx context.Context, id, prompt string, batch *translationBatch) (string, error) {
	return c.requestWithin(ctx, id, prompt, batch, pageTimeout)
}

func (c client) requestWithin(ctx context.Context, id, prompt string, batch *translationBatch, timeout time.Duration) (string, error) {
	if id != chatGPT && id != claude {
		return "", errors.New("ChatGPT 또는 Claude를 선택해 주세요.")
	}
	if !utf8.ValidString(prompt) || strings.TrimSpace(prompt) == "" {
		return "", errors.New("요청할 텍스트가 없습니다.")
	}
	if ctx.Err() != nil {
		return "", contextError(ctx)
	}
	path, err := c.authorize(ctx, id, batch)
	if err != nil {
		return "", err
	}
	ctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	out, err := c.run(ctx, path, id, prompt)
	if ctx.Err() != nil {
		return "", contextError(ctx)
	}
	if err != nil {
		return "", errors.New("구독 요청에 실패했습니다. 사용 한도와 연결 상태를 확인해 주세요.")
	}
	result := strings.TrimSpace(string(out))
	if !utf8.Valid(out) || result == "" {
		return "", errors.New("응답을 확인할 수 없습니다. 다시 시도해 주세요.")
	}
	return result, nil
}

func contextError(ctx context.Context) error {
	if errors.Is(ctx.Err(), context.DeadlineExceeded) {
		return errors.New("구독 서비스 응답 시간이 초과되었습니다.")
	}
	return errors.New("요청을 취소했습니다.")
}
