package provider

import (
	"regexp"
	"strings"
	"unicode"
)

// Match whole words, including wrapped lines and typographic hyphens.
// Never change the user's PDF, saved prompts or personal term spellings.
func academicWords(text string) string {
	return " " + strings.Join(strings.FieldsFunc(strings.ToLower(text), func(r rune) bool {
		return !unicode.IsLetter(r) && !unicode.IsNumber(r)
	}), " ") + " "
}

type eduContext struct {
	source string
	custom string
}

// Alternatives are English phrases, not substrings: affect must not match
// affective, or a verb like affect in an unrelated lab report.
func hasPhrase(source, alternatives string) bool {
	for phrase := range strings.SplitSeq(alternatives, "|") {
		if strings.Contains(source, " "+phrase+" ") {
			return true
		}
	}
	return false
}

func (o Options) educationContext(text string) eduContext {
	if o.Target != "ko" || (o.Source != "auto" && o.Source != "en") {
		return eduContext{}
	}
	source := academicWords(text)
	switch o.Discipline {
	case "", "auto":
		// A lone "learning" can refer to an algorithm; a "student" can
		// be a participant in a medical study. Require educational evidence.
		if !hasPhrase(source, "learning analytics|learning sciences|educational data mining|educational psychology|educational technology|classroom|classrooms|instructional design|student learning|teaching and learning|formative assessment|summative assessment|self regulated learning|school curriculum|teacher education|assessment for learning|assessment as learning|assessment of learning|zone of proximal development|hidden curriculum|learner agency|self directed learning|academic emotions") &&
			!(hasPhrase(source, "learner|learners|student|students|teacher|teachers|school|schools") &&
				hasPhrase(source, "learning|instruction|teaching|lessons|pedagogy|curriculum|tutoring|academic achievement")) {
			return eduContext{}
		}
	case "custom":
		if !strings.Contains(o.Specialty, "교육") && !strings.Contains(o.Specialty, "학습") &&
			!hasPhrase(academicWords(o.Specialty), "education|learning sciences|learning analytics|pedagogy") {
			return eduContext{}
		}
	case "education", "learning", "medicaled":
	default:
		if !strings.HasPrefix(disciplineLabels[o.Discipline], disciplineLabels["education"]+" 중 ") {
			return eduContext{}
		}
	}
	var custom strings.Builder
	for line := range strings.SplitSeq(o.Glossary, "\n") {
		if from, _, ok := strings.Cut(line, "="); ok {
			custom.WriteString(academicWords(from))
		}
	}
	return eduContext{source: source, custom: custom.String()}
}

func (c eduContext) use(terms string) bool {
	return hasPhrase(c.source, terms) && !hasPhrase(c.custom, terms)
}

const affectScience = "affective science|affective sciences"
const affectTheory = "affect theory|affective turn|affect studies|affective economies|new materialism"

var affectKeyword = regexp.MustCompile(`(?im)(?:^|[.!?。])[ \t]*(?:key[ \t]*words?|index terms)[ \t]*[:：]?[ \t]*\r?\n?[ \t]*(?:[^\r\n,;]+[,;][ \t]*)*affect[ \t]*(?:[,;]|\r?$)`)

// EducationalAffect permits a narrow display correction on previously saved
// pages. A noun in a keyword list is distinct from a verb in running prose.
func (o Options) EducationalAffect(text string) (science, noun bool) {
	c := o.educationContext(text)
	if c.source == "" || hasPhrase(c.source, affectTheory) {
		return false, false
	}
	return c.use(affectScience), c.use("affect") && affectKeyword.MatchString(text)
}

