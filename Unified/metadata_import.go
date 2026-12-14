package main

import (
	"math"
	"regexp"
	"slices"
	"strings"
	"unicode"
	"unicode/utf8"

	"naranhi/unified/internal/library"
	"naranhi/unified/internal/pdf"
)

var (
	placeholder   = regexp.MustCompile(`(?i)^(?:(?:untitled|document|new document|제목 없음|문서) *\d*|com|admin(?:istrator)?|unknown|user|owner|[a-z]:\\.*|.*\.(?:pdf|docx?|indd|tex|ps)|microsoft (?:word|powerpoint).*|https?://.*)$`)
	hwp           = regexp.MustCompile(`(?i)\.hwpx?$`)
	hwpSuffix     = regexp.MustCompile(`[-_ ]+최종본(?:[_-][가-힣]{2,5})?$`)
	hwpPrefix     = regexp.MustCompile(`^0\d\d *[-_] *([가-힣])`)
	person        = regexp.MustCompile(`^[\p{Latin}\pM’'.‐‑ -]+$`)
	group         = regexp.MustCompile(`(?i)\b(?:university|group|consortium|committee|association|collaboration|organization|institute|foundation|society|team|school|department|et al|journal|online|published|received|accepted|revised|research)\b`)
	splitByline   = regexp.MustCompile(`(?i) *(?:[,;•·∙ㆍ]| +and +| +& +) *`)
	trailingNote  = regexp.MustCompile(`[0-9¹²³⁴⁵⁶⁷⁸⁹*＊†‡※ ]+$`)
	kName         = regexp.MustCompile(`^[가-힣]{2,4}$`)
	kAffiliation  = regexp.MustCompile(`[（(][^()（）]{1,120}[)）]`)
	imprintName   = regexp.MustCompile(`(?i)^([\pL][\pL\pM0-9&·ㆍ.,:+/'’ –-]{1,127}?) *\| *(?:www\.|https?://)`)
	imprintNumber = regexp.MustCompile(`(?i)\b((?:19|20)\d\d) *\| *volume +(\d{1,4}) *\| *article +([eS]?\d{1,9})$`)
)

func cleanDocumentTitle(s string) string {
	if hwp.MatchString(s) {
		s = hwpSuffix.ReplaceAllString(hwp.ReplaceAllString(s, ""), "")
		s = hwpPrefix.ReplaceAllString(s, "$1")
	}
	if s == "" || placeholder.MatchString(s) || strings.ContainsAny(s, "\\/") && strings.ContainsAny(s, ":\\") || strings.IndexFunc(s, unicode.IsLetter) < 0 {
		return ""
	}
	return truncate(s, 500)
}

// Store given names in full; the APA formatter generates initials as needed.
func familyFirst(s string) string {
	if !person.MatchString(s) || group.MatchString(s) {
		return s
	}
	parts := strings.Fields(s)
	if len(parts) < 2 || len(parts) > 8 || strings.HasSuffix(s, ".") {
		return s
	}
	at := len(parts) - 1
	for at > 1 && strings.Contains(" da de del der di la le van von den du ", " "+strings.ToLower(parts[at-1])+" ") {
		at--
	}
	return strings.Join(parts[at:], " ") + ", " + strings.Join(parts[:at], " ")
}
func documentAuthors(s string) string {
	var names []string
	for part := range strings.SplitSeq(s, ";") {
		name := strings.TrimSpace(part)
		if name == "" || strings.Contains(name, "@") || placeholder.MatchString(name) || len(name) > 600 || strings.IndexFunc(name, unicode.IsLetter) < 0 {
			continue
		}
		names = append(names, familyFirst(name))
	}
	return strings.Join(names, "; ")
}

func parseByline(line string) string {
	var names []string
	for _, part := range splitByline.Split(kAffiliation.ReplaceAllString(line, ""), -1) {
		name := trailingNote.ReplaceAllString(strings.TrimSpace(part), "")
		if name == "" {
			continue
		}
		if hangul := strings.ReplaceAll(name, " ", ""); kName.MatchString(hangul) {
			name = hangul
		} else {
			words := strings.Fields(name)
			if len(words) < 2 || len(words) > 6 || !person.MatchString(name) || group.MatchString(name) || strings.HasSuffix(name, ".") {
				return ""
			}
			for i, word := range words {
				first, _ := utf8.DecodeRuneInString(word)
				if !unicode.IsUpper(first) && (i == 0 || i == len(words)-1) {
					return ""
				}
			}
		}
		names = append(names, familyFirst(name))
	}
	if len(names) > 24 {
		return ""
	}
	return strings.Join(names, "; ")
}

