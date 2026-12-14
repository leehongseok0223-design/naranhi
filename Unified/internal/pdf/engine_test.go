package pdf

import (
	"encoding/base64"
	"fmt"
	"image"
	"image/png"
	"math"
	"os"
	"strings"
	"testing"

	"github.com/klippa-app/go-pdfium"
	"github.com/klippa-app/go-pdfium/requests"
	"github.com/klippa-app/go-pdfium/responses"
)

type colorProbe struct {
	pdfium.Pdfium
	queried bool
}

func (p *colorProbe) FPDFText_GetFillColor(req *requests.FPDFText_GetFillColor) (*responses.FPDFText_GetFillColor, error) {
	p.queried = true
	return p.Pdfium.FPDFText_GetFillColor(req)
}

func TestTextOnlySkipsLayout(t *testing.T) {
	e, err := New()
	if err != nil {
		t.Fatal(err)
	}
	defer e.Close()
	probe := &colorProbe{Pdfium: e.worker}
	e.worker = probe
	data := fixture(0, "BT /F3 12 Tf 50 95 Td 1 0 0 rg (Red ) Tj 0 0 1 rg (Blue) Tj 0 -26 Td [(A) -4000 (B)] TJ ET")
	if _, err := e.Open(data); err != nil {
		t.Fatal(err)
	}
	text, err := e.Text(1)
	if err != nil || text != "Red Blue\nA\tB" || probe.queried {
		t.Fatalf("text %q, queried fill color %t, err %v", text, probe.queried, err)
	}
	selection, _, err := e.Region(1, Area{Width: 1, Height: 1}, false)
	if err != nil || selection != text || probe.queried {
		t.Fatalf("region text %q, queried fill color %t, err %v", selection, probe.queried, err)
	}
	p, err := e.Page(1)
	if err != nil || p.Text != text || !probe.queried {
		t.Fatalf("rendered text %q, queried fill color %t, err %v", p.Text, probe.queried, err)
	}
}

