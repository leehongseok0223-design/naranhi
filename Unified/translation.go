package main

import (
	"context"
	"encoding/json"
	"errors"
	"regexp"
	"slices"
	"strings"

	"naranhi/unified/internal/pdf"
	"naranhi/unified/internal/provider"
)

type translationSpec struct {
	service, scope string
	options        provider.Options
}

type translationJob struct {
	id     string
	cancel context.CancelFunc
	auto   bool
}

type pendingTranslation struct {
	id, service, hash, body string
	page                    int
	next                    *pendingTranslation
}

var errBusy = errors.New("진행 중인 번역이 끝난 뒤 다시 시도해 주세요.")
var errCancelled = errors.New("번역이 취소되었습니다.")

// Keep the original cache namespace for default settings. Non-default
// selections never collide with previous translations or expose glossary
// entries or the user's custom field of study.
func newSpec(service string, opts provider.Options) (translationSpec, error) {
	if service != "chatgpt" && service != "claude" {
		return translationSpec{}, errors.New("번역 서비스를 선택해 주세요.")
	}
	opts, err := opts.Normalize()
	if err != nil {
		return translationSpec{}, err
	}
	spec := translationSpec{service, service, opts}
	if opts != (provider.Options{Source: "auto", Target: "ko"}) {
		b, _ := json.Marshal(opts)
		spec.scope += "/v1/" + digest(b)
	}
	return spec, nil
}

// Hold at most one completed response when the catalog cannot be written.
// Save it before allowing another subscription request to take its place.
// Caller holds a.mu.
func (a *App) flushTranslation() error {
	for a.unsaved != nil {
		p := a.unsaved
		if a.db == nil || a.db.SaveTranslation(p.id, p.page, p.service, p.hash, p.body) != nil {
			return errors.New("완료한 번역을 저장하지 못했습니다. 저장 공간을 확인한 뒤 앱을 닫기 전에 번역을 다시 눌러 저장해 주세요.")
		}
		a.unsaved = p.next
	}
	return nil
}

func (a *App) SavedPages(id, service string, opts provider.Options) (map[int]string, error) {
	spec, err := newSpec(service, opts)
	if err != nil {
		return nil, err
	}
	a.lockReady()
	defer a.mu.Unlock()
	if a.db == nil {
		return nil, errLibrary
	}
	pages, err := a.db.SavedTranslations(id, spec.scope)
	if err != nil {
		return nil, errLibrary
	}
	return pages, nil
}

func (a *App) SavedPageNumbers(id, service string, opts provider.Options) ([]int, error) {
	spec, err := newSpec(service, opts)
	if err != nil {
		return nil, err
	}
	a.lockReady()
	defer a.mu.Unlock()
	if a.db == nil {
		return nil, errLibrary
	}
	numbers, err := a.db.SavedPageNumbers(id, spec.scope)
	if err != nil {
		return nil, errLibrary
	}
	return numbers, nil
}

func sourceHash(text string) string { return digest([]byte("en-ko/v1\n" + text)) }

// Only change the service prefix. The normalized language, discipline and glossary
// fingerprint always remains part of the lookup key.
func (s translationSpec) alternate() translationSpec {
	other := "claude"
	if s.service == other {
		other = "chatgpt"
	}
	return translationSpec{other, other + strings.TrimPrefix(s.scope, s.service), s.options}
}

type ReadingResult struct {
	Body    string `json:"body"`
	Service string `json:"service"`
}

var oldAgentivism = regexp.MustCompile(`(?i)(?:^|[^\pL\pN_])행위주체주의[ ]*\(agentivism\)(?:는|가|를|와|로)?`)
var repeatedTerm = regexp.MustCompile(`(?:^|[^\pL\pN_])행위주체주의(?:는|가|를|와|로)?`)
var namedTerm = regexp.MustCompile(`(?i)\bagentivism\b`)

var oldAffectScience = regexp.MustCompile(`(^|[^\pL\pN_])정동[ \x{a0}]*과학`)
var affectKeywordList = regexp.MustCompile(`(?im)(?:^|[.!?。])[ \t]*(?:key *words?|index *terms|키워드|주제어|핵심어|핵심 *단어|주요 *어)` +
	`(?:[ \t]*[:：][ \t]*(?:\r?\n)?|[ \t]*\r?\n|[ \t]+)([^\r\n]+)`)
var oldAffectKeyword = regexp.MustCompile(`(?i)((?:^|[,;，；、])[ \t\x{a0}]*)정동((?:[ \t]*[(（]affect[)）])?[ \t\x{a0}]*(?:[,;，；、]|$))`)

