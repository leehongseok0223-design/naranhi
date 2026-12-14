package main

import (
	"regexp"
	"slices"
	"strings"

	"naranhi/unified/internal/library"
	"naranhi/unified/internal/provider"
)

const (
	bookCitationKeys = 4096
	citationName     = `(?:[\p{Latin}][\p{Latin}’'-]{1,39}|[가-힣]{2,8}?)`
	citationOthers   = `\s+(?:et\s+al\.?|등|외)`
	citationYear     = `((?:19|20)[0-9]{2}[a-z]?)\b`
)

// Match a leading family name in a reference, and require explicit citation
// punctuation in prose. Numbered references often restart in each chapter.
var citationEntry = regexp.MustCompile(`(?i)^(?:(?:\[[0-9]+\]|[0-9]+[.)])\s*)?(` + citationName + `)(?:` + citationOthers + `|\s*[,·&][^()]{0,100})?\s*[(（]\s*` + citationYear + `\s*[)）]`)
var citationMention = regexp.MustCompile(`(?i)(?:^|[^\pL\pN])(` + citationName + `)(?:` + citationOthers + `|\s*(?:&|·|와|과|\s+and\s+)\s*` + citationName + `)?\s*[(（,，]\s*` + citationYear)

// A job-local index. Withhold a key permanently if different references
// claim it, even if the distinguishing text is beyond the snippet limit.
type bookCitations map[string]struct{ hash, snippet string }

func (c *bookCitations) observe(lines []string, refs []bool) []string {
	if len(lines) != len(refs) {
		return nil
	}
	var matched []string
	for i, line := range lines {
		if !refs[i] && (len(*c) == 0 || len(matched) >= provider.MaxPageReferences) {
			continue
		}
		line = strings.TrimSpace(line)
		if line == "" {
			continue
		}
		keys := citationKeys(line, refs[i])
		if refs[i] {
			if len(keys) > 0 {
				c.remember(line, keys)
			}
			continue
		}
		for _, key := range keys {
			s := (*c)[key].snippet
			if s != "" && !slices.Contains(matched, s) {
				matched = append(matched, s)
				if len(matched) == provider.MaxPageReferences {
					break
				}
			}
		}
	}
	return matched
}

func citationKeys(line string, reference bool) []string {
	names := citationMention
	if reference {
		names = citationEntry
	}
	ids := headDOI.FindAllString(line, 32)
	if reference && len(ids) > 1 {
		return nil // Multiple works on one line cannot be isolated safely.
	}
	var keys []string
	for _, m := range names.FindAllStringSubmatch(line, 32) {
		keys = append(keys, strings.ToLower(m[1]+" "+m[2]))
	}
	for _, id := range ids {
		if key := documentDOI(library.Metadata{}, id); key != "" {
			keys = append(keys, strings.ToLower(key))
		}
	}
	return keys
}

func (c *bookCitations) remember(line string, keys []string) {
	if *c == nil {
		*c = make(bookCitations)
	}
	hash := digest([]byte(line))
	snippet := strings.Clone(truncate(line, provider.MaxReferenceRunes-1))
	for _, key := range keys {
		entry, known := (*c)[key]
		if known {
			if entry.hash != hash {
				entry.snippet = ""
				(*c)[key] = entry
			}
		} else if len(*c) < bookCitationKeys {
			entry.hash, entry.snippet = hash, snippet
			(*c)[strings.Clone(key)] = entry
		}
	}
}
