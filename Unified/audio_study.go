package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"unicode"
	"unicode/utf8"

	"naranhi/unified/internal/audiobook"
)

const maxAudioStudyChapters = 20

const audioStudyPrompt = insightRules + `오디오북을 들으며 공부할 수 있도록 text에 담긴 한 장만 근거로 원고를 작성하세요.
pre는 듣기 전에 생각해 볼 질문 한 문장, summary는 이 장의 핵심 주장과 근거를 정리한 두세 문장입니다.
question은 주요 개념이나 연구 결과를 떠올릴 수 있는 퀴즈 한 문장, answer는 짧은 정답 한 문장입니다.
evidence에는 정답을 직접 뒷받침하는 연속된 구절 8~300자를 text에서 원래 언어와 표기 그대로 복사하세요. 근거가 없으면 빈 문자열로 두세요.
인용 구절을 제외한 원고는 귀로 듣기 쉬운 한국어 존댓말로 작성하세요. 질문은 물음표로 끝내고, 각 항목은 150자 이내, 요약은 400자 이내로 쓰세요.
서지 정보와 쪽수는 묻지 마세요. 안내 문구, 마크다운, 표, 수식과 약어 나열은 생략하세요.
JSON {"pre":"사전 질문","summary":"요약","question":"퀴즈 질문","answer":"답","evidence":"근거 구절"}만 출력하세요.
`

func studyEligible(ch audiobook.PlanChapter) bool {
	if ch.Title == "제목과 요약" || strings.HasPrefix(ch.Title, "제목과 요약 · ") {
		return false
	}
	letters := 0
	for _, r := range ch.Text {
		if unicode.IsLetter(r) {
			letters++
			if letters == 120 {
				return true
			}
		}
	}
	return false
}

func verifiedAudioStudy(raw, text string) (*audiobook.Study, error) {
	var s audiobook.Study
	if json.Unmarshal([]byte(raw), &s) != nil {
		return nil, errInsightFormat
	}
	spoken := func(field *string, limit int) bool {
		ok := validProposal(*field, limit, true) && strings.ContainsFunc(*field, func(r rune) bool { return unicode.Is(unicode.Hangul, r) })
		*field = flatten(*field)
		return ok
	}
	if !spoken(&s.Pre, 150) || !spoken(&s.Summary, 400) || !spoken(&s.Question, 150) || !spoken(&s.Answer, 150) {
		return nil, errInsightFormat
	}
	for _, question := range []string{s.Pre, s.Question} {
		question = strings.ReplaceAll(question, "？", "?")
		if strings.Count(question, "?") != 1 || !strings.HasSuffix(question, "?") {
			return nil, errInsightFormat
		}
	}
	// Compare exactly the same chapter the worker will narrate. Fold whitespace
	// only: case, punctuation and numbers in the source must still match.
	s.Evidence = flatten(s.Evidence)
	if !validProposal(s.Evidence, 300, false) || utf8.RuneCountInString(s.Evidence) < 8 || !strings.Contains(flatten(text), s.Evidence) {
		return nil, errInsightFormat
	}
	return &s, nil
}

func (a *App) draftAudioStudy(ctx context.Context, service string, chapters []audiobook.PlanChapter, ask askService, status func(string)) ([]*audiobook.Study, error) {
	if a.isPrivate() {
		return nil, blocked
	}
	if !validService(service) || ask == nil {
		return nil, errors.New("학습 질문과 요약을 만들려면 ChatGPT 또는 Claude를 선택해 주세요.")
	}
	// Preflight the whole plan before using any subscription allowance.
	var eligible []int
	for i, ch := range chapters {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		if !studyEligible(ch) {
			continue
		}
		if !validProposal(ch.Text, 4000, true) {
			return nil, fmt.Errorf("%d번째 장의 원고를 확인하고 범위를 줄여 주세요.", i+1)
		}
		eligible = append(eligible, i)
		if len(eligible) > maxAudioStudyChapters {
			return nil, fmt.Errorf("학습 질문과 요약은 한 번에 %d개 장까지 만들 수 있습니다. 범위를 줄이거나 학습 옵션을 꺼 주세요.", maxAudioStudyChapters)
		}
	}
	if len(eligible) == 0 {
		return nil, errors.New("제목과 요약을 제외한 본문에서 글자가 120자 이상인 장을 찾지 못했습니다. 범위를 늘리거나 학습 옵션을 꺼 주세요.")
	}
	// Preserve the indices of skipped chapters. Never send other chapters,
	// library keys, filenames or the user's notes with a request.
	study := make([]*audiobook.Study, len(chapters))
	for n, i := range eligible {
		if status != nil {
			status(fmt.Sprintf("%d번째 장의 학습 질문과 요약을 만드는 중 (%d/%d)", i+1, n+1, len(eligible)))
		}
		text := chapters[i].Text
		raw, err := a.askInsight(ctx, service, audioStudyPrompt, map[string]string{"text": text}, ask)
		if a.isPrivate() {
			return nil, blocked
		}
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		if err == nil {
			study[i], err = verifiedAudioStudy(raw, text)
		}
		if err != nil {
			return nil, fmt.Errorf("%d번째 장의 학습 원고를 만들지 못했습니다. %w", i+1, err)
		}
	}
	return study, nil
}
