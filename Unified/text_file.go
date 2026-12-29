package main

import (
	"bytes"
	"errors"
	"io"
	"os"
	"path/filepath"
	"strings"
	"unicode/utf8"

	wails "github.com/wailsapp/wails/v2/pkg/runtime"
	"golang.org/x/text/encoding/korean"
	"golang.org/x/text/encoding/unicode"
)

// A text file is a temporary reading surface. Never put it in the PDF
// catalog, the translation queue, memo storage or an external provider.
type ReadingTextFile struct {
	Name string `json:"name"`
	Body string `json:"body"`
}

func (a *App) PickReadingText() (*ReadingTextFile, error) {
	path, err := wails.OpenFileDialog(a.appContext(), wails.OpenDialogOptions{
		Title:   "읽을 텍스트 파일 열기",
		Filters: []wails.FileFilter{{DisplayName: "텍스트 문서", Pattern: "*.txt;*.md"}},
	})
	if err != nil || path == "" {
		return nil, err
	}
	ext := strings.ToLower(filepath.Ext(path))
	if ext != ".txt" && ext != ".md" {
		return nil, errors.New("TXT 또는 Markdown 파일을 선택해 주세요.")
	}
	f, err := os.Open(path)
	if err != nil {
		return nil, errors.New("텍스트 파일을 열 수 없습니다.")
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil || !info.Mode().IsRegular() {
		return nil, errors.New("일반 텍스트 파일을 선택해 주세요.")
	}
	body, err := readTextFile(f)
	if err != nil {
		return nil, err
	}
	return &ReadingTextFile{Name: filepath.Base(path), Body: body}, nil
}

func readTextFile(r io.Reader) (string, error) {
	const limit = 8 << 20
	data, err := io.ReadAll(io.LimitReader(r, limit+1))
	if err != nil {
		return "", errors.New("파일을 읽을 수 없습니다.")
	}
	if len(data) > limit {
		return "", errors.New("텍스트 파일을 8MB 이하로 나누어 열어 주세요.")
	}
	invalid := errors.New("텍스트 형식을 확인해 주세요. UTF-8로 저장하면 읽을 수 있습니다.")
	switch {
	case bytes.HasPrefix(data, []byte{0xff, 0xfe}), bytes.HasPrefix(data, []byte{0xfe, 0xff}):
		data, err = unicode.UTF16(unicode.LittleEndian, unicode.ExpectBOM).NewDecoder().Bytes(data)
	case !utf8.Valid(data):
		data, err = korean.EUCKR.NewDecoder().Bytes(data)
		if bytes.Contains(data, []byte("\uFFFD")) {
			return "", invalid
		}
	default:
		data = bytes.TrimPrefix(data, []byte("\uFEFF"))
	}
	if err != nil || bytes.IndexByte(data, 0) >= 0 || !utf8.Valid(data) {
		return "", invalid
	}
	if len(bytes.TrimSpace(data)) == 0 {
		return "", errors.New("파일에 읽을 내용이 없습니다.")
	}
	return string(data), nil
}
