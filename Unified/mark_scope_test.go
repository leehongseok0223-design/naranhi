package main

import (
	"reflect"
	"testing"
)

func TestMarkTranslationKey(t *testing.T) {
	testLibrary(t)
	app := startReader(t)
	if err := app.InitializeLibrary(); err != nil {
		t.Fatal(err)
	}
	p, err := app.db.Register(demoID, "", "예제", 1)
	if err != nil {
		t.Fatal(err)
	}
	key := app.MarkTranslationKey("chatgpt ko 본문")
	if key != digest([]byte("chatgpt ko 본문")) || key == app.MarkTranslationKey("claude ko 본문") {
		t.Fatal("translation version mismatch")
	}
	marks := []Mark{
		{ID: "legacy", Side: "translated", Kind: "highlight", Page: 1, Text: "예제"},
		{ID: "bound", Side: "translated", Kind: "area", Page: 1, TranslationKey: key, Rects: [][]float64{{.15, .18, .51, .08}}},
	}
	if err := app.SaveMarks(p.ID, marks); err != nil {
		t.Fatal(err)
	}
	for _, bad := range []Mark{
		{ID: "raw", Side: "translated", Kind: "area", Page: 1, TranslationKey: "chatgpt ko 본문"},
		{ID: "original", Side: "original", Kind: "area", Page: 1, TranslationKey: key},
	} {
		if err := app.SaveMarks(p.ID, []Mark{bad}); err == nil {
			t.Fatal("invalid translation identity saved")
		}
	}
	if got, err := app.Marks(p.ID); err != nil || !reflect.DeepEqual(got, marks) {
		t.Fatalf("marks changed: %+v, %v", got, err)
	}
}
