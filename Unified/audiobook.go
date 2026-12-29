package main

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"sync"
	"time"

	"naranhi/unified/internal/audiobook"
	"naranhi/unified/internal/provider"

	wails "github.com/wailsapp/wails/v2/pkg/runtime"
)

// Only one installation or synthesis can run at a time. Don't hold the
// library lock while waiting for Python, the picker, or file I/O.
type audioJob struct {
	sync.Mutex
	cancel   context.CancelFunc
	done     chan struct{}
	external bool
	progress audiobook.Progress
	book     *audiobook.Book
	reading  *audiobook.ReadSession
	closed   bool
}

func (job *audioJob) begin(parent context.Context, external bool) (context.Context, func(), error) {
	job.Lock()
	defer job.Unlock()
	if parent.Err() != nil {
		return nil, nil, parent.Err()
	}
	if job.closed {
		return nil, nil, context.Canceled
	}
	if job.cancel != nil {
		return nil, nil, errors.New("진행 중인 오디오북 작업을 먼저 마쳐 주세요.")
	}
	job.stopReadingLocked()
	ctx, cancel := context.WithCancel(parent)
	job.cancel, job.external = cancel, external
	job.done = make(chan struct{})
	job.progress = audiobook.Progress{}
	return ctx, func() {
		cancel()
		job.Lock()
		job.cancel, job.external = nil, false
		close(job.done)
		job.done = nil
		job.progress = audiobook.Progress{}
		job.Unlock()
	}, nil
}

func (job *audioJob) stop(onlyExternal bool) {
	job.Lock()
	defer job.Unlock()
	if job.cancel != nil && (!onlyExternal || job.external) {
		job.cancel()
	}
}

// Give the worker time to exit and remove incomplete audio before the host
// disappears. A system dialog or an unavailable drive must not hang app quit.
func (job *audioJob) shutdown() {
	job.Lock()
	job.closed = true
	job.stopReadingLocked()
	done := job.done
	if job.cancel != nil {
		job.cancel()
	}
	job.Unlock()
	if done != nil {
		select {
		case <-done:
		case <-time.After(4 * time.Second):
		}
	}
}

func (job *audioJob) update(p audiobook.Progress) {
	job.Lock()
	job.progress = p
	job.Unlock()
}
func (a *App) CancelAudiobook() { a.audio.stop(false) }
func (a *App) AudiobookProgress() audiobook.Progress {
	a.audio.Lock()
	defer a.audio.Unlock()
	return a.audio.progress
}

type AudioStatus struct {
	Ready    bool   `json:"ready"`
	HasModel bool   `json:"hasModel"`
	Private  bool   `json:"private"`
	Message  string `json:"message"`
}

func audioRoot() (string, error) {
	root, err := os.UserConfigDir()
	if err != nil || !filepath.IsAbs(root) {
		return "", errors.New("사용자 설정 폴더를 열 수 없습니다.")
	}
	// Keep the runtime independent of library backups and cloud drives.
	return filepath.Join(root, "NaranhiAudio"), nil
}

func (a *App) AudiobookStatus() (AudioStatus, error) {
	root, err := audioRoot()
	if err != nil {
		return AudioStatus{}, err
	}
	rt := audiobook.Inspect(root)
	return AudioStatus{rt.Ready, rt.Model != "", a.isPrivate(), rt.Message}, nil
}

func (a *App) SetupAudiobook() error {
	ctx, end, err := a.audio.begin(a.appContext(), true)
	if err != nil {
		return err
	}
	defer end()
	if a.isPrivate() {
		return blocked
	}
	root, err := audioRoot()
	if err != nil {
		return err
	}
	_, err = audiobook.Setup(ctx, root, func(step string) {
		a.audio.update(audiobook.Progress{Chapter: step})
	})
	return err
}

func (a *App) SampleAudiobook(voice string, speed float64, language string) (string, error) {
	ctx, end, err := a.audio.begin(a.appContext(), false)
	if err != nil {
		return "", err
	}
	defer end()
	root, err := audioRoot()
	if err != nil {
		return "", err
	}
	return audiobook.Sample(ctx, audiobook.Inspect(root), voice, speed, language)
}

// Live reading is local, including in privacy mode. Only the initial sentence
// loads the model. A queued prefetch shares the same process and cancel scope.
func (a *App) ReadAloud(text, voice, language string) (string, error) {
	root, err := audioRoot()
	if err != nil {
		return "", err
	}
	ctx := a.appContext()
	job := &a.audio
	job.Lock()
	if job.closed || ctx.Err() != nil {
		job.Unlock()
		return "", context.Canceled
	}
	if job.cancel != nil {
		job.Unlock()
		return "", errors.New("진행 중인 오디오북 작업을 먼저 마쳐 주세요.")
	}
	if job.reading == nil || !job.reading.Active() {
		job.reading = audiobook.NewReadSession(ctx, root)
	}
	session := job.reading
	job.Unlock()
	return session.Read(text, voice, language)
}

