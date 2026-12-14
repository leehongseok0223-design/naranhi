package main

import (
	"slices"
	"testing"
)

func TestBookResumesAtDividersAndChapters(t *testing.T) {
	inReferences := false
	for i, row := range []struct {
		text string
		skip bool
	}{
		{"Findings.\nREFERENCES\n[1] Adams (2020).", false},
		{"[2] Baker. Another work.\nCHAPTER 1: TOPIC | PG 15", true},
		{"A short bibliography continuation.\nChapter 1: Topic", true},
		{"CHAPTER 1: TOPIC | PG 17\nAnother cited work.", true},
		{"Chapter 1: Topic\n[3] Clark (2021).", true},
		{"SECTION 1\nMethods & Techniques", false},
		{"Chapter 2: Measurement\nABSTRACT\nA short study.", false},
		{"REFERENCES\n[1] Adams (2020).", true},
		{"", true},
		{"[2] Another citation.", true},
		{"31\nChapter 3: Decisions\nA new topic.", false},
		{"Evaluation.\nReferences\n[1] Citation.", false},
		{"제4장 학습과 평가\n새로운 본문.", false},
		{"참고문헌\n논문 한 편.", true},
		{"An unnumbered paper\nABSTRACT\nWe compare results.", false},
		{"4. References\n[1] Citation.", true},
		{"Appendix B\nMore information.", false},
		{"References\n1. A. Reader (2021). Title.", true},
		{"2. Brown, K. (2020). Next entry.\n3. Fry, P. (2019). Last entry.", true},
		{"2. Learning by Example\nA short explanation follows.", false},
		{"References\n[1] Example.\nCHAPTER\nTHREE\nStudying in Pairs", false},
		{"New body.\n참고 문헌\n[1] 자료.", false},
		{"4. 새로운 학습 방법\n첫 번째 과제입니다.", false},
		{"Page 44", true},
		{".", true},
	} {
		page := scanSections(row.text, inReferences)
		inReferences = page.continues
		if got := !page.hasBody(); got != row.skip {
			t.Fatalf("page %d skip=%t, want %t", i+15, got, row.skip)
		}
	}
}

func TestBookChapterBylineRoundTrip(t *testing.T) {
	title := "Chapter 2: Measurement in\nEducation and Training"
	byline := "Alice Teacher,1 Howard Example2\n1 City University\n2 Town College\nDOI: 10.1234/ex.2"
	source := title + "\n" + byline + "\nABSTRACT\nAn example."
	body, restore := translationBody(source, 21)
	if body != title+"\n[[NRH_1]]\nABSTRACT\nAn example." || restore(body) != source {
		t.Fatal("lost a title line or exposed the byline", body)
	}
	if restore("측정\n[[NRH_1]]\n초록\n예시.") != "측정\n"+byline+"\n초록\n예시." {
		t.Fatal("chapter metadata moved")
	}
	for _, text := range []string{"SECTION 1\nMethods & Techniques", "Chapter 3: Results\nPlan2\nABSTRACT\nText."} {
		if body, _ := translationBody(text, 20); body != text {
			t.Fatal("suppressed a section title or body text")
		}
	}
}

func TestTableReferenceLabelDoesNotEndChapter(t *testing.T) {
	table := "Table 4: Approaches\nFramework\nPurpose\nReferences\nOne approach\n[16]\nOther approach\n[34]"
	head, tail := splitReferences(table + "\nMore text.\nReferences\n[1] A real citation.")
	if head != table+"\nMore text." || tail != "\nReferences\n[1] A real citation." {
		t.Fatalf("table was treated as bibliography: %q", head)
	}
}

func TestBibliographyStopsAtChapterBoundary(t *testing.T) {
	result, err := bibliography([]string{
		"References\n10.1000/first",
		"Chapter 2: A new subject\nDOI: 10.1000/chapter\nAbstract\nBody.",
		"See 10.1000/body",
		"References\n10.1000/second",
		"Appendix B\n10.1000/appendix",
		"Chapter 3: More\nReferences\n10.1000/third",
	}, "", nil)
	if err != nil || len(result.Works) != 3 || result.Works[0].Metadata.DOI != "10.1000/first" ||
		result.Works[1].Metadata.DOI != "10.1000/second" || result.Works[2].Metadata.DOI != "10.1000/third" {
		t.Fatalf("reference list crossed chapters: %v %v", result, err)
	}
}

func TestReferencesWithinPage(t *testing.T) {
	for _, tc := range []struct {
		source, want string
		rows         []bool
		continues    bool
	}{
		{"End.\nReferences\n[1] Paper.\nChapter 2: Games\nWe play.",
			"End.\n[[NRH_1]]\nChapter 2: Games\nWe play.", []bool{false, true, true, false, false}, false},
		{"참 고 문 헌\n[2] 원문\n제 3 장 학습\n새 본문.\n참고문헌\n[1] 원문",
			"제 3 장 학습\n새 본문.", []bool{true, true, false, false, true, true}, true},
		{"[8] Final reference.\nCHAPTER 3\nA new chapter.",
			"CHAPTER 3\nA new chapter.", []bool{true, false, false}, false},
		{"Conclusion.\r\n\r\nReferences\r\n[1] Paper.\r\nAppendix A\r\nFigures.",
			"Conclusion.\r\n[[NRH_1]]\nAppendix A\r\nFigures.", []bool{false, true, true, true, false, false}, false},
		{"References\n[1] Smith (2022).\nChapter 2: New topic\nResults.\nReferences\n[2] Next.\nPart III\nNext unit.",
			"Chapter 2: New topic\nResults.\n[[NRH_1]]\nPart III\nNext unit.", []bool{true, true, false, false, true, true, false, false}, false},
	} {
		page := scanSections(tc.source, false)
		if !page.hasBody() || page.continues != tc.continues {
			t.Errorf("wrong continuation state %v for %q", page.continues, tc.source)
		}
		if rows := preservedRows(tc.source, 5); !slices.Equal(rows, tc.rows) {
			t.Errorf("rows %v for %q", rows, tc.source)
		}
		body, restore := translationBody(tc.source, 5)
		if body != tc.want || restore(body) != tc.source {
			t.Errorf("request %q or restoration %q for %q", body, restore(body), tc.source)
		}
	}
}

func TestSamePageBibliographyDoesNotIndexChapterBody(t *testing.T) {
	pages := []string{"End\nReferences\n[1] 10.1000/first\nChapter 2: Test\nSee 10.1000/body\nReferences\n[1] 10.1000/last\n부록 A\n10.1000/appendix"}
	result, err := bibliography(pages, "", nil)
	if err != nil || len(result.Works) != 2 || result.Works[0].Metadata.DOI != "10.1000/first" || result.Works[1].Metadata.DOI != "10.1000/last" {
		t.Fatal(result, err)
	}
}

func TestKoreanReferenceBeforeAbstract(t *testing.T) {
	const last = "홍길동 (2021). 학습과 회상."
	const chapter = "제 2 장 학습의 원리\n초록\n두 번째 장의 본문."
	for _, active := range []bool{true, false} {
		page := scanSections(last+"\n"+chapter, active)
		source, restore, _ := page.translationParts(3, true)
		if source != chapter || restore(source) != page.text || page.continues {
			t.Fatalf("Korean continuation (%t) crossed into body: %q", active, source)
		}
	}
}
