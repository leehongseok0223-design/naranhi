package provider

import (
	"context"
	"errors"
)

// Configure is entered only by an explicit install or login button. Neither
// the executable path nor any argument comes from the webview.
func Configure(ctx context.Context, id, action string) error {
	if (id != chatGPT && id != claude) || (action != "install" && action != "login") {
		return errors.New("지원하지 않는 연결 요청입니다.")
	}
	path := findCLI(id)
	if action == "install" && path != "" {
		return errors.New("이미 설치되어 있습니다. 연결 상태를 다시 확인해 주세요.")
	}
	if action == "login" && path == "" {
		return errors.New("공식 CLI를 먼저 설치해 주세요.")
	}
	if ctx.Err() != nil {
		return contextError(ctx)
	}
	return launchSetup(ctx, id, action, path)
}
