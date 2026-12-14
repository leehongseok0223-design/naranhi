package main

import (
	"context"
	"strings"
	"testing"

	"naranhi/unified/internal/provider"
)

func TestDisciplineCacheAndRestoration(t *testing.T) {
	old, err := newSpec("claude", provider.Options{Source: "en", Glossary: "trial = 시험"})
	legacy := digest([]byte(`{"source":"en","target":"ko","glossary":"trial=시험"}`))
	if err != nil || old.scope != "claude/v1/"+legacy {
		t.Fatal("existing language and glossary cache changed", err)
	}
	auto, err := newSpec("chatgpt", provider.Options{Discipline: "auto"})
	if err != nil || auto.scope != "chatgpt" {
		t.Fatal("automatic inference invalidated default translations", err)
	}
	path := testLibrary(t)
	a := startReader(t)
	id := openPaper(t, a, path).Paper.ID
	if _, err := a.Read(id, 2); err != nil {
		t.Fatal(err)
	}
	a.applePages = map[int]string{1: "이전 자동 번역"}
	first := provider.Options{Discipline: "edtech", Specialty: "학습 데이터"}
	medical := provider.Options{Discipline: "medicine"}
	requests := 0
	a.translatePages = func(_ context.Context, _ string, pages []provider.BatchPage, opts provider.Options) (map[int]string, error) {
		requests++
		if len(pages) != 3 || requests == 1 && opts.Discipline != "edtech" || requests == 2 && opts.Discipline != "medicine" {
			t.Error("wrong field or reused an incompatible Apple result", opts, len(pages))
		}
		results := make(map[int]string)
		for _, p := range pages {
			results[p.Number] = opts.Discipline
		}
		return results, nil
	}
	for _, opts := range []provider.Options{first, medical, first} {
		if err := a.StartBookAuto(id, "chatgpt", opts); err != nil {
			t.Fatal(err)
		}
		if p := batchResult(t, a); p.Error != "" || p.Done != 3 {
			t.Fatal(p)
		}
		reading, err := a.ReadingTranslation(id, 2, "claude", opts)
		if err != nil || !strings.Contains(reading.Body, opts.Discipline) {
			t.Fatal("lost the original field after switching", reading, err)
		}
	}
	if requests != 2 {
		t.Fatal("duplicate translation", requests)
	}
	if pages, err := a.ReadingPages(id, "chatgpt", provider.Options{Discipline: "edtech"}); err != nil || len(pages) != 0 {
		t.Fatal("specialty cache leaked", err)
	}
	if pages, err := a.ReadingPages(id, "chatgpt", provider.Options{}); err != nil || pages[1] != "이전 자동 번역" {
		t.Fatal("original translation lost", err)
	}
}

func TestDisciplineFigureAndRegion(t *testing.T) {
	o := provider.Options{Discipline: "medicine", Specialty: "심혈관", Glossary: "lead=유도"}
	spec, err := newSpec("chatgpt", o)
	if err != nil {
		t.Fatal(err)
	}
	got := figurePrompt(spec.options, []string{"Lead"})
	for _, want := range []string{"의학", "심혈관", "유도"} {
		if !strings.Contains(got, want) {
			t.Fatal("figure lost terminology", want)
		}
	}
	region, _ := regionTarget(Region{Text: "Lead"}, spec, false)
	if region.scope != "region/"+spec.scope || strings.Contains(region.scope, "심혈관") {
		t.Fatal("invalid region key")
	}
}
