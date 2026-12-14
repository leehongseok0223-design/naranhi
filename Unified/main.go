package main

import (
	"context"
	"fmt"
	"github.com/wailsapp/wails/v2/pkg/runtime"
	"os"
	"sync/atomic"

	"github.com/wailsapp/wails/v2"
	"github.com/wailsapp/wails/v2/pkg/options"
	"github.com/wailsapp/wails/v2/pkg/options/assetserver"
)

func main() {
	loadLocalSettings()
	app := &App{onProgress: func(ctx context.Context) {
		runtime.EventsEmit(ctx, "translation-progress")
	}}
	var uiReady, saved atomic.Bool
	width, height, state := startupWindow()
	if err := wails.Run(&options.App{
		Title: "나란히 통합판", Width: width, Height: height, WindowStartState: state, MinWidth: 500, MinHeight: 500,
		BackgroundColour:   options.NewRGB(243, 246, 245),
		AssetServer:        &assetserver.Options{Assets: assets},
		SingleInstanceLock: &options.SingleInstanceLock{UniqueId: "7e826083-23ae-46b2-9077-dfe51273f01c"},
		OnStartup: func(ctx context.Context) {
			app.sendUpdate = systemUpdateSender(ctx)
			runtime.EventsOn(ctx, "ui-ready", func(...interface{}) { uiReady.Store(true) })
			runtime.EventsOn(ctx, "writes-finished", func(...interface{}) {
				saved.Store(true)
				runtime.Quit(ctx)
			})
			app.startup(ctx)
		},
		OnBeforeClose: func(ctx context.Context) bool {
			if !uiReady.Load() || saved.Load() {
				return false
			}
			runtime.EventsEmit(ctx, "flush-writes")
			return true
		},
		OnShutdown:               app.shutdown,
		EnableDefaultContextMenu: true, Bind: []interface{}{app},
	}); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}
