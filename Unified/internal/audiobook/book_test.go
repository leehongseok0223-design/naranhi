package audiobook

import (
	"context"
	"encoding/json"
	"errors"
	"math"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func example() Request {
	return Request{Voice: "F1", Language: "ko", Title: "연구 / 예시", Speed: 1, Clean: true,
		Text: "1장 첫 번째\n함께 읽습니다.\n2장 두 번째\n다시 듣습니다.\n참고문헌\n읽지 않을 문장입니다."}
}

func TestNarratorInput(t *testing.T) {
	if err := example().Validate(); err != nil {
		t.Fatal(err)
	}
	for _, change := range []func(*Request){
		func(r *Request) { r.Speed = math.NaN() }, func(r *Request) { r.Speed = 1.6 }, func(r *Request) { r.Language = "zz" },
		func(r *Request) { r.Voice = "../M1" }, func(r *Request) { r.Text = "\n " }, func(r *Request) { r.Text = strings.Repeat("A", 2<<20+1) },
	} {
		r := example()
		change(&r)
		if r.Validate() == nil {
			t.Fatal("invalid input accepted")
		}
	}
}

func TestInvalidRuntimeRemovesOnlyNewOutput(t *testing.T) {
	dir := t.TempDir()
	keep := filepath.Join(dir, "index.html")
	if err := os.WriteFile(keep, []byte("original"), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := Create(t.Context(), Runtime{}, example(), dir, nil); err == nil {
		t.Fatal("missing engine accepted")
	}
	entries, err := os.ReadDir(dir)
	data, readErr := os.ReadFile(keep)
	if err != nil || len(entries) != 1 || readErr != nil || string(data) != "original" {
		t.Fatal(entries, err, readErr)
	}
}

func TestReopenAndConstrainBook(t *testing.T) {
	dir := t.TempDir()
	const manifest = `{"id":"other","title":"논문","chapters":[{"title":"제목","file":"audio/01.mp3","seconds":12,"captions":[[0,"가",1],[5,"나",0]]}]}`
	write := func(s string) {
		if err := os.WriteFile(filepath.Join(dir, "manifest.json"), []byte(s), 0600); err != nil {
			t.Fatal(err)
		}
	}
	write(manifest)
	b, err := Open(dir)
	if err != nil || len(b.ID) != 64 || b.Folder != filepath.Base(dir) {
		t.Fatal(b, err)
	}
	if data, _ := json.Marshal(b); strings.Contains(string(data), filepath.Dir(dir)) {
		t.Fatal("exposed filesystem path")
	}
	for _, index := range []int{-1, 0, 1} {
		if _, err := b.Audio(index); err == nil {
			t.Fatal("missing audio accepted", index)
		}
	}
	folder := filepath.Join(dir, "audio")
	if err := os.Mkdir(folder, 0700); err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(folder, "01.mp3")
	if err := os.WriteFile(path, []byte("ID3x"), 0600); err != nil {
		t.Fatal(err)
	}
	if data, err := b.Audio(0); err != nil || data != "data:audio/mpeg;base64,SUQzeA==" {
		t.Fatal(data, err)
	}
	if err := os.Remove(path); err != nil {
		t.Fatal(err)
	}
	outside := filepath.Join(t.TempDir(), "elsewhere")
	if err := os.WriteFile(outside, []byte("ID3x"), 0600); err != nil {
		t.Fatal(err)
	}
	if os.Symlink(outside, path) == nil {
		if _, err := b.Audio(0); err == nil {
			t.Fatal("accepted link")
		}
	}
	for _, invalid := range []string{"{}", strings.Replace(manifest, "audio/01.mp3", "../private.mp3", 1),
		strings.Replace(manifest, `5,"나"`, `-1,"나"`, 1), strings.Replace(manifest, `"가"`, `{}`, 1)} {
		write(invalid)
		if _, err := Open(dir); err == nil {
			t.Fatal("invalid manifest accepted")
		}
	}
}

func TestLocalNarration(t *testing.T) {
	root := os.Getenv("NARANHI_AUDIO_TEST_ROOT")
	if root == "" {
		t.Skip("requires an already installed Supertonic runtime")
	}
	rt := Inspect(root)
	if !rt.Ready {
		t.Fatal(rt.Message)
	}
	parent := t.TempDir()
	existing := filepath.Join(parent, "오디오북 · 연구 _ 예시")
	if err := os.Mkdir(existing, 0700); err != nil {
		t.Fatal(err)
	}
	progress := Progress{}
	b, err := Create(t.Context(), rt, example(), parent, func(p Progress) { progress = p })
	if err != nil {
		t.Fatal(err)
	}
	if b.Folder != "오디오북 · 연구 _ 예시 (2)" {
		t.Fatal("previous book overwritten", b.Folder)
	}
	if len(b.Chapters) != 2 || progress.Total < 2 || progress.Done != progress.Total {
		t.Fatal(b, progress)
	}
	for i, c := range b.Chapters {
		data, err := b.Audio(i)
		if err != nil || len(data) < 1024 || c.Seconds < .2 {
			t.Fatal(i, err, len(data))
		}
	}
	content, err := os.ReadFile(filepath.Join(parent, b.Folder, "index.html"))
	if err != nil || !strings.Contains(string(content), "audio/02.mp3") {
		t.Fatal(err)
	}
	sample, err := Sample(t.Context(), rt, "M4", 1.2, "en")
	if err != nil || len(sample) < 1024 {
		t.Fatal(len(sample), err)
	}
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	_, err = Create(ctx, rt, example(), parent, func(Progress) { cancel() })
	if !errors.Is(err, context.Canceled) {
		t.Fatal("unexpected cancellation", err)
	}
	entries, err := os.ReadDir(parent)
	if err != nil || len(entries) != 2 {
		t.Fatal("cleanup", entries, err)
	}
}

func TestStudyPreviewAndAudioTogether(t *testing.T) {
	root := os.Getenv("NARANHI_AUDIO_TEST_ROOT")
	if root == "" {
		t.Skip("requires an already installed Supertonic runtime")
	}
	plan, err := Plan(t.Context(), root, example())
	if err != nil || len(plan) != 2 || !strings.Contains(plan[0].Text, "함께 읽습니다.") || strings.Contains(plan[1].Text, "참고문헌") {
		t.Fatal(plan, err)
	}
	r := example()
	r.Study = []*Study{{Pre: "누구와 함께할까요?", Summary: "함께 읽습니다.", Question: "무엇을 하나요?", Answer: "글을 읽습니다.", Evidence: "함께 읽습니다."}, nil}
	book, err := Create(t.Context(), Inspect(root), r, t.TempDir(), nil)
	if err != nil {
		t.Fatal(err)
	}
	if len(book.Chapters) != 4 || book.Chapters[0].File != "audio/01-pre.mp3" || book.Chapters[2].File != "audio/01-post.mp3" || book.Chapters[3].File != "audio/02.mp3" {
		t.Fatal(book)
	}
	captions := book.Chapters[2].Captions
	if captions[len(captions)-1][2] != float64(4) {
		t.Fatal("quiz answer visible early", captions)
	}
}
