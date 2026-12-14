package main

import (
	"regexp"
	"strconv"
	"strings"
)

// Identify complete lines only. Short fragments, headings and figure/table
// captions stay in the translation, even on a highly structured first page.
var (
	journalLine        = regexp.MustCompile(`(?i)^(?:Frontiers in [^|]+\s+\|\s+www\.frontiersin\.org\b.*|[^!?\t]{2,96}\s+\d{1,4}\s*\((?:19|20)\d{2}\)\s+[ae]?\d{1,8}(?:[-–]\d+)?|[^!?\t]{2,96}\s+\((?:19|20)\d{2}\)\s+\d{1,4}[: ,]+\d+(?:[-–]\d+)?)$`)
	journalSite        = regexp.MustCompile(`(?i)^(?:journal homepage\s*:|contents lists available at sciencedirect|www\.frontiersin\.org\b)`)
	runningAuthor      = regexp.MustCompile(`^(?:(?:\p{Lu}\.\s*){0,3}[\p{Lu}][\p{L}’'\-]+ et al\.|(?:\p{Lu}\.\s*){1,3}\p{Lu}[\p{L}’'\-]+)$`)
	doiLine            = regexp.MustCompile(`(?i)^(?:doi\s*:\s*|https?://(?:dx\.)?doi\.org/)10\.\d{4,9}/\S+$`)
	dateLine           = regexp.MustCompile(`(?i)^(?:published(?: online)?|received|accepted|available online)\s*:?\s*\d{1,2}[ ./-]\p{L}+ [12]\d{3}\b`)
	frontMatterHeading = regexp.MustCompile(`(?i)^(?:abstract|keywords?|introduction|results|discussion|conclusions?|methods?|fig(?:ure)?|table|appendix|supplementary material)\b`)
	affiliationLine    = regexp.MustCompile(`(?i)^(?:[a-z0-9¹²³⁴⁵⁶⁷⁸⁹⁰*†‡,]{1,6}\s*)?(?:department|school|university|college|institute|faculty|laboratory|cent(?:er|re)|division|graduate school)\b`)
	authorWord         = regexp.MustCompile(`^\p{Lu}[\p{L}\p{M}’'\-.]*(?:[0-9¹²³⁴⁵⁶⁷⁸⁹⁰,*†‡·]+)?$`)
	authorMark         = regexp.MustCompile(`[0-9¹²³⁴⁵⁶⁷⁸⁹⁰,*†‡·]|\b\p{Lu}\.`)
)

func nameLine(s string) bool {
	words := strings.Fields(s)
	if len(words) > 30 || frontMatterHeading.MatchString(s) {
		return false
	}
	count := 0
	for _, w := range words {
		switch w {
		case ",", "*,", "·", "and", "&", "de", "da", "van", "von", "der", "del":
			continue
		}
		if !authorWord.MatchString(w) {
			return false
		}
		count++
	}
	return count >= 2
}

func markFrontMatter(lines []string, keep []bool) {
	end := min(len(lines), 80)
	for i, line := range lines[:end] {
		if frontMatterHeading.MatchString(line) {
			end = i
			break
		}
		if dateLine.MatchString(line) || doiLine.MatchString(line) {
			keep[i] = true
		}
		if i > 15 || !strings.EqualFold(line, "Edited by:") {
			continue
		}
		// The Frontiers sidebar ends with the citation DOI. Require both
		// boundaries, never hide the rest of a page on an incomplete match.
		for j := i + 1; j < end; j++ {
			if frontMatterHeading.MatchString(lines[j]) {
				break
			}
			if doiLine.MatchString(lines[j]) {
				for k := i; k <= j; k++ {
					keep[k] = true
				}
				for k := i - 1; k >= 0 && (keep[k] || strings.EqualFold(lines[k], "ORIGINAL RESEARCH")); k-- {
					keep[k] = true
				}
				break
			}
		}
	}
	for i, line := range lines[:end] {
		date := dateLine.MatchString(line)
		if (keep[i] && !date) || i == 0 {
			continue
		}
		affiliation := affiliationLine.MatchString(line)
		// Date or abstract immediately following a byline can serve as a
		// boundary in formats without numbered affiliations.
		if !affiliation && !date {
			continue
		}
		start := i
		for start > 0 && !keep[start-1] && nameLine(lines[start-1]) {
			if !authorMark.MatchString(lines[start-1]) && (start != i || !affiliation || len(strings.Fields(lines[start-1])) > 4) {
				break
			}
			start--
		}
		if start == i || start == 0 || keep[start-1] {
			continue
		}
		for j := start; j < i; j++ {
			keep[j] = true
		}
		for j := i; j < end && affiliationLine.MatchString(lines[j]); j++ {
			keep[j] = true
		}
	}
	if end > 1 && end < len(lines) && frontMatterHeading.MatchString(lines[end]) {
		for i := end - 1; i > 0 && !keep[i-1] && nameLine(lines[i]) && authorMark.MatchString(lines[i]); i-- {
			keep[i] = true
		}
	}
}

