package main

import (
	"context"
	"errors"
	"slices"
	"strings"
	"sync"

	"naranhi/unified/internal/provider"
)

type PagePreview struct {
	Page     int    `json:"page"`
	Body     string `json:"body"`
	Complete bool   `json:"complete"`
}

type TranslationProgress struct {
	ID        string        `json:"id"`
	Service   string        `json:"service"`
	Running   bool          `json:"running"`
	Stopped   bool          `json:"stopped"`
	Page      int           `json:"page"`
	OtherPage int           `json:"otherPage,omitempty"`
	Whole     bool          `json:"whole,omitempty"`
	Grouped   bool          `json:"grouped,omitempty"`
	BatchOnly bool          `json:"batchOnly,omitempty"`
	BatchEnd  int           `json:"batchEnd,omitempty"`
	Submitted int           `json:"submitted,omitempty"`
	Total     int           `json:"total"`
	Done      int           `json:"done"`
	Skipped   int           `json:"skipped"`
	Failed    []int         `json:"failed"`
	Error     string        `json:"error"`
	Preview   []PagePreview `json:"preview,omitempty"`
}

func (a *App) TranslationProgress() TranslationProgress {
	a.lockReady()
	defer a.mu.Unlock()
	progress := a.progress
	progress.Failed = append([]int{}, progress.Failed...)
	progress.Preview = slices.Clone(progress.Preview)
	if a.isPrivate() || a.current != progress.ID || !progress.Running {
		progress.Preview = nil
	}
	return progress
}

type batchMode int

const (
	perPage batchMode = iota
	parallelPages
	oneRequest
	bookRequests
	bookWithReferences
)

func (a *App) StartAuto(id, service string, opts provider.Options) error {
	return a.startBatch(id, service, opts, 0, perPage)
}

func (a *App) StartFastAuto(id, service string, opts provider.Options) error {
	return a.startBatch(id, service, opts, 0, parallelPages)
}

// A whole-document job does not start the separate per-page workers.
func (a *App) StartWholeAuto(id, service string, opts provider.Options) error {
	return a.startBatch(id, service, opts, 0, oneRequest)
}

// StartBookAuto keeps one cancellable job across all chapters. Each
// successful request is saved before any later pages are submitted.
func (a *App) StartBookAuto(id, service string, opts provider.Options) error {
	return a.startBatch(id, service, opts, 0, bookRequests)
}

// Only the explicit reader preference enables matching earlier citations.
// Keep existing translations reusable when this preference changes.
func (a *App) StartBookWithReferences(id, service string, opts provider.Options) error {
	return a.startBatch(id, service, opts, 0, bookWithReferences)
}

func (a *App) RetryPage(id string, number int, service string, opts provider.Options) error {
	if number < 1 {
		return errors.New("다시 번역할 쪽을 확인해 주세요.")
	}
	return a.startBatch(id, service, opts, number, perPage)
}

// A batch is bound to this document and the selected settings. It never
// changes the user's reading position.
func (a *App) startBatch(id, service string, opts provider.Options, only int, mode batchMode) error {
	spec, err := newSpec(service, opts)
	if err != nil {
		return err
	}
	a.lockReady()
	defer a.mu.Unlock()
	if a.isPrivate() {
		return errProtected
	}
	if a.db == nil {
		return errLibrary
	}
	if a.job != nil {
		return errBusy
	}
	if id == "" || id == demoID || id != a.current || a.engine == nil {
		return errors.New("번역할 논문을 열어 주세요.")
	}
	p, err := a.db.Get(id)
	if err != nil {
		return errLibrary
	}
	if only > p.Pages {
		return errors.New("다시 번역할 쪽을 확인해 주세요.")
	}
	if err := a.flushTranslation(); err != nil {
		return err
	}
	// Walk from the start, including when reopening at a saved reading
	// position or resuming. Cached pages still establish reference boundaries.
	first, total := 1, p.Pages
	if only > 0 {
		first, total = only, 1
	}
	ctx, cancel := context.WithCancel(a.ctx)
	a.job = &translationJob{id: id, cancel: cancel, auto: true}
	a.progress = TranslationProgress{ID: id, Service: service, Running: true, Page: first, Total: total}
	if mode == oneRequest || mode == bookRequests || mode == bookWithReferences {
		a.progress.Whole = true
		a.progress.Grouped = mode != oneRequest
		go a.runWhole(ctx, id, spec, total, mode == bookWithReferences)
	} else {
		workers := 1
		if mode == parallelPages {
			workers = 2
		}
		go a.runBatch(ctx, id, spec, first, total, workers, only > 0)
	}
	return nil
}

type autoRequest struct {
	number int
	pageSections
	citations []string
}

