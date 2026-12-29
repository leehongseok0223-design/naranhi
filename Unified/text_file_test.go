package main

import (
	"bytes"
	"testing"
)

func TestReadTextFile(t *testing.T) {
	for _, tc := range []struct{ raw, expected string }{
		{"\uFEFFOne.\r\n둘.", "One.\r\n둘."}, {"\xff\xfe\x00\xac", "가"}, {"\xfe\xff\xac\x00", "가"}, {"\xb0\xa1", "가"},
		{"\x00x", ""}, {"\xff", ""}, {" \n", ""},
	} {
		got, err := readTextFile(bytes.NewBufferString(tc.raw))
		if (err != nil) != (tc.expected == "") || got != tc.expected {
			t.Fatalf("read %q: %q, %v", tc.raw, got, err)
		}
	}
	if _, err := readTextFile(bytes.NewReader(bytes.Repeat([]byte("a"), 8<<20+1))); err == nil {
		t.Fatal("oversize text accepted")
	}
}
