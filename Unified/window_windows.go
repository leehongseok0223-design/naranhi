package main

import (
	"github.com/wailsapp/wails/v2/pkg/options"
	"golang.org/x/sys/windows"
	"unsafe"
)

// Work area excludes the taskbar. Wails takes logical client dimensions.
func startupWindow() (int, int, options.WindowStartState) {
	user := windows.NewLazySystemDLL("user32.dll")
	var rect windows.Rect
	ok, _, _ := user.NewProc("SystemParametersInfoW").Call(0x30, 0, uintptr(unsafe.Pointer(&rect)), 0)
	if ok == 0 {
		return 1480, 940, options.Normal
	}
	dpi := uintptr(96)
	if get := user.NewProc("GetDpiForSystem"); get.Find() == nil {
		if value, _, _ := get.Call(); value > 0 {
			dpi = value
		}
	}
	return fitWindow(int(rect.Right-rect.Left)*96/int(dpi), int(rect.Bottom-rect.Top)*96/int(dpi))
}

func fitWindow(w, h int) (int, int, options.WindowStartState) {
	// Reserve space for the non-client frame in the restored window.
	if w >= 1500 && h >= 990 {
		return 1480, 940, options.Normal
	}
	return min(1480, max(500, w*9/10)), min(940, max(500, h*9/10)), options.Maximised
}
