package main

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"sync"

	"github.com/wailsapp/wails/v2/pkg/runtime"

	"naranhi/unified/internal/library"
	"naranhi/unified/internal/ocr"
	"naranhi/unified/internal/pdf"
	"naranhi/unified/internal/provider"
)

const demoID = "demo"
const maxPDF = 100 << 20

var errLibrary = errors.New("보관함을 열 수 없습니다. 저장 공간과 쓰기 권한을 확인해 주세요.")
var errMoved = errors.New("원본 파일이 이동했거나 변경되었습니다. PDF 열기로 같은 파일을 다시 연결해 주세요.")

type View struct {
	Paper library.Paper `json:"paper"`
	Page  pdf.Page      `json:"page"`
}

type App struct {
	audio         audioJob
	mu            sync.Mutex
	storage       sync.Mutex
	metadataScan  sync.Mutex
	crossref      searchPacer
	openAlex      searchPacer
	insights      insightJob
	ready         chan struct{}
	ctx           context.Context
	cancel        context.CancelFunc
	db            *library.Store
	engine        *pdf.Engine
	current       string
	page          int
	text          string
	job           *translationJob
	progress      TranslationProgress
	onProgress    func(context.Context)
	sendUpdate    func(string) error
	applePages    map[int]string
	unsaved       *pendingTranslation
	translate     func(context.Context, string, string) (string, error)
	translateWith func(context.Context, string, string, provider.Options) (string, error)
	translatePages func(context.Context, string, []provider.BatchPage, provider.Options) (map[int]string, error)
	readOCR       func(context.Context, []byte, string) (ocr.Result, error)
	figureAsk     func(context.Context, string, string) (string, error)
}

func (a *App) startup(ctx context.Context) {
	a.mu.Lock()
	defer a.mu.Unlock()
	a.ctx, a.cancel = context.WithCancel(ctx)
	a.translate = provider.Translate
	a.translateWith = provider.TranslateWith
	a.translatePages = provider.TranslatePages
	a.figureAsk = provider.Ask
	a.readOCR = ocr.Read
	if root, err := os.UserConfigDir(); err == nil {
		a.db, _ = openConfigured(root)
	}
	if a.ready != nil {
		close(a.ready)
	}
}

// Wails runs OnStartup in a goroutine. A window can call a binding before
// startup even starts. Wait for initialization, including a failed DB open.
func (a *App) lockReady() {
	a.mu.Lock()
	if a.ctx != nil {
		return
	}
	if a.ready == nil {
		a.ready = make(chan struct{})
	}
	ready := a.ready
	a.mu.Unlock()
	<-ready
	a.mu.Lock()
}

func (a *App) appContext() context.Context {
	a.lockReady()
	defer a.mu.Unlock()
	return a.ctx
}

func (a *App) shutdown(context.Context) {
	a.audio.shutdown()
	a.lockReady()
	defer a.mu.Unlock()
	a.cancel()
	if a.engine != nil {
		a.engine.Close()
		a.engine = nil
	}
	if a.db != nil {
		_ = a.flushTranslation()
		a.unsaved = nil
		a.db.Close()
		a.db = nil
	}
}

func (a *App) List() ([]library.Paper, error) {
	a.lockReady()
	defer a.mu.Unlock()
	if a.db == nil {
		return nil, errLibrary
	}
	return a.db.List()
}

func (a *App) Services() []provider.Service {
	if a.isPrivate() {
		return []provider.Service{{ID: "chatgpt", Name: "ChatGPT"}, {ID: "claude", Name: "Claude"}}
	}
	return provider.Status(a.appContext())
}

// ServiceStatus lets the selected subscription start while the other CLI
// is still checking its local sign-in state.
func (a *App) ServiceStatus(id string) provider.Service {
	if a.isPrivate() {
		return provider.Service{ID: id}
	}
	return provider.StatusFor(a.appContext(), id)
}

// No path or file bytes from the webview are accepted by the native reader.
func (a *App) Pick() (*View, error) {
	path, err := runtime.OpenFileDialog(a.appContext(), runtime.OpenDialogOptions{
		Title:   "논문 PDF 열기",
		Filters: []runtime.FileFilter{{DisplayName: "PDF 문서", Pattern: "*.pdf"}},
	})
	if err != nil {
		return nil, errors.New("파일 선택 창을 열 수 없습니다.")
	}
	if path == "" {
		return nil, nil
	}
	return a.openFile(path, "")
}

func digest(data []byte) string { return fmt.Sprintf("%x", sha256.Sum256(data)) }

func (a *App) openFile(path, expected string) (*View, error) {
	info, err := os.Stat(path)
	if err != nil || !info.Mode().IsRegular() {
		return nil, errMoved
	}
	if info.Size() > maxPDF {
		return nil, errors.New("100MB 이하의 PDF를 선택해 주세요.")
	}
	f, err := os.Open(path)
	if err != nil {
		return nil, errMoved
	}
	defer f.Close()
	data, err := io.ReadAll(io.LimitReader(f, maxPDF+1))
	if err != nil {
		return nil, errMoved
	}
	id := digest(data)
	if expected != "" && expected != id {
		return nil, errMoved
	}
	return a.open(data, id, path, strings.TrimSuffix(filepath.Base(path), filepath.Ext(path)), expected != "")
}

