package main

import (
	"fmt"
	"slices"
	"strings"
	"testing"
	"unicode/utf8"

	"naranhi/unified/internal/provider"
)

func TestBookCitationsOnlyEarlierExplicitMatches(t *testing.T) {
	const english = "[1] Smith, J., & Lee, B. (2020). How children learn. doi:10.1000/LEARN."
	const korean = "홍길동, 김민지 (2021). 교육의 원리."
	const extra = "Jones, A. (2017). Unrelated."
	var c bookCitations
	if got := c.observe([]string{"See Smith (2020).", "References", english, extra}, []bool{false, true, true, true}); len(got) != 0 {
		t.Fatal("cited a future source or sent a bibliography", got)
	}
	if got := c.observe([]string{"See [1], Smith (2022), Johnsmith (2020) and 10.1000/learn2."}, []bool{false}); len(got) != 0 {
		t.Fatal("weak or partial match", got)
	}
	got := c.observe([]string{korean, "Chapter 2", "Smith et al. (2020) explained it (Smith, 2020).", "홍길동 등(2021)은 이를 확인했다. (홍길동, 2021)"}, []bool{true, false, false, false})
	if !slices.Equal(got, []string{english, korean}) {
		t.Fatal("wrong citation scope or duplicates", got)
	}
	if got := c.observe([]string{"See also (https://doi.org/10.1000/learn)."}, []bool{false}); !slices.Equal(got, []string{english}) {
		t.Fatal("unresolved identifier", got)
	}
}

func TestBookCitationsRejectAmbiguousAuthorAndYear(t *testing.T) {
	const one = "Adams, J. (2021). First. doi:10.1000/a"
	const two = "Adams, K. (2021). Second. doi:10.1000/b"
	const other = "Adams, J. (2021a). Third."
	var c bookCitations
	c.observe([]string{one, two, one, other}, []bool{true, true, true, true})
	if got := c.observe([]string{"Adams (2021) discussed this."}, []bool{false}); len(got) != 0 {
		t.Fatal("ambiguous author-year", got)
	}
	if got := c.observe([]string{"Adams (2021a)", "doi:10.1000/b"}, []bool{false, false}); !slices.Equal(got, []string{other, two}) {
		t.Fatal("missed disambiguated matches", got)
	}
}

func TestBookCitationsBounded(t *testing.T) {
	var c bookCitations
	var mentions []string
	for i := range provider.MaxPageReferences + 1 {
		id := fmt.Sprintf("10.1234/title-%d", i)
		c.observe([]string{id + " " + strings.Repeat("가", 300)}, []bool{true})
		mentions = append(mentions, id)
	}
	got := c.observe(mentions, make([]bool, len(mentions)))
	if len(got) != provider.MaxPageReferences {
		t.Fatal("page limit", len(got))
	}
	for _, snippet := range got {
		if !utf8.ValidString(snippet) || utf8.RuneCountInString(snippet) > provider.MaxReferenceRunes {
			t.Fatal("invalid or oversized snippet")
		}
	}
}
