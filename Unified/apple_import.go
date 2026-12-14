package main

import (
	"encoding/json"
	"strings"
)

// The Mac reader stored completed English-to-Korean pages under Apple,
// independently of subscription providers. Earlier unified builds retained
// these only in the per-document legacy archive. Read that same archive once
// when the exact, content-addressed PDF opens, without copying page images
// or assigning the result to a subscription.
func (a *App) loadApplePages() {
	a.applePages = nil
	if a.current == "" || a.current == demoID || a.db == nil {
		return
	}
	raw, err := a.db.Data("legacy", a.current)
	if err != nil || raw == "" {
		return
	}
	var pages map[int]string
	if json.Unmarshal([]byte(raw), &pages) != nil {
		return
	}
	a.applePages = make(map[int]string)
	for n, entry := range pages {
		if n < 1 {
			continue
		}
		for _, part := range strings.Split(entry, "\n\n〔") {
			header, body, ok := strings.Cut(strings.TrimPrefix(part, "〔"), "〕\n")
			if !ok || (header != "Apple 번역 · en → ko" && header != "Apple 번역 · OCR · en → ko") {
				continue // exclude areas, unknown engines and other directions
			}
			body, _, _ = strings.Cut(body, "\n\n도표\n")
			if body = strings.TrimSpace(body); body != "" && !strings.HasPrefix(body, "도표\n") {
				a.applePages[n] = strings.Clone(body)
			}
			break
		}
	}
}

func (a *App) compatibleApple(id string, spec translationSpec) map[int]string {
	if id == a.current && (spec.options.Source == "auto" || spec.options.Source == "en") &&
		spec.options.Target == "ko" && spec.options.Glossary == "" &&
		spec.options.Discipline == "" && spec.options.Specialty == "" {
		return a.applePages
	}
	return nil
}
