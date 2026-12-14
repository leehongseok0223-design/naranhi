package main

import (
	"context"
	"encoding/json"
	"errors"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"naranhi/unified/internal/provider"
)

func (a *App) PageText(id string, number int) (string, error) {
	a.lockReady()
	defer a.mu.Unlock()
	if a.engine == nil || a.current != id || id == "" {
		return "", errMoved
	}
	return a.engine.Text(number)
}

var heading = regexp.MustCompile(`(?i)^\s*(?:\d+(?:\.\d+){0,4}\.?\s+[A-Za-z가-힣]|(?:[IVX]+\.?\s+)?(?:abstract|introduction|background|literature review|methods?|materials and methods|results?|data collection|participants|discussion|limitations|conclusions?|references|초록|서론|연구 방법|연구 결과|논의|결론|참고문헌)\s*$)`)

func (a *App) Outline(id string) ([]Hit, error) {
	pages, err := a.texts(a.appContext(), id)
	if err != nil {
		return nil, err
	}
	rows := []Hit{}
	for i, t := range pages {
		for _, line := range strings.Split(t, "\n") {
			if len([]rune(line)) < 94 && heading.MatchString(line) && !strings.Contains(line, "\t") && !strings.HasSuffix(line, ".") {
				rows = append(rows, Hit{id, i + 1, line})
			}
			if len(rows) >= 250 {
				return rows, nil
			}
		}
	}
	return rows, nil
}

var blocked = errors.New("개인정보 보호 모드에서는 외부 요청을 보낼 수 없습니다.")
var chatJob struct {
	sync.Mutex
	cancel context.CancelFunc
	seq    int
}

type Exchange struct {
	Question string `json:"question"`
	Answer   string `json:"answer"`
}
type Question struct {
	ID        string     `json:"id"`
	IDs       []string   `json:"ids,omitempty"`
	Other     string     `json:"other"`
	Service   string     `json:"service"`
	Question  string     `json:"question"`
	Selection string     `json:"selection"`
	Page      int        `json:"page"`
	History   []Exchange `json:"history"`
}
type Answer struct {
	Text     string `json:"text"`
	Sources  []Hit  `json:"sources"`
	Warning  string `json:"warning,omitempty"`
	Examined int    `json:"examined,omitempty"`
}

func (a *App) CancelChat() {
	chatJob.Lock()
	defer chatJob.Unlock()
	if chatJob.cancel != nil {
		chatJob.cancel()
	}
}

func passages(pages []string, question string, number, budget int) []Hit {
	type ranked struct {
		score, page int
		body        string
	}
	terms := searchTerms(question)
	matches := []ranked{}
	width := min(1900, budget)
	if width < 80 {
		return nil
	}
	step := width - width/12
	for i, page := range pages {
		if number != 0 && number != i+1 {
			continue
		}
		body := flatten(page)
		if body == "" {
			continue
		}
		runes := []rune(body)
		for start := 0; start < len(runes); start += step {
			chunk := string(runes[start:min(len(runes), start+width)])
			lower := strings.ToLower(chunk)
			score := 0
			if i == 0 && start == 0 {
				score += 3
			}
			if i > len(pages)*2/3 {
				score++
			}
			for _, term := range terms {
				if len(term) > 1 {
					score += 4 * min(6, strings.Count(lower, term))
				}
			}
			if strings.Contains(lower, "discussion") || strings.Contains(lower, "results") || strings.Contains(lower, "결론") {
				score += 3
			}
			matches = append(matches, ranked{score, i + 1, chunk})
			if start+width >= len(runes) {
				break
			}
		}
	}
	sort.SliceStable(matches, func(i, j int) bool { return matches[i].score > matches[j].score })
	out := []Hit{}
	for _, m := range matches {
		if budget < 80 || len(out) >= 24 {
			break
		}
		body := []rune(m.body)
		s := string(body[:min(len(body), budget)])
		budget -= utf8.RuneCountInString(s)
		out = append(out, Hit{"", m.page, s})
	}
	return out
}

func verifiedAnswer(raw string, passages []Hit) (Answer, error) {
	var data struct {
		Answer  string `json:"answer"`
		Sources []struct {
			Index int    `json:"index"`
			Quote string `json:"quote"`
		} `json:"sources"`
	}
	if len(raw) > 256<<10 || json.Unmarshal([]byte(answerJSON(raw)), &data) != nil || strings.TrimSpace(data.Answer) == "" || len(data.Sources) > 100 {
		return Answer{}, errors.New("답변의 인용 형식을 확인할 수 없습니다. 질문을 다시 입력해 주세요.")
	}
	result := Answer{Text: data.Answer, Sources: []Hit{}}
	seen := map[Hit]bool{}
	for _, ref := range data.Sources {
		if ref.Index < 1 || ref.Index > len(passages) {
			continue
		}
		src := passages[ref.Index-1]
		quote := flatten(ref.Quote)
		if verifiedQuote(src, quote) {
			src.Text = quote
			if !seen[src] {
				seen[src] = true
				result.Sources = append(result.Sources, src)
			}
		}
	}
	if len(result.Sources) == 0 {
		result.Text = "해당 질문에 대한 근거를 원문에서 확인하지 못했습니다. 논문이나 쪽을 지정해 다시 질문해 보세요."
		result.Warning = "검증할 수 있는 직접 인용이 없어 답변을 보류했습니다."
	} else if len(result.Sources) < len(data.Sources) {
		result.Warning = "중복되거나 원문과 일치하지 않는 인용은 제외했습니다."
	}
	return result, nil
}

func (a *App) Chat(q Question) (Answer, error) {
	return a.askLibrary(q, provider.Ask)
}

func (a *App) beginChat() (context.Context, func()) {
	ctx, cancel := context.WithTimeout(a.appContext(), 4*time.Minute)
	chatJob.Lock()
	if chatJob.cancel != nil {
		chatJob.cancel()
	}
	chatJob.seq++
	seq := chatJob.seq
	chatJob.cancel = cancel
	chatJob.Unlock()
	return ctx, func() {
		cancel()
		chatJob.Lock()
		if chatJob.seq == seq {
			chatJob.cancel = nil
		}
		chatJob.Unlock()
	}
}

func (a *App) askLibrary(q Question, ask askService) (Answer, error) {
	if a.isPrivate() {
		return Answer{}, blocked
	}
	if len(q.Question) > 4000 || strings.TrimSpace(q.Question) == "" || len(q.Selection) > 12000 || q.Page < 0 || !validService(q.Service) {
		return Answer{}, errors.New("질문 또는 선택한 글을 확인하세요.")
	}
	ctx, finish := a.beginChat()
	defer finish()
	input, refs, examined, warning, err := prepareChat(ctx, q, func(ctx context.Context, id string) (string, []string, error) {
		pages, err := a.texts(ctx, id)
		if err != nil {
			return "", nil, err
		}
		p, err := a.paper(id)
		return p.Title, pages, err
	})
	if err != nil {
		return Answer{}, err
	}
	if a.isPrivate() {
		return Answer{}, blocked
	}
	raw, err := ask(ctx, q.Service, input)
	if err != nil {
		return Answer{}, err
	}
	if ctx.Err() != nil || a.isPrivate() {
		return Answer{}, errors.New("질문을 중단했습니다.")
	}
	answer, err := verifiedAnswer(raw, refs)
	if err != nil {
		return Answer{}, err
	}
	answer.Examined = examined
	answer.Warning = strings.TrimSpace(warning + " " + answer.Warning)
	return answer, nil
}
