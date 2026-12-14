package pdf

import (
	"math"

	"github.com/klippa-app/go-pdfium/enums"
	"github.com/klippa-app/go-pdfium/requests"
)

// Figures returns raster bounds only. Keep text, vector paths, and full-page
// scans out of the image-label translation path.
func (e *Engine) Figures(number int) (images, native []Area) {
	e.mu.Lock()
	defer e.mu.Unlock()
	ref, p, err := e.pageContent(e.document, e.count, number, withLayout)
	if err != nil || len(p.Lines) > 2000 {
		return nil, nil
	}
	pos, err := e.pagePosition(ref, p.Width, p.Height)
	if err != nil {
		return nil, nil
	}
	count, err := e.worker.FPDFPage_CountObjects(&requests.FPDFPage_CountObjects{Page: ref})
	if err != nil || count.Count > 10000 {
		return nil, nil
	}
	for i := 0; i < count.Count; i++ {
		obj, err := e.worker.FPDFPage_GetObject(&requests.FPDFPage_GetObject{Page: ref, Index: i})
		if err != nil {
			continue
		}
		kind, err := e.worker.FPDFPageObj_GetType(&requests.FPDFPageObj_GetType{PageObject: obj.PageObject})
		if err != nil || kind.Type != enums.FPDF_PAGEOBJ_IMAGE {
			continue
		}
		b, err := e.worker.FPDFPageObj_GetBounds(&requests.FPDFPageObj_GetBounds{PageObject: obj.PageObject})
		if err != nil {
			continue
		}
		x, y := pos(float64(b.Left), float64(b.Top))
		xx, yy := pos(float64(b.Right), float64(b.Bottom))
		box := Area{X: min(x, xx) / p.Width, Y: min(y, yy) / p.Height, Width: math.Abs(xx-x) / p.Width, Height: math.Abs(yy-y) / p.Height}
		if box.Valid() && box.Width >= .08 && box.Height >= .04 && box.Width*box.Height < .78 {
			images = append(images, box)
		}
		if len(images) > 120 {
			return nil, nil
		}
	}
	for _, l := range p.Lines {
		native = append(native, Area{l.X / p.Width, l.Y / p.Height, l.Width / p.Width, l.Height / p.Height})
	}
	return images, native
}