// Only correct attested terms in the translated portion. Keep references and
// the stored text intact, including when displaying a provisional page.
func (s translationSpec) readingTerms(text, body string) string {
	if !strings.Contains(body, "행위주체주의") && !strings.Contains(body, "정동") {
		return body
	}
	source, _ := splitReferences(text)
	head, tail := splitReferences(body)
	if strings.Contains(head, "정동") {
		science, noun := s.options.EducationalAffect(source)
		if science {
			head = oldAffectScience.ReplaceAllString(head, `${1}정서과학`)
		}
		// Affect can also be a verb. Require a standalone keyword in both
		// languages and never extend the list into ordinary prose.
		if noun {
			if pos := affectKeywordList.FindStringSubmatchIndex(head); pos != nil {
				list := oldAffectKeyword.ReplaceAllString(head[pos[2]:pos[3]], `${1}정서${2}`)
				head = head[:pos[2]] + list + head[pos[3]:]
			}
		}
	}
	if !strings.Contains(head, "행위주체주의") || !s.options.DefaultAgentivism(source) {
		return head + tail
	}
	// The new final consonant also changes the particle after the gloss.
	particles := map[string]string{"는": "은", "가": "이", "를": "을", "와": "과", "로": "으로"}
	// Only propagate the correction to unglossed mentions on the same page
	// when the source and translation have matching occurrence counts.
	repeat := oldAgentivism.MatchString(head) &&
		len(namedTerm.FindAllStringIndex(source, -1)) == strings.Count(head, "행위주체주의")
	head = oldAgentivism.ReplaceAllStringFunc(head, func(label string) string {
		before, gloss, _ := strings.Cut(label, "행위주체주의")
		_, particle, _ := strings.Cut(gloss, ")")
		return before + "에이전티비즘(Agentivism)" + particles[particle]
	})
	if repeat {
		head = repeatedTerm.ReplaceAllStringFunc(head, func(label string) string {
			before, particle, _ := strings.Cut(label, "행위주체주의")
			return before + "에이전티비즘" + particles[particle]
		})
	}
	return head + tail
}

// Reading, export and automatic translation share the same policy. The
// active service wins when both have translated the exact same source.
func (a *App) readingCache(id string, number int, spec translationSpec, text string) (ReadingResult, error) {
	for _, candidate := range []translationSpec{spec, spec.alternate()} {
		body, _, err := a.cached(id, number, candidate, text)
		if err != nil {
			return ReadingResult{}, err
		}
		if body != "" {
			return ReadingResult{body, candidate.service}, nil
		}
	}
	if body := a.compatibleApple(id, spec)[number]; body != "" {
		return ReadingResult{spec.readingTerms(text, body), "apple"}, nil
	}
	return ReadingResult{}, nil
}

func (a *App) readingSource(id string, number int, spec translationSpec) (string, error) {
	if id == "" || id != a.current || a.engine == nil {
		return "", errMoved
	}
	text := a.text
	if number != a.page {
		var err error
		text, err = a.engine.Text(number)
		if err != nil {
			return "", errors.New("이 쪽의 텍스트를 읽지 못했습니다.")
		}
	}
	return a.pageSource(id, number, text, spec.options.Source)
}

type ReadingSheet struct {
	Page  pdf.Page      `json:"page"`
	Saved ReadingResult `json:"saved"`
}

// ReadingPreview renders a neighbour without calling Read, changing the
// bookmark, starting OCR or submitting text to a translation service.
func (a *App) ReadingPreview(id string, number int, service string, opts provider.Options) (ReadingSheet, error) {
	spec, err := newSpec(service, opts)
	if err != nil {
		return ReadingSheet{}, err
	}
	a.lockReady()
	defer a.mu.Unlock()
	if a.engine == nil || id == "" || id != a.current {
		return ReadingSheet{}, errMoved
	}
	page, err := a.engine.Page(number)
	if err != nil {
		return ReadingSheet{}, err
	}
	page.OriginalRows = preservedRows(page.Text, number)
	text, err := a.pageSource(id, number, page.Text, spec.options.Source)
	if err != nil {
		return ReadingSheet{}, err
	}
	saved, err := a.savedReading(id, number, spec, text)
	return ReadingSheet{Page: page, Saved: saved}, err
}

func (a *App) ReadingTranslation(id string, number int, service string, opts provider.Options) (ReadingResult, error) {
	spec, err := newSpec(service, opts)
	if err != nil {
		return ReadingResult{}, err
	}
	a.lockReady()
	defer a.mu.Unlock()
	if number != a.page {
		return ReadingResult{}, errMoved
	}
	text, err := a.readingSource(id, number, spec)
	if err != nil {
		return ReadingResult{}, err
	}
	return a.savedReading(id, number, spec, text)
}

func (a *App) savedReading(id string, number int, spec translationSpec, text string) (ReadingResult, error) {
	saved, err := a.readingCache(id, number, spec, text)
	if err == nil && saved.Body == "" && referencesOnly(text) {
		saved.Body = text
	}
	return saved, err
}

// Polling needs only the union of saved page numbers, never image data,
// PDF extraction or the complete bodies of previously translated pages.
func (a *App) ReadingPageNumbers(id, service string, opts provider.Options) ([]int, error) {
	spec, err := newSpec(service, opts)
	if err != nil {
		return nil, err
	}
	a.lockReady()
	defer a.mu.Unlock()
	if a.db == nil {
		return nil, errLibrary
	}
	numbers := []int{}
	for _, scope := range []string{spec.scope, spec.alternate().scope} {
		saved, err := a.db.SavedPageNumbers(id, scope)
		if err != nil {
			return nil, errLibrary
		}
		numbers = append(numbers, saved...)
	}
	for n := range a.compatibleApple(id, spec) {
		numbers = append(numbers, n)
	}
	slices.Sort(numbers)
	return slices.Compact(numbers), nil
}

