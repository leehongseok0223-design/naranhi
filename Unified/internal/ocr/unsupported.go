//go:build !windows && (!darwin || !cgo)

package ocr

import "context"

func recognize(context.Context, []byte, string) string { return "" }
