package main

import (
	"archive/zip"
	"bytes"
	"encoding/json"
	"encoding/xml"
	"fmt"
	"image/png"
	"strings"
)

const draftSignature = "NARANHI-DOCX/1\n"

type draftBlock struct {
	Heading bool
	Runs    []struct {
		Text         string
		Bold, Italic bool
		Object       *draftObject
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
		"[Content_Types].xml": `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="png" ContentType="image/png"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`,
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
	if err := embedDraftImages(z, blocks); err != nil {
		return nil, err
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
		open := true
		for _, r := range b.Runs {
			if r.Object != nil {
				if open {
					buf.WriteString("</w:p>")
					open = false
				}
				if err := r.Object.write(&buf); err != nil {
					return nil, err
				}
				continue
			}
			if !open {
				buf.WriteString("<w:p>")
				open = true
			}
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
		if open {
			buf.WriteString("</w:p>")
		}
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

type draftObject struct {
	Caption, Image string
	Cells          [][]string
	id             int
	cx, cy         int64
}

func embedDraftImages(z *zip.Writer, blocks []draftBlock) error {
	var rel strings.Builder
	id := 0
	for _, b := range blocks {
		for _, r := range b.Runs {
			o := r.Object
			if o == nil || o.Image == "" {
				continue
			}
			data, e := exportBinary(".png", o.Image)
			if e != nil {
				return e
			}
			size, e := png.DecodeConfig(bytes.NewReader(data))
			if e != nil || size.Width > 4096 || size.Height > 4096 {
				return errExportData
			}
			id++
			o.id = id
			scale := min(9525.0, 5620000.0/float64(size.Width), 7540000.0/float64(size.Height))
			o.cx = int64(scale * float64(size.Width))
			o.cy = int64(scale * float64(size.Height))
			name := fmt.Sprintf("media/figure%d.png", id)
			f, e := z.Create("word/" + name)
			if e != nil {
				return e
			}
			if _, e = f.Write(data); e != nil {
				return e
			}
			fmt.Fprintf(&rel, `<Relationship Id="rId%d" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="%s"/>`, id, name)
		}
	}
	if id == 0 {
		return nil
	}
	f, e := z.Create("word/_rels/document.xml.rels")
	if e != nil {
		return e
	}
	_, e = fmt.Fprintf(f, `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">%s</Relationships>`, rel.String())
	return e
}

func (o *draftObject) write(buf *bytes.Buffer) error {
	caption := func(align string) {
		if o.Caption == "" {
			return
		}
		fmt.Fprintf(buf, `<w:p><w:pPr><w:jc w:val="%s"/></w:pPr><w:r><w:t>`, align)
		xml.EscapeText(buf, []byte(o.Caption))
		buf.WriteString("</w:t></w:r></w:p>")
	}
	if o.id > 0 {
		fmt.Fprintf(buf, `<w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:drawing>
 <wp:inline xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
 <wp:extent cx="%[1]d" cy="%[2]d"/><wp:docPr id="%[3]d" name="Figure %[3]d"/>
 <a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">
 <pic:pic><pic:nvPicPr><pic:cNvPr id="%[3]d" name="figure%[3]d.png"/><pic:cNvPicPr/></pic:nvPicPr>
 <pic:blipFill><a:blip r:embed="rId%[3]d"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>
 <pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="%[1]d" cy="%[2]d"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>
 </pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`, o.cx, o.cy, o.id)
		caption("center")
		return nil
	}
	if len(o.Cells) == 0 || len(o.Cells) > 100 || len(o.Cells[0]) == 0 || len(o.Cells[0]) > 20 {
		return errExportData
	}
	caption("left")
	buf.WriteString(`<w:tbl><w:tblPr><w:tblW w:type="pct" w:w="5000"/><w:tblBorders>`)
	for _, edge := range []string{"top", "left", "bottom", "right", "insideH", "insideV"} {
		fmt.Fprintf(buf, `<w:%s w:val="single" w:sz="4" w:color="BBCDC7"/>`, edge)
	}
	buf.WriteString("</w:tblBorders></w:tblPr><w:tblGrid>")
	for range o.Cells[0] {
		fmt.Fprintf(buf, `<w:gridCol w:w="%d"/>`, 8840/len(o.Cells[0]))
	}
	buf.WriteString("</w:tblGrid>")
	for i, row := range o.Cells {
		if len(row) != len(o.Cells[0]) {
			return errExportData
		}
		buf.WriteString("<w:tr>")
		if i == 0 {
			buf.WriteString("<w:trPr><w:tblHeader/></w:trPr>")
		}
		for _, cell := range row {
			buf.WriteString("<w:tc>")
			if i == 0 {
				buf.WriteString(`<w:tcPr><w:shd w:val="clear" w:fill="E7F1ED"/></w:tcPr>`)
			}
			buf.WriteString("<w:p><w:r>")
			if i == 0 {
				buf.WriteString("<w:rPr><w:b/></w:rPr>")
			}
			buf.WriteString(`<w:t xml:space="preserve">`)
			xml.EscapeText(buf, []byte(cell))
			buf.WriteString("</w:t></w:r></w:p></w:tc>")
		}
		buf.WriteString("</w:tr>")
	}
	buf.WriteString("</w:tbl>")
	return nil
}
