package main

import (
	"regexp"
	"strconv"
	"strings"
	"unicode"

	"golang.org/x/text/unicode/norm"
	"naranhi/unified/internal/library"
)

// A front-page DOI can identify the article. A DOI inside the abstract,
// bibliography or article body is often a citation of somebody else's paper.
var (
	frontBoundary    = regexp.MustCompile(`(?i)^(?:[0-9IVXⅠ-Ⅻ]+[.)．]? *)?[\[【〈<「(]? *(?:a *b *s *t *r *a *c *t|introduction|key *words?|article info(?:rmation)?|r *e *f *e *r *e *n *c *e *s|reference list|bibliography|literature cited|works cited|summary|background|how to cite|citation|(?:국 *문 *)?(?:초 *록|요 *약)|서 *론|연구 *방법|주제어|핵심어|키워드|참 *고 *문 *헌|인용 *문헌)(?:$|[^가-힣a-z])`)
	headDOI          = regexp.MustCompile(`(?i)\b10\.\d{4,9}/[-._;()/:a-z0-9+]+(?:, *[0-9]{4}\.[0-9]+\.[0-9]+\.[0-9]+)?`)
	identifierPrefix = regexp.MustCompile(`(?i) +(?:https?://(?:dx\.)?doi\.org/|doi *:).*$`)
	nextHeaderLine   = regexp.MustCompile(`(?i)^[[(]? *(?:[0-9]|제 *[0-9]|통 *권|vol(?:ume)?\b|no\.? *[0-9]|issue\b|pp?\.? *[0-9]|pages?\b)`)
	rejectJournal    = regexp.MustCompile(`(?i)^(?:see|as reported|in|from|this|research article|original paper)\b|\b(?:et al|received|revised|accepted|submitted|available|published|online first|copyright|doi|issn|https?|www|cite|citation|according to|vol(?:ume)?|issue|(?:18|19|20)\d\d)\b|, +[A-Z]\.(?: |$)|따르면|의하면|에 관한|에 대한|선행 *연구|본 연구|인용|게재|접수|발행|저작권|[0-9] *[권호년]`)
	koreanJournal    = regexp.MustCompile(`(?:연구|연구지|학회지|학회보|학술지|논문지|논문집|논총|논집|학보|교육|저널|리뷰|포럼|학)$`)
	hasHangul        = regexp.MustCompile(`[가-힣]`)
)

func frontLines(text string) []string {
	var lines []string
	for line := range strings.SplitSeq(truncate(text, 8000), "\n") {
		line = norm.NFC.String(strings.Join(strings.Fields(line), " "))
		if line == "" {
			continue
		}
		if frontBoundary.MatchString(line) || len(lines) >= 28 {
			break
		}
		lines = append(lines, line)
	}
	return lines
}

// Only a complete imprint provides an issue year. Match both Korean and
// international journals, including article numbers without page ranges.
var headerFormats = func() []*regexp.Regexp {
	const (
		name      = `(?i)^[『「《〈｢]?(?P<journal>[\pL][\pL\pM0-9&·ㆍ.,:+/'’ –-]{1,127}?)[』」》〉｣]?[, ]*`
		year      = `(?P<year>(?:18|19|20)[0-9]{2})`
		date      = `\(? *` + year + `(?: *년(?: *[01]?[0-9] *월)?| *\. *[01]?[0-9]\.?)? *\)?`
		vol       = `(?P<vol>[1-9][0-9]{0,3})`
		no        = `(?P<no>[1-9][0-9]{0,2})`
		compact   = vol + `(?: *\( *` + no + ` *\))?`
		label     = `vol(?:ume)?\.? *` + vol + `(?:[, ]+(?:no\.?|issue) *` + no + `)?`
		korean    = `(?:제 *)?` + vol + ` *권(?:[, ]*(?:제 *)?` + no + ` *호)?(?:[, ]*[[(]? *통 *권 *(?:제 *)?[0-9]{1,5} *호? *[])]?)?`
		separator = `[ ,.:;]+`
		pages     = `(?:(?P<article>article(?: (?:number|no\.?))?) *:? *|(?P<page>pp?\.?|pages?) *)?(?P<first>[es]?[0-9]{1,9})(?: *[-‐‑‒–—−~∼～〜] *(?P<last>[es]?[0-9]{1,9}))?(?: *쪽)?\.?$`
	)
	var patterns []*regexp.Regexp
	for _, layout := range []string{
		`\( *` + year + ` *\) *` + compact + ` *[:,] *`,
		compact + ` *\( *` + year + ` *\)[ ,:]+`,
		year + ` *[;,] *` + compact + ` *[:,] *`,
		date + separator + label + separator, label + separator + date + separator,
		date + separator + korean + separator, korean + `[ ,.:;]*` + date + separator,
	} {
		patterns = append(patterns, regexp.MustCompile(name+layout+pages))
	}
	return patterns
}()

func journalHeader(lines []string) library.Metadata {
	previous := ""
	for _, line := range lines[:min(8, len(lines))] {
		line = identifierPrefix.ReplaceAllString(line, "")
		if nextHeaderLine.MatchString(line) && previous != "" {
			line = previous + " " + line
		}
		previous = line
		if len(line) > 1024 {
			break
		}
		for _, re := range headerFormats {
			matches := re.FindStringSubmatch(line)
			if matches == nil {
				continue
			}
			field := func(name string) string { return matches[re.SubexpIndex(name)] }
			journal := strings.Trim(field("journal"), " ,")
			if rejectJournal.MatchString(journal) {
				continue
			}
			first, last := field("first"), field("last")
			if hasHangul.MatchString(journal) {
				if last == "" || !koreanJournal.MatchString(journal) {
					continue
				}
			} else if strings.IndexFunc(journal, unicode.IsUpper) < 0 {
				continue
			}
			pages := first
			if last != "" {
				lo, _ := strconv.Atoi(strings.TrimLeftFunc(first, unicode.IsLetter))
				hi, _ := strconv.Atoi(strings.TrimLeftFunc(last, unicode.IsLetter))
				if lo <= 0 || hi < lo || field("article") != "" {
					continue
				}
				pages += "–" + last
			} else if field("page") == "" {
				pages = "Article " + first
			}
			return library.Metadata{Journal: journal, Year: field("year"), Volume: field("vol"), Issue: field("no"), Pages: pages}
		}
	}
	return library.Metadata{}
}

func documentDOI(m library.Metadata, candidates ...string) string {
	for _, line := range candidates {
		value := strings.TrimRight(headDOI.FindString(line), ".;:")
		for strings.HasSuffix(value, ")") && strings.Count(value, ")") > strings.Count(value, "(") {
			value = strings.TrimSuffix(value, ")")
		}
		if base, suffix, ok := strings.Cut(value, ","); ok {
			// A few Korean journals print a comma instead of a period.
			// Repair this only when all three issue fields agree.
			suffix = strings.TrimSpace(suffix)
			value = base
			if m.Issue != "" && strings.HasPrefix(suffix, m.Year+"."+m.Volume+"."+m.Issue+".") {
				value += "." + suffix
			}
		}
		if valid := doi(value); valid != "" {
			return valid
		}
	}
	return ""
}
