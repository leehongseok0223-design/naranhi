package main

import (
	"bytes"
	"crypto/sha256"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"regexp"
	"strconv"
	"strings"

	"howett.net/plist"
	"naranhi/unified/internal/library"
	"naranhi/unified/internal/provider"
)

const maxMacRecord = 16 << 20

var winTranslations = regexp.MustCompile(`^([a-f0-9]{64})-(codex|claude)_([A-Za-z-]+)_pages\.dat$`)
var macTranslations = regexp.MustCompile(`^(page|area)-([0-9]+)\.plist$`)

// Decode only text and its provenance. In particular, archivedLayout can be
// an opaque object archive and must never be unarchived during migration.
type legacyPage struct {
	Compressed []byte      `plist:"lzfse,omitempty"`
	Checksum   []byte      `plist:"checksum,omitempty"`
	Index      *int        `plist:"page"`
	Model      string      `plist:"model"`
	Crop       [][]float64 `plist:"crop,omitempty"`
	Text       []string    `plist:"translated"`
	Labels     []string    `plist:"labels"`
	Values     []string    `plist:"values"`
	OCR        bool        `plist:"ocr"`
}

func decodeLegacyPage(data []byte) (record legacyPage, ok bool) {
	// Some malformed binary plists produce bounds errors in the parser.
	// A single bad page must not prevent recovery of the other papers.
	defer func() {
		if recover() != nil {
			record = legacyPage{}
			ok = false
		}
	}()
	if len(data) < 40 || len(data) > maxMacRecord || !bytes.HasPrefix(data, []byte("bplist00")) {
		return
	}
	trailer := data[len(data)-32:]
	if trailer[6] == 0 || trailer[6] > 8 || trailer[7] == 0 || trailer[7] > 8 || binary.BigEndian.Uint64(trailer[8:]) > 500000 {
		return
	}
	if _, err := plist.Unmarshal(data, &record); err != nil {
		return legacyPage{}, false
	}
	return record, true
}

var compressedPageError = errors.New("LZFSE 번역을 열 수 없습니다. Mac에서 이전 보관함을 가져와 주세요.")

func readLegacyPage(b []byte) (legacyPage, error) {
	bad := errors.New("이전 번역 파일의 형식이나 검증값이 올바르지 않습니다.")
	r, ok := decodeLegacyPage(b)
	if !ok {
		return legacyPage{}, bad
	}
	if len(r.Compressed) > 0 {
		sum := sha256.Sum256(r.Compressed)
		if !bytes.Equal(r.Checksum, sum[:]) {
			return legacyPage{}, bad
		}
		plain := expandLegacy(r.Compressed)
		if len(plain) == 0 {
			return legacyPage{}, compressedPageError
		}
		r, ok = decodeLegacyPage(plain)
	}
	if !ok || r.Index == nil || *r.Index < 0 || r.Model == "" || len(r.Model) > 256 || len(r.Compressed) > 0 {
		return legacyPage{}, bad
	}
	return r, nil
}

type translationImport struct {
	owner        *migration
	item         *library.ImportedPaper
	legacy       map[int]string
	hashes       map[int]string
	cached       map[string]bool
	count, bytes int
}

func (m *migration) translations(item *library.ImportedPaper) int {
	t := translationImport{owner: m, item: item, legacy: map[int]string{}, hashes: map[int]string{}, cached: map[string]bool{}}
	if m.win {
		t.windows()
	} else {
		t.mac()
	}
	if len(t.legacy) > 0 {
		item.Data["legacy"] = legacyJSON(t.legacy)
	}
	return t.count
}

