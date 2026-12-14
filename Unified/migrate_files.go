package main

import (
	"bytes"
	"errors"
	"io"
	"io/fs"
	"net/url"
	"os"
	"path"
	"path/filepath"
	"slices"
	"strings"
)

// A legacy catalog contains filenames, not permissions to follow aliases or
// load arbitrary resources. All sidecars are read relative to a pinned root.
func openLegacy(root *os.Root, name string, dir bool, limit int64) (*os.File, error) {
	if !fs.ValidPath(name) || strings.ContainsAny(name, "\\:\x00") {
		return nil, fs.ErrInvalid
	}
	var before fs.FileInfo
	var err error
	part := ""
	for _, v := range strings.Split(name, "/") {
		part = filepath.Join(part, v)
		before, err = root.Lstat(part)
		if err != nil {
			return nil, err
		}
		if before.Mode()&os.ModeSymlink != 0 {
			return nil, fs.ErrInvalid
		}
	}
	if (dir && !before.IsDir()) || (!dir && (!before.Mode().IsRegular() || before.Size() > limit)) {
		return nil, fs.ErrInvalid
	}
	f, err := root.Open(part)
	if err != nil {
		return nil, err
	}
	after, err := f.Stat()
	if err != nil || !os.SameFile(before, after) {
		f.Close()
		return nil, fs.ErrInvalid
	}
	return f, nil
}
func readLegacy(root *os.Root, name string, limit int64) ([]byte, error) {
	f, err := openLegacy(root, name, false, limit)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	data, err := io.ReadAll(io.LimitReader(f, limit+1))
	if err != nil || int64(len(data)) > limit {
		return nil, fs.ErrInvalid
	}
	return data, nil
}
func legacyList(root *os.Root, name string) ([]string, error) {
	f, err := openLegacy(root, name, true, 0)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	names, err := f.Readdirnames(100001)
	if errors.Is(err, io.EOF) {
		err = nil
	}
	if len(names) > 100000 {
		return nil, fs.ErrInvalid
	}
	slices.Sort(names)
	return names, err
}

// Swift stores an absolute file URL. Only local PDF paths are eligible. A
// copied catalog can also travel with PDFs next to its index or in Downloads/.
func originalPath(raw string) (string, error) {
	u, err := url.Parse(raw)
	if err != nil || u.Scheme != "file" || u.Opaque != "" || u.User != nil || (u.Host != "" && u.Host != "localhost") ||
		u.RawQuery != "" || u.Fragment != "" || !strings.HasPrefix(u.Path, "/") || path.Clean(u.Path) != u.Path ||
		!strings.EqualFold(path.Ext(u.Path), ".pdf") || strings.ContainsAny(u.Path, "\\:\x00\r\n") {
		return "", fs.ErrInvalid
	}
	return u.Path, nil
}

func (m *migration) original(p legacyPaper) (string, []byte, error) {
	missing := errors.New("100MB 이하의 원본 PDF를 찾을 수 없습니다. 이전 보관함과 같은 폴더에 원본을 두고 다시 시도하세요.")
	mismatch := errors.New("PDF의 내용이 보관함에 기록된 SHA-256과 다릅니다.")
	valid := func(data []byte) bool {
		return bytes.Contains(data[:min(1024, len(data))], []byte("%PDF-")) && digest(data) == p.ID
	}
	if m.win {
		file := p.ID + ".dat"
		data, err := readLegacy(m.root, file, maxPDF)
		if err != nil {
			return "", nil, errors.New("이전 보관함의 원본 PDF(.dat)를 찾을 수 없거나 100MB를 초과했습니다.")
		}
		if !valid(data) {
			return "", nil, mismatch
		}
		return filepath.Join(m.root.Name(), file), data, nil
	}
	local, err := originalPath(p.URL)
	if err != nil {
		return "", nil, errors.New("허용되지 않는 원본 PDF 경로입니다.")
	}
	failed := missing
	if filepath.IsAbs(filepath.FromSlash(local)) {
		absolute, err := os.OpenRoot("/")
		if err == nil {
			defer absolute.Close()
			// /var is an operating-system alias on macOS.
			if strings.HasPrefix(local, "/var/") && filepath.Separator == '/' {
				if dest, _ := os.Readlink("/var"); dest == "private/var" || dest == "/private/var" {
					local = "/private" + local
				}
			}
			if data, err := readLegacy(absolute, local[1:], maxPDF); err == nil {
				if valid(data) {
					return filepath.FromSlash(local), data, nil
				}
				failed = mismatch
			}
		}
	}
	for _, file := range []string{path.Base(local), "Downloads/" + path.Base(local)} {
		if data, err := readLegacy(m.root, file, maxPDF); err == nil {
			if valid(data) {
				return filepath.Join(m.root.Name(), filepath.FromSlash(file)), data, nil
			}
			failed = mismatch
		}
	}
	return "", nil, failed
}
