package main

import (
	"context"
	"testing"

	"naranhi/unified/internal/provider"
)

func TestAgentivismBoundaries(t *testing.T) {
	s, err := newSpec("claude", provider.Options{Source: "en"})
	if err != nil {
		t.Fatal(err)
	}
	const label = "행위주체주의(Agentivism)"
	const fixed = "에이전티비즘(Agentivism)"
	for _, source := range []string{"Agency and agent", "Agency\nReferences\n[1] Agentivism"} {
		if got := s.readingTerms(source, label); got != label {
			t.Fatal("changed unrelated text", got)
		}
	}
	const body = "‘" + label + "’\n" + label + "가 " + label + "와 " + label + "로 반" + label
	const want = "‘" + fixed + "’\n" + fixed + "이 " + fixed + "과 " + fixed + "으로 반" + label
	if got := s.readingTerms("Agentivism", body); got != want {
		t.Fatal(got)
	}
}

func TestCoinedTermRepetitions(t *testing.T) {
	spec, _ := newSpec("chatgpt", provider.Options{})
	const source = "Agentivism\nAgentivism is a new concept. Agentivism and agency."
	const saved = "행위주체주의(Agentivism)\n행위주체주의는 새 개념이다. 행위주체주의와 행위주체성."
	const want = "에이전티비즘(Agentivism)\n에이전티비즘은 새 개념이다. 에이전티비즘과 행위주체성."
	if got := spec.readingTerms(source, saved); got != want {
		t.Fatalf("inconsistent reading term: %s", got)
	}
}

func TestAgentivismReadingAndExport(t *testing.T) {
	path := testLibrary(t)
	a := startReader(t)
	id := openPaper(t, a, path).Paper.ID
	const refs = "\nReferences\n[1] 행위주체주의(Agentivism)"
	a.text = "Agentivism: a learning theory\nAgency and agent." + refs
	const saved = "행위주체주의(Agentivism)는 학습 이론이다.\n행위주체주의와 주체성(agency), 행위자(agent)." + refs
	const want = "에이전티비즘(Agentivism)은 학습 이론이다.\n행위주체주의와 주체성(agency), 행위자(agent)." + refs
	var opts provider.Options
	a.applePages = map[int]string{1: saved}
	for _, service := range []string{"apple", "claude"} {
		if service == "claude" {
			if err := a.db.SaveTranslation(id, 1, service, sourceHash(a.text), saved); err != nil {
				t.Fatal(err)
			}
		}
		got, err := a.ReadingTranslation(id, 1, "chatgpt", opts)
		if err != nil || got.Body != want || got.Service != service {
			t.Fatalf("read %s: %+v, %v", service, got, err)
		}
		pages, err := a.ReadingPages(id, "chatgpt", opts)
		if err != nil || pages[1] != want {
			t.Fatalf("export %s: %v, %v", service, pages, err)
		}
	}
	if raw, err := a.db.Translation(id, 1, "claude", sourceHash(a.text)); err != nil || raw != saved || a.applePages[1] != saved {
		t.Fatal("display correction changed the saved translation")
	}

	a.translate = func(context.Context, string, string) (string, error) {
		return "행위주체주의(Agentivism)를 설명한다.", nil
	}
	if got, err := a.Translate(id, 1, "chatgpt"); err != nil || got != "에이전티비즘(Agentivism)을 설명한다."+refs {
		t.Fatal(got, err)
	}
	custom := provider.Options{Source: "en", Glossary: "agentivism=행위주체주의"}
	a.translateWith = func(context.Context, string, string, provider.Options) (string, error) {
		return "행위주체주의(Agentivism)를 설명한다.", nil
	}
	for range 2 {
		if got, err := a.TranslateWith(id, 1, "chatgpt", custom); err != nil || got != "행위주체주의(Agentivism)를 설명한다."+refs {
			t.Fatal("user glossary overridden", got, err)
		}
	}
}
