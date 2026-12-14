package main

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"image"
	"image/png"
	"math"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"howett.net/plist"
	"naranhi/unified/internal/library"
	"naranhi/unified/internal/provider"
)

func migrationFixture(t *testing.T) (*App, string, string, []byte) {
	t.Helper()
	sample, err := os.ReadFile("../Resources/Example.pdf")
	if err != nil {
		t.Fatal(err)
	}
	catalog, err := library.Open(filepath.Join(t.TempDir(), "new.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	if err = catalog.Initialize(); err != nil {
		t.Fatal(err)
	}
	a := &App{ctx: t.Context(), db: catalog}
	t.Cleanup(func() {
		if a.engine != nil {
			a.engine.Close()
		}
		catalog.Close()
	})
	return a, t.TempDir(), digest(sample), sample
}

func migrationFile(t *testing.T, root, name string, data any) {
	t.Helper()
	path := filepath.Join(root, filepath.FromSlash(name))
	if err := os.MkdirAll(filepath.Dir(path), 0700); err != nil {
		t.Fatal(err)
	}
	var b []byte
	switch v := data.(type) {
	case string:
		b = []byte(v)
	case []byte:
		b = v
	default:
		b = []byte(legacyJSON(v))
	}
	if err := os.WriteFile(path, b, 0600); err != nil {
		t.Fatal(err)
	}
}

func migrationAsset(t *testing.T) []byte {
	t.Helper()
	var b bytes.Buffer
	if err := png.Encode(&b, image.NewRGBA(image.Rect(0, 0, 5, 10))); err != nil {
		t.Fatal(err)
	}
	return b.Bytes()
}

func migrationData[T any](t *testing.T, a *App, scope, id string) T {
	t.Helper()
	raw, err := a.db.Data(scope, id)
	var result T
	if err != nil || json.Unmarshal([]byte(raw), &result) != nil {
		t.Fatalf("scope %s: %q, %v", scope, raw, err)
	}
	return result
}

func testMacRecord(t *testing.T, root, id, model, file, text string, idx int, area bool) {
	t.Helper()
	r := map[string]any{"model": model, "page": idx, "translated": []string{text}, "ocr": false}
	if area {
		r["crop"] = [][]float64{{2, 35}, {40, 50}}
	}
	b, err := plist.Marshal(r, plist.BinaryFormat)
	if err != nil {
		t.Fatal(err)
	}
	migrationFile(t, root, "Translations/v1/"+id+"/"+digest([]byte(model))+"/"+file, b)
}

func TestLegacyMac(t *testing.T) {
	a, root, id, pdf := migrationFixture(t)
	original := "논문 1.pdf"
	migrationFile(t, root, original, pdf)
	p2 := append(bytes.Clone(pdf), []byte("\n% next paper\n")...)
	id2 := digest(p2)
	migrationFile(t, root, "Downloads/2.pdf", p2)
	index := map[string]any{
		"folders": []legacyFolder{{ID: "A", Name: "상위"}, {ID: "B", Name: "하위", ParentID: "A"}},
		"papers": []any{
			map[string]any{"id": id, "url": "file:///moved-away/논문%201.pdf", "page": 1, "count": 3,
				"folderID": "B", "additionalFolderIDs": []string{"A"}, "tags": []string{"연구", "보류"}, "readPages": []int{0, 2},
				"citationGroup": id, "entry": map[string]any{"title": "연구 제목", "authors": "Lee, S.;Park, A.", "titleExtra": 1,
					"year": "2026", "journal": "A & B", "volume": "12", "pages": "17-19", "doi": "10.1010/example", "checked": true},
				"studyNote": "검토 의견", "studyCategory": "질적 연구"},
			map[string]any{"id": id2, "url": "file:///moved-away/2.pdf", "title": "다른 문헌", "page": 2, "count": 3, "citationGroup": id},
		},
	}
	migrationFile(t, root, "Library-v1.json", index)
	migrationFile(t, root, "Memos/"+id+".txt", "예전 글")
	migrationFile(t, root, "MemoDrafts/"+id+".txt", "수정 중인 메모")
	migrationFile(t, root, "UserGlossary.json", `[{"english":"Data","korean":"데이터"}]`)
	marker := "⟦Lee, 2026 · " + digest([]byte(id))[:8] + "⟧"
	migrationFile(t, root, "WritingDrafts/x.json", map[string]any{
		"id": "x", "title": "원고",
		"sections": []any{map[string]string{"title": "서론", "body": "참고 " + marker}},
		"sources":  []any{map[string]string{"id": id, "citation": "(Lee, 2026)", "reference": "Lee, S. (2026)."}},
	})
	const areaID = "A7F54B32-9526-41E7-B769-CC266840F06F"
	migrationFile(t, root, "Marks/"+id+".json", `[
    {"id":"01754B32-9526-41E7-B769-CC266840F06F","index":1,"style":"underline","color":"blue","lines":[[[51,322],[102,64.4]]],"text":"가설"},
    {"id":"`+areaID+`","index":0,"model":"chatgpt-codex","isArea":true,"style":"highlight","color":"red","lines":[[[10,10],[50,20]]]}]`)
	migrationFile(t, root, "Marks/"+id+"/"+areaID+".png", migrationAsset(t))
	migrationFile(t, root, "ParagraphMarks/"+id+".paragraphs.json", `[{"id":{"page":2},"text":"세 번째","style":"strikeOut","color":"green"}]`)
	testMacRecord(t, root, id, "apple-local-en-ko", "page-1.plist", "애플 번역", 1, false)
	testMacRecord(t, root, id, "chatgpt-codex", "page-1.plist", "이전 번역", 1, false)
	testMacRecord(t, root, id, "chatgpt-codex", "area-1.plist", "영역 번역", 1, true)
	testMacRecord(t, root, id, "claude-code/en/ja", "page-1.plist", "별도 언어", 1, false)
	testMacRecord(t, root, id, "claude-code", "page-1.plist", "다른 쪽", 2, false)
	if err := a.db.SetData("folders", "", `[{"id":"A","name":"내 폴더"}]`); err != nil {
		t.Fatal(err)
	}
	result, err := a.importLegacy(t.Context(), root)
	if err != nil || result.Added != 2 || result.Skipped != 0 || result.Memos != 1 || result.Marks != 3 || result.Translations != 4 || result.Glossary != "Data = 데이터" || len(result.Issues) != 2 {
		t.Fatalf("%+v %v", result, err)
	}
	list, err := a.db.List()
	if err != nil || len(list) != 3 || list[0].ID != id || list[0].Page != 2 || list[0].Memo != "수정 중인 메모" || list[0].Title != "연구 제목" || list[1].Page != 3 {
		t.Fatalf("list %+v %v", list, err)
	}
	meta, err := a.db.Metadata(id)
	if err != nil || meta.Authors != "Lee, S.;Park, A." || meta.DOI != "10.1010/example" {
		t.Fatalf("%+v %v", meta, err)
	}
	if folders := migrationData[[]legacyFolder](t, a, "folders", ""); len(folders) != 2 || folders[0].Name != "내 폴더" || folders[1].ParentID != "A" {
		t.Errorf("folders %+v", folders)
	}
	if org := migrationData[map[string][]string](t, a, "organization", id); strings.Join(org["folderIDs"], ",") != "B,A" || len(org["tags"]) != 2 {
		t.Errorf("org %+v", org)
	}
	if reading := migrationData[map[string][]int](t, a, "reading", id); legacyJSON(reading["readPages"]) != "[1,3]" {
		t.Errorf("reading %+v", reading)
	}
	if evidence := migrationData[map[string]string](t, a, "evidence", id); evidence["note"] != "검토 의견" || evidence["verified"] != `["연구 제목","Lee, S.; Park, A.","2026","A & B","12","","17–19","10.1010/example"]` {
		t.Errorf("evidence %+v", evidence)
	}
	if groups := migrationData[[]struct {
		Primary string
		IDs     []string
	}](t, a, "duplicates", ""); len(groups) != 1 || groups[0].Primary != id || len(groups[0].IDs) != 2 {
		t.Errorf("groups %+v", groups)
	}
	if d := migrationData[[]legacyDraft](t, a, "writing", ""); len(d) != 1 || d[0].Sources[0].Marker != marker || d[0].Sections[0].Body != "참고 "+marker {
		t.Errorf("draft %+v", d)
	}
	marks, err := a.Marks(id)
	if err != nil || len(marks) != 3 || marks[0].Color != "#3794ff" || marks[0].Page != 2 || marks[1].Side != "translated" || marks[1].Image != legacyPNG(migrationAsset(t)) || marks[2].Kind != "strike" || len(marks[2].Rects) != 0 {
		t.Fatalf("marks %+v %v", marks, err)
	}
	for i, v := range []float64{.1, .4, .2, .1} {
		if math.Abs(marks[0].Rects[0][i]-v) > .00001 {
			t.Errorf("converted rect %+v", marks[0].Rects)
		}
	}
	saved := migrationData[map[int]string](t, a, "legacy", id)
	for _, term := range []string{"Apple 번역 · en → ko", "ChatGPT · auto → ko", "영역 번역", "별도 언어"} {
		if !strings.Contains(saved[2], term) {
			t.Errorf("legacy %q missing %q", saved[2], term)
		}
	}
	v, err := a.Resume(id)
	if err != nil {
		t.Fatal(err)
	}
	checkCache(t, a, v, "chatgpt", "이전 번역")
	checkCache(t, a, v, "claude", "")
	if val, err := a.CachedWith(id, 2, "claude", provider.Options{Source: "en", Target: "ja"}); err != nil || val != "별도 언어" {
		t.Fatalf("language cache %q %v", val, err)
	}
	if err := a.SaveMemo(id, "통합판에서 수정"); err != nil {
		t.Fatal(err)
	}
	if err := a.SaveMarks(id, []Mark{}); err != nil {
		t.Fatal(err)
	}
	if again, err := a.importLegacy(t.Context(), root); err != nil || again.Added != 0 || again.Skipped != 2 || again.Marks != 0 {
		t.Fatalf("repeat %+v %v", again, err)
	}
	if p, err := a.db.Get(id); err != nil || p.Memo != "통합판에서 수정" {
		t.Errorf("existing edits lost: %+v %v", p, err)
	}
	if rows, _ := a.Marks(id); len(rows) != 0 {
		t.Error("deleted mark restored")
	}
	if len(migrationData[[]legacyDraft](t, a, "writing", "")) != 1 {
		t.Error("duplicate draft")
	}
	if b, _ := os.ReadFile(filepath.Join(root, original)); !bytes.Equal(b, pdf) {
		t.Error("source PDF changed")
	}
	if b, _ := os.ReadFile(filepath.Join(root, "MemoDrafts", id+".txt")); string(b) != "수정 중인 메모" {
		t.Error("source memo changed")
	}
}

func TestLegacyWindows(t *testing.T) {
	a, root, id, pdf := migrationFixture(t)
	migrationFile(t, root, id+".dat", pdf)
	migrationFile(t, root, "library.dat", `{"papers":[{"id":"`+id+`","title":"abc.pdf","count":3,"page":2,"folder":"초록","info":{"title":"연구","author":"김","year":"2023"}}],"folders":["초록","다른 폴더"]}`)
	pngURL := legacyPNG(migrationAsset(t))
	migrationFile(t, root, id+"-notes.dat", `{"memo":"기존 메모","clips":[{"page":1,"text":"번역 표시"},{"page":3,"image":"`+pngURL+`","box":{"left":"10%","top":"20%","width":"30%","height":"40%"}}]}`)
	migrationFile(t, root, id+"-codex_ko_pages.dat", `{"1":"첫 번째","2":"둘째","3":"텍스트를 추출할 수 없는 이미지 페이지입니다."}`)
	migrationFile(t, root, id+"-claude_en_pages.dat", `{"2":"Second"}`)
	r, err := a.importLegacy(t.Context(), root)
	if err != nil || r.Added != 1 || r.Memos != 1 || r.Marks != 2 || r.Translations != 3 || len(r.Issues) != 1 {
		t.Fatalf("windows %+v %v", r, err)
	}
	if f := migrationData[[]legacyFolder](t, a, "folders", ""); len(f) != 2 || f[0].Name != "초록" {
		t.Fatalf("folders %+v", f)
	}
	meta, err := a.db.Metadata(id)
	if err != nil || meta.Title != "연구" || meta.Authors != "김" {
		t.Fatalf("metadata %+v %v", meta, err)
	}
	marks, err := a.Marks(id)
	if err != nil || len(marks) != 2 || marks[0].Text != "번역 표시" || marks[0].Side != "translated" || marks[1].Image != pngURL || marks[1].Page != 3 || legacyJSON(marks[1].Rects) != "[[0.1,0.2,0.3,0.4]]" {
		t.Fatalf("marks %+v %v", marks, err)
	}
	v, err := a.Resume(id)
	if err != nil || v.Page.Number != 2 || v.Paper.Memo != "기존 메모" {
		t.Fatalf("resume failed %v", err)
	}
	checkCache(t, a, v, "chatgpt", "둘째")
	checkCache(t, a, v, "claude", "")
}

func TestLegacyPathsAndTampering(t *testing.T) {
	a, root, id, pdf := migrationFixture(t)
	for _, raw := range []string{"https://example.org/a.pdf", "file://remote/a.pdf", "file:////network/a.pdf", "file:///tmp/%2E%2E/test.pdf", "file:///tmp/file.PDF#x", "file:///tmp/other.txt", "file:///tmp/a%5Cb.pdf"} {
		if _, err := originalPath(raw); err == nil {
			t.Errorf("accepted URL %q", raw)
		}
	}
	migrationFile(t, root, "a.pdf", append(pdf, ' '))
	migrationFile(t, root, "Library-v1.json", `{"papers":[{"id":"`+id+`","url":"file:///moved-away/a.pdf","count":3},{"id":"../","url":"file:///moved-away/b.pdf","count":3}]}`)
	report, err := a.importLegacy(t.Context(), root)
	if err != nil || report.Added != 0 || report.Skipped != 2 || len(report.Issues) != 2 {
		t.Fatalf("%+v %v", report, err)
	}
	if err := os.Symlink("a.pdf", filepath.Join(root, "link.pdf")); err != nil {
		t.Skip("symlink privileges unavailable")
	}
	dir, err := os.OpenRoot(root)
	if err != nil {
		t.Fatal(err)
	}
	defer dir.Close()
	for _, file := range []string{"../a.pdf", "link.pdf", "a.pdf"} {
		limit := int64(maxPDF)
		if file == "a.pdf" {
			limit = 10
		}
		if _, err := readLegacy(dir, file, limit); err == nil {
			t.Errorf("read %s", file)
		}
	}
}

// Generated solely from synthetic text using Swift PropertyListEncoder and
// NSData.compressed(using: .lzfse), the formats written by the macOS reader.
func TestLegacySwiftBinaryPlist(t *testing.T) {
	const plain = "YnBsaXN0MDDWAQIDBAUGBwgJDA4QVHBhZ2VVbW9kZWxadHJhbnNsYXRlZFZsYWJlbHNWdmFsdWVzU29jchABXxARY2xhdWRlLWNvZGUvZW4vamGiCgtlxgjIHAAgvIjF7We0UAAgvIjJ+AAgsui3faENVUNoYXJ0oQ9is8TUXAgIFRogKzI5PT9TVmFwcnh6fwAAAAAAAAEBAAAAAAAAABEAAAAAAAAAAAAAAAAAAACA"
	const packed = "YnBsaXN0MDDSAQIDBFVsemZzZVhjaGVja3N1bU8QvGJ2eG6xAAAArAAAAOA6YnBsaXN0MDDWAQIDBAUGBwgJDA4QVHBhZ2VVbW9kZWxadHJhbnNsYXRlZFZsYWJlbHNWdmFsdWVzU29jchABXxARY2xhdWRlLWMALuAHL2VuL2phogoLZcYIyBwAILyIxe1ntFAICeAayfgAILLot32hDVVDaGFydKEPYrPE1FwICBUaICsyOT0/U1ZhcHJ4en8AEAHOAQEA8p4RAPbjAACABgAAAAAAAABidngkTxAgE0QNDPpmHi0if+j4HduiXDqe0wppmTXNAsATtm/dXQIIDRMc2wAAAAAAAAEBAAAAAAAAAAUAAAAAAAAAAAAAAAAAAAD+"
	for _, s := range []string{plain, packed} {
		b, err := base64.StdEncoding.DecodeString(s)
		if err != nil {
			t.Fatal(err)
		}
		r, err := readLegacyPage(b)
		if s == packed && errors.Is(err, compressedPageError) && !nativeLegacyCompression {
			continue
		}
		if err != nil || *r.Index != 1 || r.Model != "claude-code/en/ja" || strings.Join(r.Text, ",") != "예제 번역,두 번째 단락" || r.Values[0] != "도표" {
			t.Fatalf("record %+v, %v", r, err)
		}
		if s == packed {
			b[70] ^= 0xff
			if _, err := readLegacyPage(b); err == nil || errors.Is(err, compressedPageError) {
				t.Error("damaged checksum accepted")
			}
		}
	}
}

func TestImportAppleIntoOpenPaper(t *testing.T) {
	a, root, id, pdf := migrationFixture(t)
	const file = "existing.pdf"
	migrationFile(t, root, file, pdf)
	migrationFile(t, root, "Library-v1.json", map[string]any{"papers": []any{
		map[string]any{"id": id, "url": "file:///moved-away/existing.pdf", "count": 3, "page": 2},
	}})
	testMacRecord(t, root, id, "apple-local-en-ko", "page-0.plist", "저장한 첫 쪽", 0, false)
	testMacRecord(t, root, id, "apple-local-en-ko", "area-1.plist", "영역만 번역함", 1, true)
	testMacRecord(t, root, id, "chatgpt-codex", "page-2.plist", "구독 번역", 2, false)
	if _, err := a.openFile(filepath.Join(root, file), ""); err != nil {
		t.Fatal(err)
	}
	if err := a.SaveMemo(id, "새 메모"); err != nil {
		t.Fatal(err)
	}
	r, err := a.importLegacy(t.Context(), root)
	if err != nil || r.Added != 0 || r.Translations != 3 || r.Skipped != 0 {
		t.Fatalf("append %+v %v", r, err)
	}
	o := provider.Options{}
	for _, opts := range []provider.Options{o, {Source: "en"}} {
		result, err := a.ReadingTranslation(id, 1, "chatgpt", opts)
		if err != nil || result.Service != "apple" || result.Body != "저장한 첫 쪽" {
			t.Fatal(result, err)
		}
	}
	for _, opts := range []provider.Options{{Target: "ja"}, {Source: "ja"}, {Glossary: "AI=인공지능"}} {
		result, err := a.ReadingTranslation(id, 1, "chatgpt", opts)
		if err != nil || result.Body != "" {
			t.Fatal("wrong direction or glossary", result, err)
		}
	}
	if paper, err := a.db.Get(id); err != nil || paper.Memo != "새 메모" || paper.Page != 1 {
		t.Fatal("overwrote newer paper edits")
	}
	again, err := a.importLegacy(t.Context(), root)
	if err != nil || again.Translations != 0 || again.Skipped != 1 {
		t.Fatal("duplicate import", again, err)
	}
	if _, err := a.Resume(id); err != nil {
		t.Fatal(err)
	}
	export, err := a.ReadingPages(id, "claude", o)
	if err != nil || len(export) != 2 || export[1] != "저장한 첫 쪽" || export[3] != "구독 번역" {
		t.Fatal("wrong page detected", export, err)
	}
	var sent []int
	a.translate = func(_ context.Context, _, _ string) (string, error) {
		sent = append(sent, a.TranslationProgress().Page)
		return "새 번역", nil
	}
	if err := a.StartAuto(id, "chatgpt", o); err != nil {
		t.Fatal(err)
	}
	if p := batchResult(t, a); p.Error != "" || len(sent) != 1 || sent[0] != 2 {
		t.Fatal("retranslated legacy pages", p, sent)
	}
	if err := a.RetryPage(id, 1, "chatgpt", o); err != nil {
		t.Fatal(err)
	}
	if p := batchResult(t, a); p.Error != "" {
		t.Fatal(p)
	}
	if result, err := a.ReadingTranslation(id, 1, "chatgpt", o); err != nil || result.Service != "chatgpt" || result.Body != "새 번역" {
		t.Fatal("legacy translation overrode retry", result, err)
	}
}