func (a *App) Sample() (*View, error) {
	data, err := fs.ReadFile(assets, "sample.pdf")
	if err != nil {
		return nil, errors.New("예제 PDF를 찾을 수 없습니다.")
	}
	return a.open(data, demoID, "", "Reading Time and Recall", false)
}

func (a *App) Resume(id string) (*View, error) {
	if id == demoID {
		return a.Sample()
	}
	a.lockReady()
	if a.db == nil {
		a.mu.Unlock()
		return nil, errLibrary
	}
	p, err := a.db.Get(id)
	a.mu.Unlock()
	if err != nil || p.ID != id {
		return nil, errMoved
	}
	return a.openFile(p.Path, id)
}

func (a *App) open(data []byte, id, path, title string, resume bool) (*View, error) {
	return a.openWithMetadata(data, id, path, title, resume, nil)
}

func (a *App) openWithMetadata(data []byte, id, path, title string, resume bool, known *library.Metadata) (*View, error) {
	a.lockReady()
	defer a.mu.Unlock()
	if a.db == nil {
		return nil, errLibrary
	}
	prior, err := a.db.Get(id)
	if resume && (err != nil || prior.Path != path) {
		return nil, errMoved
	}
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return nil, errLibrary
	}
	if known != nil && prior.ID != "" {
		return nil, errDuplicateDownload
	}
	if a.engine == nil {
		engine, err := pdf.New()
		if err != nil {
			return nil, errors.New("PDF 엔진을 시작하지 못했습니다.")
		}
		a.engine = engine
	}
	var p library.Paper
	page, err := a.engine.OpenAt(data, prior.Page, func(n int) error {
		var err error
		p, err = a.db.Register(id, path, title, n)
		if err != nil {
			return errLibrary
		}
		return nil
	})
	if err != nil {
		if errors.Is(err, errLibrary) || errors.Is(err, pdf.ErrDisplay) {
			return nil, err
		}
		return nil, errors.New("PDF를 열 수 없습니다. 파일 형식, 크기 또는 암호를 확인해 주세요.")
	}
	if a.job != nil && a.job.auto && a.job.id != id {
		a.job.cancel()
	}
	a.current, a.text, a.page = id, page.Text, page.Number
	a.loadApplePages()
	if prior.ID == "" && id != demoID {
		m := readMetadata(a.engine, page, p.Pages)
		if known != nil {
			m = known.WithMissing(m)
		}
		if saved, _, err := a.db.FillMetadata(id, m); err == nil {
			p.Title = saved.Title
		} else if known != nil {
			return &View{p, page}, errLibrary
		}
	}
	page.OriginalRows = preservedRows(page.Text, page.Number)
	return &View{p, page}, nil
}

func (a *App) Read(id string, number int) (*View, error) {
	a.lockReady()
	defer a.mu.Unlock()
	if a.db == nil {
		return nil, errLibrary
	}
	if a.engine == nil || id == "" || id != a.current {
		return nil, errors.New("보관함에서 논문을 다시 열어 주세요.")
	}
	p, err := a.db.Get(id)
	if err != nil {
		return nil, errLibrary
	}
	page, err := a.engine.Page(number)
	if err != nil {
		return nil, errors.New("표시할 수 없는 쪽입니다.")
	}
	if err = a.setReadingPage(id, number, page.Text); err != nil {
		return nil, err
	}
	p.Page = number
	page.OriginalRows = preservedRows(page.Text, page.Number)
	return &View{p, page}, nil
}

// FocusReading advances the bookmark for a sheet already drawn in the continuous
// reader. Resolve its source here, without rendering or sending two PNGs again.
func (a *App) FocusReading(id string, number int) error {
	a.lockReady()
	defer a.mu.Unlock()
	if a.db == nil || a.engine == nil || id == "" || id != a.current {
		return errMoved
	}
	text, err := a.engine.Text(number)
	if err != nil {
		return errors.New("표시할 수 없는 쪽입니다.")
	}
	return a.setReadingPage(id, number, text)
}

func (a *App) setReadingPage(id string, number int, text string) error {
	if err := a.db.SetPage(id, number); err != nil {
		return errLibrary
	}
	a.text, a.page = text, number
	return nil
}

func (a *App) SaveMemo(id, memo string) error {
	a.lockReady()
	defer a.mu.Unlock()
	if a.db == nil || a.db.SetMemo(id, memo) != nil {
		return errors.New("메모를 저장하지 못했습니다. 저장 공간을 확인해 주세요.")
	}
	return nil
}

func (a *App) Remove(id string) error {
	a.lockReady()
	defer a.mu.Unlock()
	if a.db == nil {
		return errLibrary
	}
	p, err := a.db.Get(id)
	if err != nil || p.ID != id || a.db.Remove(id) != nil {
		return errors.New("보관함에서 삭제하지 못했습니다.")
	}
	if a.job != nil && a.job.id == id {
		a.job.cancel()
	}
	if a.unsaved != nil && a.unsaved.id == id {
		a.unsaved = nil
	}
	if a.current == id {
		a.engine.Close()
		a.engine = nil
		a.current, a.text, a.page = "", "", 0
		a.applePages = nil
	}
	return nil
}