var chapterAuthor = regexp.MustCompile(`\p{Lu}[\pL\pM’'.-]*\p{Ll}(?:,[ \t]*|´?)[0-9¹²³⁴⁵⁶⁷⁸⁹⁰]{1,2}(?:[ \t,;*†‡]|$)`)

// Chapter titles may wrap over several lines. Only set aside a numbered
// byline and its affiliations when the DOI and abstract close the block.
func markChapterByline(lines []string, keep []bool) {
	byline := -1
	for i, line := range lines[:min(len(lines), 40)] {
		if i == 0 {
			continue
		}
		if abstractHeading.MatchString(line) {
			if byline > 0 && doiLine.MatchString(lines[i-1]) {
				for n := byline; n < i; n++ {
					keep[n] = true
				}
			}
			return
		}
		if byline == -1 && chapterAuthor.MatchString(line) {
			byline = i
		}
	}
}

func metadataLines(source []string, number int) []bool {
	keep := make([]bool, len(source))
	lines := make([]string, len(source))
	for i, s := range source {
		lines[i] = strings.TrimSpace(s)
		if (i >= 7 && i < len(source)-3) || frontMatterHeading.MatchString(lines[i]) {
			continue
		}
		fields := strings.Split(lines[i], "\t")
		for _, field := range fields {
			field = strings.TrimSpace(field)
			if journalLine.MatchString(field) || journalSite.MatchString(field) || (len(fields) > 1 && runningAuthor.MatchString(field)) {
				keep[i] = true
			}
		}
	}
	if len(lines) > 0 && bookHeading.MatchString(lines[0]) {
		markChapterByline(lines, keep)
	} else if number == 1 {
		markFrontMatter(lines, keep)
	}
	return keep
}

type pageGap struct {
	marker, original string
	line             int
}

// Omit headers and editorial/author data from the request. One translation
// covers the title and body. Interior gaps have opaque line markers so an
// author block can be restored even if the translated title wraps differently.
func translationBody(text string, number int) (string, func(string) string) {
	body, restore, _ := scanSections(text, false).translationParts(number, true)
	return body, restore
}

func (p pageSections) translationParts(number int, metadata bool) (string, func(string) string, func(string) string) {
	text, lines, keep := p.text, p.lines, p.refs
	if metadata {
		keep = p.preserved(number)
	}
	start, end := 0, len(lines)
	for start < end && keep[start] {
		start++
	}
	for end > start && keep[end-1] {
		end--
	}
	prefix, suffix := "", ""
	if start > 0 {
		prefix = strings.Join(lines[:start], "\n")
		if start < len(lines) {
			prefix += "\n"
		}
	}
	if end < len(lines) {
		suffix = "\n" + strings.Join(lines[end:], "\n")
	}
	base := "[[NRH_"
	if strings.Contains(text, base) {
		base += digest([]byte(text))[:12] + "_"
	}
	var body []string
	var gaps []pageGap
	for i := start; i < end; {
		if !keep[i] {
			body = append(body, lines[i])
			i++
			continue
		}
		j := i + 1
		for j < end && keep[j] {
			j++
		}
		marker := base + strconv.Itoa(len(gaps)+1) + "]]"
		gaps = append(gaps, pageGap{marker, strings.Join(lines[i:j], "\n"), len(body)})
		body = append(body, marker)
		i = j
	}
	partial := func(translated string) string {
		for _, gap := range gaps {
			translated = strings.Replace(translated, gap.marker, gap.original, 1)
		}
		return prefix + translated
	}
	return strings.Join(body, "\n"), func(translated string) string {
		for i := len(gaps) - 1; i >= 0; i-- {
			gap := gaps[i]
			if strings.Contains(translated, gap.marker) {
				translated = strings.Replace(translated, gap.marker, gap.original, 1)
				translated = strings.ReplaceAll(translated, gap.marker, "")
				continue
			}
			// Preserve the original block even if a service drops its marker.
			parts := strings.Split(translated, "\n")
			at := min(gap.line, len(parts))
			parts = append(parts, "")
			copy(parts[at+1:], parts[at:])
			parts[at] = gap.original
			translated = strings.Join(parts, "\n")
		}
		return prefix + translated + suffix
	}, partial
}

// Use the same exclusions for screen and PDF export, even if cached
// translations predate the front-matter filter.
func preservedRows(text string, number int) []bool {
	return scanSections(text, false).preserved(number)
}

func (p pageSections) preserved(number int) []bool {
	// Treat the text on either side of each reference list independently.
	// In particular, a chapter byline can start in the middle of a page.
	keep := make([]bool, len(p.lines))
	for i := 0; i < len(p.lines); {
		if p.refs[i] {
			keep[i] = true
			i++
			continue
		}
		end := i + 1
		for end < len(p.lines) && !p.refs[end] {
			end++
		}
		copy(keep[i:end], metadataLines(p.lines[i:end], number))
		i = end
	}
	return keep
}