func (a *App) ReadingPages(id, service string, opts provider.Options) (map[int]string, error) {
	numbers, err := a.ReadingPageNumbers(id, service, opts)
	if err != nil {
		return nil, err
	}
	spec, err := newSpec(service, opts)
	if err != nil {
		return nil, err
	}
	pages := make(map[int]string, len(numbers))
	for _, n := range numbers {
		a.lockReady()
		text, err := a.readingSource(id, n, spec)
		if err != nil {
			a.mu.Unlock()
			return nil, err
		}
		saved, err := a.readingCache(id, n, spec, text)
		a.mu.Unlock()
		if err != nil {
			return nil, err
		}
		if saved.Body != "" {
			pages[n] = saved.Body
		}
	}
	return pages, nil
}

func (a *App) cached(id string, number int, spec translationSpec, text string) (string, string, error) {
	if a.db == nil {
		return "", "", errLibrary
	}
	hash := sourceHash(text)
	body, err := a.db.Translation(id, number, spec.scope, hash)
	if err != nil {
		return "", "", errLibrary
	}
	return spec.readingTerms(text, body), hash, nil
}

func (a *App) Cached(id string, number int, service string) (string, error) {
	return a.CachedWith(id, number, service, provider.Options{})
}

func (a *App) CachedWith(id string, number int, service string, opts provider.Options) (string, error) {
	spec, err := newSpec(service, opts)
	if err != nil {
		return "", err
	}
	a.lockReady()
	defer a.mu.Unlock()
	if id == "" || id != a.current || number != a.page {
		return "", errors.New("선택한 쪽을 다시 열어 주세요.")
	}
	text, err := a.pageSource(id, number, a.text, spec.options.Source)
	if err != nil {
		return "", err
	}
	body, _, err := a.cached(id, number, spec, text)
	if err == nil && body == "" && referencesOnly(text) {
		return text, nil
	}
	return body, err
}

func (a *App) Translate(id string, number int, service string) (string, error) {
	return a.TranslateWith(id, number, service, provider.Options{})
}

// Manual requests are restricted to the currently displayed page, and
// persist against the captured document even if the user turns the page.
func (a *App) TranslateWith(id string, number int, service string, opts provider.Options) (string, error) {
	spec, err := newSpec(service, opts)
	if err != nil {
		return "", err
	}
	a.lockReady()
	defer a.mu.Unlock()
	if id == "" || id != a.current || number != a.page {
		return "", errors.New("선택한 쪽을 다시 열어 주세요.")
	}
	if err := a.flushTranslation(); err != nil {
		return "", err
	}
	text, err := a.pageSource(id, number, a.text, spec.options.Source)
	if err != nil {
		return "", err
	}
	body, hash, err := a.cached(id, number, spec, text)
	if err != nil || body != "" {
		return body, err
	}
	if a.job != nil {
		return "", errBusy
	}
	if strings.TrimSpace(text) == "" {
		return "", errors.New("이 쪽에 추출할 수 있는 글자가 없습니다.")
	}
	ctx, cancel := context.WithCancel(a.ctx)
	defer cancel()
	a.job = &translationJob{id: id, cancel: cancel}
	defer func() { a.job = nil }()
	return a.sendPage(ctx, id, number, spec, scanSections(text, false), hash)
}

// Caller holds a.mu. Release it only during the potentially slow CLI request.
func (a *App) sendPage(ctx context.Context, id string, number int, spec translationSpec, page pageSections, hash string) (string, error) {
	source, restore, _ := page.translationParts(number, !strings.HasPrefix(spec.scope, "region/"))
	if strings.TrimSpace(source) == "" {
		if page.hasBody() {
			a.unsaved = &pendingTranslation{id: id, page: number, service: spec.scope, hash: hash, body: page.text}
			return page.text, a.flushTranslation()
		}
		return page.text, nil
	}
	if a.isPrivate() {
		return "", errProtected
	}
	if ctx.Err() != nil {
		return "", errCancelled
	}
	a.mu.Unlock()
	var result string
	var err error
	if spec.options == (provider.Options{Source: "auto", Target: "ko"}) {
		result, err = a.translate(ctx, spec.service, source)
	} else {
		result, err = a.translateWith(ctx, spec.service, source, spec.options)
	}
	a.mu.Lock()
	if ctx.Err() != nil || a.db == nil {
		return "", errCancelled
	}
	if err != nil {
		return "", err
	}
	result = restore(spec.readingTerms(source, result))
	a.unsaved = &pendingTranslation{id: id, page: number, service: spec.scope, hash: hash, body: result}
	if err := a.flushTranslation(); err != nil {
		return "", err
	}
	return result, nil
}

func (a *App) StopTranslation() {
	a.lockReady()
	defer a.mu.Unlock()
	if a.job != nil {
		a.progress.Preview = nil
		a.job.cancel()
	}
}
