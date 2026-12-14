package main

import (
	"crypto/sha256"
	"fmt"
	"io"
	"regexp"
)

var validDigest = regexp.MustCompile(`^sha256:[0-9a-f]{64}$`)

func verifiedInstaller(dst io.Writer, src io.Reader, info UpdateInfo) error {
	if info.size <= 0 || info.size > 128<<20 || !validDigest.MatchString(info.digest) {
		return errRelease
	}
	h := sha256.New()
	n, err := io.Copy(io.MultiWriter(dst, h), io.LimitReader(src, info.size+1))
	if err != nil || n != info.size || fmt.Sprintf("sha256:%x", h.Sum(nil)) != info.digest {
		return errRelease
	}
	return nil
}
