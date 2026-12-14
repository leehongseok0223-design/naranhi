package main

import (
	"bytes"
	"context"
	"encoding/json"
	"image"
	"image/color"
	"image/draw"
	"image/png"
	"os"
	"strings"
	"testing"

	"naranhi/unified/internal/ocr"
	"naranhi/unified/internal/pdf"
	"naranhi/unified/internal/provider"
)

func TestLabelPlacement(t *testing.T) {
	for _, invalid := range []string{"A", "X", "p < .05", "22%", "Figure overview", "Table A", "x + y", "This sentence contains a long caption"} {
		if validLabel(invalid) {
			t.Errorf("accepted %q", invalid)
		}
	}
	img := image.NewRGBA(image.Rect(0, 0, 400, 500))
	draw.Draw(img, img.Bounds(), image.White, image.Point{}, draw.Src)
	for i := 0; i < 8; i++ {
		draw.Draw(img, image.Rect(80+i*10, 50, 84+i*10, 66), image.Black, image.Point{}, draw.Src)
	}
	raw := func() []byte { var b bytes.Buffer; _ = png.Encode(&b, img); return b.Bytes() }
	fig := []pdf.Area{{X: .1, Y: .05, Width: .6, Height: .4}}
	line := ocr.Line{Text: "Event Log", Score: .98, X: .2, Y: .1, Width: .2, Height: .032}
	lines := []ocr.Line{line}
	if got := figureCandidates(raw(), wholePage, lines, fig, nil); len(got) != 1 || got[0].Source != "Event Log" {
		t.Fatal("label not placed")
	}
	if boxes := scanBoxes(raw(), lines); len(boxes) != 1 {
		t.Fatal("missed high-confidence scan")
	}
	low := line
	low.Score = .3
	if scanBoxes(raw(), []ocr.Line{low}) != nil || scanBoxes(raw(), []ocr.Line{line, line}) != nil {
		t.Fatal("unsafe scan mask")
	}
	if got := figureCandidates(raw(), wholePage, lines, nil, nil); len(got) > 0 {
		t.Fatal("label outside image")
	}
	if got := figureCandidates(raw(), wholePage, append(lines, line), fig, nil); len(got) > 0 {
		t.Fatal("duplicate source was translated")
	}
	if got := figureCandidates(raw(), wholePage, lines, fig, fig); len(got) > 0 {
		t.Fatal("overwrote native text")
	}
	draw.Draw(img, image.Rect(0, 58, 220, 59), image.Black, image.Point{}, draw.Src)
	if got := figureCandidates(raw(), wholePage, lines, fig, nil); len(got) > 0 {
		t.Fatal("overwrote a graph rule")
	}
	draw.Draw(img, img.Bounds(), image.NewUniform(color.RGBA{202, 235, 255, 255}), image.Point{}, draw.Src)
	if got := figureCandidates(raw(), wholePage, lines, fig, nil); len(got) > 0 {
		t.Fatal("overwrote a colored background")
	}
}

func TestFigureCache(t *testing.T) {
	path := testLibrary(t)
	a := startReader(t)
	id := openPaper(t, a, path).Paper.ID
	var opts provider.Options
	box := pdf.Area{X: .1, Y: .4, Width: .7, Height: .4}
	area := pdf.Area{X: .2, Y: .5, Width: .2, Height: .02}
	r := Region{Key: regionKey(box, true), Area: box, Text: "Event Log\n100%\nx + y", OCR: true, Forced: true, Labels: []FigureLabel{{Area: area, Source: "Event Log"}}}
	b, _ := json.Marshal(r)
	if err := a.db.SaveTranslation(id, 1, regionSourceScope("auto"), r.Key, string(b)); err != nil {
		t.Fatal(err)
	}
	calls := 0
	a.figureAsk = func(_ context.Context, id, prompt string) (string, error) {
		calls++
		if id != "chatgpt" || !strings.Contains(prompt, "Event Log") || strings.Contains(prompt, "100%") || strings.Contains(prompt, "x + y") {
			t.Error("sent non-label content")
		}
		return `{"labels":["이벤트 로그"]}`, nil
	}
	for range 2 {
		labels, err := a.TranslateFigure(id, 1, r.Key, "chatgpt", opts)
		if err != nil || len(labels) != 1 || labels[0].Text != "이벤트 로그" || labels[0].Area != area {
			t.Fatalf("expected label result: %v", err)
		}
	}
	if calls != 1 {
		t.Fatal("figure request duplicated")
	}
	// Existing line-aligned translations are used instead of another request.
	a.translate = func(_ context.Context, id, text string) (string, error) { return "사건 로그\n100%\nx + y", nil }
	if _, err := a.TranslateRegion(id, 1, r.Key, "claude", opts); err != nil {
		t.Fatal(err)
	}
	labels, err := a.TranslateFigure(id, 1, r.Key, "claude", opts)
	if err != nil || len(labels) != 1 || labels[0].Text != "사건 로그" || calls != 1 {
		t.Fatal("region cache ignored")
	}
	if saved, err := a.SavedPages(id, "chatgpt", opts); err != nil || len(saved) != 0 {
		t.Fatal("labels replaced body")
	}
}

func TestFigureTerms(t *testing.T) {
	opts, err := (provider.Options{Glossary: "learning theory = 학습 이론\nprivate note = 미사용 항목"}).Normalize()
	if err != nil {
		t.Fatal(err)
	}
	prompt := figurePrompt(opts, []string{"Agentivism", "Learning Theory"})
	for _, term := range []string{"음역", "에이전티비즘", "학습 이론"} {
		if !strings.Contains(prompt, term) {
			t.Errorf("missing figure terminology rule %s", term)
		}
	}
	if strings.Contains(prompt, "private note") || strings.Contains(prompt, "미사용 항목") {
		t.Fatal("figure prompt included an unrelated glossary entry")
	}
}

func TestSampleFigureOCR(t *testing.T) {
	if os.Getenv("NARANHI_TEST_OCR") != "1" {
		t.Skip("requires local English OCR")
	}
	path := testLibrary(t)
	a := startReader(t)
	id := openPaper(t, a, path).Paper.ID
	if _, err := a.Read(id, 3); err != nil {
		t.Fatal(err)
	}
	images, native := a.engine.Figures(3)
	if len(images) == 0 {
		t.Fatal("no embedded figure")
	}
	t.Logf("sample figure count %d, native runs %d", len(images), len(native))
	result, err := a.ExtractRegion(id, 3, images[0], true, "chatgpt", provider.Options{Source: "en", Target: "ko"})
	if err != nil {
		t.Fatal(err)
	}
	t.Logf("sample OCR lines %d, accepted labels %d", len(strings.Split(result.Text, "\n")), len(result.Labels))
	for _, label := range result.Labels {
		if !labelInside(label.Area, images) || !validLabel(label.Source) {
			t.Fatal("unsafe label")
		}
	}
}
