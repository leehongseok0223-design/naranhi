package library

import (
	"path/filepath"
	"strings"
	"testing"
)

func TestSmallReversibleStorage(t *testing.T) {
	s := openStore(t, filepath.Join(t.TempDir(), "library.db"))
	requireOK(t, s.Initialize())
	_, err := s.Register(one, "sample.pdf", "sample", 2)
	requireOK(t, err)
	long := strings.Repeat("연구 참여자는 논문을 읽고 메모했습니다. 의미와 교육 효과를 분석합니다.\n", 220)
	for _, v := range []string{"plain", long, zPrefix + "text", textPrefix + "text"} {
		b, err := unpack(pack(v))
		requireOK(t, err)
		if b != v {
			t.Fatal("round trip changed text")
		}
	}
	if _, err := unpack(zPrefix + "incomplete"); err == nil {
		t.Fatal("accepted corrupt record")
	}
	requireOK(t, s.SaveTranslation(one, 1, "a", "hash", long))
	_, err = s.db.Exec("INSERT INTO translations VALUES(?,2,'a','hash',?)", one, long)
	requireOK(t, err)
	before, err := s.Usage(one)
	requireOK(t, err)
	requireOK(t, s.Compact())
	requireOK(t, s.Compact())
	after, err := s.Usage(one)
	requireOK(t, err)
	if after >= before {
		t.Fatalf("before %d after %d", before, after)
	}
	all, err := s.SavedTranslations(one, "a")
	requireOK(t, err)
	if len(all) != 2 || all[1] != long || all[2] != long {
		t.Fatal("bulk")
	}
	x, err := s.RegionSources(one, 1, "a")
	requireOK(t, err)
	if len(x) != 1 || x[0] != long {
		t.Fatal("region")
	}
	got, err := s.Translation(one, 2, "a", "hash")
	requireOK(t, err)
	if got != long {
		t.Fatal("old rows")
	}
}
