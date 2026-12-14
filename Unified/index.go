package main

import (
	"context"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"strings"
	"sync"
	"unicode/utf8"

	"naranhi/unified/internal/library"
	"naranhi/unified/internal/pdf"
)

func (a *App) paper(id string) (library.Paper, error) {
	a.lockReady()
	defer a.mu.Unlock()
	if a.db == nil {
		return library.Paper{}, errLibrary
	}
	p, err := a.db.Get(id)
	if err != nil || p.ID != id {
		return library.Paper{}, errMoved
	}
	return p, nil
}
func bytesOf(p library.Paper) ([]byte, error) {
	if p.ID == demoID {
		return fs.ReadFile(assets, "sample.pdf")
	}
	info, err := os.Stat(p.Path)
	if err != nil || !info.Mode().IsRegular() || info.Size() > maxPDF {
		return nil, errMoved
	}
	f, err := os.Open(p.Path)
	if err != nil {
		return nil, errMoved
	}
	defer f.Close()
	b, err := io.ReadAll(io.LimitReader(f, maxPDF+1))
	if err != nil || digest(b) != p.ID {
		return nil, errMoved
	}
	return b, nil
}

// Keep a single bounded in-memory text index. Never switch the open PDF,
// change the position or render page bitmaps for an evidence query.
var index struct {
	sync.Mutex
	id    string
	pages []string
}

func (a *App) texts(ctx context.Context, id string) ([]string, error) {
	index.Lock()
	defer index.Unlock()
	p, err := a.paper(id)
	if err != nil {
		return nil, err
	}
	if index.id == id {
		return index.pages, nil
	}
	if p.Pages > 3000 {
		return nil, errors.New("본문 검색은 최대 3,000쪽까지 지원합니다.")
	}
	data, err := bytesOf(p)
	if err != nil {
		return nil, err
	}
	engine, err := pdf.New()
	if err != nil {
		return nil, err
	}
	defer engine.Close()
	n, err := engine.Open(data)
	if err != nil || n != p.Pages {
		return nil, errMoved
	}
	pages := make([]string, n)
	total := 0
	for i := range pages {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		pages[i], err = engine.Text(i + 1)
		if err != nil {
			return nil, errors.New("원문에서 텍스트를 읽지 못했습니다.")
		}
		total += len(pages[i])
		if total > 32<<20 {
			return nil, errors.New("추출한 텍스트가 너무 큽니다.")
		}
	}
	index.id, index.pages = id, pages
	return pages, nil
}

func (a *App) Reveal(id string) error {
	p, err := a.paper(id)
	if err != nil {
		return err
	}
	if p.ID == demoID {
		return errors.New("예제 논문은 앱에 포함되어 있습니다.")
	}
	if _, err = os.Stat(p.Path); err != nil {
		return errMoved
	}
	if runtime.GOOS == "windows" {
		return exec.Command(filepath.Join(os.Getenv("SystemRoot"), "explorer.exe"), "/select,", p.Path).Start()
	}
	return exec.Command("/usr/bin/open", "-R", p.Path).Start()
}

type Hit struct {
	ID   string `json:"id"`
	Page int    `json:"page"`
	Text string `json:"text"`
}

func flatten(s string) string { return strings.Join(strings.Fields(s), " ") }
func truncate(s string, limit int) string {
	if utf8.RuneCountInString(s) <= limit {
		return s
	}
	return string([]rune(s)[:limit]) + "…"
}
func snippet(s string, pos int) string {
	before := []rune(s[:pos])
	if len(before) > 64 {
		before = append([]rune{'…'}, before[len(before)-64:]...)
	}
	return string(before) + truncate(s[pos:], 136)
}
func (a *App) SearchLibrary(ids []string, query string) ([]Hit, error) {
	ctx := a.appContext()
	target := flatten(query)
	if target == "" || len(target) > 350 {
		return nil, errors.New("찾을 내용을 짧게 입력해 주세요.")
	}
	re := regexp.MustCompile("(?i)" + regexp.QuoteMeta(target))
	results := []Hit{}
	for _, id := range ids {
		pages, err := a.texts(ctx, id)
		if err != nil {
			if len(ids) == 1 {
				return nil, err
			}
			continue
		}
		for i, t := range pages {
			text := flatten(t)
			if where := re.FindStringIndex(text); where != nil {
				results = append(results, Hit{id, i + 1, snippet(text, where[0])})
				if len(results) >= 250 {
					return results, nil
				}
			}
		}
	}
	return results, nil
}

var sectionTitle = regexp.MustCompile(`(?i)^\s*(?:\d+(?:\.\d+)*[.)]?\s*)?(abstract|초\s*록|국문\s*요약|요\s*약|materials and methods|methods?|methodology|participants|research design|연구\s*(?:방법|설계|대상)|results?(?: and discussion)?|findings|연구\s*결과|분석\s*결과|discussion(?: and conclusions?)?|conclusions?|논의(?: 및 결론)?|결론|references|참고\s*문헌|introduction|서론|keywords?)(?:\s*[:.：–—-]\s*|\s*$)`)

func excerpts(pages []string) []string {
	out := make([]string, 4)
	current := -1
	for idx, text := range pages {
		for _, line := range strings.Split(text, "\n") {
			if m := sectionTitle.FindStringSubmatch(line); m != nil {
				key := strings.ToLower(strings.ReplaceAll(m[1], " ", ""))
				switch key {
				case "abstract", "초록", "국문요약", "요약":
					current = 0
				case "materialsandmethods", "method", "methods", "methodology", "participants", "researchdesign", "연구방법", "연구설계", "연구대상":
					current = 1
				case "results", "result", "resultsanddiscussion", "findings", "연구결과", "분석결과":
					current = 2
				case "discussion", "conclusion", "conclusions", "discussionandconclusions", "discussionandconclusion", "논의", "논의및결론", "결론":
					current = 3
				default:
					current = -1
				}
				if current >= 0 && out[current] != "" {
					current = -1
				}
				line = line[len(m[0]):]
			}
			if current < 0 || strings.TrimSpace(line) == "" {
				continue
			}
			if out[current] == "" {
				out[current] = fmt.Sprintf("[PDF %d쪽]", idx+1)
			}
			out[current] = truncate(out[current]+" "+flatten(line), 440)
			if utf8.RuneCountInString(out[current]) >= 440 {
				current = -1
			}
		}
		current = -1
	}
	return out
}
func (a *App) Excerpts(id string) ([]string, error) {
	pages, err := a.texts(a.appContext(), id)
	if err != nil {
		return nil, err
	}
	return excerpts(pages), nil
}

// Read-only view used for preview or export. It cannot move a bookmark.
func (a *App) Preview(id string, page int) (pdf.Page, error) {
	a.lockReady()
	defer a.mu.Unlock()
	if a.engine == nil || id != a.current {
		return pdf.Page{}, errMoved
	}
	out, err := a.engine.Page(page)
	out.OriginalRows = preservedRows(out.Text, out.Number)
	return out, err
}
