//go:build !darwin || !cgo

package main

// Older Windows catalogs contain JSON. Plain binary Mac records remain
// readable here, but LZFSE archives require the macOS implementation.
func expandLegacy(input []byte) []byte { return nil }

const nativeLegacyCompression = false
