package main

import (
	_ "embed"
	"encoding/json"
	"errors"
	"net/url"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"sync"
	"unicode"

	"golang.org/x/text/unicode/norm"
	"naranhi/unified/internal/library"
)

// 한국연구재단 KCI인용지수정보 2025-08-25 (이용허락범위 제한 없음).
// https://www.data.go.kr/data/3049380/fileData.do
// CSV (CP949), columns 1–5: ISSN, journal names, issuing organizations.
// Convert valid nonempty ISSNs to XXXX-XXXX, flatten whitespace, sort by
// ISSN. Only use this directory to resolve names, never as paper results.
//
//go:embed discover_kci.tsv
var journalDirectory string

func searchKey(text string) string {
	return strings.Map(func(c rune) rune {
		if unicode.IsLetter(c) || unicode.IsDigit(c) {
			return unicode.ToLower(c)
		}
		return -1
	}, norm.NFC.String(text))
}

var journalIndex = sync.OnceValue(func() map[string][]string {
	index := map[string][]string{}
	for row := range strings.SplitSeq(journalDirectory, "\n") {
		columns := strings.Split(row, "\t")
		for _, name := range columns[1:] {
			key := searchKey(name)
			if key != "" && !slices.Contains(index[key], columns[0]) {
				index[key] = append(index[key], columns[0])
			}
		}
	}
	return index
})

var issnPattern = regexp.MustCompile(`(?i)^(?:issn\s*:?\s*)?([0-9]{4})-?([0-9]{3}[0-9x])$`)

func journalIDs(term string, explicit bool) []string {
	if m := issnPattern.FindStringSubmatch(term); m != nil {
		code := strings.ToUpper(m[1] + m[2])
		sum := 0
		for i, c := range code {
			n := int(c - '0')
			if c == 'X' {
				n = 10
			}
			sum += n * (8 - i)
		}
		if sum%11 == 0 {
			return []string{code[:4] + "-" + code[4:]}
		}
	}
	key := searchKey(term)
	// "인공지능 연구" describes a topic even though removing the space
	// would turn it into the registered name of a single journal.
	looksLikeJournal := strings.HasSuffix(key, "학회") || strings.HasSuffix(key, "학회지") ||
		(strings.HasSuffix(key, "연구") && len(strings.Fields(term)) == 1) || strings.HasSuffix(key, "학보") ||
		strings.Contains(key, "journalof") || strings.Contains(key, "society") || strings.Contains(key, "association")
	if key == "" || !explicit && !looksLikeJournal {
		return nil
	}
	ids := journalIndex()[key]
	if len(ids) == 0 && !strings.HasPrefix(key, "한국") && !strings.HasPrefix(key, "대한") && strings.HasSuffix(key, "학회") {
		ids = journalIndex()["한국"+key]
		if len(ids) == 0 {
			ids = journalIndex()["대한"+key]
		}
	}
	if len(ids) == 0 && strings.Contains(key, "societyfor") {
		ids = journalIndex()[strings.Replace(key, "societyfor", "societyof", 1)]
	}
	return ids[:min(len(ids), 24)]
}

func resolveJournal(c Criteria) (Criteria, []string) {
	if c.Journal != "" {
		if ids := journalIDs(c.Journal, true); len(ids) > 0 {
			c.Journal = ""
			return c, ids
		}
		return c, nil
	}
	if c.Keyword {
		return c, nil
	}
	if ids := journalIDs(c.Query, false); len(ids) > 0 {
		c.Query = ""
		return c, ids
	}
	if name, query, ok := strings.Cut(c.Query, " "); ok && !strings.HasSuffix(searchKey(name), "연구") {
		if ids := journalIDs(name, false); len(ids) > 0 {
			c.Query = query
			return c, ids
		}
	}
	return c, nil
}

// Crossref can index the parts of Korean compounds separately. Try a
// single extra spelling on empty results without removing any search terms.
var topicCompound = regexp.MustCompile(`^([가-힣]{2,})(에너지|데이터|시스템|서비스|산업|연구|분석|교육|기술|학습|평가|정책|설계|개발|효과|동향|변화|전략|관리|모형|모델|이론|과학|기후|경제|사회|환경|건강|복지|문화|역사|심리|경영|의학|치료|공학)$`)

func spacedTopic(c Criteria) (Criteria, bool) {
	field := &c.Query
	if c.Query == "" {
		field = &c.Title
	}
	parts := topicCompound.FindStringSubmatch(norm.NFC.String(*field))
	if parts == nil {
		return c, false
	}
	*field = parts[1] + " " + parts[2]
	return c, true
}

