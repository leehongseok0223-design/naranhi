package main

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"html"
	"image/png"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	wails "github.com/wailsapp/wails/v2/pkg/runtime"
)

var (
	errExportName   = errors.New("파일 이름과 확장자를 확인해 주세요.")
	errExportData   = errors.New("내보낼 파일의 형식과 크기를 확인해 주세요.")
	errExportWrite  = errors.New("파일을 저장하지 못했습니다. 저장 위치와 여유 공간을 확인해 주세요.")
	errExportExists = errors.New("이미 있는 파일입니다. 원본을 보호하려면 새 이름을 선택해 주세요.")
	errOffice       = errors.New("이음오피스에서 원고를 만들지 못했습니다. 텍스트로 저장한 뒤 다시 시도해 주세요.")
)

// Export accepts a suggested basename, never a destination from the webview.
func (a *App) Export(filename, body string) (bool, error) {
	return exportFile(a.appContext(), filename, body, wails.SaveFileDialog)
}

func validExportName(name string) bool {
	return filepath.IsLocal(name) && strings.TrimSpace(name) == name && strings.TrimSpace(strings.TrimSuffix(name, filepath.Ext(name))) != "" &&
		!strings.ContainsAny(name, "/\\:*?\"<>|") && !strings.ContainsFunc(name, func(r rune) bool {
		return unicode.IsControl(r) || unicode.Is(unicode.Bidi_Control, r)
	})
}

func exportFile(ctx context.Context, filename, body string, choose func(context.Context, wails.SaveDialogOptions) (string, error)) (bool, error) {
	return exportWithImages(ctx, filename, body, nil, choose)
}

func (a *App) ExportMarkdown(filename, body string, images []string) (bool, error) {
	if !strings.EqualFold(filepath.Ext(filename), ".md") {
		return false, errExportName
	}
	return exportWithImages(a.appContext(), filename, body, images, wails.SaveFileDialog)
}

func exportWithImages(ctx context.Context, filename, body string, images []string, choose func(context.Context, wails.SaveDialogOptions) (string, error)) (bool, error) {
	if !validExportName(filename) {
		return false, errExportName
	}
	ext := strings.ToLower(filepath.Ext(filename))
	switch ext {
	case ".md", ".txt", ".tsv", ".ris", ".bib", ".csv", ".json", ".hwpx", ".docx":
		if len(body) > 32<<20 || !utf8.ValidString(body) || strings.IndexByte(body, 0) >= 0 ||
			(ext == ".json" && !json.Valid([]byte(body))) || ((ext == ".docx" || ext == ".hwpx") && strings.TrimSpace(body) == "") {
			return false, errExportData
		}
	case ".png", ".pdf":
		if len(body) > 180<<20 {
			return false, errExportData
		}
	default:
		return false, errExportName
	}
	target, err := choose(ctx, wails.SaveDialogOptions{
		Title: "새 파일로 내보내기", DefaultFilename: filename, CanCreateDirectories: true,
		Filters: []wails.FileFilter{{DisplayName: strings.ToUpper(ext[1:]), Pattern: "*" + ext}},
	})
	if err != nil {
		return false, errExportWrite
	}
	if target == "" {
		return false, nil
	}
	if filepath.Ext(target) == "" {
		target += ext
	}
	if !filepath.IsAbs(target) || !validExportName(filepath.Base(target)) || !strings.EqualFold(filepath.Ext(target), ext) {
		return false, errExportName
	}
	if _, err := os.Lstat(target); err == nil {
		return false, errExportExists
	} else if !os.IsNotExist(err) {
		return false, errExportWrite
	}
	var data []byte
	switch ext {
	case ".pdf", ".png":
		data, err = exportBinary(ext, body)
	case ".docx", ".hwpx":
		if ext == ".docx" && strings.HasPrefix(body, draftSignature) {
			data, err = draftWord(strings.TrimPrefix(body, draftSignature))
		} else {
			data, err = officeDocument(ctx, ext, body)
		}
	default:
		data = []byte(body)
	}
	if err != nil {
		return false, err
	}
	if ctx.Err() != nil {
		return false, nil
	}
	if len(images) == 0 {
		return writeNewFile(target, data)
	}
	if ext != ".md" {
		return false, errExportName
	}
	// Every export owns a new sibling folder. Only remove files we created.
	dir, err := os.MkdirTemp(filepath.Dir(target), "figures-")
	if err != nil {
		return false, errExportWrite
	}
	var written []string
	committed := false
	defer func() {
		if !committed {
			for _, file := range written {
				os.Remove(file)
			}
			os.Remove(dir)
		}
	}()
	var refs strings.Builder
	refs.WriteString("\n")
	for i, image := range images {
		if ctx.Err() != nil {
			return false, nil
		}
		pixels, err := exportBinary(".png", image)
		if err != nil {
			return false, err
		}
		name := fmt.Sprintf("figure-%03d.png", i+1)
		path := filepath.Join(dir, name)
		if _, err := writeNewFile(path, pixels); err != nil {
			return false, err
		}
		written = append(written, path)
		fmt.Fprintf(&refs, "\n[naranhi-figure-%d]: %s/%s", i+1, filepath.Base(dir), name)
	}
	committed, err = writeNewFile(target, append(data, refs.String()...))
	return committed, err
}

