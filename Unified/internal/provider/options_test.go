package provider

import (
	"context"
	"errors"
	"strings"
	"testing"
)

func TestOptionsAndPlainText(t *testing.T) {
	for _, o := range []Options{{Target: "auto"}, {Target: "ko", Source: "ko"}, {Glossary: "invalid"}, {Glossary: "a=b\na=c"}, {Glossary: strings.Repeat("a", 8200)}} {
		if _, err := o.Normalize(); err == nil {
			t.Fatalf("invalid options accepted %.100q", o.Glossary)
		}
	}
	o, err := (Options{Target: "ja", Glossary: "Activities = 活動\nSecret = private"}).Normalize()
	if err != nil {
		t.Fatal(err)
	}
	p := o.prompt("activities and \"quoted\" words")
	for _, required := range []string{"학술지명과 저자명", "참고문헌 목록", "원문 그대로", "논문 제목", "초록", "표 안의 문구", "그림과 표의 캡션", "반드시 번역"} {
		if !strings.Contains(p, required) {
			t.Errorf("missing translation instruction %q", required)
		}
	}
	if !strings.Contains(p, "일본어") || !strings.Contains(p, "活動") || strings.Contains(p, "private") || !strings.Contains(p, `\"quoted\"`) {
		t.Fatal("incorrect or overbroad glossary")
	}
	c := client{func(string) string { return "mock" }, func(ctx context.Context, path, id, input string) ([]byte, error) {
		if input == "" {
			return []byte(codexStatus), nil
		}
		if input != "question" {
			return nil, errors.New("wrong prompt")
		}
		if _, ok := ctx.Deadline(); !ok {
			t.Error("missing request timeout")
		}
		return []byte("plain text"), nil
	}}
	if got, err := c.ask(t.Context(), chatGPT, "question"); got != "plain text" || err != nil {
		t.Fatal("plain response rejected")
	}
	if _, err := Ask(t.Context(), "forbidden", "ask"); err == nil {
		t.Fatal("invalid service accepted")
	}
	if _, err := Ask(t.Context(), chatGPT, strings.Repeat("x", maxPage+1)); err == nil {
		t.Fatal("oversized prompt accepted")
	}
}

func TestNoCustomSetup(t *testing.T) {
	for _, tc := range [][2]string{{"other", "login"}, {claude, "command"}, {chatGPT, "../setup"}, {"/bin/echo", "install"}} {
		if err := Configure(t.Context(), tc[0], tc[1]); err == nil {
			t.Error("unexpected setup command accepted")
		}
	}
}

func TestAgentivismGlossary(t *testing.T) {
	for _, tc := range []struct {
		opts Options
		text string
		want bool
	}{
		{Options{}, "Agentivism: a learning theory", true},
		{Options{Source: "en", Glossary: "agency=주체성"}, "AGENTIVISM and agency", true},
		{Options{}, "agent, agency, agentic, postagentivism, agentivisms", false},
		{Options{Target: "ja"}, "Agentivism", false},
		{Options{Source: "de"}, "Agentivism", false},
		{Options{Glossary: "agentivism = 사용자 용어"}, "Agentivism", false},
	} {
		o, err := tc.opts.Normalize()
		if err != nil {
			t.Fatal(err)
		}
		p := o.prompt(tc.text)
		for _, instruction := range []string{"사용자 용어집을 최우선", "통용되는 한국어", "새로 제안한 용어", "이론명", "처음", "음역", "괄호", "같은 음역", "표준 약어"} {
			if strings.Contains(p, instruction) != (o.Target == "ko") {
				t.Errorf("unexpected terminology guidance %q for %+v", instruction, o)
			}
		}
		if strings.Contains(p, "에이전티비즘") != tc.want {
			t.Errorf("unexpected default for %q with %+v", tc.text, o)
		}
		if strings.Contains(tc.opts.Glossary, "사용자 용어") && !strings.Contains(p, "사용자 용어") {
			t.Error("missing custom term")
		}
	}
}

func TestHumanAIInteraction(t *testing.T) {
	for _, term := range []string{"Human-AI interaction", "human–AI interactions", "Human‑AI Interaction", "Human AI interaction"} {
		opts, _ := (Options{}).Normalize()
		p := opts.GlossaryPrompt("Learning theory\n" + term + "\nAgentic AI")
		if !strings.Contains(p, "인간-AI 상호작용") || strings.Contains(p, "에이전티비즘") {
			t.Errorf("wrong keyword glossary for %q: %s", term, p)
		}
	}
	for _, opts := range []Options{{Target: "ja"}, {Source: "fr"}, {Glossary: "human-ai interaction=맞춤 용어"}} {
		o, _ := opts.Normalize()
		p := o.GlossaryPrompt("Human–AI interaction")
		if strings.Contains(p, "인간-AI 상호작용") || (opts.Glossary != "" && !strings.Contains(p, "맞춤 용어")) {
			t.Errorf("wrong glossary for %+v: %s", opts, p)
		}
	}
	o, _ := (Options{}).Normalize()
	if s := o.GlossaryPrompt("Human-AI interactional research\nAgentic AI"); s != "" {
		t.Errorf("matched unrelated words %s", s)
	}
}
