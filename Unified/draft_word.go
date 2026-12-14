package main

import (
	"archive/zip"
	"bytes"
	"encoding/json"
	"encoding/xml"
	"strings"
)

const draftSignature = "NARANHI-DOCX/1\n"

type draftBlock struct {
	Heading bool
	Runs    []struct {
		Text         string
		Bold, Italic bool
	}
}

// Only accept structured text. No raw XML or external relationships enter a document.
func draftWord(raw string) ([]byte, error) {
	var blocks []draftBlock
	if json.Unmarshal([]byte(raw), &blocks) != nil || len(blocks) == 0 {
		return nil, errExportData
	}
	var data bytes.Buffer
	z := zip.NewWriter(&data)
	for name, content := range map[string]string{
		"[Content_Types].xml": `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`,
		"_rels/.rels":         `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`,
	} {
		f, e := z.Create(name)
		if e != nil {
			return nil, e
		}
		if _, e = f.Write([]byte(content)); e != nil {
			return nil, e
		}
	}
	f, e := z.Create("word/document.xml")
	if e != nil {
		return nil, e
	}
	var buf bytes.Buffer
	for i, b := range blocks {
		buf.Reset()
		if i == 0 {
			buf.WriteString(`<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>`)
		}
		buf.WriteString(`<w:p><w:pPr>`)
		size := "22"
		if b.Heading {
			size = "28"
			buf.WriteString("<w:keepNext/>")
		}
		buf.WriteString(`<w:spacing w:after="160" w:line="360" w:lineRule="auto"/>`)
		if i == 0 {
			size = "36"
			buf.WriteString(`<w:jc w:val="center"/>`)
		}
		if i > 0 && b.Heading {
			buf.WriteString(`<w:outlineLvl w:val="0"/>`)
		}
		buf.WriteString("</w:pPr>")
		for _, r := range b.Runs {
			buf.WriteString(`<w:r><w:rPr><w:rFonts w:ascii="Times New Roman" w:eastAsia="바탕"/>`)
			if b.Heading || r.Bold {
				buf.WriteString("<w:b/>")
			}
			if r.Italic {
				buf.WriteString("<w:i/>")
			}
			buf.WriteString(`<w:sz w:val="` + size + `"/></w:rPr>`)
			text := strings.ReplaceAll(strings.ReplaceAll(r.Text, "\r\n", "\n"), "\r", "\n")
			for len(text) > 0 {
				n := strings.IndexAny(text, "\n\t")
				if n < 0 {
					n = len(text)
				}
				if n > 0 {
					buf.WriteString(`<w:t xml:space="preserve">`)
					if e = xml.EscapeText(&buf, []byte(text[:n])); e != nil {
						return nil, e
					}
					buf.WriteString("</w:t>")
				}
				if n == len(text) {
					break
				}
				if text[n] == '\n' {
					buf.WriteString("<w:br/>")
				} else {
					buf.WriteString("<w:tab/>")
				}
				text = text[n+1:]
			}
			buf.WriteString("</w:r>")
		}
		buf.WriteString("</w:p>")
		if i == len(blocks)-1 {
			buf.WriteString(`<w:sectPr><w:pgSz w:w="11906" w:h="16838"/></w:sectPr></w:body></w:document>`)
		}
		if _, e = f.Write(buf.Bytes()); e != nil {
			return nil, e
		}
	}
	if e = z.Close(); e != nil {
		return nil, e
	}
	return data.Bytes(), nil
}
