package pdf

import (
	"testing"

	"github.com/klippa-app/go-pdfium/responses"
)

func TestPostScriptStyle(t *testing.T) {
	for _, tc := range []struct {
		name         string
		weight       int
		bold, italic bool
	}{
		{"ABCDEF+NimbusRomNo9L-Regu", 695, false, false},
		{"ABCDEF+NimbusRomNo9L-ReguItal", 675, false, true},
		{"ABCDEF+MinionPro-Regular", 672, false, false},
		{"ABCDEF+Times-Roman", 700, false, false},
		{"Gotham-Book", 637, false, false},
		{"BlackadderITC-Regular", 700, false, false},
		{"Family-RegularItalic", 675, false, true},
		{"Family-BookOblique", 677, false, true},
		{"Family-RomanItal", 711, false, true},
		{"Family-RegularMT", 633, false, false},
		{"Family-Reg", 633, false, false},
		{"Family-Normal", 633, false, false},
		{"ABCDEF+NimbusRomNo9L-Medi", 728, true, false},
		{"ABCDEF+NimbusRomNo9L-MediItal", 712, true, true},
		{"Times-BoldItalic", 400, true, true},
		{"TimesNewRomanPS-BoldMT", 400, true, false},
		{"Bookman-SemiBold", 400, true, false},
		{"Gotham-Black", 400, true, false},
		{"ABCDEF+TimesNewRoman", 700, true, false},
		{"Times New Roman", 700, true, false},
		{"Times_New_Roman", 700, true, false},
		{"ABCDEF+FamilyBook", 700, true, false},
		{"ABCDEF+RegularSerif", 700, true, false},
		{"Digital", 600, true, false},
	} {
		var l Line
		l.style(&responses.FontInformation{Name: tc.name, Weight: tc.weight})
		if l.Bold != tc.bold || l.Italic != tc.italic {
			t.Errorf("%s: bold=%t italic=%t", tc.name, l.Bold, l.Italic)
		}
	}
}

func TestRegularWeightKeepsTextAndEmphasis(t *testing.T) {
	glyph := func(x float64, text, font string, flags int) *responses.GetPageTextStructuredChar {
		return &responses.GetPageTextStructuredChar{
			Text: text, PointPosition: responses.CharPosition{Left: x, Top: 10, Right: x + 6, Bottom: 20},
			FontInformation: &responses.FontInformation{Name: font, Weight: 705, RenderedSize: 10, Flags: flags},
		}
	}
	chars := []*responses.GetPageTextStructuredChar{
		glyph(10, "A", "Family-Regular", 0), glyph(16, "B", "Family-Book", 0),
		glyph(22, "C", "Family-Roman", 1<<18), glyph(28, "D", "Family-Regular", 1<<6),
	}
	page := Page{Width: 100, Height: 100}
	page.collect(chars, func(x, y float64) (float64, float64) { return x, y }, func(int) string { return "#000000" })
	if page.Text != "ABCD" || len(page.Lines) != 3 {
		t.Fatalf("lost text or emphasis boundaries: %+v", page)
	}
	for i, want := range []Line{
		{Text: "AB", X: 10, Width: 12},
		{Text: "C", X: 22, Width: 6, Bold: true},
		{Text: "D", X: 28, Width: 6, Italic: true},
	} {
		want.Y, want.Height, want.Size, want.Color = 10, 10, 10, "#000000"
		if got := page.Lines[i]; got != want {
			t.Errorf("line %d: %+v, want %+v", i, got, want)
		}
	}
}
