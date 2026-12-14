package pdf

import (
	"image"
	"image/draw"
	"math"

	"github.com/klippa-app/go-pdfium/enums"
	"github.com/klippa-app/go-pdfium/references"
	"github.com/klippa-app/go-pdfium/requests"
)

// Render the background on a separate page handle, never on the cached
// original. Closing the handle discards all changes, including on failures.
// No content stream is generated or saved back to the document.
func (e *Engine) background(src requests.Page, side int, original *image.RGBA, p *Page) string {
	if src.ByIndex == nil {
		return ""
	}
	scratch, err := e.worker.FPDF_LoadPage(&requests.FPDF_LoadPage{Document: src.ByIndex.Document, Index: src.ByIndex.Index})
	if err != nil {
		return ""
	}
	defer e.worker.FPDF_ClosePage(&requests.FPDF_ClosePage{Page: scratch.Page})
	ref := requests.Page{ByReference: &scratch.Page}
	objects, err := e.worker.FPDFPage_CountObjects(&requests.FPDFPage_CountObjects{Page: ref})
	if err != nil {
		return ""
	}
	walk := textWalk{objects: 20000, segments: 20000, imageSegments: 20000, width: p.Width, height: p.Height}
	if !e.hideText(ref, "", objects.Count, 0, pageSpace(), &walk) {
		return ""
	}
	if walk.clipped {
		e.markClipped(ref, p)
	}
	p.Scanned = walk.hiddenOCR && walk.pageImage
	if walk.unsafeBackground {
		return ""
	}
	bg, err := e.worker.RenderPageInPixels(&requests.RenderPageInPixels{
		Page: ref, Width: side, Height: side, RenderFlags: enums.FPDF_RENDER_FLAG_ANNOT,
	})
	if err != nil {
		return ""
	}
	defer bg.Cleanup()
	bitmap, ok := bg.Result.RenderedImage.(*image.RGBA)
	if !ok || !p.onlyTextChanged(original, bitmap) {
		return ""
	}
	encoded, _ := pngURL(bitmap)
	return encoded
}

type textWalk struct {
	objects, segments, imageSegments int
	clipped, unsafeBackground        bool
	hiddenOCR, pageImage             bool
	width, height                    float64
	position                         positionFunc
}

// A hidden text layer can also accompany an ordinary chart. Require a
// single raster covering most of the displayed crop, using the same area
// threshold as Figures. A separate clip budget keeps text extraction stable.
func (e *Engine) coversPage(page requests.Page, obj references.FPDF_PAGEOBJECT, space clipSpace, walk *textWalk) bool {
	b, err := e.worker.FPDFPageObj_GetBounds(&requests.FPDFPageObj_GetBounds{PageObject: obj})
	if err != nil || walk.width <= 0 || walk.height <= 0 {
		return false
	}
	x1, y1 := space.project(float64(b.Left), float64(b.Bottom))
	x2, y2 := space.project(float64(b.Right), float64(b.Bottom))
	x3, y3 := space.project(float64(b.Left), float64(b.Top))
	x4, y4 := space.project(float64(b.Right), float64(b.Top))
	left, right := min(x1, x2, x3, x4), max(x1, x2, x3, x4)
	bottom, top := min(y1, y2, y3, y4), max(y1, y2, y3, y4)
	threshold := .78 * walk.width * walk.height
	if (right-left)*(top-bottom) < threshold || walk.imageSegments <= 0 {
		return false
	}
	clip := e.clippedSpace(obj, space, &walk.imageSegments)
	left, right = max(left, clip.left), min(right, clip.right)
	bottom, top = max(bottom, clip.bottom), min(top, clip.top)
	if right <= left || top <= bottom {
		return false
	}
	if walk.position == nil {
		walk.position, err = e.pagePosition(page, walk.width, walk.height)
		if err != nil {
			return false
		}
	}
	x, y := walk.position(left, bottom)
	xx, yy := walk.position(right, top)
	w := min(walk.width, max(x, xx)) - max(0, min(x, xx))
	h := min(walk.height, max(y, yy)) - max(0, min(y, yy))
	return w > 0 && h > 0 && w*h >= threshold
}

