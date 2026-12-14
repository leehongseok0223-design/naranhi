package main

import (
	"context"
	"encoding/json"
	"errors"
	"strings"

	"naranhi/unified/internal/ocr"
	"naranhi/unified/internal/pdf"
	"naranhi/unified/internal/provider"
)

type Region struct {
	Key         string        `json:"key"`
	Area        pdf.Area      `json:"area"`
	Text        string        `json:"text"`
	OCR         bool          `json:"ocr"`
	Forced      bool          `json:"forced"`
	Translation string        `json:"translation,omitempty"`
	Boxes       []scanBox     `json:"boxes,omitempty"`
	Labels      []FigureLabel `json:"labels,omitempty"`
}

type FigureLabel struct {
	Area   pdf.Area `json:"area"`
	Source string   `json:"source"`
	Text   string   `json:"text,omitempty"`
}

var errRegion = errors.New("원문에서 읽을 영역을 다시 선택해 주세요.")
var wholePage = pdf.Area{Width: 1, Height: 1}

func regionKey(r pdf.Area, force bool) string {
	b, _ := json.Marshal([]any{r, force})
	return digest(b)
}

func regionSourceScope(language string) string { return "region-source/v1/" + language }

// Make OCR of a fully scanned page available in the normal translation pane.
// Other selections can never replace the page or a different area.
func regionTarget(r Region, spec translationSpec, fullScan bool) (translationSpec, string) {
	if !fullScan || r.Area != wholePage {
		spec.scope = "region/" + spec.scope
	}
	return spec, digest([]byte("en-ko/v1\n" + r.Text))
}

func (a *App) readRegion(id string, number int, key, language string) (Region, error) {
	body, err := a.db.Translation(id, number, regionSourceScope(language), key)
	if err != nil {
		return Region{}, errLibrary
	}
	if body == "" {
		return Region{}, nil
	}
	var r Region
	if json.Unmarshal([]byte(body), &r) != nil || !r.Area.Valid() || r.Key != key || regionKey(r.Area, r.Forced) != key || strings.TrimSpace(r.Text) == "" {
		return Region{}, errRegion
	}
	return r, nil
}

func (a *App) pageSource(id string, number int, text, language string) (string, error) {
	if a.db == nil {
		return "", errLibrary
	}
	if strings.TrimSpace(text) != "" {
		return text, nil
	}
	for _, force := range []bool{true, false} {
		r, err := a.readRegion(id, number, regionKey(wholePage, force), language)
		if err != nil || r.Text != "" {
			return r.Text, err
		}
	}
	return "", nil
}

func (a *App) RegionHistory(id string, number int, opts provider.Options) ([]Region, error) {
	opts, err := opts.Normalize()
	if err != nil {
		return nil, err
	}
	a.lockReady()
	defer a.mu.Unlock()
	if a.db == nil || id == "" || id != a.current || number != a.page {
		return nil, errRegion
	}
	records, err := a.db.RegionSources(id, number, regionSourceScope(opts.Source))
	if err != nil {
		return nil, errLibrary
	}
	result := []Region{}
	for _, value := range records {
		var r Region
		if json.Unmarshal([]byte(value), &r) == nil && r.Area.Valid() && r.Key == regionKey(r.Area, r.Forced) {
			if len([]rune(r.Text)) > 72 {
				r.Text = string([]rune(r.Text)[:72]) + "…"
			}
			result = append(result, r)
		}
	}
	return result, nil
}

// Only text extracted on this device crosses into the provider client. The
// renderer passes coordinates, never image data, filesystem paths or prompts.
func (a *App) ExtractRegion(id string, number int, box pdf.Area, force bool, service string, opts provider.Options) (Region, error) {
	spec, err := newSpec(service, opts)
	if err != nil {
		return Region{}, err
	}
	a.lockReady()
	defer a.mu.Unlock()
	if a.db == nil || a.engine == nil || id == "" || id != a.current || number != a.page || !box.Valid() {
		return Region{}, errRegion
	}
	r, err := a.captureRegion(a.ctx, id, number, box, force, spec.options.Source, true)
	if err != nil {
		return Region{}, err
	}
	target, hash := regionTarget(r, spec, a.text == "")
	r.Translation, err = a.db.Translation(id, number, target.scope, hash)
	if err != nil {
		return Region{}, errLibrary
	}
	return r, nil
}

// Called with a.mu held. Background scans stay bound to the document and
// page being processed while allowing the reader to move elsewhere.
func (a *App) captureRegion(ctx context.Context, id string, number int, box pdf.Area, force bool, language string, foreground bool) (Region, error) {
	key := regionKey(box, force)
	r, err := a.readRegion(id, number, key, language)
	if err != nil {
		return Region{}, err
	}
	if r.Text == "" {
		engine := a.engine
		text, image, err := engine.Region(number, box, force)
		if err != nil {
			return Region{}, errRegion
		}
		useOCR := len(image) > 0
		if useOCR {
			a.mu.Unlock()
			var result ocr.Result
			result, err = a.readOCR(ctx, image, language)
			a.mu.Lock()
			if err != nil {
				// A blank scan must not block the remaining pages. The manual OCR
				// action still reports the original platform error for troubleshooting.
				if !foreground && ctx.Err() == nil {
					return Region{}, nil
				}
				return Region{}, err
			}
			if a.db == nil || engine != a.engine || a.current != id || (foreground && a.page != number) || ctx.Err() != nil {
				return Region{}, errRegion
			}
			text = result.Text
			if box == wholePage {
				r.Boxes = scanBoxes(image, result.Lines)
			}
			figures, native := engine.Figures(number)
			r.Labels = figureCandidates(image, box, result.Lines, figures, native)
		}
		if strings.TrimSpace(text) == "" || len(text) > 128<<10 {
			return Region{}, errRegion
		}
		r = Region{Key: key, Area: box, Text: text, OCR: useOCR, Forced: force, Labels: r.Labels, Boxes: r.Boxes}
		data, _ := json.Marshal(r)
		if err := a.db.SaveTranslation(id, number, regionSourceScope(language), key, string(data)); err != nil {
			return Region{}, errLibrary
		}
	}
	return r, nil
}

func (a *App) TranslateRegion(id string, number int, key, service string, opts provider.Options) (string, error) {
	spec, err := newSpec(service, opts)
	if err != nil {
		return "", err
	}
	a.lockReady()
	defer a.mu.Unlock()
	if a.db == nil || id == "" || id != a.current || number != a.page || len(key) != 64 {
		return "", errRegion
	}
	r, err := a.readRegion(id, number, key, spec.options.Source)
	if err != nil || r.Text == "" {
		return "", errRegion
	}
	if err := a.flushTranslation(); err != nil {
		return "", err
	}
	target, hash := regionTarget(r, spec, a.text == "")
	body, err := a.db.Translation(id, number, target.scope, hash)
	if err != nil {
		return "", errLibrary
	}
	if body != "" {
		return body, nil
	}
	if a.job != nil {
		return "", errors.New("전체 번역을 일시정지하거나 진행 중인 번역이 끝난 뒤 다시 시도해 주세요.")
	}
	ctx, cancel := context.WithCancel(a.ctx)
	defer cancel()
	a.job = &translationJob{id: id, cancel: cancel}
	defer func() { a.job = nil }()
	return a.sendPage(ctx, id, number, target, scanSections(r.Text, false), hash)
}
