package pdf

import (
	"fmt"
	"math"
	"strings"

	"github.com/klippa-app/go-pdfium/requests"
	"github.com/klippa-app/go-pdfium/responses"
)

// Keep malformed or text-heavy pages viewable without allocating unbounded
// per-character arrays on the Go side of the WASM boundary.
const maxTextChars = 100000

type textMode uint8

const (
	withLayout textMode = iota
	textOnly
)

func (e *Engine) extract(ref requests.Page, out *Page, clip *requests.RenderPageCrop, mode textMode) error {
	textPage, err := e.worker.FPDFText_LoadPage(&requests.FPDFText_LoadPage{Page: ref})
	if err != nil {
		return err
	}
	defer e.worker.FPDFText_ClosePage(&requests.FPDFText_ClosePage{TextPage: textPage.TextPage})
	count, err := e.worker.FPDFText_CountChars(&requests.FPDFText_CountChars{TextPage: textPage.TextPage})
	if err != nil {
		return err
	}
	if count.Count <= 0 || count.Count > maxTextChars {
		return nil
	}

	// A single structured read gives glyph boxes and styles even where several
	// table columns or font weights share one PDF text rectangle. Querying by
	// rectangle can duplicate overlapping lines or lose those column gaps.
	data, err := e.worker.GetPageTextStructured(&requests.GetPageTextStructured{
		Page: ref, Mode: requests.GetPageTextStructuredModeChars, CollectFontInformation: true,
	})
	if err != nil {
		return err
	}
	position, err := e.pagePosition(ref, out.Width, out.Height)
	if err != nil {
		return err
	}
	if clip != nil {
		// A selected run can cross a column or table boundary. Include
		// individual glyphs whose centers are in the selection, keeping
		// indices stable for color queries and whitespace for reading order.
		for _, c := range data.Chars {
			if strings.TrimSpace(c.Text) == "" {
				continue
			}
			b := c.PointPosition
			x, y := position((b.Left+b.Right)/2, (b.Top+b.Bottom)/2)
			if !(x >= clip.X && y >= clip.Y && x < clip.X+clip.Width && y < clip.Y+clip.Height) {
				c.Text = ""
			}
		}
	}
	if mode == textOnly {
		// Keep glyph metrics for the same whitespace and source hashes, but
		// avoid crossing into PDFium again for every glyph's display color.
		out.collect(data.Chars, position, nil)
		return nil
	}
	// The structured API omits color. Read each visible glyph's PDF fill
	// directly, including links whose font matches the surrounding text.
	var lastRGB uint
	lastColor := "#000000"
	out.collect(data.Chars, position, func(index int) string {
		c, err := e.worker.FPDFText_GetFillColor(&requests.FPDFText_GetFillColor{TextPage: textPage.TextPage, Index: index})
		if err != nil {
			return "#000000"
		}
		rgb := c.R<<16 | c.G<<8 | c.B
		if rgb != lastRGB {
			lastRGB = rgb
			lastColor = fmt.Sprintf("#%06x", rgb)
		}
		return lastColor
	})
	return nil
}

