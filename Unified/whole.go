package main

import (
	"context"
	"errors"
	"strings"

	"naranhi/unified/internal/provider"
)

// Keep responses small enough for dense pages and long translated lines.
// A single larger page may still fit the provider's encoded prompt limit.
const (
	bookPageLimit = 8
	bookTextLimit = 24 << 10
)

type wholePageResult struct {
	number  int
	hash    string
	body    string
	restore func(string) string
	preview func(string) string
}

// Keep PDF access serial. The reader may change documents or enter privacy
// mode during preparation, including when local OCR releases the lock.
func (a *App) runWhole(ctx context.Context, id string, spec translationSpec, total int, useReferences bool) {
	ctx = provider.WithTranslationBatch(ctx)
	a.mu.Lock()
	defer func() {
		a.finishBatch(ctx, total)
		a.mu.Unlock()
		a.notifyTranslation()
	}()
	cancelled := func() bool {
		if ctx.Err() != nil || a.current != id || a.db == nil || a.isPrivate() {
			a.job.cancel()
			return true
		}
		return false
	}
	var pages []provider.BatchPage
	var results []wholePageResult
	inReferences := false
	var index *bookCitations
	if useReferences {
		index = new(bookCitations)
	}
	size := 0
	grouped := a.progress.Grouped
	flush := func() bool {
		if cancelled() || !a.saveWholeGroup(ctx, id, spec, pages, results) {
			return false
		}
		pages, results, size = nil, nil, 0
		a.mu.Unlock()
		a.notifyTranslation()
		a.mu.Lock()
		return !cancelled()
	}
	for n := 1; n <= total; n++ {
		if cancelled() {
			return
		}
		a.progress.Page = n
		request, skip, err := a.prepareAutoPage(ctx, id, n, spec, &inReferences, index, false)
		if err != nil {
			a.failBatch(ctx, n, err)
			return
		}
		if request.text == "" {
			if skip {
				a.progress.Skipped++
			} else {
				a.progress.Done++
			}
		} else {
			body, restore, preview := request.translationParts(n, true)
			result := wholePageResult{number: n, hash: sourceHash(request.text), body: request.text}
			if strings.TrimSpace(body) != "" {
				page := provider.BatchPage{Number: n, Text: body, References: request.citations}
				// Optional context must never prevent a dense page from fitting.
				for len(page.References) > 0 && errors.Is(provider.ValidatePages([]provider.BatchPage{page}, spec.options), provider.ErrBatchTooLarge) {
					page.References = page.References[:len(page.References)-1]
				}
				// Account for the full wire format as well as the plain text.
				// Never split an individual page or retry a paid request here.
				if grouped && len(pages) > 0 && (size+len(body) > bookTextLimit ||
					errors.Is(provider.ValidatePages(append(pages, page), spec.options), provider.ErrBatchTooLarge)) {
					if !flush() {
						return
					}
				}
				size += len(body)
				// Avoid keeping a book in memory once even its plain text
				// exceeds the request budget. Validate the actual prompt below.
				if size > provider.MaxBatchBytes {
					a.failBatch(ctx, n, provider.ErrBatchTooLarge)
					return
				}
				pages = append(pages, page)
				result.body, result.restore, result.preview = body, restore, preview
			}
			results = append(results, result)
			if grouped && (len(results) >= bookPageLimit || size >= bookTextLimit) && !flush() {
				return
			}
		}
		a.mu.Unlock()
		a.mu.Lock()
	}
	if len(results) > 0 && !cancelled() {
		a.saveWholeGroup(ctx, id, spec, pages, results)
	}
}

// Enter and leave with a.mu held. Never commit a late response after
// changing papers, stopping the job, or enabling privacy mode.
func (a *App) saveWholeGroup(ctx context.Context, id string, spec translationSpec, pages []provider.BatchPage, results []wholePageResult) bool {
	var replies map[int]string
	if len(pages) > 0 {
		first := pages[0].Number
		if err := provider.ValidatePages(pages, spec.options); err != nil {
			a.failBatch(ctx, first, err)
			return false
		}
		a.progress.Page, a.progress.Submitted = first, len(pages)
		a.progress.BatchEnd = pages[len(pages)-1].Number
		request := ctx
		if a.progress.Grouped {
			request = provider.WithPagePreview(ctx, a.bookPreview(ctx, id, spec, results))
			job := a.job
			request = provider.WithBatchOnlyNotice(request, func() {
				a.mu.Lock()
				if ctx.Err() != nil || a.job != job || a.current != id || a.isPrivate() {
					a.mu.Unlock()
					return
				}
				a.progress.BatchOnly = true
				a.mu.Unlock()
				a.notifyTranslation()
			})
		}
		a.mu.Unlock()
		a.notifyTranslation()
		var err error
		replies, err = a.translatePages(request, spec.service, pages, spec.options)
		a.mu.Lock()
		a.progress.BatchOnly = false
		a.progress.Preview = nil
		if ctx.Err() != nil || a.current != id || a.db == nil || a.isPrivate() {
			a.job.cancel()
			return false
		}
		if err != nil {
			a.failBatch(ctx, first, err)
			return false
		}
		if len(replies) != len(pages) {
			a.failBatch(ctx, first, provider.ErrInvalidBatchResponse)
			return false
		}
	}
	// No writes until the entire answer has passed validation. If storage
	// fails, flushTranslation retains the remaining pages for a local retry.
	var pending *pendingTranslation
	for i := len(results) - 1; i >= 0; i-- {
		r := results[i]
		body := r.body
		if r.restore != nil {
			reply := replies[r.number]
			if strings.TrimSpace(reply) == "" {
				a.failBatch(ctx, r.number, provider.ErrInvalidBatchResponse)
				return false
			}
			body = r.restore(spec.readingTerms(r.body, reply))
		}
		pending = &pendingTranslation{id: id, page: r.number, service: spec.scope, hash: r.hash, body: body, next: pending}
	}
	a.unsaved = pending
	if err := a.flushTranslation(); err != nil {
		a.failBatch(ctx, a.unsaved.page, err)
		return false
	}
	a.progress.Done += len(results)
	if a.progress.Grouped {
		a.progress.Submitted, a.progress.BatchEnd = 0, 0
	}
	return true
}

// Preview text is confined to the running request. It cannot be read as a
// saved translation, exported or reused by the next batch.
func (a *App) bookPreview(ctx context.Context, id string, spec translationSpec, results []wholePageResult) func(int, string, bool) {
	job := a.job
	return func(number int, body string, complete bool) {
		for _, r := range results {
			if number != r.number || r.restore == nil {
				continue
			}
			body = spec.readingTerms(r.body, body)
			if complete {
				body = r.restore(body)
			} else {
				body = r.preview(body)
			}
			if strings.TrimSpace(body) == "" {
				return
			}
			a.mu.Lock()
			if ctx.Err() != nil || a.job != job || a.current != id || a.db == nil || a.isPrivate() || !a.progress.Running {
				a.mu.Unlock()
				return
			}
			next := PagePreview{number, body, complete}
			p := a.progress.Preview
			if len(p) > 0 && p[len(p)-1].Page == number {
				p[len(p)-1] = next
			} else {
				a.progress.Preview = append(p, next)
			}
			a.mu.Unlock()
			a.notifyTranslation()
			return
		}
	}
}
