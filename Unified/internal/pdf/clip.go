package pdf

import (
	"math"

	"github.com/klippa-app/go-pdfium/references"
	"github.com/klippa-app/go-pdfium/requests"
)

// PDFium extracts even text outside a form's clipping path. Project both
// paths and object bounds into the outer page's PDF coordinates. A form's
// own clip is in its parent's space, only its children use its matrix.
type clipSpace struct {
	project                  positionFunc
	left, bottom, right, top float64
}

func pageSpace() clipSpace {
	return clipSpace{func(x, y float64) (float64, float64) { return x, y },
		math.Inf(-1), math.Inf(-1), math.Inf(1), math.Inf(1)}
}

func (e *Engine) formSpace(obj references.FPDF_PAGEOBJECT, parent clipSpace) clipSpace {
	m, err := e.worker.FPDFPageObj_GetMatrix(&requests.FPDFPageObj_GetMatrix{PageObject: obj})
	if err != nil {
		return pageSpace()
	}
	a, b, c, d := float64(m.Matrix.A), float64(m.Matrix.B), float64(m.Matrix.C), float64(m.Matrix.D)
	x0, y0 := float64(m.Matrix.E), float64(m.Matrix.F)
	child := parent
	child.project = func(x, y float64) (float64, float64) { return parent.project(a*x+c*y+x0, b*x+d*y+y0) }
	return child
}

// Use enclosing rectangles, including all Bezier control points. Ignore
// uncertain or very complex clips. Never hide a partially visible object.
func (e *Engine) clippedSpace(obj references.FPDF_PAGEOBJECT, s clipSpace, budget *int) clipSpace {
	if *budget <= 0 {
		return s
	}
	c, err := e.worker.FPDFPageObj_GetClipPath(&requests.FPDFPageObj_GetClipPath{PageObject: obj})
	if err != nil || c == nil {
		return s
	}
	paths, err := e.worker.FPDFClipPath_CountPaths(&requests.FPDFClipPath_CountPaths{ClipPath: c.ClipPath})
	if err != nil || paths.Count > 16 {
		return s
	}
	for i := 0; i < paths.Count; i++ {
		n, err := e.worker.FPDFClipPath_CountPathSegments(&requests.FPDFClipPath_CountPathSegments{ClipPath: c.ClipPath, PathIndex: i})
		if err != nil || n.Count < 3 || n.Count > 128 || n.Count > *budget {
			continue
		}
		*budget -= n.Count
		l, b, r, t := math.Inf(1), math.Inf(1), math.Inf(-1), math.Inf(-1)
		for j := 0; j < n.Count; j++ {
			seg, err := e.worker.FPDFClipPath_GetPathSegment(&requests.FPDFClipPath_GetPathSegment{ClipPath: c.ClipPath, PathIndex: i, SegmentIndex: j})
			if err != nil {
				return s
			}
			p, err := e.worker.FPDFPathSegment_GetPoint(&requests.FPDFPathSegment_GetPoint{PathSegment: seg.PathSegment})
			if err != nil {
				return s
			}
			x, y := s.project(float64(p.X), float64(p.Y))
			l, b, r, t = min(l, x), min(b, y), max(r, x), max(t, y)
		}
		if r > l && t > b {
			s.left, s.bottom = max(s.left, l), max(s.bottom, b)
			s.right, s.top = min(s.right, r), min(s.top, t)
		}
	}
	return s
}

func (e *Engine) outsideClip(obj references.FPDF_PAGEOBJECT, s clipSpace) bool {
	if s.left > s.right || s.bottom > s.top {
		return true
	}
	if math.IsInf(s.left, -1) {
		return false
	}
	b, err := e.worker.FPDFPageObj_GetBounds(&requests.FPDFPageObj_GetBounds{PageObject: obj})
	if err != nil {
		return false
	}
	x1, y1 := s.project(float64(b.Left), float64(b.Bottom))
	x2, y2 := s.project(float64(b.Right), float64(b.Top))
	x3, y3 := s.project(float64(b.Left), float64(b.Top))
	x4, y4 := s.project(float64(b.Right), float64(b.Bottom))
	return max(x1, x2, x3, x4) < s.left-.01 || min(x1, x2, x3, x4) > s.right+.01 ||
		max(y1, y2, y3, y4) < s.bottom-.01 || min(y1, y2, y3, y4) > s.top+.01
}

// Only clipped objects remain active on the scratch page. Match full runs
// by text AND position, never just by intersection with a caption. Keep the
// source and its cell order intact for existing translations and hashes.
func (e *Engine) markClipped(ref requests.Page, p *Page) {
	hidden := Page{Width: p.Width, Height: p.Height}
	if err := e.extract(ref, &hidden, nil, withLayout); err != nil {
		return
	}
	lookup := make(map[Line]int, len(hidden.Lines))
	for _, r := range hidden.Lines {
		lookup[r]++
	}
	// A PDF may draw an identical label on multiple layers. Be conservative
	// when a visible and a hidden copy share the same position.
	for _, r := range p.Lines {
		if _, ok := lookup[r]; ok {
			lookup[r]--
		}
	}
	for i, r := range p.Lines {
		n, ok := lookup[r]
		p.Lines[i].Clipped = ok && n == 0
	}
}
