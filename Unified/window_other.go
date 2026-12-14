//go:build !windows

package main

import "github.com/wailsapp/wails/v2/pkg/options"

func startupWindow() (int, int, options.WindowStartState) {
	return 1480, 940, options.Normal
}