func writeNewFile(target string, data []byte) (bool, error) {
	// O_EXCL also covers a path replaced with a symlink while the dialog or
	// converter was running. Never truncate or unlink an existing document.
	f, err := os.OpenFile(target, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	if os.IsExist(err) {
		return false, errExportExists
	}
	if err != nil {
		return false, errExportWrite
	}
	if _, err = f.Write(data); err == nil {
		err = f.Sync()
	}
	if closeErr := f.Close(); err != nil || closeErr != nil {
		os.Remove(target)
		return false, errExportWrite
	}
	return true, nil
}

func exportBinary(ext, body string) ([]byte, error) {
	mime := "image/png"
	if ext == ".pdf" {
		mime = "application/pdf"
	}
	encoded, ok := strings.CutPrefix(body, "data:"+mime+";base64,")
	if !ok || base64.StdEncoding.DecodedLen(len(encoded)) > (128<<20)+2 {
		return nil, errExportData
	}
	data, err := base64.StdEncoding.DecodeString(encoded)
	if err != nil || len(data) > 128<<20 {
		return nil, errExportData
	}
	if ext == ".pdf" {
		if !bytes.HasPrefix(data, []byte("%PDF-")) || !bytes.HasSuffix(bytes.TrimSpace(data), []byte("%%EOF")) {
			return nil, errExportData
		}
	} else {
		if _, err := png.DecodeConfig(bytes.NewReader(data)); err != nil || !bytes.HasSuffix(data, []byte("IEND\xaeB\x60\x82")) {
			return nil, errExportData
		}
	}
	return data, nil
}

// Resolve the same bundled runtime and script as IeumOffice's own launchers.
// The Windows .cmd launcher is not interpolated into a shell command.
func officeProgram() (string, string, error) {
	home, _ := os.UserHomeDir()
	var dirs []string
	if runtime.GOOS == "windows" {
		dirs = []string{
			filepath.Join(os.Getenv("LOCALAPPDATA"), "Programs", "IeumOffice", "resources", "cli"),
			filepath.Join(os.Getenv("ProgramFiles"), "IeumOffice", "resources", "cli"),
		}
	} else {
		const location = "Applications/IeumOffice.app/Contents/Resources/cli"
		dirs = []string{"/" + location, filepath.Join(home, location)}
		if bin, err := filepath.EvalSymlinks(filepath.Join(home, ".local", "bin", "ieumoffice")); err == nil {
			dirs = append(dirs, filepath.Dir(bin))
		}
	}
	if home != "" {
		if data, err := os.ReadFile(filepath.Join(home, ".ieumoffice", "launcher")); err == nil {
			dirs = append(dirs, strings.TrimSpace(strings.SplitN(string(data), "\n", 2)[0]))
		}
	}
	for _, dir := range dirs {
		if !filepath.IsAbs(dir) || strings.HasPrefix(dir, "\\\\") || strings.HasPrefix(dir, "//") || filepath.Base(dir) != "cli" {
			continue
		}
		script := filepath.Join(dir, "genoffice.cjs")
		exe := filepath.Join(dir, "..", "..", "MacOS", "IeumOffice")
		if runtime.GOOS == "windows" {
			exe = filepath.Join(dir, "..", "..", "IeumOffice.exe")
		}
		if st, err := os.Stat(exe); err != nil || !st.Mode().IsRegular() {
			continue
		}
		if st, err := os.Stat(script); err == nil && st.Mode().IsRegular() {
			return exe, script, nil
		}
	}
	return "", "", errors.New("이음오피스를 설치하고 한 번 실행한 뒤 다시 시도해 주세요.")
}

func officeDocument(parent context.Context, ext, body string) ([]byte, error) {
	exe, script, err := officeProgram()
	if err != nil {
		return nil, err
	}
	dir, err := os.MkdirTemp("", "naranhi-export-")
	if err != nil {
		return nil, errExportWrite
	}
	defer os.RemoveAll(dir)
	ctx, cancel := context.WithTimeout(parent, 120*time.Second)
	defer cancel()
	run := func(args ...string) ([]byte, error) {
		cmd := exec.CommandContext(ctx, exe, append([]string{script}, append(args, "--json")...)...)
		cmd.Dir = dir
		cmd.Env = []string{"ELECTRON_RUN_AS_NODE=1", "TEMP=" + dir, "TMP=" + dir, "TMPDIR=" + dir}
		for _, key := range []string{"HOME", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "SystemRoot", "WINDIR", "LANG"} {
			if value, ok := os.LookupEnv(key); ok {
				cmd.Env = append(cmd.Env, key+"="+value)
			}
		}
		cmd.WaitDelay = 2 * time.Second
		output, err := cmd.Output()
		if ctx.Err() != nil {
			return nil, errors.New("원고 저장이 취소되었거나 제한 시간을 초과했습니다.")
		}
		if err != nil {
			return nil, errOffice
		}
		return output, nil
	}
	var lines []string
	for line := range strings.SplitSeq(body, "\n") {
		if value := strings.TrimSpace(line); value != "" {
			lines = append(lines, value)
			if len(lines) > 50000 {
				return nil, errExportData
			}
		}
	}
	if len(lines) == 0 {
		return nil, errExportData
	}
	format := ext[1:]
	out := filepath.Join(dir, "draft"+ext)
	domain, option, input := "docs", "--from", filepath.Join(dir, "draft.html")
	var source []byte
	if ext == ".docx" {
		var doc strings.Builder
		for i, line := range lines {
			tag := "p"
			if i == 0 {
				tag = "h1"
			}
			doc.WriteString("<" + tag + ">" + html.EscapeString(line) + "</" + tag + ">\n")
		}
		source = []byte(doc.String())
	} else {
		domain, option, input = "hwp", "--ops", filepath.Join(dir, "operations.json")
		// The local Hangul editor accepts at most 100 paragraphs per insertion.
		var ops []map[string]any
		for i := 0; i < len(lines); i += 100 {
			ops = append(ops, map[string]any{"op": "insert_paragraphs", "where": "end", "paragraphs": lines[i:min(len(lines), i+100)]})
		}
		ops = append(ops, map[string]any{"op": "format_paragraph", "find": lines[0], "align": "center", "size": 18, "space_after": 10, "bold": true})
		source, err = json.Marshal(ops)
		if err != nil {
			return nil, errOffice
		}
	}
	if err = os.WriteFile(input, source, 0600); err != nil {
		return nil, errExportWrite
	}
	if _, err = run("create", "--type", format, option, input, "--out", out); err != nil {
		return nil, err
	}
	if ext == ".docx" {
		// Set the East Asian font explicitly. Relying on a Latin font's
		// automatic fallback can leave Hangul blank in third-party readers.
		font := "AppleMyungjo"
		if runtime.GOOS == "windows" {
			font = "Batang"
		}
		indexes := make([]int, len(lines))
		for i := range indexes {
			indexes[i] = i
		}
		ops := []map[string]any{
			{"op": "setFont", "target": map[string]any{"blockIndexes": indexes}, "fontFamily": font},
			{"op": "setParagraphFormat", "target": map[string]any{"blockIndexes": indexes[:1]}, "align": "center", "spaceAfter": 240},
		}
		if len(lines) > 1 {
			ops = append(ops, map[string]any{"op": "setParagraphFormat", "target": map[string]any{"blockIndexes": indexes[1:]}, "lineSpacing": 1.5, "spaceAfter": 100})
		}
		data, err := json.Marshal(ops)
		style := filepath.Join(dir, "style.json")
		if err != nil || os.WriteFile(style, data, 0600) != nil {
			return nil, errExportWrite
		}
		styled := filepath.Join(dir, "styled.docx")
		if _, err = run("docs", "apply", out, "--ops", style, "--out", styled); err != nil {
			return nil, err
		}
		out = styled
	}
	raw, err := run(domain, "read", out, "--full")
	if err != nil {
		return nil, err
	}
	var result struct {
		Status string
		Detail struct {
			Text  string
			Items []struct{ Text string }
		}
	}
	if json.Unmarshal(raw, &result) != nil || result.Status != "ok" {
		return nil, errOffice
	}
	actual := result.Detail.Text
	if ext == ".docx" {
		var blocks []string
		for _, item := range result.Detail.Items {
			blocks = append(blocks, item.Text)
		}
		actual = strings.Join(blocks, "\n")
	}
	if strings.Join(strings.Fields(actual), " ") != strings.Join(strings.Fields(body), " ") {
		return nil, errors.New("저장한 문서와 원고 내용이 달라 내보내기를 중단했습니다.")
	}
	data, err := os.ReadFile(out)
	if err != nil || !bytes.HasPrefix(data, []byte("PK\x03\x04")) {
		return nil, errOffice
	}
	return data, nil
}