func TestEngine(t *testing.T) {
	engine, err := New()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(engine.Close)
	if _, err := engine.Page(1); err == nil {
		t.Fatal("page without a document")
	}
	data, err := os.ReadFile("../../../Resources/Example.pdf")
	if err != nil {
		t.Fatal(err)
	}
	if n, err := engine.Open(data); err != nil || n != 3 {
		t.Fatalf("Open returned %d, %v", n, err)
	}

	// A failed replacement must not evict the existing document.
	for _, bad := range [][]byte{nil, []byte("invalid PDF")} {
		if _, err := engine.Open(bad); err == nil {
			t.Error("accepted invalid PDF")
		}
	}
	for _, n := range []int{-1, 0, 4} {
		if _, err := engine.Page(n); err == nil {
			t.Errorf("accepted page %d", n)
		}
	}
	first := readPage(t, engine, 1)
	if first.Width != 510 || first.Height != 644 || !strings.Contains(first.Text, "Reading Time and Recall\nAbstract\nHow long") {
		t.Fatalf("unexpected first page %vx%v %q", first.Width, first.Height, first.Text)
	}
	abstract := findLine(t, first, "Abstract")
	if !abstract.Bold || abstract.Italic || abstract.Size != 18 || math.Abs(abstract.X-50) > 2 || math.Abs(abstract.Y-199) > 2 {
		t.Errorf("heading style or placement: %+v", abstract)
	}
	if title := findLine(t, first, "Reading Time and Recall"); title.Bold || title.Size != 34 {
		t.Errorf("title: %+v", title)
	}

	second := readPage(t, engine, 2)
	if !strings.Contains(second.Text, "Discussion\nLonger reading time") {
		t.Errorf("wrong page: %q", second.Text)
	}
	table := readPage(t, engine, 3)
	if !strings.Contains(table.Text, "Reading time\tStudents\tMean score\n4 minutes or more\t24\t8.1\nUnder 4 minutes\t24\t7.4") {
		t.Errorf("misaligned table: %q", table.Text)
	}
	for item, x := range map[string]float64{"Reading time": 64, "Students": 258, "Mean score": 361} {
		if l := findLine(t, table, item); math.Abs(l.X-x) > 2 || !l.Bold {
			t.Errorf("header: %+v", l)
		}
	}
	if _, err := engine.Text(4); err == nil {
		t.Error("text of invalid page accepted")
	}
	checkBackground(t, engine, table)
	if first.Background == "" || second.Background == "" || abstract.Color != "#14685f" || first.Lines[1].Color != "#17293d" {
		t.Fatal("missing example background or source colors")
	}

	if _, err := engine.Open(fixture(0, "BT /F2 12 Tf 50 65 Td (Competence ) Tj /F3 12 Tf (Ryan and ) Tj /F1 12 Tf (Deci) Tj ET")); err != nil {
		t.Fatal(err)
	}
	mixed := readPage(t, engine, 1)
	if mixed.Text != "Competence Ryan and Deci" || len(mixed.Lines) != 3 || !mixed.Lines[0].Bold || mixed.Lines[1].Bold || mixed.Lines[1].Italic || !mixed.Lines[2].Italic {
		t.Errorf("mixed font runs: %q %+v", mixed.Text, mixed.Lines)
	}

	if _, err := engine.Open(fixture(0, "BT /F3 12 Tf 50 65 Td [(A) -4000 (B) -4000 (C)] TJ ET")); err != nil {
		t.Fatal(err)
	}
	columns := readPage(t, engine, 1)
	if columns.Text != "A\tB\tC" || len(columns.Lines) != 3 {
		t.Errorf("columns %q %+v", columns.Text, columns.Lines)
	}
	if _, err := engine.Open(fixture(0, "BT /F3 12 Tf 50 65 Td 1 0 0 rg (Red ) Tj 0 0 1 rg (Blue) Tj ET")); err != nil {
		t.Fatal(err)
	}
	colors := readPage(t, engine, 1)
	if colors.Background == "" || findLine(t, colors, "Red").Color != "#ff0000" || findLine(t, colors, "Blue").Color != "#0000ff" {
		t.Error("lost color change")
	}
	if _, err := engine.Open(fixture(0, "BT /F3 12 Tf 50 65 Td (Visible ) Tj 3 Tr (Hidden OCR) Tj ET")); err != nil {
		t.Fatal(err)
	}
	hidden := readPage(t, engine, 1)
	if hidden.Background != "" || hidden.Image == "" || readPage(t, engine, 1).Image != hidden.Image {
		t.Error("unsafe OCR background or altered original")
	}
	for _, rotation := range []int{0, 90, 180, 270} {
		t.Run(fmt.Sprintf("crop_and_rotate_%d", rotation), func(t *testing.T) {
			data := fixture(rotation, "BT /F1 14 Tf 70 65 Td (Italic) Tj ET")
			if n, err := engine.Open(data); err != nil || n != 1 {
				t.Fatalf("fixture: %d, %v", n, err)
			}
			p := readPage(t, engine, 1)
			w, h := 200., 120.
			if rotation%180 != 0 {
				w, h = h, w
			}
			if p.Background == "" {
				t.Fatal("missing rotated background")
			}
			if p.Width != w || p.Height != h {
				t.Fatalf("size = %vx%v", p.Width, p.Height)
			}
			l := findLine(t, p, "Italic")
			if !l.Italic || l.Bold || l.Size != 14 {
				t.Errorf("italic: %+v", l)
			}
			// Match the extracted rectangle against actual ink, without assuming
			// that the source page's bottom left is the displayed page's origin.
			bitmap := pngPage(t, p)
			ink := image.Rectangle{}
			for y := 0; y < bitmap.Bounds().Dy(); y++ {
				for x := 0; x < bitmap.Bounds().Dx(); x++ {
					if r, _, _, _ := bitmap.At(x, y).RGBA(); r < 0x8000 {
						ink = ink.Union(image.Rect(x, y, x+1, y+1))
					}
				}
			}
			sx, sy := w/float64(bitmap.Bounds().Dx()), h/float64(bitmap.Bounds().Dy())
			if math.Abs(float64(ink.Min.X)*sx-l.X) > 2 || math.Abs(float64(ink.Min.Y)*sy-l.Y) > 2 ||
				math.Abs(float64(ink.Max.X)*sx-l.X-l.Width) > 2 || math.Abs(float64(ink.Max.Y)*sy-l.Y-l.Height) > 2 {
				t.Errorf("ink %v, scale %vx%v, line %+v", ink, sx, sy, l)
			}
		})
	}
	if _, err := engine.Open(fixture(0, "")); err != nil {
		t.Fatal(err)
	}
	blank := readPage(t, engine, 1)
	if blank.Background != "" || blank.Text != "" || blank.Lines == nil || len(blank.Lines) > 0 {
		t.Errorf("unexpected blank text: %#v", blank.Lines)
	}
	pngPage(t, blank)
	engine.Close()
	if _, err := engine.Open(data); err == nil {
		t.Error("opened after close")
	}
	if _, err := engine.Page(1); err == nil {
		t.Error("read after close")
	}
}

