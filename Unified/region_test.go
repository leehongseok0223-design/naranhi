package main

import (
	"context"
	"encoding/json"
	"strings"
	"testing"

	"naranhi/unified/internal/pdf"
	"naranhi/unified/internal/provider"
)

func TestRegionCacheAndConfinement(t *testing.T) {
	path := testLibrary(t)
	a := startReader(t)
	first := openPaper(t, a, path)
	id := first.Paper.ID
	var box pdf.Area
	for _, line := range first.Page.Lines {
		if line.Text == "Abstract" {
			box = pdf.Area{X: line.X / first.Page.Width, Y: line.Y / first.Page.Height, Width: line.Width / first.Page.Width, Height: line.Height / first.Page.Height}
		}
	}
	var opts provider.Options
	r, err := a.ExtractRegion(id, 1, box, false, "chatgpt", opts)
	if err != nil || r.OCR || r.Text != "Abstract" {
		t.Fatalf("region did not use text layer, %v", err)
	}
	if _, err := a.ExtractRegion(id, 2, box, false, "chatgpt", opts); err == nil {
		t.Fatal("extracted a hidden page")
	}
	if _, err := a.TranslateRegion(id, 1, strings.Repeat("x", 64), "chatgpt", opts); err == nil {
		t.Fatal("translated an unknown area")
	}
	calls := 0
	a.translate = func(_ context.Context, service, text string) (string, error) {
		calls++
		if service != "chatgpt" || text != "Abstract" {
			t.Error("sent data outside selected text")
		}
		return "초록", nil
	}
	for range 2 {
		result, err := a.TranslateRegion(id, 1, r.Key, "chatgpt", opts)
		if err != nil || result != "초록" {
			t.Fatalf("translation = %q %v", result, err)
		}
	}
	if calls != 1 {
		t.Fatal("region resent")
	}
	checkCache(t, a, first, "chatgpt", "")
	history, err := a.RegionHistory(id, 1, opts)
	if err != nil || len(history) != 1 || history[0].Key != r.Key {
		t.Fatal("region not found")
	}
	r, err = a.ExtractRegion(id, 1, history[0].Area, false, "chatgpt", opts)
	if err != nil || r.Translation != "초록" {
		t.Fatal("region could not be reopened")
	}
	if _, err := a.Read(id, 2); err != nil {
		t.Fatal(err)
	}
	if _, err := a.TranslateRegion(id, 2, r.Key, "chatgpt", opts); err == nil {
		t.Fatal("accepted another page's selection")
	}
	if err := a.Remove(id); err != nil {
		t.Fatal(err)
	}
	openPaper(t, a, path)
	if h, err := a.RegionHistory(id, 1, opts); err != nil || len(h) != 0 {
		t.Fatal("deleted selection retained")
	}
}

func TestFullScanDisplay(t *testing.T) {
	path := testLibrary(t)
	a := startReader(t)
	first := openPaper(t, a, path)
	id := first.Paper.ID
	a.text = ""
	r := Region{Key: regionKey(wholePage, true), Area: wholePage, Text: "Recognized", OCR: true, Forced: true}
	data, _ := json.Marshal(r)
	if err := a.db.SaveTranslation(id, 1, regionSourceScope("auto"), r.Key, string(data)); err != nil {
		t.Fatal(err)
	}
	a.translate = func(_ context.Context, _, text string) (string, error) {
		if text != "Recognized" {
			t.Error("wrong OCR input")
		}
		return "인식됨", nil
	}
	if _, err := a.TranslateRegion(id, 1, r.Key, "chatgpt", provider.Options{}); err != nil {
		t.Fatal(err)
	}
	checkCache(t, a, first, "chatgpt", "인식됨")
}
