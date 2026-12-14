package provider

import (
	"context"
	"errors"
	"os"
	"sync"
	"time"
)

type batchKey struct{}

// WithTranslationBatch scopes positive CLI discovery to one translation job.
// The batch never stores page text, credentials or the output of login status.
func WithTranslationBatch(ctx context.Context) context.Context {
	return context.WithValue(ctx, batchKey{}, &translationBatch{})
}

type translationBatch struct {
	sync.Mutex
	id, path string
	binary   os.FileInfo
	verified time.Time
}

const verificationWindow = time.Minute

func (b *translationBatch) ready(id string) bool {
	if b.id != id || b.binary == nil || time.Since(b.verified) >= verificationWindow {
		return false
	}
	st, err := os.Stat(b.path)
	return err == nil && os.SameFile(st, b.binary) && st.Mode() == b.binary.Mode() &&
		st.ModTime().Equal(b.binary.ModTime()) && st.Size() == b.binary.Size()
}

func (c client) authorize(ctx context.Context, id string, batch *translationBatch) (string, error) {
	if batch != nil {
		batch.Lock()
		defer batch.Unlock()
		if batch.ready(id) {
			// Codex enforces forced_login_method=chatgpt on the actual request.
			// Claude has no equivalent guard against switching to API billing.
			if id == claude {
				if err := c.check(ctx, batch.path, id); err != nil {
					batch.binary = nil
					return "", err
				}
			}
			return batch.path, nil
		}
		batch.binary = nil
	}
	path := c.find(id)
	if path == "" {
		return "", errors.New("선택한 서비스의 공식 CLI를 찾을 수 없습니다.")
	}
	var binary os.FileInfo
	if batch != nil {
		binary, _ = os.Stat(path)
	}
	if err := c.check(ctx, path, id); err != nil {
		return "", err
	}
	if batch != nil && binary != nil && binary.Mode().IsRegular() {
		batch.id, batch.path = id, path
		batch.binary, batch.verified = binary, time.Now()
	}
	return path, nil
}

func (b *translationBatch) invalidate() {
	if b != nil {
		b.Lock()
		b.binary = nil
		b.Unlock()
	}
}
