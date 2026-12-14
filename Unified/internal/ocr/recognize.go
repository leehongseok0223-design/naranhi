// Package ocr sends a PNG only to an operating-system text recognizer.
// No temporary image files, cloud upload or webview process are involved.
package ocr

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"image/png"
	"strings"
	"time"
	"unicode/utf8"
)

var errUnavailable = errors.New("기기에서 글자를 인식하지 못했습니다. 문자 인식 언어 팩과 선택 영역을 확인해 주세요.")
var slot = make(chan struct{}, 1)

const maxText = 128 << 10
const maxOutput = 1 << 20

// Line has normalized coordinates relative to the input crop, top-left origin.
type Line struct {
	Text                       string
	Score, X, Y, Width, Height float64
}
type Result struct {
	Text  string
	Lines []Line
}

func Read(ctx context.Context, image []byte, language string) (Result, error) {
	config, err := png.DecodeConfig(bytes.NewReader(image))
	if err != nil || config.Width > 3100 || config.Height > 3100 || len(image) > 40<<20 {
		return Result{}, errUnavailable
	}
	if ctx.Err() != nil {
		return Result{}, ctx.Err()
	}
	select {
	case slot <- struct{}{}:
	default:
		return Result{}, errors.New("기기에서 다른 문자를 인식하고 있습니다. 잠시 뒤 다시 시도해 주세요.")
	}
	ctx, cancel := context.WithTimeout(ctx, 45*time.Second)
	defer cancel()
	ch := make(chan string, 1)
	go func() {
		// Vision can outlive a cancelled call. Keep its slot until it returns.
		defer func() { <-slot }()
		ch <- recognize(ctx, image, language)
	}()
	select {
	case <-ctx.Done():
		return Result{}, errors.New("문자 인식을 중단했습니다. 더 작은 영역으로 다시 시도해 주세요.")
	case out := <-ch:
		out = strings.TrimSpace(out)
		if out == "" || len(out) > maxOutput || !utf8.ValidString(out) {
			return Result{}, errUnavailable
		}
		var r Result
		if err := json.Unmarshal([]byte(out), &r.Lines); err != nil || len(r.Lines) > 5000 {
			return Result{}, errUnavailable
		}
		var text strings.Builder
		for _, line := range r.Lines {
			if text.Len() > 0 {
				text.WriteByte('\n')
			}
			text.WriteString(line.Text)
		}
		r.Text = strings.TrimSpace(text.String())
		if r.Text == "" || len(r.Text) > maxText {
			return Result{}, errUnavailable
		}
		return r, nil
	}
}
