package audiobook

import (
	"bytes"
	"context"
	"crypto/sha256"
	"embed"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"strings"
	"unicode"
	"unicode/utf8"
)

// Only the reviewed narrator ships with the application. No user-provided
// scripts, commands or player HTML are executed by the WebView.
//
//go:embed engine
var engine embed.FS

type Request struct {
	Title    string   `json:"title"`
	Text     string   `json:"text"`
	Voice    string   `json:"voice"`
	Language string   `json:"language"`
	Speed    float64  `json:"speed"`
	Clean    bool     `json:"clean"`
	Sample   bool     `json:"sample"`
	Study    []*Study `json:"study,omitempty"`
}

type Progress struct {
	Done    int    `json:"done"`
	Total   int    `json:"total"`
	Chapter string `json:"chapter"`
}

type Chapter struct {
	Title    string  `json:"title"`
	File     string  `json:"file"`
	Seconds  float64 `json:"seconds"`
	Captions [][]any `json:"captions"`
}

type Book struct {
	ID       string    `json:"id"`
	Title    string    `json:"title"`
	Folder   string    `json:"folder"`
	Chapters []Chapter `json:"chapters"`
	dir      string
}

var (
	voice      = regexp.MustCompile(`^[FM][1-5]$`)
	errInvalid = errors.New("나란히 오디오북 폴더에서 manifest.json과 audio 폴더를 확인해 주세요.")
	errWrite   = errors.New("오디오북을 저장하지 못했습니다. 쓰기 권한과 여유 공간을 확인해 주세요.")
)

func (r Request) Validate() error {
	if !voice.MatchString(r.Voice) || !(r.Speed >= .8 && r.Speed <= 1.5) {
		return errors.New("목소리와 낭독 속도를 확인해 주세요.")
	}
	switch r.Language {
	case "ko", "en", "ja", "de", "fr", "es", "pt", "it", "ru", "vi", "auto":
	default:
		return errors.New("낭독 언어를 확인해 주세요.")
	}
	if strings.TrimSpace(r.Text) == "" || strings.TrimSpace(r.Title) == "" || strings.ContainsRune(r.Text, 0) {
		return errors.New("읽을 제목과 본문을 확인해 주세요.")
	}
	if len(r.Text) > 2<<20 || utf8.RuneCountInString(r.Title) > 300 {
		return errors.New("낭독 원고가 너무 깁니다. 범위를 나눠 주세요.")
	}
	return nil
}

func run(ctx context.Context, rt Runtime, r Request, dir string, progress func(Progress)) error {
	if !rt.Ready {
		return errors.New("먼저 오디오북 낭독 도구를 준비해 주세요.")
	}
	tmp, err := os.MkdirTemp("", "naranhi-voice-")
	if err != nil {
		return errWrite
	}
	defer os.RemoveAll(tmp)
	if err = os.CopyFS(tmp, engine); err != nil {
		return errWrite
	}
	// The document travels through stdin, never command-line arguments or
	// the package installer. -I keeps Python isolated from the working folder.
	body, err := json.Marshal(r)
	if err != nil {
		return err
	}
	cmd := PythonCommand(ctx, rt.Python, filepath.Join(tmp, "engine", "narrate.py"), rt.Model, dir)
	cmd.Dir = tmp
	cmd.Stdin = bytes.NewReader(body)
	var log bytes.Buffer
	cmd.Stderr = &log
	out, err := cmd.StdoutPipe()
	if err != nil || cmd.Start() != nil {
		return errors.New("낭독 도구를 시작하지 못했습니다. Python 설치를 확인해 주세요.")
	}
	decoder := json.NewDecoder(out)
	for {
		var p Progress
		err = decoder.Decode(&p)
		if err != nil {
			break
		}
		if progress != nil {
			progress(p)
		}
	}
	if err != io.EOF {
		_ = cmd.Process.Kill()
	}
	waitErr := cmd.Wait()
	if ctx.Err() != nil {
		return ctx.Err()
	}
	if waitErr != nil || err != io.EOF {
		lines := strings.Split(strings.TrimSpace(log.String()), "\n")
		message := strings.TrimSpace(lines[len(lines)-1])
		if message != "" && len(message) < 600 {
			return errors.New(message)
		}
		return errors.New("음성을 만들지 못했습니다. 모델과 원고를 확인해 주세요.")
	}
	return nil
}

