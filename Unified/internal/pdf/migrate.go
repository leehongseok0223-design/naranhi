package pdf

import (
	"errors"
	"math"

	"github.com/klippa-app/go-pdfium/requests"
)

// LegacyRectangles converts PDFKit's page-space boxes (bottom-left origin)
// into normalized viewport rectangles. Crop and rotation must match Page().
func (e *Engine) LegacyRectangles(number int, boxes [][2][2]float64) ([][]float64, error) {
	e.mu.Lock()
	defer e.mu.Unlock()
	if number < 1 || number > e.count {
		return nil, errors.New("존재하지 않는 쪽입니다.")
	}
	ref := requests.Page{ByIndex: &requests.PageByIndex{Document: e.document, Index: number - 1}}
	size, err := e.worker.GetPageSize(&requests.GetPageSize{Page: ref})
	if err != nil {
		return nil, err
	}
	w, h := size.Width, size.Height
	pos, err := e.pagePosition(ref, w, h)
	if err != nil {
		return nil, err
	}
	result := make([][]float64, 0, len(boxes))
	for _, box := range boxes {
		x, y := box[0][0], box[0][1]
		a, b := pos(x, y)
		c, d := pos(x+box[1][0], y+box[1][1])
		l, t := max(0, math.Min(a, c)/w), max(0, math.Min(b, d)/h)
		r, bottom := min(1, math.Max(a, c)/w), min(1, math.Max(b, d)/h)
		if l < r && t < bottom {
			result = append(result, []float64{l, t, r - l, bottom - t})
		}
	}
	return result, nil
}
