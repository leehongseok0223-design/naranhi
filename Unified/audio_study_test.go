package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"testing"

	"naranhi/unified/internal/audiobook"
)

const quizResponse = `{"pre":"읽는 시간은 어떤 영향을 줄까요?","summary":"읽기 시간을 비교했습니다.\n오래 읽을수록 더 잘 기억했습니다.","question":"어느 집단이 더 잘 기억했을까요?","answer":"천천히 읽은 집단입니다.","evidence":"The slower group recalled 16 items."}`

func quizChapter() audiobook.PlanChapter {
	return audiobook.PlanChapter{Title: "연구 결과", Text: "The slower\ngroup recalled 16 items. " + strings.Repeat("읽기 시간을 비교한 결과입니다. ", 10)}
}

func TestAudioStudyOneChapterPerPrompt(t *testing.T) {
	a := &App{}
	first := quizChapter()
	second := audiobook.PlanChapter{Title: "별도 제목", Text: strings.Replace(first.Text, "16", "19", 1)}
	chapters := []audiobook.PlanChapter{
		{Title: "제목과 요약 · 1", Text: first.Text},
		first,
		{Text: strings.Repeat("가", 119) + strings.Repeat(" 1 ", 200)},
		second,
	}
	if !studyEligible(audiobook.PlanChapter{Text: strings.Repeat("가", 120)}) {
		t.Fatal("boundary skipped")
	}
	calls, progress := 0, 0
	got, err := a.draftAudioStudy(t.Context(), "claude", chapters, func(_ context.Context, service, prompt string) (string, error) {
		calls++
		var data map[string]string
		if calls > 2 || progress != calls || service != "claude" || !strings.HasPrefix(prompt, insightRules) || len(prompt) > maxChatBytes ||
			json.Unmarshal([]byte(strings.TrimPrefix(prompt, audioStudyPrompt)), &data) != nil || len(data) != 1 || data["text"] != chapters[calls*2-1].Text {
			t.Fatalf("unexpected request %d", calls)
		}
		return strings.Replace(quizResponse, "16", fmt.Sprint(13+3*calls), 1), nil
	}, func(msg string) {
		progress++
		if !strings.Contains(msg, fmt.Sprintf("(%d/2)", progress)) {
			t.Fatal(msg)
		}
	})
	if err != nil || calls != 2 || len(got) != 4 || got[0] != nil || got[2] != nil || got[1] == nil || got[3] == nil ||
		strings.Contains(got[1].Summary, "\n") || !strings.Contains(got[3].Evidence, "19 items.") {
		t.Fatalf("incorrect study script %v, %v", got, err)
	}
}

func TestAudioStudyPreflight(t *testing.T) {
	a := &App{}
	ch := quizChapter()
	long := audiobook.PlanChapter{Text: strings.Repeat("가", 4001)}
	many := make([]audiobook.PlanChapter, 21)
	for i := range many {
		many[i] = ch
	}
	for _, tc := range []struct {
		service  string
		chapters []audiobook.PlanChapter
	}{
		{"", many[:1]}, {"other", many[:1]}, {"claude", nil}, {"chatgpt", many},
		{"claude", []audiobook.PlanChapter{ch, long}}, {"chatgpt", []audiobook.PlanChapter{{Title: "제목과 요약", Text: ch.Text}, {Text: "짧은 본문"}}},
	} {
		if _, err := a.draftAudioStudy(t.Context(), tc.service, tc.chapters, unexpectedInsightCall, nil); err == nil {
			t.Fatal("invalid request accepted")
		}
	}
	calls := 0
	if _, err := a.draftAudioStudy(t.Context(), "chatgpt", many[:20], func(context.Context, string, string) (string, error) {
		calls++
		return quizResponse, nil
	}, nil); err != nil || calls != 20 {
		t.Fatal(calls, err)
	}
}

func TestAudioStudyEvidenceAndProviderErrors(t *testing.T) {
	a := &App{}
	for _, raw := range []string{
		"invalid", strings.Repeat("a", 64<<10+1),
		strings.Replace(quizResponse, "16 items", "19 items", 1),
		strings.Replace(quizResponse, "slower group", "slower", 1),
		strings.Replace(quizResponse, "The slower", "the slower", 1),
		strings.Replace(quizResponse, "The slower group recalled 16 items.", "items.", 1),
		strings.Replace(quizResponse, "천천히 읽은 집단입니다.", "", 1),
		strings.Replace(quizResponse, "천천히 읽은 집단입니다.", strings.Repeat("글", 151), 1),
		strings.Replace(quizResponse, "줄까요?", "줄까요? 또 누구일까요?", 1),
	} {
		got, err := a.draftAudioStudy(t.Context(), "chatgpt", []audiobook.PlanChapter{quizChapter()}, func(context.Context, string, string) (string, error) { return raw, nil }, nil)
		if !errors.Is(err, errInsightFormat) || got != nil || strings.Contains(err.Error(), "items") {
			t.Fatal("unverified answer accepted or leaked", err)
		}
	}
	providerErr := errors.New("연결 오류")
	got, err := a.draftAudioStudy(t.Context(), "chatgpt", []audiobook.PlanChapter{quizChapter()}, func(context.Context, string, string) (string, error) { return "", providerErr }, nil)
	if got != nil || !errors.Is(err, providerErr) {
		t.Fatal(err)
	}
}

func TestAudioStudyPrivacyAndCancellation(t *testing.T) {
	a := &App{}
	set := func(on bool) { local.Lock(); local.Private = on; local.Unlock() }
	prior := a.isPrivate()
	t.Cleanup(func() { set(prior) })
	chapters := []audiobook.PlanChapter{quizChapter(), quizChapter()}
	set(true)
	if _, err := a.draftAudioStudy(t.Context(), "claude", chapters, unexpectedInsightCall, nil); !errors.Is(err, blocked) {
		t.Fatal(err)
	}
	set(false)
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	for _, during := range []bool{true, false} {
		set(false)
		calls := 0
		got, err := a.draftAudioStudy(ctx, "claude", chapters, func(context.Context, string, string) (string, error) {
			calls++
			if during {
				set(true)
			} else {
				cancel()
			}
			return quizResponse, nil
		}, nil)
		if got != nil || calls != 1 || during && !errors.Is(err, blocked) || !during && !errors.Is(err, context.Canceled) {
			t.Fatal("late response accepted", calls, err)
		}
	}
	if _, err := a.draftAudioStudy(ctx, "claude", chapters, unexpectedInsightCall, nil); !errors.Is(err, context.Canceled) {
		t.Fatal(err)
	}
}
