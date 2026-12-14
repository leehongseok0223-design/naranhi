package main

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"naranhi/unified/internal/library"
	"naranhi/unified/internal/pdf"
)

func TestJournalImprints(t *testing.T) {
	for _, tt := range []struct{ raw, journal, year, volume, issue, pages string }{
		{"Education Tech Research Dev (2025) 73:415–441\nPublished online: 6 August 2024", "Education Tech Research Dev", "2025", "73", "", "415–441"},
		{"Research Article\nJournal of Education\n(2021) 19(4): 77 - 89", "Journal of Education", "2021", "19", "4", "77–89"},
		{"Computers & Education 195 (2023) 104706", "Computers & Education", "2023", "195", "", "Article 104706"},
		{"Journal of Learning Analytics, 2022, 9(3), 20–32", "Journal of Learning Analytics", "2022", "9", "3", "20–32"},
		{"J Educ Res 2020; 12(1): S1–S10.", "J Educ Res", "2020", "12", "1", "S1–S10"},
		{"교육학회 논문집\n2023. 12.\n제9권 제4호\npp. 51 ～ 68.", "교육학회 논문집", "2023", "9", "4", "51–68"},
		{"『가상학회지』 제 12 권 제 2 호 (통권 제 39 호), 2021년 6월, 21∼44쪽", "가상학회지", "2021", "12", "2", "21–44"},
		{"가상학회보제14권제3호(통권 51호)(2023. 9.), pp. 33~52", "가상학회보", "2023", "14", "3", "33–52"},
		{"가상저널 2020년 제8권(통권 17호) 7-23", "가상저널", "2020", "8", "", "7–23"},
		{"가상교육연구, 2019, 15(2), 27~52", "가상교육연구", "2019", "15", "2", "27–52"},
		{"Journal of Tests\nVol 42 No 5 2019 201–219", "Journal of Tests", "2019", "42", "5", "201–219"},
		{"Educational Studies\n2023, VOL. 12, NO. 2, pp. 151—163 https://doi.org/10.1234/example", "Educational Studies", "2023", "12", "2", "151–163"},
		{"가상연구\n2021, Vol. 3,\nNo. 2, pp. 12~18.", "가상연구", "2021", "3", "2", "12–18"},
	} {
		got := journalHeader(frontLines(tt.raw))
		if got.Journal != tt.journal || got.Year != tt.year || got.Volume != tt.volume || got.Issue != tt.issue || got.Pages != tt.pages {
			t.Errorf("%s: %+v", tt.raw, got)
		}
	}
	for _, prefix := range []string{"A B S T R A C T", "Introduction", "4. References", "Bibliography", "국문초록", "Ⅰ. 서 론", "참 고 문 헌", "키워드: 교육"} {
		got := importedMetadata(pdf.DocumentInfo{}, pdf.Page{Text: prefix + "\nJournal of Tests (2024) 10:114–125\ndoi:10.9999/not-this-paper"}, "")
		if got != (library.Metadata{}) {
			t.Errorf("imported citation from %q: %+v", prefix, got)
		}
	}
	for _, line := range []string{"Received (2018) 7:14–20", "Originally published 2023", "Journal of Tests (2024) 3:55–33", "Smith et al. (2019) 13:33–51", "Smith, J. (2021) 10:2–4", "선행 연구 2024, 3(1), 43-65", "가상연구 제8권 제2호 2024. 3.", "가상연구 2022년 제12권 제1호 통권 38호", "가상연구 2024, Vol. 7, No. 3, 42"} {
		if got := journalHeader(frontLines(line)); got != (library.Metadata{}) {
			t.Errorf("false imprint for %s: %+v", line, got)
		}
	}
}

func TestPrintedBylineAndFooter(t *testing.T) {
	info := pdf.DocumentInfo{Title: "Learning in digital classrooms", Author: "Ava Kim"}
	first := pdf.Page{Height: 720, Text: "doi: 10.1234/example.20\nAbstract\n10.1234/cited"}
	for _, r := range []struct {
		size, y float64
		text    string
	}{
		{7, 699, "Journal of Learning | www.example.org"},
		{7, 699, "November 2025 | Volume 22 | Article 501"},
		{22, 110, "Learning in digital"},
		{22, 137, "classrooms"},
		{10, 182, "Ava Kim"},
		{6, 181, "1"},
		{10, 182, "*, Liam M. Hill"},
		{6, 181, "2"},
		{10, 182, "and Sara de Vries"},
		{9, 201, "University of Learning"},
	} {
		first.Lines = append(first.Lines, pdf.Line{Y: r.y, Text: r.text, Size: r.size})
	}
	got := importedMetadata(info, first, "")
	want := library.Metadata{Title: info.Title, Authors: "Kim, Ava; Hill, Liam M.; de Vries, Sara", Year: "2025", Journal: "Journal of Learning", Volume: "22", Pages: "Article 501", DOI: "10.1234/example.20"}
	if got != want {
		t.Fatalf("printed metadata: %+v", got)
	}
	info.Title = "Microsoft Word - temporary"
	if got := importedMetadata(info, first, ""); got.Title != want.Title {
		t.Fatalf("title fallback: %+v", got)
	}
}

