package ocr

import (
	"context"
	"os"
	"strings"
	"testing"

	"naranhi/unified/internal/pdf"
)

func TestBadOCRInput(t *testing.T) {
	if _, err := Read(t.Context(), []byte("invalid"), "en"); err == nil {
		t.Fatal("invalid image accepted")
	}
}

// A synthetic sample, local OCR only. Opt in where the operating system has
// its English recognizer installed. No AI account or external API is used.
func TestPlatformOCR(t *testing.T) {
	if os.Getenv("NARANHI_TEST_OCR") != "1" {
		t.Skip("set NARANHI_TEST_OCR=1 to exercise the local OS recognizer")
	}
	data, err := os.ReadFile("../../../Resources/Example.pdf")
	if err != nil {
		t.Fatal(err)
	}
	engine, err := pdf.New()
	if err != nil {
		t.Fatal(err)
	}
	defer engine.Close()
	if _, err := engine.Open(data); err != nil {
		t.Fatal(err)
	}
	for _, box := range []pdf.Area{{Width: 1, Height: 1}, {Width: 1, Height: .25}} {
		_, img, err := engine.Region(1, box, true)
		if err != nil {
			t.Fatal(err)
		}
		cancelled, cancel := context.WithCancel(t.Context())
		cancel()
		if _, err := Read(cancelled, img, "en"); err == nil {
			t.Fatal("cancelled OCR ran")
		}
		text, err := Read(t.Context(), img, "en")
		if err != nil || !strings.Contains(strings.ToLower(text.Text), "reading time") {
			t.Fatalf("missing expected sample title, %v", err)
		}
	}
}
