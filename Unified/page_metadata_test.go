package main

import (
	"context"
	"strings"
	"testing"

	"naranhi/unified/internal/provider"
)

const sampleJournal = "Frontiers in Education | www.frontiersin.org\t1\tMay 2030 | Volume 1 | Article 100003"
const sampleSidebar = sampleJournal + `
ORIGINAL RESEARCH
published: 3 May 2030
doi: 10.1234/example.1
Edited by:
An Editor,
Test University
Reviewed by:
A Reviewer
*Correspondence:
A Researcher
example@example.org
Citation:
A publication with a long
citation in this editorial block.
doi: 10.1234/example.1`
const sampleByline = `Anna Example1
*, John R. Scholar1
, Casey Other2
and Robin Researcher2
1Department of Learning, Example University, Test, USA,
2Department of Physics, Example University, Test, USA`
const sampleHeading = "Learning and Motivation\nUsing Trace Clustering and Process\nMining"
const sampleContent = "Learning outcomes depend on prior knowledge.\nFigure 1. Interactions\nTable 2. Sample counts"

func TestMetadataAndRunningHeaders(t *testing.T) {
	title := sampleHeading
	page := sampleSidebar + "\n" + title + "\n" + sampleByline + "\n" + sampleContent
	source, restore := translationBody(page, 1)
	if source != title+"\n[[NRH_1]]\n"+sampleContent {
		t.Fatalf("wrong translation scope: %q", source)
	}
	if restore(source) != page {
		t.Fatal("page not restored exactly")
	}
	if s := restore("학습과 동기\n[[NRH_1]]\n학습 결과\n그림 1. 상호작용"); s != sampleSidebar+"\n학습과 동기\n"+sampleByline+"\n학습 결과\n그림 1. 상호작용" {
		t.Fatal("byline drifted")
	}
	if s := restore("학습과 동기\n학습 결과"); !strings.Contains(s, sampleByline) || !strings.Contains(s, "학습 결과") {
		t.Fatal("missing placeholder lost source")
	}
	header := "Researcher et al.\tStudy of Motivation"
	for _, prefix := range []string{header + "\n" + sampleJournal, sampleJournal + "\n" + header, "J. Example et al.\tLearning and Particular Differences 116 (2029) 102519"} {
		s := prefix + "\n" + sampleContent
		source, restore := translationBody(s, 7)
		if source != sampleContent || restore(source) != s {
			t.Fatalf("header did not round trip %#v", source)
		}
	}
	for _, s := range []string{"Reading Time and Recall\nAbstract\nA complete abstract.", "EXAMPLE\nReading Time and Recall\nAbstract\nA complete abstract.", "Figure 2. Original research\nDepartment of Education published a report.", "Table 1. Article references\nSample et al. (2001)\tResults\nSome other content", "Edited by:\nUnstructured scan\nIntroductory notes\nFigure 3. Total scores"} {
		source, restore := translationBody(s, 1)
		if s != source || restore(source) != s {
			t.Fatalf("suppressed content %q", source)
		}
	}
}

func TestSendPagePreservesMetadataAndCache(t *testing.T) {
	path := testLibrary(t)
	a := startReader(t)
	id := openPaper(t, a, path).Paper.ID
	const article = sampleSidebar + "\n" + sampleHeading + "\n" + sampleByline + "\n" + sampleContent + "\nReferences\n[1] A cited source."
	a.text = article
	calls := 0
	a.translate = func(_ context.Context, _ string, text string) (string, error) {
		calls++
		if text != sampleHeading+"\n[[NRH_1]]\n"+sampleContent {
			t.Fatalf("unwanted content sent: %q", text)
		}
		return "제목\n[[NRH_1]]\n본문", nil
	}
	for range 2 {
		result, err := a.TranslateWith(id, 1, "chatgpt", provider.Options{})
		if err != nil || result != sampleSidebar+"\n제목\n"+sampleByline+"\n본문\nReferences\n[1] A cited source." {
			t.Fatalf("restore failed: %v", err)
		}
	}
	if calls != 1 {
		t.Fatal("request duplicated")
	}
	hash := digest([]byte("en-ko/v1\n" + article))
	if err := a.db.SaveTranslation(id, 1, "claude", hash, "기존 번역"); err != nil {
		t.Fatal(err)
	}
	if result, err := a.Translate(id, 1, "claude"); err != nil || result != "기존 번역" || calls != 1 {
		t.Fatal("old cache was replaced")
	}
}