// Make one new directory for each export. A failed or cancelled request
// only removes its own output. Existing books are never replaced.
func Create(ctx context.Context, rt Runtime, r Request, parent string, progress func(Progress)) (*Book, error) {
	r.Sample = false
	if err := r.Validate(); err != nil {
		return nil, err
	}
	name := strings.Map(func(c rune) rune {
		if unicode.IsControl(c) || unicode.Is(unicode.Bidi_Control, c) || strings.ContainsRune(`/\:*?"<>|`, c) {
			return '_'
		}
		return c
	}, r.Title)
	chars := []rune(name)
	name = strings.TrimSpace(string(chars[:min(42, len(chars))]))
	dir, err := os.MkdirTemp(parent, ".naranhi-audio-")
	if err != nil {
		return nil, errWrite
	}
	complete := false
	defer func() {
		if !complete {
			os.RemoveAll(dir)
		}
	}()
	if err = run(ctx, rt, r, dir, progress); err != nil {
		return nil, err
	}
	book, err := Open(dir)
	if err != nil {
		return nil, err
	}
	if ctx.Err() != nil {
		return nil, ctx.Err()
	}
	// Publish only after all tracks and metadata are ready. A directory
	// cannot replace another directory with os.Rename on supported systems.
	base := "오디오북 · " + strings.TrimRight(name, ". ")
	for n := 1; n <= 1000; n++ {
		target := base
		if n > 1 {
			target += fmt.Sprintf(" (%d)", n)
		}
		dest := filepath.Join(parent, target)
		if _, err := os.Lstat(dest); err == nil {
			continue
		}
		if err := os.Rename(dir, dest); err != nil {
			if _, found := os.Lstat(dest); found == nil {
				continue
			}
			return nil, errWrite
		}
		book.dir, book.Folder = dest, target
		complete = true
		return book, nil
	}
	return nil, errWrite
}

func Sample(ctx context.Context, rt Runtime, voice string, speed float64, language string) (string, error) {
	text := map[string]string{
		"ko": "나란히에서 논문을 들으며, 중요한 문장을 다시 살펴보세요.",
		"en": "Listen to your paper and revisit the sentences that matter to you.",
		"ja": "論文を聞きながら、大切な文章をもう一度確認しましょう。",
		"de": "Hören Sie sich den Artikel an und wiederholen Sie wichtige Sätze.",
		"fr": "Écoutez cet article et revenez sur les phrases importantes.",
		"es": "Escucha el artículo y vuelve a las frases importantes.",
		"pt": "Ouça o artigo e reveja as frases importantes.",
		"it": "Ascolta l'articolo e ripassa le frasi più importanti.",
		"ru": "Послушайте статью и вернитесь к важным предложениям.",
		"vi": "Hãy nghe bài viết và xem lại những câu quan trọng.",
	}
	if language == "auto" {
		language = "ko"
	}
	r := Request{Title: "목소리 미리 듣기", Text: text[language], Voice: voice, Speed: speed, Language: language, Sample: true}
	if err := r.Validate(); err != nil {
		return "", err
	}
	dir, err := os.MkdirTemp("", "naranhi-sample-")
	if err != nil {
		return "", errWrite
	}
	defer os.RemoveAll(dir)
	if err = run(ctx, rt, r, dir, func(Progress) {}); err != nil {
		return "", err
	}
	return mp3(dir, "audio/01.mp3")
}

