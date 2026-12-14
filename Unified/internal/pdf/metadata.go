package pdf

import (
	"encoding/hex"
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/klippa-app/go-pdfium/requests"
	"golang.org/x/text/encoding/korean"
	xunicode "golang.org/x/text/encoding/unicode"
	"golang.org/x/text/unicode/norm"
)

// DocumentInfo contains editable suggestions, never a verified citation.
// PDF creation dates and printer names aren't publication or author data.
type DocumentInfo struct {
	Title, Author, Subject, DOI string
}

func (e *Engine) Metadata() DocumentInfo {
	e.mu.Lock()
	defer e.mu.Unlock()
	if e.document == "" {
		return DocumentInfo{}
	}
	field := func(tag string) string {
		record, err := e.worker.FPDF_GetMetaText(&requests.FPDF_GetMetaText{Document: e.document, Tag: tag})
		if err != nil || record == nil {
			return ""
		}
		return decodeInfo(record.Value)
	}
	id := field("doi")
	if id == "" {
		id = field("DOI")
	}
	return DocumentInfo{Title: field("Title"), Author: field("Author"), Subject: field("Subject"), DOI: id}
}

// Some Korean print drivers store a literal hex string in a title field.
func decodeInfo(raw string) string {
	if len(raw) > 16<<10 {
		return ""
	}
	raw = strings.TrimSpace(raw)
	if strings.HasPrefix(raw, "<") && strings.HasSuffix(raw, ">") {
		b, err := hex.DecodeString(strings.Join(strings.Fields(raw[1:len(raw)-1]), ""))
		if err != nil {
			return ""
		}
		switch {
		case len(b) >= 2 && ((b[0] == 0xfe && b[1] == 0xff) || (b[0] == 0xff && b[1] == 0xfe)):
			b, err = xunicode.UTF16(xunicode.BigEndian, xunicode.ExpectBOM).NewDecoder().Bytes(b)
		case !utf8.Valid(b):
			b, err = korean.EUCKR.NewDecoder().Bytes(b)
		}
		if err != nil {
			return ""
		}
		raw = string(b)
	}
	if !utf8.ValidString(raw) {
		return ""
	}
	raw = strings.Join(strings.Fields(strings.ReplaceAll(raw, "\uFEFF", "")), " ")
	for _, r := range raw {
		if r == utf8.RuneError || unicode.IsControl(r) || unicode.In(r, unicode.Co, unicode.Bidi_Control) {
			return ""
		}
	}
	return norm.NFC.String(raw)
}

// FrontPage reads the same text runs used by the reader without creating
// either page bitmap. Background library scans only need text and geometry.
func (e *Engine) FrontPage() (Page, error) {
	e.mu.Lock()
	defer e.mu.Unlock()
	_, first, err := e.pageContent(e.document, e.count, 1, withLayout)
	return first, err
}