func readPage(t *testing.T, e *Engine, n int) Page {
	t.Helper()
	p, err := e.Page(n)
	if err != nil {
		t.Fatal(err)
	}
	if p.Number != n {
		t.Fatalf("expected %d, got %d", n, p.Number)
	}
	if text, err := e.Text(n); err != nil || text != p.Text {
		t.Errorf("text-only page %d: got %q, want %q, err %v", n, text, p.Text, err)
	}
	for _, line := range p.Lines {
		if !(line.X >= 0 && line.Y >= 0 && line.Width > 0 && line.Height > 0 && line.X+line.Width <= p.Width+1e-6 && line.Y+line.Height <= p.Height+1e-6 && line.Size > 0) {
			t.Errorf("invalid bounds: %+v", line)
		}
	}
	return p
}

func findLine(t *testing.T, p Page, text string) Line {
	t.Helper()
	for _, l := range p.Lines {
		if l.Text == text {
			return l
		}
	}
	t.Fatalf("no %q in %+v", text, p.Lines)
	return Line{}
}

func pngPage(t *testing.T, p Page) image.Image {
	t.Helper()
	raw, ok := strings.CutPrefix(p.Image, "data:image/png;base64,")
	if !ok {
		t.Fatal("missing PNG data URL")
	}
	bitmap, err := png.Decode(base64.NewDecoder(base64.StdEncoding, strings.NewReader(raw)))
	if err != nil {
		t.Fatal(err)
	}
	if max(bitmap.Bounds().Dx(), bitmap.Bounds().Dy()) > maxImageSide {
		t.Error("render exceeded pixel budget")
	}
	return bitmap
}

// A complete tiny PDF with an offset crop box and no external dependencies.
func fixture(rotation int, content string) []byte {
	return fixtureWithForm(rotation, content, "")
}

func fixtureWithForm(rotation int, content, form string) []byte {
	resources := ""
	if form != "" {
		resources = "/XObject << /Fig 8 0 R >>"
	}
	objects := []string{
		"<< /Type /Catalog /Pages 2 0 R >>",
		"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
		fmt.Sprintf("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /CropBox [40 30 240 150] /Rotate %d /Resources << /Font << /F1 4 0 R /F2 6 0 R /F3 7 0 R >> %s >> /Contents 5 0 R >>", rotation, resources),
		"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Oblique >>",
		fmt.Sprintf("<< /Length %d >>\nstream\n%s\nendstream", len(content), content),
		"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>",
		"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
	}
	if form != "" {
		objects = append(objects, fmt.Sprintf("<< /Type /XObject /Subtype /Form /BBox [0 0 240 180] /Resources << /Font << /F3 7 0 R >> >> /Length %d >>\nstream\n%s\nendstream", len(form), form))
	}
	var doc, xref strings.Builder
	doc.WriteString("%PDF-1.4\n")
	fmt.Fprintf(&xref, "xref\n0 %d\n0000000000 65535 f \n", len(objects)+1)
	for i, obj := range objects {
		fmt.Fprintf(&xref, "%010d 00000 n \n", doc.Len())
		fmt.Fprintf(&doc, "%d 0 obj\n%s\nendobj\n", i+1, obj)
	}
	fmt.Fprintf(&doc, "%strailer\n<< /Size %d /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n", xref.String(), len(objects)+1, doc.Len())
	return []byte(doc.String())
}

