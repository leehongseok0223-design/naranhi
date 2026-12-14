// Package pdf provides a single-document PDFium reader for both desktop targets.
package pdf

import (
	"encoding/base64"
	"errors"
	"fmt"
	"image"
	"image/png"
	"io"
	"math"
	"strings"
	"sync"
	"time"

	"github.com/klippa-app/go-pdfium"
	"github.com/klippa-app/go-pdfium/enums"
	"github.com/klippa-app/go-pdfium/references"
	"github.com/klippa-app/go-pdfium/requests"
	"github.com/klippa-app/go-pdfium/webassembly"
	"github.com/tetratelabs/wazero"
	"github.com/tetratelabs/wazero/api"
	"github.com/tetratelabs/wazero/experimental"
)

const (
	maxPDFBytes  = 100 << 20
	maxImageSide = 2200
)

type Page struct {
	OriginalRows []bool  `json:"originalRows,omitempty"`
	Scanned      bool    `json:"scanned,omitempty"`
	Background   string  `json:"background"`
	Number       int     `json:"number"`
	Width        float64 `json:"width"`
	Height       float64 `json:"height"`
	Image        string  `json:"image"`
	Text         string  `json:"text"`
	Lines        []Line  `json:"lines"`
}

// Line is a selectable run. Coordinates use points, relative to the top left
// of the cropped, rotated page. A font change or a table gutter may split a row.
type Line struct {
	Vertical bool    `json:"vertical,omitempty"`
	Downward bool    `json:"downward,omitempty"`
	Clipped  bool    `json:"clipped,omitempty"`
	Color    string  `json:"color"`
	Text     string  `json:"text"`
	X        float64 `json:"x"`
	Y        float64 `json:"y"`
	Width    float64 `json:"width"`
	Height   float64 `json:"height"`
	Size     float64 `json:"size"`
	Bold     bool    `json:"bold"`
	Italic   bool    `json:"italic"`
}

type Engine struct {
	mu       sync.Mutex
	pool     pdfium.Pool
	worker   pdfium.Pdfium
	document references.FPDF_DOCUMENT
	count    int
}

func New() (*Engine, error) {
	// Passing an empty FS configuration prevents the default host filesystem
	// mount. Only the bytes passed to Open enter this embedded WASM instance.
	pool, err := webassembly.Init(webassembly.Config{
		MaxIdle: 1, MaxTotal: 1,
		FSConfig: wazero.NewFSConfig(),
		RuntimeConfig: wazero.NewRuntimeConfig().
			WithCoreFeatures(api.CoreFeaturesV2 | experimental.CoreFeaturesExceptionHandling).
			WithMemoryLimitPages(8192), // 512 MiB in 64 KiB WASM pages.
		Stdout: io.Discard, Stderr: io.Discard,
	})
	if err != nil {
		return nil, err
	}
	worker, err := pool.GetInstance(30 * time.Second)
	if err != nil {
		pool.Close()
		return nil, err
	}
	return &Engine{pool: pool, worker: worker}, nil
}

func (e *Engine) Close() {
	e.mu.Lock()
	defer e.mu.Unlock()
	if e.worker == nil {
		return
	}
	e.closeDocument()
	e.worker.Close()
	e.pool.Close()
	e.worker = nil
	e.pool = nil
}

func (e *Engine) closeDocument() {
	if e.document != "" {
		e.worker.FPDF_CloseDocument(&requests.FPDF_CloseDocument{Document: e.document})
		e.document = ""
		e.count = 0
	}
}

// Open keeps the current document alive until the replacement is readable.
func (e *Engine) Open(data []byte) (int, error) {
	return e.open(data, nil)
}

var ErrDisplay = errors.New("이 PDF의 쪽을 표시할 수 없습니다.")

// OpenAt renders the requested opening page and registers the new document
// before replacing the current one. The callback must not reenter the engine.
func (e *Engine) OpenAt(data []byte, number int, register func(total int) error) (Page, error) {
	var page Page
	_, err := e.open(data, func(document references.FPDF_DOCUMENT, total int) error {
		var err error
		page, err = e.page(document, total, min(total, max(1, number)))
		if err != nil {
			return ErrDisplay
		}
		return register(total)
	})
	if err != nil {
		return Page{}, err
	}
	return page, nil
}