// These are conditional reading cues. Send only cues triggered by the actual
// passage. The author's operational definition and the user's glossary win.
var educationCues = []struct{ terms, cue string }{
	{"engagement|engaged", "engagement는 행동·정서·인지 차원의 참여를 측정하면 학습 참여로, 몰입 척도를 사용하면 해당 척도명에 맞춰 옮기세요."},
	{"flow|learning flow", "Csikszentmihalyi의 flow는 몰입으로 옮기고, 참여도나 수업의 흐름과 구별하세요."},
	{"agency|agentic", "학습자가 스스로 선택하고 행동하는 learner agency는 학습자 주도성으로 옮기되, 이론에서 별도로 정의한 행위주체성과 구분하세요."},
	{"self regulated learning|self regulation", "self-regulated learning은 자기조절학습, self-regulation은 자기조절입니다."},
	{"self directed learning", "self-directed learning은 자기주도학습입니다."},
	{"self efficacy", "self-efficacy는 자기효능감입니다."},
	{"cognitive load|cognitive load theory", "cognitive load는 인지부하입니다. 내재적·외재적 부하 등을 저자가 구분한 대로 유지하세요."},
	{"scaffolding|scaffold|scaffolds", "교수 지원으로서의 scaffolding은 비계 설정으로, 지원 도구인 scaffold는 비계로 옮기세요."},
	{"zone of proximal development", "zone of proximal development는 근접발달영역입니다."},
	{"instruction|instructional", "교육 활동인 instruction은 교수 또는 수업, instructional design은 교수설계, 과제나 검사 안내는 지시문으로 구별하세요."},
	{"construct|constructs|construct validity", "측정 대상인 construct는 구인 또는 구성개념입니다. 동사 construct와 구분하세요."},
	{"reliability|validity", "검사·측정의 reliability는 신뢰도, validity는 타당도입니다. 다른 맥락의 유효성이나 신뢰성과 구별하세요."},
	{"formative assessment|summative assessment", "formative assessment는 형성평가, summative assessment는 총괄평가입니다."},
	{"assessment for learning|assessment of learning|assessment as learning", "assessment for learning은 학습을 위한 평가, of learning은 학습 결과에 대한 평가, as learning은 학습으로서의 평가입니다."},
	{"criterion referenced|norm referenced", "criterion-referenced는 준거참조, norm-referenced는 규준참조입니다."},
	{"item response theory", "item response theory는 문항반응이론입니다. 검사의 item은 문항입니다."},
	{"curriculum|curricula", "curriculum은 교육과정으로 옮기되, 교과목이나 강의계획서와 구별하세요."},
	{"hidden curriculum|null curriculum", "명시되지 않아도 학습되는 hidden curriculum은 잠재적 교육과정, 가르치지 않아 배울 기회가 없는 null curriculum은 영 교육과정입니다."},
	{"achievement standards|achievement levels", "교육과정의 achievement standards는 성취기준, achievement levels는 성취수준으로 구별하세요."},
	{"learning presence", "온라인 학습의 learning presence는 학습 실재감입니다. 출석 여부와 구별하세요."},
	{"task load", "task load는 과제부하입니다. 인지부하 척도와 구분하세요."},
	{"social presence|teaching presence|cognitive presence", "탐구공동체 모형의 social, teaching, cognitive presence는 각각 사회적, 교수, 인지적 실재감입니다."},
	{"educational data mining", "educational data mining은 교육 데이터 마이닝입니다."},
	{"learning outcomes|academic achievement", "learning outcomes는 학습 성과, academic achievement는 학업성취도입니다. 성적과 구별하세요."},
	{"historical thinking|historical reasoning", "역사교육에서 historical thinking은 역사적 사고, historical reasoning은 역사적 추론입니다."},
}

func (o Options) EducationPrompt(text string) string {
	c := o.educationContext(text)
	if c.source == "" {
		return ""
	}
	var cues []string
	if !hasPhrase(c.source, affectTheory) {
		if c.use(affectScience) {
			cues = append(cues, "학습 정서를 연구하는 분야인 affective science와 affective sciences는 정서과학으로 옮기세요.")
		}
		if c.use("affective and learning sciences") && !hasPhrase(c.custom, affectScience+"|learning sciences") {
			cues = append(cues, "the affective and learning sciences는 정서과학과 학습과학으로 병렬 구조를 풀어 옮기세요.")
		}
		if c.use("affect") {
			cues = append(cues, "학습자의 심리 상태를 뜻하는 명사 affect는 키워드에서도 정서로, 동사 affect는 영향을 미치다로 구분하세요.")
		}
		if c.use("affective state|affective states") {
			cues = append(cues, "affective state는 정서 상태입니다. 저자가 emotion보다 넓은 개념으로 정의하면 그 차이를 명시하세요.")
		}
		if c.use("affective computing") {
			cues = append(cues, "affective computing은 감성 컴퓨팅입니다.")
		}
	}
	if c.use("affective domain") {
		cues = append(cues, "교육목표 분류의 affective domain은 정의적 영역입니다.")
	}
	for _, entry := range educationCues {
		if c.use(entry.terms) {
			cues = append(cues, entry.cue)
		}
	}
	if len(cues) == 0 {
		return ""
	}
	return "\n교육학 번역 시 개인 용어집과 저자의 개념 정의·측정 척도를 우선하고, 문맥에 맞는 경우에만 다음 용례를 적용하세요. 원문에 없는 개념이나 설명을 추가하지 마세요.\n" + strings.Join(cues, "\n")
}