func checkBackground(t *testing.T, e *Engine, p Page) {
	t.Helper()
	src := pngPage(t, p)
	bg := pngPage(t, Page{Image: p.Background})
	if src.Bounds() != bg.Bounds() || p.Background == p.Image || readPage(t, e, p.Number).Image != p.Image {
		t.Fatal("incorrect background dimensions or modified original")
	}
	// The chart is a bitmap. Its original labels and colored bars must survive.
	w, h := bg.Bounds().Dx(), bg.Bounds().Dy()
	for y := h * 350 / 644; y < h*510/644; y++ {
		for x := 0; x < w; x++ {
			if src.At(x, y) != bg.At(x, y) {
				t.Fatalf("chart differs at %d,%d", x, y)
			}
		}
	}
	// All text on the shaded header must be gone. A white rectangle would
	// also erase the tint, so compare against the unprinted edge of the row.
	y := h * 236 / 644
	tint := src.At(w*54/510, y)
	if tint == src.At(0, 0) {
		t.Fatal("test expects a shaded header")
	}
	for x := w * 60 / 510; x < w*450/510; x++ {
		if bg.At(x, y) != tint {
			t.Fatal("header still has text or lost shading")
		}
	}
}

func TestClippedFigure(t *testing.T) {
	e, err := New()
	if err != nil {
		t.Fatal(err)
	}
	defer e.Close()
	for _, rotation := range []int{0, 90} {
		data := fixtureWithForm(rotation, `q 60 100 130 35 re W n .8 0 0 .8 50 60 cm /Fig Do Q
BT /F3 9 Tf 62 84 Td (Caption) Tj ET
q 55 49 75 18 re W n BT /F3 10 Tf 150 54 Td (Outside) Tj ET Q`,
			`BT /F3 12 Tf 30 65 Td (Visible) Tj 0 -35 Td (Hidden) Tj ET`)
		if _, err := e.Open(data); err != nil {
			t.Fatal(err)
		}
		raw, err := e.Text(1)
		if err != nil || !strings.Contains(raw, "Hidden") || !strings.Contains(raw, "Outside") {
			t.Fatalf("fixture text %q, %v", raw, err)
		}
		p := readPage(t, e, 1)
		if raw != p.Text {
			t.Fatal("source changed and would invalidate translations")
		}
		hidden := ""
		for _, l := range p.Lines {
			if l.Clipped {
				hidden += l.Text
			}
		}
		if hidden != "HiddenOutside" {
			t.Fatalf("rotation %d, hidden %q, lines %+v", rotation, hidden, p.Lines)
		}
		if p.Background == "" || readPage(t, e, 1).Image != p.Image {
			t.Fatal("lost background or modified original")
		}
	}
}