func (job *audioJob) stopReadingLocked() {
	if job.reading != nil {
		job.reading.Stop()
		job.reading = nil
	}
}

func (a *App) StopReadAloud() {
	a.audio.Lock()
	a.audio.stopReadingLocked()
	a.audio.Unlock()
}

type AudioPlan struct {
	Titles     []string `json:"titles"`
	StudyCount int      `json:"studyCount"`
	Sentences  int      `json:"sentences"`
}

func (a *App) PreviewAudiobook(request audiobook.Request) (AudioPlan, error) {
	root, err := audioRoot()
	if err != nil {
		return AudioPlan{}, err
	}
	chapters, err := audiobook.Plan(a.appContext(), root, request)
	if err != nil {
		return AudioPlan{}, err
	}
	var plan AudioPlan
	for _, c := range chapters {
		plan.Titles = append(plan.Titles, c.Title)
		plan.Sentences += c.Count
		if studyEligible(c) {
			plan.StudyCount++
		}
	}
	return plan, nil
}

func (a *App) CreateAudiobook(id string, request audiobook.Request, studyService string) (*audiobook.Book, error) {
	if err := request.Validate(); err != nil {
		return nil, err
	}
	request.Study = nil
	if studyService != "" {
		if a.isPrivate() {
			return nil, blocked
		}
		a.lockReady()
		valid := id != "" && id != demoID && id == a.current
		a.mu.Unlock()
		if !valid {
			return nil, errors.New("열어 둔 내 논문에서만 학습 질문을 만들 수 있습니다.")
		}
	}
	ctx, end, err := a.audio.begin(a.appContext(), studyService != "")
	if err != nil {
		return nil, err
	}
	defer end()
	root, err := audioRoot()
	if err != nil {
		return nil, err
	}
	rt := audiobook.Inspect(root)
	if ctx.Err() != nil {
		return nil, ctx.Err()
	}
	if !rt.Ready {
		return nil, errors.New("낭독 도구를 먼저 준비해 주세요.")
	}
	dir, err := wails.OpenDirectoryDialog(ctx, wails.OpenDialogOptions{Title: "오디오북을 저장할 위치 선택", CanCreateDirectories: true})
	if err != nil || dir == "" {
		return nil, err
	}
	if ctx.Err() != nil {
		return nil, ctx.Err()
	}
	if studyService != "" {
		chapters, err := audiobook.Plan(ctx, root, request)
		if err != nil {
			return nil, err
		}
		request.Study, err = a.draftAudioStudy(ctx, studyService, chapters, provider.Ask, func(message string) {
			a.audio.update(audiobook.Progress{Chapter: message})
		})
		if err != nil {
			return nil, err
		}
	}
	a.audio.update(audiobook.Progress{Chapter: "음성 합성 준비 중"})
	book, err := audiobook.Create(ctx, rt, request, dir, a.audio.update)
	return a.audio.selectBook(book, err)
}

func (a *App) OpenAudiobook() (*audiobook.Book, error) {
	dir, err := wails.OpenDirectoryDialog(a.appContext(), wails.OpenDialogOptions{Title: "manifest.json이 들어 있는 오디오북 폴더 선택"})
	if err != nil || dir == "" {
		return nil, err
	}
	return a.audio.selectBook(audiobook.Open(dir))
}

func (job *audioJob) selectBook(b *audiobook.Book, err error) (*audiobook.Book, error) {
	if err == nil {
		job.Lock()
		job.book = b
		job.Unlock()
	}
	return b, err
}

func (a *App) audioBook(id string) (*audiobook.Book, error) {
	a.audio.Lock()
	b := a.audio.book
	a.audio.Unlock()
	if b == nil || b.ID != id {
		return nil, errors.New("오디오북 폴더를 다시 열어 주세요.")
	}
	return b, nil
}

func (a *App) AudiobookChapter(id string, index int) (string, error) {
	b, err := a.audioBook(id)
	if err != nil {
		return "", err
	}
	return b.Audio(index)
}

func (a *App) RevealAudiobook(id string) error {
	b, err := a.audioBook(id)
	if err != nil {
		return err
	}
	if b.Reveal() != nil {
		return errors.New("저장한 오디오북 폴더 위치를 확인해 주세요.")
	}
	return nil
}

// Read the same saved translation or original/OCR text as the reader. Never
// start a new translation, run OCR, change the bookmark or fall back to
// another language when a translated page is missing.
func (a *App) AudiobookPage(id string, number int, service string, opts provider.Options, translated bool) (string, error) {
	spec, err := newSpec(service, opts)
	if err != nil {
		return "", err
	}
	a.lockReady()
	defer a.mu.Unlock()
	text, err := a.readingSource(id, number, spec)
	if err != nil || !translated {
		return text, err
	}
	saved, err := a.readingCache(id, number, spec, text)
	return saved.Body, err
}
