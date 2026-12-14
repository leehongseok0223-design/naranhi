package main

import (
	"bytes"
	"encoding/json"
	"image/png"
	"math"
	"strings"

	"naranhi/unified/internal/ocr"
	"naranhi/unified/internal/pdf"
)

// Coordinates are normalized permyriads, avoiding duplicate OCR text and
// page-sized bitmaps in the library. Nil means the original is unsafe to mask.
type scanBox [4]int
type ScanPlacement struct {
	Boxes    []scanBox `json:"boxes"`
	Text     string    `json:"text"`
	Preserve []bool    `json:"preserve"`
}

func scanBoxes(image []byte, lines []ocr.Line) []scanBox {
	if len(lines) == 0 || len(lines) > 450 {
		return nil
	}
	bitmap, err := png.Decode(bytes.NewReader(image))
	if err != nil {
		return nil
	}
	areas := make([]pdf.Area, 0, len(lines))
	boxes := make([]scanBox, 0, len(lines))
	unit := func(n float64) int { return int(math.Round(n * 10000)) }
	for _, l := range lines {
		if l.Score < .80 || strings.TrimSpace(l.Text) == "" || strings.ContainsAny(l.Text, "\n\r\t") {
			return nil
		}
		r, ok := maskText(bitmap, l, true)
		if !ok || !r.Valid() {
			return nil
		}
		for _, prior := range areas {
			if labelOverlap(r, prior) {
				return nil
			}
		}
		areas = append(areas, r)
		boxes = append(boxes, scanBox{unit(r.X), unit(r.Y), unit(r.Width), unit(r.Height)})
	}
	return boxes
}

// ScanLayout handles the visible page and read-only PDF export, including
// pages completed after the user first opened the document.
func (a *App) ScanLayout(id string, number int, translated string) (*ScanPlacement, error) {
	a.lockReady()
	defer a.mu.Unlock()
	if a.db == nil || id == "" || id != a.current || number < 1 || len(translated) > 2<<20 {
		return nil, errRegion
	}
	matches, err := a.db.MatchingScan(id, number, translated, regionKey(wholePage, true), regionKey(wholePage, false))
	if err != nil {
		return nil, errLibrary
	}
	for _, raw := range matches {
		var scan Region
		if json.Unmarshal([]byte(raw), &scan) != nil || scan.Area != wholePage || !scan.OCR || len(scan.Boxes) == 0 || len(scan.Boxes) > 450 {
			continue
		}
		if len(scan.Boxes) != 1+strings.Count(scan.Text, "\n") {
			continue
		}
		return &ScanPlacement{Boxes: scan.Boxes, Text: scan.Text, Preserve: preservedRows(scan.Text, number)}, nil
	}
	return nil, nil
}