func readFile(dir, name string, limit int64) ([]byte, error) {
	root, err := os.OpenRoot(dir)
	if err != nil {
		return nil, errInvalid
	}
	defer root.Close()
	fi, err := root.Lstat(name)
	if err != nil || !fi.Mode().IsRegular() || fi.Size() < 1 || fi.Size() > limit {
		return nil, errInvalid
	}
	f, err := root.Open(name)
	if err != nil {
		return nil, errInvalid
	}
	defer f.Close()
	data, err := io.ReadAll(io.LimitReader(f, limit+1))
	if err != nil || int64(len(data)) > limit {
		return nil, errInvalid
	}
	return data, nil
}

// Previously exported folders are untrusted. Only accept the numbered MP3
// layout we write, and derive the resume key from the manifest ourselves.
func Open(dir string) (*Book, error) {
	data, err := readFile(dir, "manifest.json", 12<<20)
	if err != nil {
		return nil, err
	}
	var manifest struct {
		Title    string `json:"title"`
		Chapters []struct {
			Chapter
			Pre  *Chapter `json:"pre"`
			Post *Chapter `json:"post"`
		} `json:"chapters"`
	}
	if json.Unmarshal(data, &manifest) != nil || strings.TrimSpace(manifest.Title) == "" || len(manifest.Title) > 2048 || len(manifest.Chapters) == 0 || len(manifest.Chapters) > 9999 {
		return nil, errInvalid
	}
	b := Book{Title: manifest.Title}
	for n, c := range manifest.Chapters {
		prefix := fmt.Sprintf("audio/%02d", n+1)
		if !validChapter(&c.Chapter, prefix+".mp3") {
			return nil, errInvalid
		}
		if c.Pre != nil || c.Post != nil {
			if !validChapter(c.Pre, prefix+"-pre.mp3") || !validChapter(c.Post, prefix+"-post.mp3") {
				return nil, errInvalid
			}
			c.Pre.Title = c.Title + " · " + c.Pre.Title
			c.Post.Title = c.Title + " · " + c.Post.Title
			b.Chapters = append(b.Chapters, *c.Pre, c.Chapter, *c.Post)
		} else {
			b.Chapters = append(b.Chapters, c.Chapter)
		}
	}
	b.dir = dir
	b.ID = fmt.Sprintf("%x", sha256.Sum256(data))
	b.Folder = filepath.Base(dir)
	return &b, nil
}

func validChapter(c *Chapter, expected string) bool {
	if c == nil || c.File != expected || c.Seconds <= 0 || len(c.Title) > 1024 || len(c.Captions) == 0 || len(c.Captions) > 500 {
		return false
	}
	prev := 0.
	for _, cap := range c.Captions {
		if len(cap) != 3 {
			return false
		}
		start, ok := cap[0].(float64)
		_, hasText := cap[1].(string)
		_, hasFlag := cap[2].(float64)
		if !ok || !hasText || !hasFlag || start < prev || start > c.Seconds {
			return false
		}
		prev = start
	}
	return true
}

func mp3(dir, name string) (string, error) {
	data, err := readFile(dir, filepath.FromSlash(name), 16<<20)
	if err != nil || len(data) < 4 || (!bytes.HasPrefix(data, []byte("ID3")) && !(data[0] == 0xff && data[1]&0xe0 == 0xe0)) {
		return "", errors.New("장별 MP3 파일을 찾거나 읽을 수 없습니다. audio 폴더를 확인해 주세요.")
	}
	return "data:audio/mpeg;base64," + base64.StdEncoding.EncodeToString(data), nil
}

func (b *Book) Audio(index int) (string, error) {
	if index < 0 || index >= len(b.Chapters) {
		return "", errInvalid
	}
	return mp3(b.dir, b.Chapters[index].File)
}

// Show the selected directory without opening any HTML from an imported book.
func (b *Book) Reveal() error {
	path := filepath.Join(b.dir, "manifest.json")
	if st, err := os.Lstat(path); err != nil || !st.Mode().IsRegular() {
		return errInvalid
	}
	if runtime.GOOS == "windows" {
		return exec.Command(filepath.Join(os.Getenv("SystemRoot"), "explorer.exe"), "/select,", path).Start()
	}
	return exec.Command("/usr/bin/open", "-R", path).Start()
}
