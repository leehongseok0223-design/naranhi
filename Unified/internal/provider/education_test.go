package provider

import (
	"strings"
	"testing"
)

func TestEducationalEmotionContext(t *testing.T) {
	const keywords = "Keywords: Affect, affective science, affective computing, educational data mining, learning\nanalytics"
	const source = "A study in the affective and learning sciences. Can feedback affect students?\n" + keywords
	for _, discipline := range []string{"", "education", "edtech", "edpsych", "history", "learning", "medicaled"} {
		o, err := (Options{Discipline: discipline}).Normalize()
		if err != nil {
			t.Fatal(err)
		}
		science, noun := o.EducationalAffect(source)
		if !science || !noun {
			t.Fatalf("missing keyword context for %q", discipline)
		}
		batch, err := pagesPrompt([]BatchPage{{Number: 120, Text: source}}, o)
		if err != nil {
			t.Fatal(err)
		}
		for _, p := range []string{o.prompt(source), batch} {
			for _, cue := range []string{"정서과학과 학습과학", "감성 컴퓨팅", "명사 affect", "동사 affect", "교육 데이터 마이닝"} {
				if !strings.Contains(p, cue) {
					t.Fatalf("missing %q for %q", cue, discipline)
				}
			}
		}
	}
	auto, _ := (Options{}).Normalize()
	contextOnly, err := pagesPrompt([]BatchPage{{Number: 4, Text: "Classroom observations", References: []string{keywords}}}, auto)
	if err != nil || strings.Contains(contextOnly, "정서과학") {
		t.Fatal("a reference alone must not set terminology for the chapter", err)
	}
	if yes, noun := auto.EducationalAffect("How do grades affect student learning?"); yes || noun {
		t.Fatal("verb treated as a keyword")
	}
	for _, s := range []string{"Affect theory in the classroom.\n"+keywords, "The affective turn in teacher education.\n"+keywords, "Keywords: affect, affective sciences, sculpture"} {
		if science, noun := auto.EducationalAffect(s); science || noun {
			t.Fatal("ambiguous disciplinary context")
		}
	}
	for _, opts := range []Options{{Discipline: "medicine"}, {Discipline: "humanities"}, {Source: "fr"}, {Target: "ja"}} {
		o, err := opts.Normalize()
		if err != nil || o.EducationPrompt(source) != "" {
			t.Fatal("wrong language or discipline", opts)
		}
	}
}

func TestEducationCueBoundaries(t *testing.T) {
	o, _ := (Options{Discipline: "education"}).Normalize()
	for _, row := range []struct{ src, want string }{
		{"Affective state and emotion", "정서 상태"},
		{"Affective domain", "정의적 영역"},
		{"Self‑regulated\nlearning", "자기조절학습"},
		{"self-directed learning", "자기주도학습"},
		{"student engagement", "학습 참여"},
		{"flow and engagement", "몰입"},
		{"scaffolding in a lesson", "비계 설정"},
		{"norm-referenced scores", "규준참조"},
		{"assessment as learning", "학습으로서의 평가"},
		{"achievement standards and achievement levels", "성취수준"},
		{"historical thinking", "역사적 사고"},
	} {
		if !strings.Contains(o.EducationPrompt(row.src), row.want) {
			t.Fatalf("missing cue %q for %q", row.want, row.src)
		}
	}
	if o.EducationPrompt("The workflow did not contribute to reconstruction.") != "" {
		t.Fatal("matched a partial word")
	}
	custom, _ := (Options{Discipline: "edpsych", Glossary: "AFFECTIVE SCIENCE=사용자과학\naffect=정동\nScaffolding=발판 제공"}).Normalize()
	const src = "Keywords: Affect, affective science, Scaffolding"
	if science, noun := custom.EducationalAffect(src); science || noun {
		t.Fatal("suppressed personal terminology")
	}
	p := custom.prompt(src)
	if !strings.Contains(p, "사용자과학") || !strings.Contains(p, "발판 제공") || strings.Contains(p, "정서과학") || strings.Contains(p, "비계 설정") {
		t.Fatal("conflicting personal and suggested terms")
	}
}