// collect assembles contiguous glyphs in the PDF's reading order. Text is
// copied only once. Runs reuse their substring of the page's text.
func (out *Page) collect(chars []*responses.GetPageTextStructuredChar, position positionFunc, colorAt func(int) string) {
	var text strings.Builder
	var run, prev Line
	var previousMissing bool
	var start int
	var space, breakLine bool
	// PDFium angles are in PDF space. Compare the projected baseline
	// with the displayed axes so /Rotate is accounted for exactly once.
	ox, oy := position(0, 0)
	for i, c := range chars {
		if c.Text == "\r" || c.Text == "\n" {
			breakLine = true
			continue
		}
		if strings.TrimSpace(c.Text) == "" {
			space = space || c.Text != ""
			continue
		}
		box := c.PointPosition
		x1, y1 := position(box.Left, box.Top)
		x2, y2 := position(box.Right, box.Bottom)
		left, top := max(0, min(x1, x2)), max(0, min(y1, y2))
		right, bottom := min(out.Width, max(x1, x2)), min(out.Height, max(y1, y2))
		if !(right > left && bottom > top) {
			continue
		}

		glyph := Line{X: left, Y: top, Width: right - left, Height: bottom - top}
		glyph.Size = min(glyph.Width, glyph.Height)
		if f := c.FontInformation; f != nil && f.RenderedSize > 0 && !math.IsInf(f.RenderedSize, 1) {
			glyph.Size = f.RenderedSize
		}
		em := max(prev.Size, glyph.Size)
		gapX := max(prev.X-right, left-(prev.X+prev.Width))
		gapY := max(prev.Y-bottom, top-(prev.Y+prev.Height))
		gutter := max(gapX, gapY) > 1.15*em
		end := text.Len()
		if end > 0 {
			switch {
			case gutter && gapX > gapY && gapY < .35*em && left > prev.X:
				text.WriteByte('\t')
			case breakLine || gutter:
				text.WriteByte('\n')
			case space:
				text.WriteByte(' ')
			}
		}
		if colorAt != nil {
			if c.Angle >= 0 {
				sin, cos := math.Sincos(c.Angle)
				x, y := position(cos, sin)
				glyph.Vertical = math.Abs(y-oy) > math.Abs(x-ox)
				glyph.Downward = glyph.Vertical && y > oy
			}
			glyph.style(c.FontInformation)
			glyph.Color = colorAt(i)
			missing := strings.Contains(c.Text, "�")
			changed := missing != previousMissing || run.Color != glyph.Color || run.Bold != glyph.Bold || run.Italic != glyph.Italic || math.Abs(run.Size-glyph.Size) > .05*em
			if end == 0 {
				run = glyph
			} else if breakLine || gutter || changed || run.Vertical != glyph.Vertical {
				run.Text = text.String()[start:end]
				out.Lines = append(out.Lines, run)
				start = text.Len()
				run = glyph
			} else {
				if glyph.Vertical && math.Abs(glyph.Y-prev.Y) > .15*em {
					run.Downward = glyph.Y > prev.Y
				}
				right = max(right, run.X+run.Width)
				bottom = max(bottom, run.Y+run.Height)
				run.X = min(left, run.X)
				run.Y = min(top, run.Y)
				run.Vertical = run.Vertical && glyph.Vertical
				run.Width = right - run.X
				run.Height = bottom - run.Y
			}
			previousMissing = missing
		}
		text.WriteString(c.Text)
		prev = glyph
		space, breakLine = false, false
	}
	out.Text = text.String()
	if colorAt != nil && out.Text != "" {
		run.Text = out.Text[start:]
		out.Lines = append(out.Lines, run)
	}
}

// Only a delimited face can override an unreliable numeric weight. Roman
// in TimesNewRoman and Book in a family name do not describe the face.
func regularFace(name string) (regular, italic bool) {
	base := strings.TrimSuffix(name, "mt")
	for _, suffix := range []string{"italic", "oblique", "ital", "it"} {
		if prefix, ok := strings.CutSuffix(base, suffix); ok {
			base = strings.TrimRight(prefix, "-_, ")
			italic = true
			break
		}
	}
	if i := strings.LastIndexAny(base, "-,"); i >= 0 {
		switch base[i+1:] {
		case "regular", "regu", "reg", "normal", "roman", "book":
			return true, italic
		}
	}
	return false, false
}

func (line *Line) style(f *responses.FontInformation) {
	if f == nil {
		return
	}
	name := strings.ToLower(f.Name)
	// PDF font descriptor bits 7 and 19 are Italic and ForceBold.
	regular, italic := regularFace(name)
	heavy := f.Weight >= 600 || (f.Weight >= 500 && (strings.HasSuffix(name, "-md") || strings.Contains(name, "medium")))
	line.Bold = f.Flags&(1<<18) != 0 || (!regular && (heavy || strings.Contains(name, "bold") || strings.Contains(name, "black")))
	line.Italic = f.Flags&(1<<6) != 0 || italic || strings.Contains(name, "italic") || strings.Contains(name, "oblique") ||
		strings.HasSuffix(name, "-ital") || strings.HasSuffix(name, "-mediital")
}

type positionFunc func(x, y float64) (float64, float64)

// PDFium returns raw PDF coordinates for text, but renders the cropped page
// after applying its /Rotate. Project onto the two device axes, sampling three
// corners once per page to avoid a rounded integer conversion per glyph.
func (e *Engine) pagePosition(page requests.Page, w, h float64) (positionFunc, error) {
	point := func(x, y int) (*responses.FPDF_DeviceToPage, error) {
		return e.worker.FPDF_DeviceToPage(&requests.FPDF_DeviceToPage{Page: page, SizeX: 1, SizeY: 1, DeviceX: x, DeviceY: y})
	}
	origin, err := point(0, 0)
	if err != nil {
		return nil, err
	}
	right, err := point(1, 0)
	if err != nil {
		return nil, err
	}
	bottom, err := point(0, 1)
	if err != nil {
		return nil, err
	}
	ax, ay := (right.PageX-origin.PageX)/w, (right.PageY-origin.PageY)/w
	bx, by := (bottom.PageX-origin.PageX)/h, (bottom.PageY-origin.PageY)/h
	return func(x, y float64) (float64, float64) {
		x -= origin.PageX
		y -= origin.PageY
		return x*ax + y*ay, x*bx + y*by
	}, nil
}
