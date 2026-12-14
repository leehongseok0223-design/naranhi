package provider

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestBatchVerificationBoundaries(t *testing.T) {
	path := filepath.Join(t.TempDir(), "fake")
	install := func(s string) {
		if err := os.WriteFile(path, []byte(s), 0700); err != nil {
			t.Fatal(err)
		}
	}
	install("1")
	finds, logins, pages := 0, 0, 0
	fail, offline := false, false
	c := client{func(string) string { finds++; return path }, func(ctx context.Context, path, id, input string) ([]byte, error) {
		if input == "" {
			logins++
			if offline {
				return nil, errors.New("signed out")
			}
			if id == claude {
				return []byte(claudeStatus), nil
			}
			return []byte(codexStatus), nil
		}
		pages++
		if fail {
			return nil, errors.New("offline")
		}
		return []byte(`{"translation":"완료"}`), nil
	}}
	ctx := WithTranslationBatch(t.Context())
	translate := func(id string, wantError bool) {
		t.Helper()
		_, err := c.translateWith(ctx, id, sample, Options{})
		if (err != nil) != wantError {
			t.Fatalf("unexpected error: %v", err)
		}
	}
	check := func(f, l, p int) {
		t.Helper()
		if finds != f || logins != l || pages != p {
			t.Fatalf("finds, checks, requests = %d,%d,%d; want %d,%d,%d", finds, logins, pages, f, l, p)
		}
	}
	for range 4 {
		translate(chatGPT, false)
	}
	check(1, 1, 4)
	if _, err := c.ask(ctx, chatGPT, "question"); err != nil {
		t.Fatal(err)
	}
	check(2, 2, 5)
	ctx.Value(batchKey{}).(*translationBatch).verified = time.Now().Add(-verificationWindow)
	translate(chatGPT, false)
	check(3, 3, 6)
	install("updated")
	translate(chatGPT, false)
	check(4, 4, 7)
	fail = true
	translate(chatGPT, true)
	check(4, 4, 8)
	fail = false
	translate(chatGPT, false)
	check(5, 5, 9)
	ctx = WithTranslationBatch(t.Context())
	translate(chatGPT, false)
	check(6, 6, 10)
	translate(claude, false)
	translate(claude, false)
	check(7, 8, 12)
	offline = true
	translate(claude, true)
	check(7, 9, 12)
	translate(chatGPT, true)
	check(8, 10, 12)
}

func TestTranslationEffort(t *testing.T) {
	exe, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	t.Setenv("CLAUDE_CODE_EFFORT_LEVEL", "max")
	for _, id := range []string{chatGPT, claude} {
		for _, tc := range []struct {
			run  func(context.Context, string, string, string) ([]byte, error)
			want string
		}{
			{runCLI, "default"}, {runTranslationCLI, "low"},
		} {
			c := client{func(string) string { return exe }, tc.run}
			got, err := c.translateWith(t.Context(), id, "effort", Options{})
			if err != nil || got != tc.want {
				t.Fatalf("%s effort = %s, %v", id, got, err)
			}
		}
	}
}

func BenchmarkBatchCLI(b *testing.B) {
	exe, err := os.Executable()
	if err != nil {
		b.Fatal(err)
	}
	for _, name := range []string{"separate", "batch"} {
		b.Run(name, func(b *testing.B) {
			logins := 0
			c := client{func(string) string { return exe }, func(ctx context.Context, path, id, input string) ([]byte, error) {
				if input == "" {
					logins++
				}
				return runTranslationCLI(ctx, path, id, input)
			}}
			for range b.N {
				ctx := b.Context()
				if name == "batch" {
					ctx = WithTranslationBatch(ctx)
				}
				for range 10 {
					if _, err := c.translateWith(ctx, chatGPT, sample, Options{}); err != nil {
						b.Fatal(err)
					}
				}
			}
			b.ReportMetric(float64(logins)/float64(b.N), "checks/10pages")
		})
	}
}
