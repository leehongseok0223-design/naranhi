package main

import (
	"strings"
	"testing"
)

func TestCitationsAreCheckedAgainstTheRightPage(t *testing.T) {
	p := []Hit{{"abc", 3, "The mean was 8.1 in our sample."}, {"def", 7, "Another page."}}
	got, err := verifiedAnswer(`{"answer":"결과","sources":[{"index":1,"quote":"The mean was 8.1"},{"index":2,"quote":"The mean was 8.1"},{"index":0,"quote":"Another page."},{"index":1,"quote":"The mean was 9.1"}]}`, p)
	if err != nil || len(got.Sources) != 1 || got.Sources[0].Page != 3 || got.Sources[0].ID != "abc" {
		t.Fatal(got, err)
	}
	if got := passages([]string{strings.Repeat("a", 200), "second text"}, "", 2, 100); len(got) != 1 || got[0].Page != 2 {
		t.Fatal(got)
	}
}