// Read the PDF and detect reference boundaries in order, even when responses
// arrive out of order. An unbuffered handoff allows one local lookahead (OCR
// included), without queuing a second subscription call in single-page mode.
func (a *App) runBatch(ctx context.Context, id string, spec translationSpec, first, total, workers int, retry bool) {
	ctx = provider.WithTranslationBatch(ctx)
	requests := make(chan autoRequest)
	var wg sync.WaitGroup
	var active []int // protected by a.mu, at most two entries
	for range workers {
		wg.Go(func() {
			for page := range requests {
				a.mu.Lock()
				if ctx.Err() != nil || a.isPrivate() || a.current != id || a.db == nil {
					a.job.cancel()
					a.mu.Unlock()
					return
				}
				active = append(active, page.number)
				a.setActivePages(active)
				// sendPage releases a.mu during the CLI call only. Cancellation,
				// storage errors and commits are serialized under the same lock.
				_, err := a.sendPage(ctx, id, page.number, spec, page.pageSections, sourceHash(page.text))
				active = slices.DeleteFunc(active, func(n int) bool { return n == page.number })
				a.setActivePages(active)
				if err != nil {
					a.failBatch(ctx, page.number, err)
				} else {
					a.progress.Done++
				}
				a.mu.Unlock()
				a.notifyTranslation()
			}
		})
	}

	inReferences := false
	var failedPage int
	var prepareErr error
pages:
	for number := first; number < first+total; number++ {
		a.mu.Lock()
		if ctx.Err() != nil || a.current != id || a.db == nil || a.isPrivate() {
			a.job.cancel()
			a.mu.Unlock()
			break
		}
		if len(active) == 0 {
			a.progress.Page = number
		}
		page, skipped, err := a.prepareAutoPage(ctx, id, number, spec, &inReferences, nil, retry)
		if err != nil {
			// A local problem on a future page must not discard a paid
			// response from an earlier page. Drain the accepted work first.
			failedPage, prepareErr = number, err
		} else if ctx.Err() == nil && page.text == "" {
			if skipped {
				a.progress.Skipped++
			} else {
				a.progress.Done++
			}
		}
		a.mu.Unlock()
		if prepareErr != nil || ctx.Err() != nil {
			break
		}
		if page.text != "" {
			select {
			case requests <- page:
			case <-ctx.Done():
				break pages
			}
		}
	}
	close(requests)
	wg.Wait()
	a.mu.Lock()
	if prepareErr != nil && ctx.Err() == nil {
		a.failBatch(ctx, failedPage, prepareErr)
	}
	a.finishBatch(ctx, first+total-1)
	a.mu.Unlock()
	a.notifyTranslation()
}

// Caller holds a.mu until all status fields are consistent.
func (a *App) finishBatch(ctx context.Context, last int) {
	a.progress.Running = false
	a.progress.Stopped = ctx.Err() != nil && a.progress.Error == ""
	if a.progress.Error == "" && !a.progress.Stopped {
		a.progress.Page = last
	}
	a.job.cancel()
	a.job = nil
}

func (a *App) setActivePages(active []int) {
	a.progress.OtherPage = 0
	if len(active) > 0 {
		a.progress.Page = active[0]
		if len(active) > 1 {
			a.progress.OtherPage = active[1]
		}
	}
}

// Caller holds a.mu. Do not allow a late sibling response to overwrite a
// failed store's pending translation or replace the first error with cancel.
func (a *App) failBatch(ctx context.Context, number int, err error) {
	if ctx.Err() == nil && !errors.Is(err, errProtected) {
		a.progress.Failed = []int{number}
		a.progress.Error = err.Error()
		a.progress.Page = number
	}
	a.job.cancel()
}

func (a *App) notifyTranslation() {
	if a.onProgress != nil && a.ctx.Err() == nil {
		a.onProgress(a.ctx)
	}
}

// Caller holds a.mu. Empty text indicates a cached or skipped page.
func (a *App) prepareAutoPage(ctx context.Context, id string, number int, spec translationSpec, inReferences *bool, index *bookCitations, retry bool) (autoRequest, bool, error) {
	text, err := a.readingSource(id, number, spec)
	if err != nil {
		return autoRequest{}, false, err
	}
	if strings.TrimSpace(text) == "" {
		// Imported full-page Apple OCR already has a result. Its geometry
		// may be unavailable, in which case the reader uses scan text mode.
		if !retry && a.compatibleApple(id, spec)[number] != "" {
			return autoRequest{}, false, nil
		}
		scan, err := a.captureRegion(ctx, id, number, wholePage, true, spec.options.Source, false)
		if err != nil {
			return autoRequest{}, false, err
		}
		text = scan.Text
	}
	page := autoRequest{number: number, pageSections: scanSections(text, number > 1 && *inReferences)}
	*inReferences = page.continues
	// Rebuild context even when resuming from the cache or skipping a list.
	if index != nil {
		page.citations = index.observe(page.lines, page.refs)
	}
	if !page.hasBody() {
		return autoRequest{}, true, nil
	}
	// Only the explicit retry button may request an already translated page.
	// A failed retry leaves the previous response in place.
	if !retry {
		saved, err := a.readingCache(id, number, spec, text)
		if err != nil || saved.Body != "" {
			return autoRequest{}, false, err
		}
	}
	return page, false, nil
}
