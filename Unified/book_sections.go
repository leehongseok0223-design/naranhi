package main

import (
	"regexp"
	"slices"
	"strings"
)

var referenceHeading = regexp.MustCompile(`(?i)^(?:[0-9]+[.)]?[ \t]+)?(?:references|bibliography|works cited|literature cited|참\s*고\s*문\s*헌|参考文献|參考文獻)\s*[:：.]?$`)
var appendixHeading = regexp.MustCompile(`(?i)^(?:appendi(?:x|xes|ces)|supplementary (?:materials?|information)|부록)(?:[ \t.:：][^|\n]{0,60})?$`)
var citationLine = regexp.MustCompile(`(?im)^[ \t]*(?:\[[0-9]{1,4}\][ \t]+|[[:alpha:]'’-]+,[ \t]+[[:alpha:]].{0,60}\((?:19|20)[0-9]{2}[a-z]?\))`)
var numericHeader = regexp.MustCompile(`(?i)^\s*(?:p(?:age)?\.?\s*)?[0-9]{1,6}\s*$`)
var citationDetail = regexp.MustCompile(`(?i)(?:\b(?:19|20)[0-9]{2}\b|doi\.org/|doi:)`)
var bookHeading = regexp.MustCompile(`(?i)^(?:(?:chapter|part|section|unit)[ \t]+(?:[0-9]{1,3}|[ivxlcdm]{1,8}|one|two|three|four|five|six|seven|eight|nine|ten)|(?:제[ \t]*)?[0-9]{1,3}[ \t]*[장부절])(?:[ \t.:：–—-][^|\n]{0,180})?$`)
var splitChapterLabel = regexp.MustCompile(`(?i)^(?:chapter|section|part|unit)$`)
var numberedUnit = regexp.MustCompile(`^[1-9][0-9]{0,2}(?:\.[0-9]{1,2})?\.?[ \t]+[\p{Lu}가-힣][\pL\pM ’'&:–—-]{2,100}$`)
var abstractHeading = regexp.MustCompile(`(?i)^(?:abstract|초[ \t]*록|요[ \t]*약|摘要)[ \t]*[:：]?$`)
var pageContent = regexp.MustCompile(`[\pL\pN]`)

// PDF extraction can put each table column on its own line. A References
// column followed by short bracketed cells does not end a chapter.
var tableHeader = regexp.MustCompile(`(?i)(?:^|\n)[ \t]*(?:table|표)[ \t]*[0-9]+[^\n]*\n(?:[^\n]{1,64}\n){0,2}[^\n]{1,64}$`)
var tableCitation = regexp.MustCompile(`\[[0-9]+(?:[ ,–-]+[0-9]+)*\]`)

func tableColumn(lines []string, i int) bool {
	if !tableHeader.MatchString(strings.Join(lines[max(0, i-4):i], "\n")) {
		return false
	}
	next := strings.TrimSpace(strings.Join(lines[i+1:min(i+12, len(lines))], "\n"))
	first, _, _ := strings.Cut(next, "\n")
	return !citationLine.MatchString(first) && tableCitation.MatchString(next[:min(len(next), 400)])
}

type pageSections struct {
	text      string
	lines     []string
	refs      []bool
	continues bool
}

func (p pageSections) hasBody() bool {
	for i, s := range p.lines {
		if !p.refs[i] && pageContent.MatchString(s) && !numericHeader.MatchString(s) {
			return true
		}
	}
	return false
}

// A year followed by ordinary prose (e.g. "Adams (2022) found") can
// start the chapter itself. Check the separator before treating it as APA.
func startsCitation(line string) bool {
	line = strings.TrimSpace(line)
	if citationLine.MatchString(line) {
		return true
	}
	entry := citationEntry.FindString(line)
	return entry != "" && (entry == line || strings.HasPrefix(line[len(entry):], "."))
}

// A running footer can name the current chapter on a bibliography page.
// Require a following non-citation line for a title inside a page.
func chapterStart(lines []string, i, first int) bool {
	title := strings.TrimSpace(lines[i])
	if splitChapterLabel.MatchString(title) && i+1 < len(lines) {
		title += " " + strings.TrimSpace(lines[i+1])
		i++
	}
	numbered := numberedUnit.MatchString(title)
	if !bookHeading.MatchString(title) && !numbered {
		return false
	}
	for _, s := range lines[i+1:] {
		s = strings.TrimSpace(s)
		if s == "" || numericHeader.MatchString(s) {
			continue
		}
		if numbered && (doiLine.MatchString(s) || numberedUnit.MatchString(s)) {
			return false
		}
		return !startsCitation(s)
	}
	return !numbered && i == first
}

// Track bibliography boundaries per row, not just per page. A single sheet
// may hold a chapter ending, a reference list and the start of the next unit.
func scanSections(text string, active bool) pageSections {
	lines := strings.Split(text, "\n")
	refs := make([]bool, len(lines))
	first := 0
	for first < len(lines) && (strings.TrimSpace(lines[first]) == "" || numericHeader.MatchString(lines[first])) {
		first++
	}
	// When viewing a page in isolation a heading may be on the previous
	// page. Use a dense citation list or a cited prefix before a new chapter.
	prefix := first < len(lines) && startsCitation(lines[first])
	if !active && prefix && len(citationLine.FindAllStringIndex(text, 3)) == 3 && len(citationDetail.FindAllStringIndex(text, 3)) == 3 {
		active = true
	}
	// An unnumbered paper with an abstract may open a new unit. Its title
	// precedes the abstract, so keep both if no citation comes first.
	if active {
		for _, s := range lines[first:min(first+25, len(lines))] {
			s = strings.TrimSpace(s)
			if startsCitation(s) || referenceHeading.MatchString(s) {
				break
			}
			if abstractHeading.MatchString(s) {
				active = false
				break
			}
		}
	}
	for i, s := range lines {
		line := strings.TrimSpace(s)
		if referenceHeading.MatchString(line) && !tableColumn(lines, i) {
			active = true
			for j := i - 1; j >= 0 && (strings.TrimSpace(lines[j]) == "" || j < first); j-- {
				refs[j] = true
			}
		} else if (active || prefix) && (appendixHeading.MatchString(line) || chapterStart(lines, i, first) || abstractHeading.MatchString(line)) {
			if prefix && !active {
				for j := range i {
					refs[j] = true
				}
			}
			active, prefix = false, false
		}
		refs[i] = active
	}
	return pageSections{text, lines, refs, active}
}

func referencesOnly(text string) bool {
	p := scanSections(text, false)
	return !p.hasBody() && slices.Contains(p.refs, true)
}

// Only used for conservative corrections of old, saved terminology. Never
// rewrite a reference or anything beyond the first bibliography heading.
func splitReferences(text string) (string, string) {
	p := scanSections(text, false)
	if i := slices.Index(p.refs, true); i >= 0 {
		head := strings.TrimRight(strings.Join(p.lines[:i], "\n"), " \n\r\t")
		return head, text[len(head):]
	}
	return text, ""
}
