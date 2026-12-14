package main

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"image/png"
	"io/fs"
	"math"
	"regexp"
	"strconv"
	"strings"
)

const legacyImagePrefix = "data:image/png;base64,"

var legacyColors = map[string]string{"yellow": "#ffcc08", "green": "#60c567", "blue": "#3794ff", "red": "#ee503e", "pink": "#ef6bb0", "purple": "#a275f9"}
var legacyKinds = map[string]string{"highlight": "highlight", "underline": "underline", "strikeOut": "strike", "excerpt": "highlight"}
var legacyUUID = regexp.MustCompile(`(?i)^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$`)

func legacyPNG(b []byte) string {
	if len(b) == 0 || len(b) > 16<<20 {
		return ""
	}
	size, err := png.DecodeConfig(bytes.NewReader(b))
	if err != nil || size.Width > 8192 || size.Height > 8192 || size.Width*size.Height > 8<<20 {
		return ""
	}
	if _, err := png.Decode(bytes.NewReader(b)); err != nil {
		return ""
	}
	return legacyImagePrefix + base64.StdEncoding.EncodeToString(b)
}

type markImport struct {
	list     []Mark
	ids      map[string]bool
	bytes    int
	unplaced int
	count    int
	owner    *migration
}

func (m *migration) newMarks(p legacyPaper) *markImport {
	return &markImport{ids: map[string]bool{}, count: p.Count, owner: m}
}
func (w *markImport) add(mark Mark, style, color string) {
	if mark.Page < 1 || mark.Page > w.count || w.ids[mark.ID] {
		w.owner.issue("중복되거나 쪽이 잘못된 표시를 제외했습니다.")
		return
	}
	if mark.Kind != "area" {
		mark.Kind = legacyKinds[style]
	}
	if mark.Kind == "" {
		w.owner.issue("지원하지 않는 표시를 제외했습니다.")
		return
	}
	if style == "excerpt" && mark.Kind != "area" {
		mark.Rects = nil
	}
	mark.Color = legacyColors[color]
	if mark.Color == "" {
		mark.Color = legacyColors["yellow"]
	}
	if mark.Kind == "area" && mark.Image == "" {
		w.owner.issue("영역 이미지 파일이 없거나 손상되었습니다.")
	}
	if mark.Text == "" {
		if mark.Kind == "area" {
			mark.Text = "선택 영역"
		} else {
			mark.Text = "저장한 표시"
		}
	}
	if len(mark.Rects) == 0 {
		w.unplaced++
		mark.Rects = [][]float64{}
	}
	n := len(legacyJSON(mark)) + 1
	if w.bytes+n+2 > 64<<20 {
		w.owner.issue("64MB 한도를 넘어 일부 표시를 제외했습니다.")
		return
	}
	w.bytes += n
	w.ids[mark.ID] = true
	w.list = append(w.list, mark)
}
func (w *markImport) finish() []Mark {
	if w.unplaced > 0 {
		w.owner.issue(fmt.Sprintf("위치 정보가 없는 발췌·표시 %d건은 목록에만 저장했습니다.", w.unplaced))
	}
	return w.list
}
func (m *migration) markRows(path string) []json.RawMessage {
	b, err := readLegacy(m.root, path, legacyMaxData)
	if errors.Is(err, fs.ErrNotExist) {
		return nil
	}
	var rows []json.RawMessage
	if err != nil || json.Unmarshal(b, &rows) != nil {
		m.issue("표시 파일의 크기 또는 형식을 확인하세요.")
		return nil
	}
	return rows
}
func (m *migration) macMarks(p legacyPaper) []Mark {
	w := m.newMarks(p)
	keys := []string{p.ID}
	alias := strings.ToLower(p.MarkKey)
	if alias != "" && alias != p.ID {
		if paperKey.MatchString(alias) && m.aliases[alias] == 1 {
			keys = append(keys, alias)
		} else {
			m.issue("이전 표시 파일 식별자를 확인할 수 없습니다.")
		}
	}
	for _, key := range keys {
		for _, row := range m.markRows("Marks/" + key + ".json") {
			var src struct {
				ID, Text, Model, Style, Color string
				Index                         *int
				IsArea                        bool
				Lines                         [][2][2]float64
			}
			if json.Unmarshal(row, &src) != nil || src.Index == nil || !legacyUUID.MatchString(src.ID) {
				m.issue("잘못된 표시 한 건을 제외했습니다.")
				continue
			}
			mark := Mark{ID: src.ID, Page: *src.Index + 1, Side: "original", Format: "layout", Text: src.Text}
			if src.Model != "" {
				mark.Side = "translated"
			}
			if src.Style != "excerpt" {
				mark.Rects, _ = m.engine.LegacyRectangles(mark.Page, src.Lines)
			}
			if src.IsArea {
				mark.Kind = "area"
				pngData, _ := readLegacy(m.root, "Marks/"+key+"/"+src.ID+".png", 16<<20)
				mark.Image = legacyPNG(pngData)
			}
			w.add(mark, src.Style, src.Color)
		}
		for _, row := range m.markRows("ParagraphMarks/" + key + ".paragraphs.json") {
			var src struct {
				ID                       struct{ Page *int }
				Text, Style, Color, UUID string
			}
			if json.Unmarshal(row, &src) != nil || src.ID.Page == nil {
				m.issue("잘못된 문단 표시 한 건을 제외했습니다.")
				continue
			}
			if !legacyUUID.MatchString(src.UUID) {
				src.UUID = digest(row)
			}
			w.add(Mark{ID: src.UUID, Page: *src.ID.Page + 1, Side: "translated", Format: "text", Text: src.Text}, src.Style, src.Color)
		}
	}
	return w.finish()
}

