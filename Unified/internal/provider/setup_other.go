//go:build !darwin && !windows

package provider

import (
	"context"
	"errors"
)

func launchSetup(context.Context, string, string, string) error {
	return errors.New("설치 도우미는 macOS와 Windows에서 사용할 수 있습니다.")
}
