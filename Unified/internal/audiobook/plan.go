package audiobook

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"time"
)

// A plan is derived from local text before the model is loaded. Only the
// opt-in study workflow uses the prepared paragraphs outside of the worker.
type PlanChapter struct {
	Title string `json:"title"`
	Text  string `json:"text"`
	Count int    `json:"count"`
}

type Study struct {
	Pre      string `json:"pre"`
	Summary  string `json:"summary"`
	Question string `json:"question"`
	Answer   string `json:"answer"`
	Evidence string `json:"evidence"`
}

// Use the same filtering and chapter boundaries for preview, optional study
// prompts, and narration. The preview needs neither the model nor network.
func Plan(parent context.Context, root string, r Request) ([]PlanChapter, error) {
	if err := r.Validate(); err != nil {
		return nil, err
	}
	ctx, cancel := context.WithTimeout(parent, 20*time.Second)
	defer cancel()
	dir, err := os.MkdirTemp("", "naranhi-plan-")
	if err != nil {
		return nil, errWrite
	}
	defer os.RemoveAll(dir)
	for _, name := range []string{"narrate.py", "nd_text.py"} {
		source, err := engine.ReadFile("engine/" + name)
		if err != nil || os.WriteFile(filepath.Join(dir, name), source, 0600) != nil {
			return nil, errWrite
		}
	}
	r.Study = nil
	r.Sample = false
	data, err := json.Marshal(r)
	if err != nil {
		return nil, err
	}
	cmd := PythonCommand(ctx, venvPython(root), filepath.Join(dir, "narrate.py"), "--plan")
	cmd.Dir = dir
	cmd.Stdin = bytes.NewReader(data)
	output, err := cmd.Output()
	if ctx.Err() != nil {
		return nil, ctx.Err()
	}
	var chapters []PlanChapter
	if err != nil || json.Unmarshal(output, &chapters) != nil {
		return nil, errors.New("원고를 나누지 못했습니다. 글과 제외 설정, 낭독 도구를 확인해 주세요.")
	}
	if len(chapters) == 0 {
		return nil, errors.New("낭독할 문장이 없습니다. 원고와 제외 설정을 확인해 주세요.")
	}
	if len(chapters) > 9999 {
		return nil, errors.New("장이 너무 많습니다. 쪽 범위를 나눠 주세요.")
	}
	return chapters, nil
}
