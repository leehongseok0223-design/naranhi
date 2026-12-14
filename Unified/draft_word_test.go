package main

import (
	"archive/zip"
	"bytes"
	"encoding/base64"
	"encoding/xml"
	"fmt"
	"image"
	"image/png"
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

func TestDraftObjects(t *testing.T) {
	var img bytes.Buffer
	if err := png.Encode(&img, image.NewRGBA(image.Rect(0, 0, 100, 50))); err != nil {
		t.Fatal(err)
	}
	data, err := draftWord(fmt.Sprintf(`[{"runs":[{"object":{"cells":[["항목","값"],["A","1"]],"caption":"표 & 값"}},{"object":{"image":"data:image/png;base64,%s","caption":"<그림>"}}]}]`, base64.StdEncoding.EncodeToString(img.Bytes())))
	if err != nil {
		t.Fatal(err)
	}
	z, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		t.Fatal(err)
	}
	for name, want := range map[string]string{"word/document.xml": "<w:tbl>", "word/media/figure1.png": img.String(), "word/_rels/document.xml.rels": "media/figure1.png"} {
		f, e := z.Open(name)
		if e != nil {
			t.Fatal(e)
		}
		raw, e := io.ReadAll(f)
		f.Close()
		if e != nil || !bytes.Contains(raw, []byte(want)) {
			t.Fatal(name, e)
		}
		if strings.HasSuffix(name, "xml") && (xml.Unmarshal(raw, new(struct{})) != nil || !bytes.Contains(raw, []byte("rId1"))) {
			t.Fatal(name)
		}
	}
}