func TestBilingualKoreanArticle(t *testing.T) {
	info := pdf.DocumentInfo{Title: "001-가상 표제 최종본_홍누리.hwp", Author: "COM"}
	first := pdf.Page{Text: "Journal of Sample Education\n가상교육연구\n2024, Vol. 7, No. 2, pp. 31~54.\nhttp://dx.doi.org/10.1234/test,2024.7.2.003\nClassroom learning\nAbstract\nAn example."}
	second := "가상교육연구 제7권 2호\n교실 활동에 참여한\n학습자의 경험*\n홍 누 리(가상초등학교 교사)**\n요 약\n본 연구는 가상의 예시이다."
	want := library.Metadata{Title: "교실 활동에 참여한 학습자의 경험", Authors: "홍누리", Year: "2024", Journal: "가상교육연구", Volume: "7", Issue: "2", Pages: "31–54", DOI: "10.1234/test.2024.7.2.003"}
	if got := importedMetadata(info, first, second); got != want {
		t.Fatalf("bilingual: %+v", got)
	}
	if got := importedMetadata(info, pdf.Page{}, ""); got.Title != "가상 표제" || got.Authors != "" {
		t.Fatalf("legacy print title: %+v", got)
	}
}

func TestImportNeverOverwritesManualMetadata(t *testing.T) {
	path := testLibrary(t)
	a := startReader(t)
	first := openPaper(t, a, path)
	if !strings.HasPrefix(first.Paper.Title, "Reading Time and Recall") {
		t.Fatalf("PDF title missing: %q", first.Paper.Title)
	}
	id := first.Paper.ID
	manual := library.Metadata{Title: "수정한 제목", Authors: "사용자", Journal: "편집한 저널", Year: "2009"}
	if err := a.SaveMetadata(id, manual); err != nil {
		t.Fatal(err)
	}
	renamed := filepath.Join(filepath.Dir(path), "새 파일.pdf")
	if err := os.Rename(path, renamed); err != nil {
		t.Fatal(err)
	}
	if v := openPaper(t, a, renamed); v.Paper.Title != manual.Title {
		t.Fatal("relink discarded title")
	}
	data, err := os.ReadFile(renamed)
	if err != nil {
		t.Fatal(err)
	}
	other := library.Metadata{Title: "다른 제목", Authors: "타인"}
	if _, err := a.openWithMetadata(data, id, "copy.pdf", other.Title, false, &other); !errors.Is(err, errDuplicateDownload) {
		t.Fatal("duplicate download replaced original")
	}
	if m, err := a.Metadata(id); err != nil || m != manual {
		t.Fatalf("manual metadata changed: %+v %v", m, err)
	}
	if all, err := a.List(); err != nil || len(all) != 1 || all[0].Path != renamed {
		t.Fatal("duplicate record")
	}
}

func TestRefreshMetadataScansExistingOnlyOnce(t *testing.T) {
	path := testLibrary(t)
	a := startReader(t)
	if err := a.InitializeLibrary(); err != nil {
		t.Fatal(err)
	}
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	id := digest(data)
	if _, err := a.db.Register(id, path, "읽기 연구", 3); err != nil {
		t.Fatal(err)
	}
	if _, err := a.db.Register(digest([]byte("different")), path, "파일 변경", 3); err != nil {
		t.Fatal(err)
	}
	if err := a.db.SetPage(id, 2); err != nil {
		t.Fatal(err)
	}
	for _, want := range []int{1, 0} {
		if changed, err := a.RefreshMetadata(); err != nil || changed != want {
			t.Fatalf("changed %d, want %d (%v)", changed, want, err)
		}
	}
	record, err := a.db.Get(id)
	if err != nil || !strings.Contains(record.Title, "Reading Time and Recall") || record.Page != 2 || a.current != "" {
		t.Fatalf("refresh disturbed reading: %+v, %v", record, err)
	}
	if pending, err := a.db.PendingMetadata(); err != nil || len(pending) != 1 || pending[0].ID == id {
		t.Fatalf("stale & fresh: %+v, %v", pending, err)
	}
}
