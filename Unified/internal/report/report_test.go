package report

import (
	"bytes"
	"image"
	"image/png"
	"strings"
	"testing"
)

func TestClean(t *testing.T) {
	r := Report{ID: strings.Repeat("b", 32), Kind: "번역", Description: "설명", Symptom: "표시 오류", Version: "2.0.3", OS: "darwin", Consent: true, StoreConsent: true}
	if !r.Clean() {
		t.Fatal("optional fields")
	}
	var b bytes.Buffer
	png.Encode(&b, image.NewRGBA(image.Rect(0, 0, 1, 1)))
	r.Screenshot = append(b.Bytes(), []byte("private metadata")...)
	if !r.Clean() || bytes.Contains(r.Screenshot, []byte("private metadata")) {
		t.Fatal("metadata")
	}
	for _, change := range []func(*Report){
		func(v *Report) { v.Kind = "invalid" },
		func(v *Report) { v.Description = " " },
		func(v *Report) { v.Reply = "a@example.invalid\r\nBcc: x@example.invalid" },
		func(v *Report) { v.Screenshot = []byte("fake") },
		func(v *Report) { v.Screenshot = make([]byte, 524289) },
		func(v *Report) { v.Consent = false },
		func(v *Report) { v.StoreConsent = false },
	} {
		v := r
		change(&v)
		if v.Clean() {
			t.Fatal("accepted invalid report")
		}
	}
}