func percentBox(box map[string]string) [][]float64 {
	rect := []float64{}
	for _, key := range []string{"left", "top", "width", "height"} {
		s, ok := strings.CutSuffix(box[key], "%")
		n, err := strconv.ParseFloat(s, 64)
		if !ok || err != nil || math.IsNaN(n) || n < 0 || n > 100 {
			return nil
		}
		rect = append(rect, n/100)
	}
	if rect[2] <= 0 || rect[3] <= 0 || rect[0]+rect[2] > 1.00001 || rect[1]+rect[3] > 1.00001 {
		return nil
	}
	return [][]float64{rect}
}

func (m *migration) windowsNotes(p legacyPaper) (string, []Mark) {
	b, err := readLegacy(m.root, p.ID+"-notes.dat", 64<<20)
	if errors.Is(err, fs.ErrNotExist) {
		return "", nil
	}
	var notes struct {
		Memo  string
		Clips []json.RawMessage
	}
	if err != nil || json.Unmarshal(b, &notes) != nil {
		m.issue("메모와 표시 파일을 읽을 수 없습니다.")
		return "", nil
	}
	w := m.newMarks(p)
	for i, row := range notes.Clips {
		var clip struct {
			Page        int
			Image, Text string
			Box         map[string]string
		}
		if json.Unmarshal(row, &clip) != nil {
			m.issue("이전 표시 한 건을 읽을 수 없습니다.")
			continue
		}
		mark := Mark{ID: fmt.Sprintf("%s-%d", p.ID, i), Page: clip.Page, Side: "translated", Format: "text", Text: clip.Text}
		if clip.Image != "" || clip.Box != nil {
			mark.Side = "original"
			mark.Format = "layout"
			mark.Kind = "area"
			mark.Rects = percentBox(clip.Box)
			if b64, ok := strings.CutPrefix(clip.Image, legacyImagePrefix); ok && len(b64) < 24<<20 {
				if data, err := base64.StdEncoding.DecodeString(b64); err == nil {
					mark.Image = legacyPNG(data)
				}
			}
		}
		w.add(mark, "excerpt", "yellow")
	}
	return notes.Memo, w.finish()
}
