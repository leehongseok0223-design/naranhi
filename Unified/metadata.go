package main

import (
	"errors"
	"strings"

	"naranhi/unified/internal/library"
)

func (a *App) Metadata(id string) (library.Metadata, error) {
	a.lockReady()
	defer a.mu.Unlock()
	if a.db == nil {
		return library.Metadata{}, errLibrary
	}
	m, err := a.db.Metadata(id)
	if err != nil {
		return library.Metadata{}, errors.New("서지 정보를 불러오지 못했습니다. 보관함에서 논문을 확인해 주세요.")
	}
	return m, nil
}

func (a *App) SaveMetadata(id string, m library.Metadata) error {
	if strings.TrimSpace(m.Title) == "" {
		return errors.New("논문 제목을 입력해 주세요.")
	}
	a.lockReady()
	defer a.mu.Unlock()
	if a.db == nil || a.db.SaveMetadata(id, m) != nil {
		return errors.New("서지 정보를 저장하지 못했습니다. 보관함과 저장 공간을 확인해 주세요.")
	}
	return nil
}
