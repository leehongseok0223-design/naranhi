package main

import (
	"github.com/wailsapp/wails/v2/pkg/options"
	"testing"
)

func TestWindowFitsWorkArea(t *testing.T) {
	for _, area := range [][2]int{{1280, 768}, {1366, 728}, {1920, 1040}} {
		w, h, state := fitWindow(area[0], area[1])
		if w+20 > area[0] || h+50 > area[1] || (state == options.Maximised) != (area[1] < 990) {
			t.Fatal(area, w, h, state)
		}
	}
}
