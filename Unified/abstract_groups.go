package main

import (
	"encoding/json"
	"strings"
	"unicode/utf8"

	"naranhi/unified/internal/provider"
)

type GroupRequest struct {
	Service   string   `json:"service"`
	Criterion string   `json:"criterion"`
	Labels    []string `json:"labels"`
	Studies   []Study  `json:"studies"`
}

type AbstractGroup struct {
	Index  int    `json:"index"`
	Label  string `json:"label"`
	Reason string `json:"reason"`
	Quote  string `json:"quote"`
}

const groupingPrompt = insightRules + `studies의 초록들을 서로 비교해 criterion 기준으로 묶으세요. labels는 앞에서 분류된 그룹명입니다. 가능하면 기존 그룹명을 그대로 사용하고 새 그룹이 필요하면 명확하고 간결한 한국어 이름을 만드세요.
주제별 자동 분류는 중심 연구 질문과 핵심 개념으로 묶으세요. 연구 방법별 분류는 연구 설계와 자료에 따라 양적 연구, 질적 연구, 혼합 연구 등을 구분하세요.
연구 결과별 분류는 비교 가능한 결과의 방향과 차이를 중심으로 묶고 공통점과 차이점을 reason에 구체적으로 설명하세요. 비교할 수 없는 결과를 억지로 묶지 마세요.
직접 입력하거나 수정한 기준은 사용자가 지정한 범위에 맞게 적용하세요.
각 논문은 한 그룹에만 배정합니다. 제목만 보고 판단하지 마세요. 불명확하면 생략하세요. reason에는 분류 근거 한 문장을, quote에는 해당 초록에서 그대로 복사한 8~200자 원문을 넣으세요.
JSON {"items":[{"index":1,"label":"그룹명","reason":"근거","quote":"초록 발췌"}]}만 출력하세요.
`

func (a *App) GroupAbstracts(q GroupRequest) ([]AbstractGroup, error) {
	return a.groupAbstracts(q, provider.Ask)
}

func (a *App) groupAbstracts(q GroupRequest, ask askService) ([]AbstractGroup, error) {
	if a.isPrivate() {
		return nil, blocked
	}
	if !validService(q.Service) || !validProposal(q.Criterion, 100, false) || q.Criterion == "" || len(q.Studies) == 0 || len(q.Studies) > 10 || len(q.Labels) > 40 {
		return nil, errInsightFormat
	}
	for _, label := range q.Labels {
		if !validProposal(label, 48, false) {
			return nil, errInsightFormat
		}
	}
	evidence := map[int]string{}
	studies := []map[string]any{}
	for i, s := range q.Studies {
		if len(s.Title) > 8192 || len(s.Abstract) > 64<<10 {
			return nil, errInsightFormat
		}
		abs := flatten(s.Abstract)
		if utf8.RuneCountInString(abs) < 8 {
			continue
		}
		evidence[i+1] = truncate(abs, 3000)
		studies = append(studies, map[string]any{"index": i + 1, "abstract": evidence[i+1], "title": truncate(flatten(s.Title), 250)})
	}
	if len(studies) == 0 {
		return nil, errInsightFormat
	}
	ctx, finish := a.beginInsight()
	defer finish()
	raw, err := a.askInsight(ctx, q.Service, groupingPrompt, map[string]any{"studies": studies, "criterion": q.Criterion, "labels": q.Labels}, ask)
	if err != nil {
		return nil, err
	}
	var answer struct{ Items []AbstractGroup }
	if json.Unmarshal([]byte(raw), &answer) != nil || answer.Items == nil || len(answer.Items) > 20 {
		return nil, errInsightFormat
	}
	result := []AbstractGroup{}
	for _, item := range answer.Items {
		item.Label = strings.TrimSpace(item.Label)
		item.Quote = flatten(item.Quote)
		if item.Label == "" || !validProposal(item.Label, 48, false) || item.Reason == "" || !validProposal(item.Reason, 400, false) || !verifiedQuote(Hit{Page: item.Index, Text: evidence[item.Index]}, item.Quote) {
			continue
		}
		result = append(result, item)
		delete(evidence, item.Index)
	}
	return result, nil
}

type GroupQuestion struct {
	Question string   `json:"question"`
	Options  []string `json:"options"`
}

const questionPrompt = insightRules + `제공한 논문 제목 표본을 보고, 이번 문헌 분석에서 어떤 기준으로 초록을 분류할지 사용자에게 한 문장으로 질문하세요. 선택지는 서로 다른 분류 기준 3개로, 이 논문들에 맞는 짧은 한국어 명사구로 제안하세요. 기본 선택지인 주제별 자동 분류, 연구 방법별 분류, 연구 결과별 분류와 중복되지 않는 구체적 기준을 제안하세요. 분류 결과나 결론은 내리지 마세요.
JSON {"question":"어떤 기준으로 나눌까요?","options":["기준1","기준2","기준3"]}만 출력하세요.
`

func (a *App) AskGrouping(service string, titles []string) (GroupQuestion, error) {
	return a.askGrouping(service, titles, provider.Ask)
}

func (a *App) askGrouping(service string, titles []string, ask askService) (GroupQuestion, error) {
	if a.isPrivate() {
		return GroupQuestion{}, blocked
	}
	if !validService(service) || len(titles) < 2 || len(titles) > 40 {
		return GroupQuestion{}, errInsightFormat
	}
	sample := make([]string, 0, len(titles))
	for _, title := range titles {
		if len(title) > 8192 {
			return GroupQuestion{}, errInsightFormat
		}
		sample = append(sample, truncate(flatten(title), 250))
	}
	ctx, finish := a.beginInsight()
	defer finish()
	raw, err := a.askInsight(ctx, service, questionPrompt, sample, ask)
	if err != nil {
		return GroupQuestion{}, err
	}
	var q GroupQuestion
	if json.Unmarshal([]byte(raw), &q) != nil || !validProposal(q.Question, 160, false) || q.Question == "" || len(q.Options) != 3 {
		return GroupQuestion{}, errInsightFormat
	}
	seen := map[string]bool{}
	for _, option := range q.Options {
		if seen[option] || option == "" || !validProposal(option, 50, false) {
			return GroupQuestion{}, errInsightFormat
		}
		seen[option] = true
	}
	return q, nil
}
