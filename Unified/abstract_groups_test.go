package main

import (
	"context"
	"strings"
	"testing"
)

func TestGroupAbstracts(t *testing.T) {
	a := startReader(t)
	q := GroupRequest{Service: "chatgpt", Criterion: "연구 방법", Labels: []string{"실험"}, Studies: []Study{
		{Title: "A", Abstract: "A controlled experiment was used."},
		{Title: "B", Abstract: "We conducted interviews."},
		{Title: "No abstract private title"},
	}}
	rows, err := a.groupAbstracts(q, func(_ context.Context, _ string, prompt string) (string, error) {
		if strings.Contains(prompt, "private title") || !strings.Contains(prompt, "연구 방법") {
			t.Fatal(prompt)
		}
		return `{"items":[{"index":1,"label":"실험","reason":"실험 연구","quote":"controlled experiment"},{"index":1,"label":"중복","reason":"중복","quote":"controlled experiment"},{"index":2,"label":"실험","reason":"근거 불일치","quote":"controlled experiment"},{"index":3,"label":"추측","reason":"없음","quote":"controlled experiment"}]}`, nil
	})
	if err != nil || len(rows) != 1 || rows[0].Label != "실험" || rows[0].Index != 1 {
		t.Fatal(rows, err)
	}
}

func TestGroupingQuestion(t *testing.T) {
	a := startReader(t)
	calls := 0
	for range 2 {
		q, err := a.askGrouping("chatgpt", []string{"Reading", "Recall"}, func(_ context.Context, _ string, prompt string) (string, error) {
			calls++
			if !strings.Contains(prompt, "Recall") {
				t.Fatal(prompt)
			}
			return `{"question":"두 논문을 어떤 기준으로 나눌까요?","options":["학년","검사 시점","읽기 전략"]}`, nil
		})
		if err != nil || len(q.Options) != 3 {
			t.Fatal(q, err)
		}
	}
	if calls != 2 {
		t.Fatal(calls)
	}
}
