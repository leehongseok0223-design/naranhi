package main

import (
	"context"
	"testing"

	"naranhi/unified/internal/provider"
)

const affectPage = "Emotional learning analytics\nKeywords: Affect, affective science, affective computing"

func TestAffectReadingTerms(t *testing.T) {
	spec, err := newSpec("chatgpt", provider.Options{})
	if err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct{ body, want string }{
		{"정동과학은 정동 과학(affective science)을 다룬다.", "정서과학은 정서과학(affective science)을 다룬다."},
		{"키워드: 정동, 정동과학, 정동 컴퓨팅", "키워드: 정서, 정서과학, 정동 컴퓨팅"},
		{"주제어： 학습 분석； 정동 (Affect)； 연구", "주제어： 학습 분석； 정서 (Affect)； 연구"},
		{"핵심어\r\n정동\r\n정동 과학", "핵심어\r\n정서\r\n정서과학"},
		{"초록 끝. Keywords: 정동, 학습 분석\n정동", "초록 끝. Keywords: 정서, 학습 분석\n정동"},
		{"정동, 정동은 그대로.\n키워드: 정동 이론, 정동성", "정동, 정동은 그대로.\n키워드: 정동 이론, 정동성"},
		{"키워드: 정동, 정동 과", "키워드: 정서, 정동 과"},
		{"정동 과", "정동 과"},
		{"[[NRH_1]]\n정동과학", "[[NRH_1]]\n정서과학"},
		{"정동과학\n참고문헌\n정동 과학\n키워드: 정동", "정서과학\n참고문헌\n정동 과학\n키워드: 정동"},
	} {
		got := spec.readingTerms(affectPage, tc.body)
		if got != tc.want || spec.readingTerms(affectPage, got) != got {
			t.Errorf("reading %q: got %q, want %q", tc.body, got, tc.want)
		}
	}
	if got := spec.readingTerms("Agentivism\n"+affectPage, "행위주체주의(Agentivism)는 정동 과학"); got != "에이전티비즘(Agentivism)은 정서과학" {
		t.Fatal("lost another terminology correction", got)
	}
	const original = "Keywords: Affect, affective science, affective computing, educational data mining, learning\nanalytics"
	const displayed = "키워드: 정동, 정동과학, 감성 컴퓨팅, 교육 데이터 마이닝, 학습 분석"
	const corrected = "키워드: 정서, 정서과학, 감성 컴퓨팅, 교육 데이터 마이닝, 학습 분석"
	if got := spec.readingTerms(original, displayed); got != corrected {
		t.Fatal("unexpected educational keyword list", got)
	}
}

func TestAffectReadingGuardrails(t *testing.T) {
	const saved = "키워드: 정동, 정동 과학"
	for _, tc := range []struct {
		opts   provider.Options
		source string
		want   string
	}{
		{provider.Options{}, "Keywords: Affect, affective science", saved},
		{provider.Options{Discipline: "edtech"}, "Keywords: Affect, affective science", "키워드: 정서, 정서과학"},
		{provider.Options{}, "These changes affect student learning.", saved},
		{provider.Options{}, "Learning analytics and affective sciences affect student learning.", "키워드: 정동, 정서과학"},
		{provider.Options{}, "Learning analytics\nReferences\n" + affectPage, saved},
		{provider.Options{}, "Affect theory and " + affectPage, saved},
		{provider.Options{Target: "ja"}, affectPage, saved},
		{provider.Options{Discipline: "humanities"}, affectPage, saved},
		{provider.Options{Glossary: "Affect=정동"}, affectPage, "키워드: 정동, 정서과학"},
		{provider.Options{Glossary: "affective science=정동 과학"}, affectPage, "키워드: 정서, 정동 과학"},
	} {
		spec, err := newSpec("claude", tc.opts)
		if err != nil {
			t.Fatal(err)
		}
		if got := spec.readingTerms(tc.source, saved); got != tc.want {
			t.Errorf("source %q, options %+v: got %q, want %q", tc.source, tc.opts, got, tc.want)
		}
	}
}

func TestAffectReadingAndExportKeepSavedText(t *testing.T) {
	path := testLibrary(t)
	a := startReader(t)
	id := openPaper(t, a, path).Paper.ID
	const refs = "\nReferences\n[1] 정동 과학"
	const saved = "키워드: 정동, 정동 과학" + refs
	const want = "키워드: 정서, 정서과학" + refs
	a.text = affectPage + refs
	hash := sourceHash(a.text)
	if err := a.db.SaveTranslation(id, 1, "claude", hash, saved); err != nil {
		t.Fatal(err)
	}
	reading, err := a.ReadingTranslation(id, 1, "chatgpt", provider.Options{})
	if err != nil || reading.Body != want || reading.Service != "claude" {
		t.Fatal("reading cache", reading, err)
	}
	pages, err := a.ReadingPages(id, "chatgpt", provider.Options{})
	if err != nil || pages[1] != want {
		t.Fatal("export", pages, err)
	}
	if raw, err := a.db.Translation(id, 1, "claude", hash); err != nil || raw != saved {
		t.Fatal("display correction changed saved text")
	}
	a.translate = func(context.Context, string, string) (string, error) {
		return "키워드: 정동, 정동과학", nil
	}
	if got, err := a.Translate(id, 1, "chatgpt"); err != nil || got != want {
		t.Fatal("new translation", got, err)
	}
}
