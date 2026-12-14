package main

import (
	"archive/zip"
	"bytes"
	"context"
	"encoding/base64"
	"image"
	"image/png"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/wailsapp/wails/v2/pkg/runtime"
)

func chooseExportPath(path string) func(context.Context, runtime.SaveDialogOptions) (string, error) {
	return func(context.Context, runtime.SaveDialogOptions) (string, error) { return path, nil }
}

func TestExportText(t *testing.T) {
	dir := t.TempDir()
	for _, ext := range []string{".md", ".txt", ".tsv", ".csv", ".bib", ".ris", ".json"} {
		t.Run(ext, func(t *testing.T) {
			name := "문헌 " + ext
			target := filepath.Join(dir, "실제"+ext)
			body := "{\"text\":\"한글 📘\"}\r\n"
			ok, err := exportFile(t.Context(), name, body, func(_ context.Context, opt runtime.SaveDialogOptions) (string, error) {
				if opt.DefaultFilename != name || len(opt.Filters) != 1 || opt.Filters[0].Pattern != "*"+ext || opt.DefaultDirectory != "" {
					t.Fatalf("bad dialog: %+v", opt)
				}
				return strings.TrimSuffix(target, ext), nil
			})
			got, readErr := os.ReadFile(target)
			if !ok || err != nil || readErr != nil || string(got) != body {
				t.Fatalf("output: %q %v %v", got, err, readErr)
			}
			if ok, err = exportFile(t.Context(), name, "{}", chooseExportPath(target)); ok || err == nil {
				t.Fatal("replaced existing file")
			}
			if got, err = os.ReadFile(target); err != nil || string(got) != body {
				t.Fatal("changed existing file")
			}
		})
	}
}

func TestMarkdownImages(t *testing.T) {
	dir := t.TempDir()
	target := filepath.Join(dir, "paper.md")
	var sample bytes.Buffer
	if err := png.Encode(&sample, image.NewRGBA(image.Rect(0, 0, 10, 10))); err != nil {
		t.Fatal(err)
	}
	data := "data:image/png;base64," + base64.StdEncoding.EncodeToString(sample.Bytes())
	save := func(images ...string) bool {
		ok, err := exportWithImages(t.Context(), "paper.md", "![그림 1][naranhi-figure-1]", images, chooseExportPath(target))
		return ok && err == nil
	}
	if save(data, "bad") {
		t.Fatal("invalid image accepted")
	}
	if files, err := os.ReadDir(dir); err != nil || len(files) != 0 {
		t.Fatal("partial export", files, err)
	}
	if !save(data) || save(data) {
		t.Fatal("expected a single successful export")
	}
	body, err := os.ReadFile(target)
	_, link, found := strings.Cut(string(body), "\n\n[naranhi-figure-1]: ")
	if err != nil || !found || !filepath.IsLocal(link) {
		t.Fatal("missing local reference", err)
	}
	got, err := os.ReadFile(filepath.Join(dir, link))
	if err != nil || !bytes.Equal(got, sample.Bytes()) {
		t.Fatal("unreadable image", err)
	}
}

func TestExportValidation(t *testing.T) {
	dir := t.TempDir()
	for _, name := range []string{"", "pdf", "../x.md", "a/b.md", "a\\b.md", "a.exe", "a.ris.exe", "path:stream.txt", "a\x00.txt", ".md", "hidden\u202etxt.md"} {
		ok, err := exportFile(t.Context(), name, "x", func(context.Context, runtime.SaveDialogOptions) (string, error) {
			t.Fatalf("unsafe default name reached dialog: %q", name)
			return "", nil
		})
		if ok || err == nil {
			t.Errorf("accepted %q", name)
		}
	}
	for _, input := range []struct{ name, body, target string }{
		{"a.md", "x", "out.exe"}, {"a.txt", "x", "old.txt:stream.txt"}, {"a.txt", "\xff", "out.txt"},
		{"a.json", "bad", "out.json"}, {"a.pdf", "data:application/pdf;base64,QUJD", "test.pdf"},
		{"a.png", "data:image/png;base64,QUJD", "picture.png"}, {"a.png", "data:image/jpeg;base64,QUJD", "image.png"},
		{"a.docx", "  ", "empty.docx"},
	} {
		ok, err := exportFile(t.Context(), input.name, input.body, chooseExportPath(filepath.Join(dir, input.target)))
		if ok || err == nil {
			t.Errorf("invalid export %+v", input)
		}
	}
	if files, err := os.ReadDir(dir); err != nil || len(files) != 0 {
		t.Fatal("unexpected output", files)
	}
	if ok, err := exportFile(t.Context(), "a.md", "ok", chooseExportPath("")); ok || err != nil {
		t.Fatal("cancellation", ok, err)
	}
	if ok, err := exportFile(t.Context(), "a.md", "ok", chooseExportPath("relative.md")); ok || err == nil {
		t.Fatal("relative output")
	}
}

func TestExportImages(t *testing.T) {
	pdf, err := os.ReadFile("../Resources/Example.pdf")
	if err != nil {
		t.Fatal(err)
	}
	var b bytes.Buffer
	if err := png.Encode(&b, image.NewRGBA(image.Rect(0, 0, 3, 3))); err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		name, mime string
		raw        []byte
	}{
		{"원문.PDF", "application/pdf", pdf}, {"표시.png", "image/png", b.Bytes()},
	} {
		path := filepath.Join(t.TempDir(), tc.name)
		body := "data:" + tc.mime + ";base64," + base64.StdEncoding.EncodeToString(tc.raw)
		ok, err := exportFile(t.Context(), tc.name, body, chooseExportPath(path))
		data, readErr := os.ReadFile(path)
		if err != nil || !ok || readErr != nil || !bytes.Equal(data, tc.raw) {
			t.Fatalf("binary %v %v", err, readErr)
		}
		if ok, err = exportFile(t.Context(), tc.name, body, chooseExportPath(path)); err == nil || ok {
			t.Fatal("overwrote original")
		}
	}
}

func TestExportOffice(t *testing.T) {
	if os.Getenv("NARANHI_TEST_OFFICE") != "1" {
		t.Skip("set NARANHI_TEST_OFFICE=1 to use the local IeumOffice CLI")
	}
	for _, ext := range []string{".docx", ".hwpx"} {
		t.Run(ext, func(t *testing.T) {
			path := filepath.Join(t.TempDir(), "초안"+ext)
			body := "논문 제목\n\n연구 방법\n\n학술 & 수업 <검토> \"원문\" (Park, 2026).\n" + strings.Repeat("한글 본문 1.\n", 101) + "\n참고문헌\n\nPark, J. (2026). 저널."
			ok, err := exportFile(t.Context(), "초안"+ext, body, chooseExportPath(path))
			if err != nil || !ok {
				t.Fatalf("office export: %v", err)
			}
			archive, err := zip.OpenReader(path)
			if err != nil {
				t.Fatal(err)
			}
			defer archive.Close()
			document := "word/document.xml"
			if ext == ".hwpx" {
				document = "Contents/section0.xml"
			}
			if _, err := archive.Open(document); err != nil {
				t.Fatal(err)
			}
		})
	}
}
