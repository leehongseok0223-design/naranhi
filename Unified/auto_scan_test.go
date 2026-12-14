package main

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"image/jpeg"
	"image/png"
	"os"
	"reflect"
	"strings"
	"testing"

	"naranhi/unified/internal/ocr"
	"naranhi/unified/internal/pdf"
	"naranhi/unified/internal/provider"
)

// Rasterize the bundled fictional example to build a PDF with no text layer.
func scanFixture(t *testing.T, a *App) []byte {
	t.Helper()
	_, raw, err := a.engine.Region(1, pdf.Area{Width: 1, Height: .25}, true)
	if err != nil {
		t.Fatal(err)
	}
	bitmap, err := png.Decode(bytes.NewReader(raw))
	if err != nil {
		t.Fatal(err)
	}
	var image bytes.Buffer
	if err := jpeg.Encode(&image, bitmap, &jpeg.Options{Quality: 94}); err != nil {
		t.Fatal(err)
	}
	w, h := bitmap.Bounds().Dx(), bitmap.Bounds().Dy()
	stream := fmt.Sprintf("q %d 0 0 %d 0 0 cm /Image1 Do Q", w/6, h/6)
	page := fmt.Sprintf("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 %d %d] /Resources << /XObject << /Image1 5 0 R >> >> /Contents 6 0 R >>", w/6, h/6)
	objects := []string{
		"<< /Type /Catalog /Pages 2 0 R >>",
		"<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>",
		page, page,
		fmt.Sprintf("<< /Type /XObject /Subtype /Image /Width %d /Height %d /BitsPerComponent 8 /ColorSpace /DeviceRGB /Filter /DCTDecode /Length %d >>\nstream\n%s\nendstream", w, h, image.Len(), image.Bytes()),
		fmt.Sprintf("<< /Length %d >>\nstream\n%s\nendstream", len(stream), stream),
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

func TestAutomaticScanAndCacheSize(t *testing.T) {
	path := testLibrary(t)
	a := startReader(t)
	openPaper(t, a, path)
	data := scanFixture(t, a)
	id := digest(data)
	view, err := a.open(data, id, "scan.pdf", "scan", false)
	if err != nil || view.Page.Text != "" || view.Paper.Pages != 2 {
		t.Fatal("fixture needs two image-only pages", err)
	}
	if err = a.db.Initialize(); err != nil {
		t.Fatal(err)
	}
	scans, requests := 0, 0
	recognize := a.readOCR
	platform := os.Getenv("NARANHI_TEST_OCR") == "1"
	a.readOCR = func(ctx context.Context, data []byte, lang string) (ocr.Result, error) {
		scans++
		if scans == 1 {
			// A page turn must not invalidate a background OCR operation.
			if _, err := a.Read(id, 2); err != nil {
				return ocr.Result{}, err
			}
		}
		if platform {
			return recognize(ctx, data, "en")
		}
		return ocr.Result{Text: "Reading Time and Recall\nAbstract\n" + strings.Repeat("A short research finding. ", 240)}, nil
	}
	a.translate = func(_ context.Context, _, text string) (string, error) {
		requests++
		if !strings.Contains(strings.ToLower(text), "reading time") {
			t.Error("OCR text did not reach mock translation")
		}
		if platform {
			return strings.Replace(text, "Reading Time and Recall", "읽기 시간과 회상", 1), nil
		}
		return "읽기 시간과 회상", nil
	}
	var options provider.Options
	for range 2 {
		if err := a.StartAuto(id, "chatgpt", options); err != nil {
			t.Fatal(err)
		}
		if p := batchResult(t, a); p.Done != 2 || p.Error != "" {
			t.Fatalf("failed auto OCR %#v", p)
		}
	}
	if requests != 2 || scans != 2 || a.page != 2 {
		t.Fatal("scan, translation or reading position duplicated", requests, scans, a.page)
	}
	if numbers, err := a.SavedPageNumbers(id, "chatgpt", options); err != nil || !reflect.DeepEqual(numbers, []int{1, 2}) {
		t.Fatal("page list incorrect", err)
	}
	if numbers, err := a.SavedPageNumbers(id, "claude", options); err != nil || len(numbers) > 0 {
		t.Fatal("provider mismatch")
	}
	text, err := a.Cached(id, 2, "chatgpt")
	if err != nil || !strings.Contains(text, "읽기 시간과 회상") {
		t.Fatal("missing scan translation")
	}
	layout, err := a.ScanLayout(id, 2, text)
	if err != nil || (!platform && layout != nil) {
		t.Fatal("unsafe OCR geometry")
	}
	if wrong, err := a.ScanLayout(id, 2, "다른 번역"); wrong != nil || err != nil {
		t.Fatal("crossed translation versions")
	}
	// Optional end-to-end browser fixture. This is always a synthetic page.
	if path := os.Getenv("NARANHI_SCAN_FIXTURE"); platform && path != "" {
		if layout == nil {
			t.Fatal("no safe title position from this OCR engine")
		}
		output, err := os.OpenFile(path, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600)
		if err != nil {
			t.Fatal(err)
		}
		defer output.Close()
		if err := json.NewEncoder(output).Encode(map[string]any{"page": view.Page, "id": id, "text": text, "layout": layout}); err != nil {
			t.Fatal(err)
		}
	}
	size, err := a.db.Usage(id)
	if err != nil || size <= 0 || size > 2048 {
		t.Fatalf("large OCR text cache: %d bytes, %v", size, err)
	}
	t.Logf("2 scanned pages, fixture %d bytes, cached OCR and translations %d bytes", len(data), size)
}