func matchesCriteria(w Work, c Criteria) bool {
	m := w.Metadata
	if c.Open && w.PDF == "" || c.From != "" && m.Year < c.From || c.To != "" && (m.Year == "" || m.Year > c.To) {
		return false
	}
	if c.Title != "" && !strings.Contains(searchKey(m.Title), searchKey(c.Title)) {
		return false
	}
	if c.Journal != "" && !strings.Contains(searchKey(m.Journal), searchKey(c.Journal)) {
		return false
	}
	if c.Author != "" {
		for author := range strings.SplitSeq(m.Authors, "\n") {
			name := searchKey(author)
			if strings.Contains(name, searchKey(c.Author)) {
				return true
			}
			if fields := strings.Fields(c.Author); len(fields) > 1 {
				matches := true
				for _, part := range fields {
					if !strings.Contains(name, searchKey(part)) {
						matches = false
						break
					}
				}
				if matches {
					return true
				}
			}
		}
		return false
	}
	return true
}

type alexLocation struct {
	Source struct {
		Name string `json:"display_name"`
	} `json:"source"`
	PDF     string `json:"pdf_url"`
	Landing string `json:"landing_page_url"`
	Open    bool   `json:"is_oa"`
}

type alexRecord struct {
	ID, Title, DOI string
	Year           int `json:"publication_year"`
	Authorships    []struct {
		Author struct {
			Name string `json:"display_name"`
		}
		Raw string `json:"raw_author_name"`
	}
	Primary alexLocation `json:"primary_location"`
	Best    alexLocation `json:"best_oa_location"`
	Biblio  struct {
		Volume, Issue string
		First         string `json:"first_page"`
		Last          string `json:"last_page"`
	}
}

func (r alexRecord) work() Work {
	b := r.Biblio
	m := library.Metadata{Title: firstString([]string{r.Title}), DOI: doi(r.DOI), Journal: flatten(r.Primary.Source.Name), Issue: b.Issue, Volume: b.Volume, Pages: b.First}
	if b.First != "" && b.Last != "" && b.Last != b.First {
		m.Pages += "-" + b.Last
	}
	if r.Year >= 1000 && r.Year <= 2200 {
		m.Year = strconv.Itoa(r.Year)
	}
	var names []string
	for _, a := range r.Authorships {
		name := flatten(a.Author.Name)
		if name == "" {
			name = flatten(a.Raw)
		}
		if name != "" {
			names = append(names, name)
		}
	}
	m.Authors = strings.Join(names, "\n")
	w := Work{Metadata: m, Source: "OpenAlex"}
	if m.DOI != "" {
		w.URL = "https://doi.org/" + m.DOI
	} else if publicURL(r.Primary.Landing) {
		w.URL = r.Primary.Landing
	} else if publicURL(r.ID) {
		w.URL = r.ID
	}
	for _, l := range []alexLocation{r.Best, r.Primary} {
		if l.Open && publicURL(l.PDF) {
			w.PDF = l.PDF
			break
		}
	}
	return w
}

const alexFields = "id,doi,title,authorships,primary_location,publication_year,biblio,best_oa_location"

func lookupAlexDOI(id string, fetch workFetch) (Work, error) {
	data, err := fetch("https://api.openalex.org/works/https://doi.org/"+url.PathEscape(id)+"?select="+alexFields+",abstract_inverted_index", 4<<20)
	if err != nil {
		return Work{}, err
	}
	var result relatedRecord
	if json.Unmarshal(data, &result) != nil || !strings.EqualFold(doi(result.DOI), id) || firstString([]string{result.Title}) == "" {
		return Work{}, errors.New("OpenAlex에서 일치하는 DOI를 찾을 수 없습니다.")
	}
	w := result.work()
	w.Preview = result.preview()
	return w, nil
}

func searchOpenAlex(c Criteria, ids []string, fetch workFetch) ([]Work, error) {
	values := url.Values{"per_page": {"35"}, "select": {alexFields + ",abstract_inverted_index"}}
	query := flatten(strings.Join([]string{c.Query, c.Title, c.Author, c.Journal}, " "))
	if query != "" {
		values.Set("search", query)
	} else {
		values.Set("sort", "publication_date:desc")
	}
	var filters []string
	if len(ids) > 0 {
		filters = append(filters, "primary_location.source.issn:"+strings.Join(ids, "|"))
	}
	if c.From != "" {
		filters = append(filters, "from_publication_date:"+c.From+"-01-01")
	}
	if c.To != "" {
		filters = append(filters, "to_publication_date:"+c.To+"-12-31")
	}
	if c.Open {
		filters = append(filters, "has_pdf_url:true")
	}
	if len(filters) > 0 {
		values.Set("filter", strings.Join(filters, ","))
	}
	data, err := fetch("https://api.openalex.org/works?"+values.Encode(), 8<<20)
	if err != nil {
		return nil, err
	}
	var response struct{ Results []relatedRecord }
	if json.Unmarshal(data, &response) != nil || response.Results == nil {
		return nil, errors.New("OpenAlex 검색 결과를 해석할 수 없습니다.")
	}
	var works []Work
	for _, r := range response.Results {
		if w := r.work(); w.URL != "" && matchesCriteria(w, c) {
			w.Preview = r.preview()
			works = append(works, w)
		}
	}
	return works, nil
}
