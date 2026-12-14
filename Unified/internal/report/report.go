package report

import (
	"bytes"
	"image/png"
	"net/mail"
	"regexp"
	"strings"
	"unicode/utf8"
)

type Report struct {
	ID, Symptom                           string
	Consent, StoreConsent                 bool
	Kind, Description, Reply, Version, OS string
	Screenshot                            []byte
}

var idPattern = regexp.MustCompile(`^[a-f0-9]{32}$`)
var version = regexp.MustCompile(`^[0-9]{1,4}(\.[0-9]{1,4}){2}$`)

func Address(s string) bool {
	if len(s) > 254 || strings.ContainsAny(s, "\r\n") {
		return false
	}
	a, err := mail.ParseAddress(s)
	return err == nil && a.Address == s
}

func (r Report) Valid() bool {
	if !r.Consent || !r.StoreConsent || !idPattern.MatchString(r.ID) {
		return false
	}
	switch r.Symptom {
	case "응답 없음", "예기치 않은 종료", "잘못된 결과", "기능이 실행되지 않음", "표시 오류":
	default:
		return false
	}
	switch r.Kind {
	case "번역", "문서 열기", "화면", "설치 및 업데이트", "기타":
	default:
		return false
	}
	if !version.MatchString(r.Version) || (r.OS != "windows" && r.OS != "darwin") || (r.Reply != "" && !Address(r.Reply)) {
		return false
	}
	if strings.TrimSpace(r.Description) == "" || utf8.RuneCountInString(r.Description) > 4000 || strings.ContainsRune(r.Description, 0) {
		return false
	}
	if len(r.Screenshot) == 0 {
		return true
	}
	if len(r.Screenshot) > 512<<10 {
		return false
	}
	c, e := png.DecodeConfig(bytes.NewReader(r.Screenshot))
	return e == nil && int64(c.Width)*int64(c.Height) <= 10000000
}

// Re-encode before upload to discard metadata and trailing bytes.
func (r *Report) Clean() bool {
	if !r.Valid() {
		return false
	}
	if len(r.Screenshot) == 0 {
		return true
	}
	img, e := png.Decode(bytes.NewReader(r.Screenshot))
	if e != nil {
		return false
	}
	var b bytes.Buffer
	if png.Encode(&b, img) != nil || b.Len() > 512<<10 {
		return false
	}
	r.Screenshot = b.Bytes()
	return true
}
