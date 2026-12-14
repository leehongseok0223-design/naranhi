package provider

import (
	"context"
	"encoding/json"
	"strconv"
	"strings"
	"unicode/utf8"
)

type previewCallbackKey struct{}
type previewPagesKey struct{}
type batchOnlyKey struct{}

// WithBatchOnlyNotice reports when the CLI can only return a finished group.
// No prompt, generated text or local diagnostic is passed to the callback.
func WithBatchOnlyNotice(ctx context.Context, notify func()) context.Context {
	return context.WithValue(ctx, batchOnlyKey{}, notify)
}

// WithPagePreview receives cumulative, provisional text for one PDF page at
// a time. Complete marks the end of a pair. Only parsePages validates a batch.
func WithPagePreview(ctx context.Context, emit func(number int, body string, complete bool)) context.Context {
	return context.WithValue(ctx, previewCallbackKey{}, emit)
}

func watchPages(ctx context.Context, pages []BatchPage) context.Context {
	return context.WithValue(ctx, previewPagesKey{}, pages)
}

// A writer belongs to one CLI response. Feed only sequential message deltas,
// never diagnostics, reasoning or a second copy of the final message.
func previewWriter(ctx context.Context) func([]byte) {
	emit, _ := ctx.Value(previewCallbackKey{}).(func(int, string, bool))
	pages, _ := ctx.Value(previewPagesKey{}).([]BatchPage)
	if emit == nil || len(pages) == 0 || ctx.Err() != nil {
		return nil
	}
	p := pagePreview{ctx: ctx, emit: emit, pages: pages}
	p.begin("[")
	remaining := 1 << 20
	return func(delta []byte) {
		if remaining < len(delta) || ctx.Err() != nil {
			remaining = -1
			return
		}
		remaining -= len(delta)
		for _, b := range delta {
			if !p.consume(b) {
				remaining = -1
				return
			}
		}
	}
}

type pagePreview struct {
	ctx      context.Context
	emit     func(int, string, bool)
	pages    []BatchPage
	markers  []string
	expected string
	inNumber bool
	line     []byte
	escaped  bool
	hexLeft  int
	body     strings.Builder
}

func (p *pagePreview) begin(separator string) {
	page := p.pages[0]
	p.expected = separator + "[" + strconv.Itoa(page.Number) + ",\""
	p.markers = pageMarker.FindAllString(page.Text, -1)
	p.body.Reset()
	p.line = append(p.line[:0], '"')
}

// Outside the string, match the exact pair syntax and requested page number.
// Stop permanently at the first mismatch, or after the last requested pair.
func (p *pagePreview) consume(b byte) bool {
	if p.expected == "" {
		return p.consumeText(b)
	}
	if b == ' ' || b == '\t' || b == '\n' || b == '\r' {
		return !p.inNumber
	}
	if b != p.expected[0] {
		return false
	}
	p.inNumber = b >= '0' && b <= '9' && len(p.expected) > 1 && p.expected[1] != ','
	p.expected = p.expected[1:]
	if b != ']' {
		return true
	}
	if len(p.markers) != 0 || strings.TrimSpace(p.body.String()) == "" || p.ctx.Err() != nil {
		return false
	}
	p.emit(p.pages[0].Number, p.body.String(), true)
	p.pages = p.pages[1:]
	if len(p.pages) == 0 || p.ctx.Err() != nil {
		return false
	}
	p.begin(",")
	return true
}

// Keep an unfinished JSON string literal for the current line only. Escapes
// and multibyte characters can straddle any number of writes.
func (p *pagePreview) consumeText(b byte) bool {
	if b < 0x20 {
		return false
	}
	p.line = append(p.line, b)
	switch {
	case p.hexLeft > 0:
		p.hexLeft--
		if p.hexLeft != 0 {
			return true
		}
		switch string(p.line[len(p.line)-4:]) {
		case "000a", "000A":
		default:
			return true
		}
	case p.escaped:
		p.escaped = false
		if b == 'u' {
			p.hexLeft = 4
		}
		if b != 'n' {
			return true
		}
	case b == '\\':
		p.escaped = true
		return true
	case b == '"':
		p.expected = "]"
		return p.finishLine(true)
	default:
		return true
	}
	p.line = append(p.line, '"')
	return p.finishLine(false)
}

func (p *pagePreview) finishLine(last bool) bool {
	var line string
	if !utf8.Valid(p.line) || json.Unmarshal(p.line, &line) != nil {
		return false
	}
	p.line = p.line[:1]
	for _, marker := range pageMarker.FindAllString(line, -1) {
		if len(p.markers) == 0 || marker != p.markers[0] {
			return false
		}
		p.markers = p.markers[1:]
	}
	p.body.WriteString(line)
	if !last && strings.TrimSpace(line) != "" && p.ctx.Err() == nil {
		body := strings.TrimSuffix(strings.TrimSuffix(p.body.String(), "\n"), "\r")
		p.emit(p.pages[0].Number, body, false)
	}
	return p.ctx.Err() == nil
}