// A publisher's Author field sometimes lists only the corresponding author.
// Recover a longer list only if a real title and its adjacent byline agree.
func printedByline(p pdf.Page, m *library.Metadata) {
	lines := p.Lines[:min(160, len(p.Lines))]
	if len(lines) < 3 || p.Height <= 0 {
		return
	}
	sizes := make([]float64, 0, len(lines))
	for _, line := range lines {
		if line.Size > 0 {
			sizes = append(sizes, line.Size)
		}
	}
	if len(sizes) == 0 {
		return
	}
	slices.Sort(sizes)
	start := -1
	largest := 1.2 * sizes[len(sizes)/2]
	for i, l := range lines {
		if l.Y > p.Height*.5 || l.Size <= largest || len(l.Text) < 6 || frontBoundary.MatchString(l.Text) || strings.Contains(l.Text, "|") {
			continue
		}
		if strings.EqualFold(l.Text, m.Journal) {
			continue
		}
		start, largest = i, l.Size
	}
	if start < 0 {
		return
	}
	var title []string
	i := start
	for ; i < len(lines) && i < start+8; i++ {
		l := lines[i]
		if math.Abs(l.Size-largest) > largest*.08 || i > start && math.Abs(l.Y-lines[i-1].Y) > 2*largest {
			break
		}
		title = append(title, l.Text)
	}
	shown := cleanDocumentTitle(strings.Join(title, " "))
	if utf8.RuneCountInString(shown) < 6 {
		return
	}
	if m.Title == "" {
		m.Title = shown
	}
	if i == len(lines) || math.Abs(lines[i].Y-lines[i-1].Y) > 4*largest {
		return
	}
	byline := lines[i].Text
	for j := i + 1; j < len(lines) && j < i+100; j++ {
		r := lines[j]
		if math.Abs(r.Y-lines[i].Y) > lines[i].Size*.65 {
			break
		}
		if r.Size < lines[i].Size*.8 {
			continue
		}
		byline += " " + r.Text
	}
	names := parseByline(byline)
	if names == "" {
		return
	}
	if m.Authors != "" {
		first, _, _ := strings.Cut(m.Authors, ",")
		if !strings.Contains(names, first) || strings.Count(names, ";") <= strings.Count(m.Authors, ";") {
			return
		}
	} else if !strings.Contains(names, ";") && !hasHangul.MatchString(names) && !strings.ContainsAny(byline, "*†¹²³") {
		return
	}
	m.Authors = names
}

// Korean journals may print an English abstract first and a Korean title
// followed by a marked author line and a second abstract on the next page.
func koreanByline(lines []string) (string, string) {
	for i, l := range lines {
		if i == 0 || !hasHangul.MatchString(l) || !strings.ContainsAny(l, "（(*＊†‡※¹²³⁴⁵⁶⁷⁸⁹·•") {
			continue
		}
		names := parseByline(l)
		if !hasHangul.MatchString(names) {
			continue
		}
		j := i
		for j > 0 && i-j < 5 {
			s := lines[j-1]
			if !hasHangul.MatchString(s) || koreanJournal.MatchString(s) || strings.ContainsAny(s, "@;") || strings.Contains(s, "권") && strings.Contains(s, "호") {
				break
			}
			j--
		}
		title := trailingNote.ReplaceAllString(strings.Join(lines[j:i], " "), "")
		if n := utf8.RuneCountInString(title); n >= 5 && n <= 260 && !strings.Contains(title, "다.") {
			return title, names
		}
	}
	return "", ""
}

func importedMetadata(info pdf.DocumentInfo, p pdf.Page, second string) library.Metadata {
	lines := frontLines(p.Text)
	m := journalHeader(lines)
	// Some journals split the imprint into two aligned footer runs.
	if m.Journal == "" {
		for _, l := range p.Lines {
			name := imprintName.FindStringSubmatch(l.Text)
			if name == nil || l.Y < p.Height*.85 {
				continue
			}
			for _, r := range p.Lines {
				if math.Abs(l.Y-r.Y) > max(l.Size, r.Size) {
					continue
				}
				if n := imprintNumber.FindStringSubmatch(r.Text); n != nil {
					m.Journal, m.Year, m.Volume, m.Pages = name[1], n[1], n[2], "Article "+n[3]
					break
				}
			}
			break
		}
	}
	m.Title, m.Authors = cleanDocumentTitle(info.Title), documentAuthors(info.Author)
	printedByline(p, &m)
	for _, head := range [][]string{lines, frontLines(second)} {
		if title, names := koreanByline(head); title != "" {
			m.Title, m.Authors = title, names
			if m.Journal == "" {
				h := journalHeader(head)
				m.Journal, m.Year, m.Volume, m.Issue, m.Pages = h.Journal, h.Year, h.Volume, h.Issue, h.Pages
			}
			break
		}
	}
	m.DOI = documentDOI(m, info.DOI, info.Subject, strings.Join(lines, "\n"))
	return m
}
