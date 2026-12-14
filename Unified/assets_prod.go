//go:build production

package main

import (
	"embed"
	"io/fs"
)

//go:embed all:frontend/dist
var packed embed.FS

var assets, _ = fs.Sub(packed, "frontend/dist")