func (t *translationImport) windows() {
	m := t.owner
	for _, file := range m.cacheFiles[t.item.Paper.ID] {
		match := winTranslations.FindStringSubmatch(file)
		data, err := readLegacy(m.root, file, legacyMaxData)
		var pages map[string]string
		if err != nil || json.Unmarshal(data, &pages) != nil {
			m.issue("번역 파일의 크기 또는 형식을 확인하세요.")
			continue
		}
		for key, text := range pages {
			page, err := strconv.Atoi(key)
			if err != nil || strconv.Itoa(page) != key || page < 1 || page > t.item.Paper.Pages {
				m.issue("쪽 번호가 유효하지 않은 번역을 제외했습니다.")
				continue
			}
			if text == "텍스트를 추출할 수 없는 이미지 페이지입니다." {
				continue
			}
			t.add(page, match[2], "auto", match[3], text, "", false, false)
		}
	}
}
func (t *translationImport) mac() {
	m := t.owner
	base := "Translations/v1/" + t.item.Paper.ID
	folders, err := legacyList(m.root, base)
	if errors.Is(err, fs.ErrNotExist) {
		return
	}
	if err != nil {
		m.issue("이전 번역 폴더를 열 수 없습니다.")
		return
	}
	for _, folder := range folders {
		if !paperKey.MatchString(folder) {
			continue
		}
		names, err := legacyList(m.root, base+"/"+folder)
		if err != nil {
			m.issue("이전 번역 폴더를 읽을 수 없습니다.")
			continue
		}
		for _, file := range names {
			if m.ctx.Err() != nil {
				return
			}
			match := macTranslations.FindStringSubmatch(file)
			if match == nil {
				continue
			}
			index, err := strconv.Atoi(match[2])
			if err != nil || index < 0 || index >= t.item.Paper.Pages || strconv.Itoa(index) != match[2] {
				m.issue("범위를 벗어난 번역을 제외했습니다.")
				continue
			}
			b, err := readLegacy(m.root, base+"/"+folder+"/"+file, maxMacRecord)
			if err != nil {
				m.issue("번역 파일의 크기 또는 권한을 확인하세요.")
				continue
			}
			r, err := readLegacyPage(b)
			if err != nil {
				m.issue(fmt.Sprintf("%d쪽 · %s", index+1, err))
				continue
			}
			area := match[1] == "area"
			if *r.Index != index || digest([]byte(r.Model)) != folder || area != (len(r.Crop) > 0) {
				m.issue("서비스 또는 쪽 정보와 일치하지 않는 번역을 제외했습니다.")
				continue
			}
			fields := strings.Split(r.Model, "/")
			engine, from, to := r.Model, "auto", "ko"
			if len(fields) == 3 {
				engine, from, to = fields[0], fields[1], fields[2]
			}
			if engine == "apple-local-en-ko" {
				from = "en"
			}
			var figures []string
			for i, value := range r.Values {
				if strings.TrimSpace(value) == "" {
					continue
				}
				if i < len(r.Labels) {
					value = r.Labels[i] + " → " + value
				}
				figures = append(figures, value)
			}
			t.add(index+1, engine, from, to, strings.Join(r.Text, "\n"), strings.Join(figures, "\n"), area, r.OCR)
		}
	}
}

func (t *translationImport) add(page int, engine, from, to, text, labels string, area, ocr bool) {
	m := t.owner
	name, service := engine, ""
	switch engine {
	case "apple-local-en-ko":
		name = "Apple 번역"
	case "codex", "chatgpt-codex":
		name, service = "ChatGPT", "chatgpt"
	case "claude", "claude-code":
		name, service = "Claude", "claude"
	}
	text = strings.TrimSpace(text)
	body := text
	if labels != "" {
		body = strings.TrimSpace(body + "\n\n도표\n" + labels)
	}
	if body == "" {
		return
	}
	if area {
		name += " · 영역"
	}
	if ocr {
		name += " · OCR"
	}
	// Keep a source-labelled copy for the earlier reader's text view. Never
	// attribute Apple, another engine, or a region to an active subscription.
	entry := "〔" + name + " · " + from + " → " + to + "〕\n" + body
	n := len(legacyJSON(entry)) + 32
	if t.bytes+n > legacyMaxData {
		m.issue("한 논문의 이전 번역이 8MB를 넘어 일부 쪽을 제외했습니다.")
		return
	}
	if t.legacy[page] != "" {
		t.legacy[page] += "\n\n"
	}
	t.legacy[page] += entry
	t.bytes += n
	t.count++
	if service == "" || area || ocr || text == "" {
		return
	}
	spec, err := newSpec(service, provider.Options{Source: from, Target: to})
	if err != nil {
		return
	}
	key := fmt.Sprintf("%s:%d", spec.scope, page)
	if t.cached[key] {
		return
	}
	if _, ok := t.hashes[page]; !ok {
		source, err := m.engine.Text(page)
		t.hashes[page] = ""
		if err == nil && strings.TrimSpace(source) != "" {
			t.hashes[page] = digest([]byte("en-ko/v1\n" + source))
		}
	}
	if t.hashes[page] == "" {
		return
	}
	t.item.Translations = append(t.item.Translations, library.ImportedTranslation{Page: page, Service: spec.scope, Hash: t.hashes[page], Text: text})
	t.cached[key] = true
}
