package main

import (
	"archive/zip"
	"bytes"
	"encoding/xml"
	"io"
	"strings"
	"testing"
)

func TestDraftWord(t *testing.T) {
	data, err := draftWord(`[{"heading":true,"runs":[{"text":"제목"}]},{"runs":[{"text":"본문 & <표>","bold":true},{"text":"\n기울임","italic":true}]}]`)
	if err != nil {
		t.Fatal(err)
	}
	z, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		t.Fatal(err)
	}
	f, err := z.Open("word/document.xml")
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	doc, err := io.ReadAll(f)
	if err != nil {
		t.Fatal(err)
	}
	if err = xml.Unmarshal(doc, new(struct{})); err != nil {
		t.Fatal(err)
	}
	for _, want := range []string{"<w:i/>", "<w:br/>", "본문 &amp; &lt;표&gt;", "기울임"} {
		if !strings.Contains(string(doc), want) {
			t.Fatal(want)
		}
	}
	if strings.Count(string(doc), "<w:b/>") != 2 {
		t.Fatal("bold")
	}
}
