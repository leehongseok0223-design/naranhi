package pdf

import (
	"encoding/hex"
	"testing"

	"golang.org/x/text/encoding/korean"
)

func TestDecodePDFInfo(t *testing.T) {
	old, err := korean.EUCKR.NewEncoder().Bytes([]byte("기존 한글 문서.hwp"))
	if err != nil {
		t.Fatal(err)
	}
	for raw, want := range map[string]string{
		"<" + hex.EncodeToString(old) + ">": "기존 한글 문서.hwp",
		"<FEFF D55C AE00>":                  "한글",
		"Ava\uFEFF \uFEFFKim\uFEFF":         "Ava Kim",
		"\u202efake":                        "", "<FF>": "", "<GG>": "", "line\x00bad": "",
	} {
		if got := decodeInfo(raw); got != want {
			t.Errorf("decode %q: %q, want %q", raw, got, want)
		}
	}
}
