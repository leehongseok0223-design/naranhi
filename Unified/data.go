package main

import (
	"encoding/json"
	"errors"
	"math"
	"regexp"
	"strings"
)

func (a *App) InitializeLibrary() error {
	a.lockReady()
	defer a.mu.Unlock()
	if a.db == nil {
		return errLibrary
	}
	return a.db.Initialize()
}

func (a *App) LoadData(scope, id string) (string, error) {
	a.lockReady()
	defer a.mu.Unlock()
	if a.db == nil {
		return "", errLibrary
	}
	return a.db.Data(scope, id)
}

func (a *App) SaveData(scope, id, body string) error {
	if scope == "marks" {
		return errors.New("표시 저장 기능을 이용해 주세요.")
	}
	a.lockReady()
	defer a.mu.Unlock()
	if a.db == nil {
		return errLibrary
	}
	return a.db.SetData(scope, id, body)
}

func (a *App) Usage(id string) (int64, error) {
	a.lockReady()
	defer a.mu.Unlock()
	if a.db == nil {
		return 0, errLibrary
	}
	return a.db.Usage(id)
}

type Mark struct {
	ID             string      `json:"id"`
	Page           int         `json:"page"`
	Text           string      `json:"text"`
	Side           string      `json:"side"`
	Format         string      `json:"format,omitempty"`
	TranslationKey string      `json:"translationKey,omitempty"`
	Kind           string      `json:"kind"`
	Color          string      `json:"color"`
	Image          string      `json:"image,omitempty"`
	Rects          [][]float64 `json:"rects"`
}

var markHash = regexp.MustCompile("^[a-f0-9]{64}$")

// Local fallback for desktop WebViews without SubtleCrypto.
func (a *App) MarkTranslationKey(text string) string {
	return digest([]byte(text))
}

func (a *App) Marks(id string) ([]Mark, error) {
	data, err := a.LoadData("marks", id)
	if err != nil {
		return nil, err
	}
	marks := []Mark{}
	if data != "" {
		err = json.Unmarshal([]byte(data), &marks)
	}
	return marks, err
}
func (a *App) SaveMarks(id string, marks []Mark) error {
	a.lockReady()
	defer a.mu.Unlock()
	if a.db == nil {
		return errLibrary
	}
	p, err := a.db.Get(id)
	if err != nil {
		return err
	}
	invalid := errors.New("표시의 쪽이나 위치를 확인해 주세요.")
	ids := map[string]bool{}
	for _, m := range marks {
		if ids[m.ID] || m.ID == "" || m.Page < 1 || m.Page > p.Pages ||
			(m.Side != "original" && m.Side != "translated") ||
			(m.TranslationKey != "" && (m.Side != "translated" || !markHash.MatchString(m.TranslationKey))) ||
			(m.Image != "" && !strings.HasPrefix(m.Image, "data:image/png;base64,")) {
			return invalid
		}
		ids[m.ID] = true
		switch m.Kind {
		case "highlight", "underline", "strike", "area":
		default:
			return invalid
		}
		for _, r := range m.Rects {
			if len(r) != 4 {
				return invalid
			}
			for _, x := range r {
				if math.IsNaN(x) || x < 0 || x > 1.001 {
					return invalid
				}
			}
		}
	}
	if marks == nil {
		marks = []Mark{}
	}
	data, err := json.Marshal(marks)
	if err != nil {
		return err
	}
	return a.db.SetData("marks", id, string(data))
}
