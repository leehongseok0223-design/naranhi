package pdf

import (
	"bytes"
	"image/png"
	"math"
	"os"
	"strings"
	"testing"
)

func TestRegion(t *testing.T) {
	data, err := os.ReadFile("../../../Resources/Example.pdf")
	if err != nil {
		t.Fatal(err)
	}
	e, err := New()
	if err != nil {
		t.Fatal(err)
	}
	defer e.Close()
	if _, err := e.Open(data); err != nil {
		t.Fatal(err)
	}
	for _, bad := range []Area{{}, {X: -1, Width: 1, Height: 1}, {Width: 2, Height: 1}, {Width: 1, Height: math.NaN()}} {
		if _, _, err := e.Region(1, bad, false); err == nil {
			t.Error("accepted invalid rectangle")
		}
	}
	first := readPage(t, e, 1)
	l := findLine(t, first, "Abstract")
	r := Area{X: l.X / first.Width, Y: l.Y / first.Height, Width: l.Width / first.Width, Height: l.Height / first.Height}
	text, picture, err := e.Region(1, r, false)
	if err != nil || text != "Abstract" || len(picture) > 0 {
		t.Fatalf("wrong selection %q, %v", text, err)
	}
	r.Width /= 2
	part, _, err := e.Region(1, r, false)
	if err != nil || !strings.HasPrefix(text, part) || len(part) == 0 || part == text {
		t.Fatal("partial selection included outside glyphs")
	}
	r.Width *= 2
	text, picture, err = e.Region(1, r, true)
	if err != nil || text != "" {
		t.Fatal("OCR override did not crop")
	}
	img, err := png.DecodeConfig(bytes.NewReader(picture))
	if err != nil || img.Width <= int(l.Width*3) || img.Height >= img.Width {
		t.Fatal("unexpected crop size")
	}
	if after, err := e.Text(1); err != nil || after != first.Text {
		t.Fatal("crop changed document")
	}
}