func (e *Engine) open(data []byte, prepare func(references.FPDF_DOCUMENT, int) error) (int, error) {
	e.mu.Lock()
	defer e.mu.Unlock()
	if e.worker == nil {
		return 0, errors.New("PDF 엔진이 종료되었습니다.")
	}
	if len(data) == 0 || len(data) > maxPDFBytes {
		return 0, errors.New("비어 있지 않은 100MB 이하의 PDF를 선택하세요.")
	}
	candidate, err := e.worker.OpenDocument(&requests.OpenDocument{File: &data})
	if err != nil {
		return 0, fmt.Errorf("PDF를 열 수 없습니다. 파일이나 암호 설정을 확인하세요. (%w)", err)
	}
	count, err := e.worker.FPDF_GetPageCount(&requests.FPDF_GetPageCount{Document: candidate.Document})
	if err != nil || count.PageCount <= 0 {
		e.worker.FPDF_CloseDocument(&requests.FPDF_CloseDocument{Document: candidate.Document})
		if err != nil {
			return 0, err
		}
		return 0, errors.New("읽을 수 있는 쪽이 없습니다.")
	}
	if prepare != nil {
		if err := prepare(candidate.Document, count.PageCount); err != nil {
			e.worker.FPDF_CloseDocument(&requests.FPDF_CloseDocument{Document: candidate.Document})
			return 0, err
		}
	}
	e.closeDocument()
	e.document, e.count = candidate.Document, count.PageCount
	return e.count, nil
}

// Page renders just the requested 1-based page. The returned value retains
// neither the PDFium bitmap nor any pointers into the worker's linear memory.
func (e *Engine) Page(number int) (Page, error) {
	e.mu.Lock()
	defer e.mu.Unlock()
	return e.page(e.document, e.count, number)
}

// Text preserves Page's reading order without computing styled runs or images.
func (e *Engine) Text(number int) (string, error) {
	e.mu.Lock()
	defer e.mu.Unlock()
	_, out, err := e.pageContent(e.document, e.count, number, textOnly)
	return out.Text, err
}

func (e *Engine) pageContent(document references.FPDF_DOCUMENT, count, number int, mode textMode) (requests.Page, Page, error) {
	if document == "" {
		return requests.Page{}, Page{}, errors.New("먼저 PDF를 열어 주세요.")
	}
	if number < 1 || number > count {
		return requests.Page{}, Page{}, fmt.Errorf("1~%d쪽 중에서 선택하세요.", count)
	}
	ref := requests.Page{ByIndex: &requests.PageByIndex{Document: document, Index: number - 1}}
	size, err := e.worker.GetPageSize(&requests.GetPageSize{Page: ref})
	if err != nil {
		return requests.Page{}, Page{}, err
	}
	w, h := size.Width, size.Height
	if !(w > 0 && h > 0 && math.Max(w, h) <= maxImageSide*math.Min(w, h)) || math.IsInf(math.Max(w, h), 1) {
		return requests.Page{}, Page{}, errors.New("표시할 수 없는 PDF 쪽 크기입니다.")
	}
	out := Page{Number: number, Width: w, Height: h, Lines: []Line{}}
	if err := e.extract(ref, &out, nil, mode); err != nil {
		return requests.Page{}, Page{}, err
	}
	return ref, out, nil
}

func (e *Engine) page(document references.FPDF_DOCUMENT, count, number int) (Page, error) {
	ref, out, err := e.pageContent(document, count, number, withLayout)
	if err != nil {
		return Page{}, err
	}
	w, h := out.Width, out.Height
	side := min(maxImageSide, max(1, int(math.Ceil(math.Max(w, h)*2.5))))
	render, err := e.worker.RenderPageInPixels(&requests.RenderPageInPixels{
		Page: ref, Width: side, Height: side, RenderFlags: enums.FPDF_RENDER_FLAG_ANNOT,
	})
	if err != nil {
		return Page{}, err
	}
	defer render.Cleanup()
	out.Image, err = pngURL(render.Result.RenderedImage)
	if err != nil {
		return Page{}, err
	}
	if original, ok := render.Result.RenderedImage.(*image.RGBA); ok && len(out.Lines) > 0 {
		out.Background = e.background(ref, side, original, &out)
	}
	return out, nil
}

func pngURL(bitmap image.Image) (string, error) {
	var url strings.Builder
	url.WriteString("data:image/png;base64,")
	b64 := base64.NewEncoder(base64.StdEncoding, &url)
	enc := png.Encoder{CompressionLevel: png.BestSpeed}
	if err := enc.Encode(b64, bitmap); err != nil {
		return "", err
	}
	if err := b64.Close(); err != nil {
		return "", err
	}
	return url.String(), nil
}
