package pdf

import (
	"bytes"
	"errors"
	"image/png"
	"math"
	"strings"

	"github.com/klippa-app/go-pdfium/enums"
	"github.com/klippa-app/go-pdfium/requests"
)

// Area is relative to the top-left of the cropped, rotated page.
type Area struct {
	X      float64 `json:"x"`
	Y      float64 `json:"y"`
	Width  float64 `json:"width"`
	Height float64 `json:"height"`
}

func (r Area) Valid() bool {
	return r.X >= 0 && r.Y >= 0 && r.Width >= .001 && r.Height >= .001 && r.X+r.Width <= 1.000001 && r.Y+r.Height <= 1.000001
}

// Region returns either embedded text or a locally rendered crop for OCR.
// The webview supplies geometry only. No file or image input is accepted.
func (e *Engine) Region(number int, r Area, forceOCR bool) (string, []byte, error) {
	e.mu.Lock()
	defer e.mu.Unlock()
	bad := errors.New("원문에서 읽을 영역을 다시 선택해 주세요.")
	if !r.Valid() || e.document == "" || number < 1 || number > e.count {
		return "", nil, bad
	}
	ref := requests.Page{ByIndex: &requests.PageByIndex{Document: e.document, Index: number - 1}}
	size, err := e.worker.GetPageSize(&requests.GetPageSize{Page: ref})
	if err != nil {
		return "", nil, bad
	}
	w, h := size.Width, size.Height
	clip := &requests.RenderPageCrop{X: r.X * w, Y: r.Y * h, Width: r.Width * w, Height: r.Height * h}
	longest := math.Max(clip.Width, clip.Height)
	if !(longest > 0 && longest <= 2048*math.Min(clip.Width, clip.Height)) || math.IsInf(longest, 1) {
		return "", nil, bad
	}
	if !forceOCR {
		out := Page{Number: number, Width: w, Height: h}
		if err := e.extract(ref, &out, clip, textOnly); err == nil && strings.TrimSpace(out.Text) != "" {
			return out.Text, nil, nil
		}
	}
	// Scale the selection itself (up to 6 px/point), never the entire page.
	side := int(math.Ceil(min(3000., max(96., longest*6))))
	render, err := e.worker.RenderPageInPixels(&requests.RenderPageInPixels{
		Page: ref, Width: side, Height: side, Crop: clip, RenderFlags: enums.FPDF_RENDER_FLAG_ANNOT,
	})
	if err != nil {
		return "", nil, bad
	}
	defer render.Cleanup()
	var image bytes.Buffer
	enc := png.Encoder{CompressionLevel: png.BestSpeed}
	if err := enc.Encode(&image, render.Result.RenderedImage); err != nil {
		return "", nil, bad
	}
	return "", image.Bytes(), nil
}
