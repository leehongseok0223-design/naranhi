package main

import (
	"errors"
	"naranhi/unified/internal/provider"
)

var errProtected = errors.New("보호 모드에서는 외부 서비스를 사용할 수 없습니다.")

func (a *App) ConfigureProvider(service, action string) error {
	if a.isPrivate() {
		return errProtected
	}
	return provider.Configure(a.appContext(), service, action)
}