func TestScannedPageRequiresHiddenTextAndLargeRaster(t *testing.T) {
	e, err := New()
	if err != nil {
		t.Fatal(err)
	}
	defer e.Close()
	// The fixture's visible crop is [40 30 240 150]. Paint a tiny inline
	// image at different scales, independently of the simulated OCR layer.
	const raster = "BI /W 2 /H 2 /CS /G /BPC 8 /F /AHx ID 00ffff00> EI Q\n"
	const full = "q 200 0 0 120 40 30 cm " + raster
	const hidden = "BT /F3 10 Tf 3 Tr 60 95 Td (OCR text) Tj ET\n"
	const visible = "BT /F3 10 Tf 0 Tr 60 95 Td (OCR text) Tj ET\n"
	for _, tc := range []struct {
		name, content string
		rotation      int
		want          bool
	}{
		{"scan", full + hidden, 0, true},
		{"rotated scan", hidden + full, 90, true},
		{"partial margins", "q 190 0 0 108 45 36 cm " + raster + hidden, 0, true},
		{"ordinary text", full + visible, 0, false},
		{"no image", hidden, 0, false},
		{"small figure", "q 60 0 0 45 60 35 cm " + raster + hidden, 0, false},
		{"outside crop", "q 200 0 0 120 180 30 cm " + raster + hidden, 90, false},
		{"clipped figure", "q 50 50 40 30 re W n 200 0 0 120 40 30 cm " + raster + hidden, 0, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			if _, err := e.Open(fixture(tc.rotation, tc.content)); err != nil {
				t.Fatal(err)
			}
			p := readPage(t, e, 1)
			if p.Scanned != tc.want || p.Text != "OCR text" || p.Image == "" {
				t.Fatalf("scanned=%t, want %t, text=%q, image present=%t", p.Scanned, tc.want, p.Text, p.Image != "")
			}
			if tc.want && p.Background != "" {
				t.Fatal("scan must not expose a supposedly text-free background")
			}
		})
	}
}

func TestClippedWithOCR(t *testing.T) {
	e, err := New()
	if err != nil {
		t.Fatal(err)
	}
	defer e.Close()
	// OCR disables the clean background, but must not resurrect a figure's
	// off-screen row. The adjacent text is only partially clipped.
	data := fixture(0, `BT /F3 10 Tf 3 Tr 60 135 Td (OCR) Tj ET
q 65 85 26 18 re W n BT /F3 10 Tf 0 Tr 58 90 Td (Partial) Tj 0 -26 Td (Outside) Tj ET Q
BT /F3 10 Tf 0 Tr 120 64 Td (Caption) Tj ET`)
	if _, err := e.Open(data); err != nil {
		t.Fatal(err)
	}
	p := readPage(t, e, 1)
	if p.Background != "" {
		t.Fatal("OCR must use the fallback background")
	}
	if len(p.Lines) != 4 {
		t.Fatalf("unexpected runs %v", p.Lines)
	}
	for _, l := range p.Lines {
		if l.Clipped != (l.Text == "Outside") {
			t.Errorf("bad visibility %+v", l)
		}
	}
}

func TestEmptyClipIntersection(t *testing.T) {
	e, err := New()
	if err != nil {
		t.Fatal(err)
	}
	defer e.Close()
	data := fixtureWithForm(0, `q 60 60 25 25 re W n /Fig Do Q
BT /F3 10 Tf 90 122 Td (Caption) Tj ET`,
		`q 120 60 50 25 re W n BT /F3 10 Tf 65 65 Td (Spans both rectangles) Tj ET Q`)
	if _, err := e.Open(data); err != nil {
		t.Fatal(err)
	}
	p := readPage(t, e, 1)
	if len(p.Lines) != 2 {
		t.Fatalf("unexpected fixture %v", p.Lines)
	}
	for _, l := range p.Lines {
		if l.Clipped != (l.Text != "Caption") {
			t.Errorf("bad visibility %+v", l)
		}
	}
}

func TestAxisOrientation(t *testing.T) {
	e, err := New()
	if err != nil {
		t.Fatal(err)
	}
	defer e.Close()
	for _, rotation := range []int{0, 90, 180, 270} {
		data := fixture(rotation, `BT /F3 6 Tf 0 1 -1 0 74 58 Tm (std) Tj ET
BT /F3 6 Tf 1 0 0 1 104 58 Tm (row) Tj ET`)
		if _, err := e.Open(data); err != nil {
			t.Fatal(err)
		}
		p := readPage(t, e, 1)
		if len(p.Lines) != 2 {
			t.Fatalf("unexpected runs %v", p.Lines)
		}
		for _, l := range p.Lines {
			want := (l.Text == "std") != (rotation%180 == 90)
			if l.Vertical != want {
				t.Errorf("rotation %d, expected vertical=%v: %+v", rotation, want, l)
			}
			if l.Text == "std" && want && l.Downward != (rotation == 180) {
				t.Errorf("rotation %d, wrong vertical direction: %+v", rotation, l)
			}
		}
	}
}