// Forms may contain both text and drawings. Leave their container and all
// non-text children active. Reject hidden OCR layers and text clipping masks.
func (e *Engine) hideText(page requests.Page, form references.FPDF_PAGEOBJECT, count, depth int, space clipSpace, walk *textWalk) bool {
	if depth > 8 || count < 0 || count > walk.objects {
		return false
	}
	walk.objects -= count
	for i := 0; i < count; i++ {
		var obj references.FPDF_PAGEOBJECT
		if form == "" {
			result, err := e.worker.FPDFPage_GetObject(&requests.FPDFPage_GetObject{Page: page, Index: i})
			if err != nil {
				return false
			}
			obj = result.PageObject
		} else {
			result, err := e.worker.FPDFFormObj_GetObject(&requests.FPDFFormObj_GetObject{PageObject: form, Index: uint64(i)})
			if err != nil {
				return false
			}
			obj = result.PageObject
		}
		kind, err := e.worker.FPDFPageObj_GetType(&requests.FPDFPageObj_GetType{PageObject: obj})
		if err != nil {
			return false
		}
		switch kind.Type {
		case enums.FPDF_PAGEOBJ_TEXT:
			if e.outsideClip(obj, e.clippedSpace(obj, space, &walk.segments)) {
				walk.clipped = true
				continue
			}
			mode, err := e.worker.FPDFTextObj_GetTextRenderMode(&requests.FPDFTextObj_GetTextRenderMode{PageObject: obj})
			if err == nil && mode.TextRenderMode == enums.FPDF_TEXTRENDERMODE_INVISIBLE {
				walk.hiddenOCR = true
			}
			if err != nil || mode.TextRenderMode < enums.FPDF_TEXTRENDERMODE_FILL || mode.TextRenderMode > enums.FPDF_TEXTRENDERMODE_FILL_STROKE {
				// A mixed OCR page needs its original background. Still finish
				// the scratch traversal so clipped figures stay clipped.
				walk.unsafeBackground = true
			}
			if _, err := e.worker.FPDFPageObj_SetIsActive(&requests.FPDFPageObj_SetIsActive{PageObject: obj, Active: false}); err != nil {
				return false
			}
		case enums.FPDF_PAGEOBJ_IMAGE:
			if !walk.pageImage {
				walk.pageImage = e.coversPage(page, obj, space, walk)
			}
		case enums.FPDF_PAGEOBJ_FORM:
			children, err := e.worker.FPDFFormObj_CountObjects(&requests.FPDFFormObj_CountObjects{PageObject: obj})
			child := e.formSpace(obj, e.clippedSpace(obj, space, &walk.segments))
			if err != nil || !e.hideText(page, obj, children.Count, depth+1, child, walk) {
				return false
			}
		case enums.FPDF_PAGEOBJ_UNKNOWN:
			return false
		}
	}
	return true
}

// Require visible changes in every run and no changes outside the extracted
// runs. A small allowance covers antialiasing and glyph hinting. Never paint
// opaque rectangles over rules, illustrations or unrecognized text.
func (p *Page) onlyTextChanged(src, bg *image.RGBA) bool {
	bounds := src.Bounds()
	if bounds != bg.Bounds() || bounds.Min != (image.Point{}) || src.Stride != bg.Stride {
		return false
	}
	sx, sy := float64(bounds.Dx())/p.Width, float64(bounds.Dy())/p.Height
	mask := image.NewAlpha(bounds)
	budget := 4 * bounds.Dx() * bounds.Dy()
	for _, line := range p.Lines {
		if line.Clipped {
			continue
		}
		box := image.Rect(int(line.X*sx), int(line.Y*sy), int(math.Ceil((line.X+line.Width)*sx)), int(math.Ceil((line.Y+line.Height)*sy))).Inset(-3).Intersect(bounds)
		budget -= box.Dx() * box.Dy()
		if budget < 0 {
			return false
		}
		changed := false
		for y := box.Min.Y; y < box.Max.Y && !changed; y++ {
			start := src.PixOffset(box.Min.X, y)
			for j := start; j < start+4*box.Dx(); j++ {
				if src.Pix[j] != bg.Pix[j] {
					changed = true
					break
				}
			}
		}
		if !changed {
			return false
		}
		draw.Draw(mask, box, image.Opaque, image.Point{}, draw.Src)
	}
	for y := 0; y < bounds.Dy(); y++ {
		for x := 0; x < bounds.Dx(); x++ {
			if mask.Pix[y*mask.Stride+x] != 0 {
				continue
			}
			i := src.PixOffset(x, y)
			if src.Pix[i] != bg.Pix[i] || src.Pix[i+1] != bg.Pix[i+1] || src.Pix[i+2] != bg.Pix[i+2] {
				return false
			}
		}
	}
	return true
}
