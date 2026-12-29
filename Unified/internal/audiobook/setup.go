package audiobook

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/sha256"
	_ "embed"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"time"
)

//go:embed requirements.txt
var requirements []byte

type Runtime struct {
	Ready   bool
	Model   string
	Python  string
	Message string
}

type modelFile struct {
	name   string
	size   int64
	digest string
}

// Cache only successful checks within this app session. Opening the reader and
// trying several voices should not repeatedly read 400 MB from an external SSD.
var verified sync.Map

func (m modelFile) valid(dir string) bool {
	path := filepath.Join(dir, m.name)
	info, err := os.Stat(path)
	if err != nil || !info.Mode().IsRegular() || info.Size() != m.size {
		return false
	}
	key := path + ":" + m.digest
	if old, ok := verified.Load(key); ok {
		prev := old.(os.FileInfo)
		if os.SameFile(info, prev) && info.ModTime().Equal(prev.ModTime()) {
			return true
		}
	}
	f, err := os.Open(path)
	if err != nil {
		return false
	}
	defer f.Close()
	h := sha256.New()
	if _, err := io.Copy(h, io.LimitReader(f, m.size+1)); err != nil || fmt.Sprintf("%x", h.Sum(nil)) != m.digest {
		return false
	}
	verified.Store(key, info)
	return true
}

func findModel(ctx context.Context, root string) string {
	dirs := []string{filepath.Join(root, "supertonic-3")}
	if home, err := os.UserHomeDir(); err == nil {
		dirs = append(dirs, filepath.Join(home, ".cache", "supertonic3"), filepath.Join(home, "models", "supertonic-3"))
	}
next:
	for _, dir := range dirs {
		for _, file := range modelFiles {
			if ctx.Err() != nil || !file.valid(dir) {
				continue next
			}
		}
		return dir
	}
	return ""
}

func venvPython(root string) string {
	if runtime.GOOS == "windows" {
		return filepath.Join(root, "venv", "Scripts", "python.exe")
	}
	return filepath.Join(root, "venv", "bin", "python")
}

// Inspect never installs software, writes files or contacts external services.
func Inspect(root string) Runtime {
	return inspect(context.Background(), root)
}

func inspect(ctx context.Context, root string) Runtime {
	if !filepath.IsAbs(root) {
		return Runtime{Message: "오디오북 저장 경로를 확인해 주세요."}
	}
	r := Runtime{Model: findModel(ctx, root)}
	stamp, err := readFile(root, filepath.Join("venv", "requirements.txt"), int64(len(requirements)))
	if err == nil && bytes.Equal(stamp, requirements) {
		py := venvPython(root)
		probe, cancel := context.WithTimeout(ctx, 10*time.Second)
		defer cancel()
		if PythonCommand(probe, py, "-c", "import sys; assert sys.prefix != sys.base_prefix; import numpy, onnxruntime, lameenc").Run() == nil {
			r.Python = py
		}
	}
	switch {
	case r.Model == "" && r.Python == "":
		r.Message = "낭독 도구와 Supertonic 3 음성 모델을 먼저 설치해 주세요."
	case r.Model == "":
		r.Message = "Supertonic 3 음성 모델을 먼저 내려받아 주세요."
	case r.Python == "":
		r.Message = "이 기기의 Supertonic 3 모델을 찾았습니다. 낭독 도구를 설치해 주세요."
	default:
		r.Ready = true
	}
	return r
}

// PythonCommand ignores user-site packages, shell startup files, inherited API
// credentials and Python/pip overrides. All arguments are passed without a shell.
func PythonCommand(ctx context.Context, python string, args ...string) *exec.Cmd {
	cmd := exec.CommandContext(ctx, python, append([]string{"-I", "-B", "-X", "utf8"}, args...)...)
	hidePythonWindow(cmd)
	cmd.WaitDelay = time.Second
	cmd.Env = []string{"PIP_CONFIG_FILE=" + strings.ToLower(os.DevNull), "PIP_DISABLE_PIP_VERSION_CHECK=1"}
	for _, key := range []string{"HOME", "LANG", "TMPDIR", "TEMP", "TMP", "SystemRoot", "WINDIR", "USERPROFILE", "LOCALAPPDATA", "APPDATA", "ProgramData", "ProgramFiles", "OS", "PROCESSOR_ARCHITECTURE"} {
		if s, ok := os.LookupEnv(key); ok {
			cmd.Env = append(cmd.Env, key+"="+s)
		}
	}
	return cmd
}

func findPython(ctx context.Context) string {
	var paths []string
	for _, minor := range []string{"12", "13", "11"} {
		exe := "python3." + minor
		switch runtime.GOOS {
		case "darwin":
			paths = append(paths, "/opt/homebrew/bin/"+exe, "/usr/local/bin/"+exe, "/Library/Frameworks/Python.framework/Versions/3."+minor+"/bin/"+exe)
		case "windows":
			dir := "Python3" + minor
			local := os.Getenv("LOCALAPPDATA")
			paths = append(paths,
				filepath.Join(local, "Programs", "Python", dir, "python.exe"),
				filepath.Join(local, "Python", "pythoncore-3."+minor+"-64", "python.exe"),
				filepath.Join(os.Getenv("ProgramFiles"), dir, "python.exe"))
		}
		if p, err := exec.LookPath(exe); err == nil {
			paths = append(paths, p)
		}
	}
	for _, name := range []string{"python3", "python"} {
		if p, err := exec.LookPath(name); err == nil {
			paths = append(paths, p)
		}
	}
	for _, p := range paths {
		if ctx.Err() != nil {
			return ""
		}
		if !filepath.IsAbs(p) || strings.HasPrefix(filepath.ToSlash(p), "//") {
			continue
		}
		if runtime.GOOS == "windows" && (!strings.EqualFold(filepath.Ext(p), ".exe") ||
			strings.Contains(strings.ToLower(filepath.ToSlash(p)), "/windowsapps/")) {
			continue
		}
		if info, err := os.Stat(p); err != nil || !info.Mode().IsRegular() {
			continue
		}
		probe, cancel := context.WithTimeout(ctx, 5*time.Second)
		err := PythonCommand(probe, p, "-c", "import sys, venv, ensurepip; sys.exit(not ((3,11) <= sys.version_info < (3,14) and sys.maxsize > 2**32))").Run()
		cancel()
		if err == nil {
			return p
		}
	}
	return ""
}

func installPackages(ctx context.Context, root string) error {
	base := findPython(ctx)
	if base == "" {
		return errors.New("64비트 Python 3.11~3.13을 python.org에서 설치한 뒤 다시 시도해 주세요.")
	}
	dir := filepath.Join(root, "venv")
	if st, err := os.Lstat(dir); err == nil && !st.IsDir() {
		return errors.New("오디오북 전용 Python 폴더를 확인해 주세요.")
	}
	// A failed repair must not leave the old ready marker in place.
	req := filepath.Join(dir, "requirements.txt")
	if err := os.Remove(req); err != nil && !os.IsNotExist(err) {
		return err
	}
	if err := PythonCommand(ctx, base, "-m", "venv", dir).Run(); err != nil {
		return errors.New("오디오북 전용 Python 환경을 만들 수 없습니다. 쓰기 권한과 저장 공간을 확인해 주세요.")
	}
	temp, err := os.CreateTemp(dir, "packages-*.txt")
	if err != nil {
		return err
	}
	defer os.Remove(temp.Name())
	_, writeErr := temp.Write(requirements)
	if err := temp.Close(); err != nil {
		return err
	}
	if writeErr != nil {
		return writeErr
	}
	cmd := PythonCommand(ctx, venvPython(root), "-m", "pip", "--isolated", "--require-virtualenv", "--no-input",
		"--disable-pip-version-check", "--no-cache-dir", "install", "--index-url", "https://pypi.org/simple",
		"--only-binary=:all:", "--require-hashes", "--force-reinstall", "-r", temp.Name())
	if err := cmd.Run(); err != nil {
		return errors.New("낭독 도구를 설치하지 못했습니다. pypi.org와 files.pythonhosted.org 연결, Python 버전과 저장 공간을 확인해 주세요.")
	}
	return os.Rename(temp.Name(), req)
}

var modelClient = &http.Client{
	Timeout: 15 * time.Minute,
	CheckRedirect: func(req *http.Request, via []*http.Request) error {
		host := req.URL.Hostname()
		if len(via) > 8 || req.URL.Scheme != "https" || !(host == "huggingface.co" || strings.HasSuffix(host, ".hf.co") || strings.HasSuffix(host, ".huggingface.co")) {
			return errors.New("허용되지 않은 모델 주소입니다.")
		}
		return nil
	},
}

func (m modelFile) download(ctx context.Context, root string, client *http.Client) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, modelURL+m.name, nil)
	if err != nil {
		return err
	}
	response, err := client.Do(req)
	if err != nil {
		return errors.New("huggingface.co 및 *.hf.co 연결을 확인해 주세요.")
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK {
		return fmt.Errorf("huggingface.co에서 모델을 받지 못했습니다 (HTTP %d).", response.StatusCode)
	}
	// Confine replacements to our runtime root even if a model subdirectory
	// has become a symlink to another application's model cache.
	base, err := os.OpenRoot(root)
	if err != nil {
		return err
	}
	defer base.Close()
	dst := filepath.Join("supertonic-3", m.name)
	if err := base.MkdirAll(filepath.Dir(dst), 0700); err != nil {
		return err
	}
	tmp := dst + "." + rand.Text() + ".part"
	part, err := base.OpenFile(tmp, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600)
	if err != nil {
		return err
	}
	defer base.Remove(tmp)
	h := sha256.New()
	n, copyErr := io.Copy(io.MultiWriter(part, h), io.LimitReader(response.Body, m.size+1))
	if err := part.Close(); err != nil {
		return err
	}
	if copyErr != nil || n != m.size || fmt.Sprintf("%x", h.Sum(nil)) != m.digest {
		return fmt.Errorf("%s 파일을 확인할 수 없습니다. 모델을 다시 받아 주세요.", m.name)
	}
	if err := ctx.Err(); err != nil {
		return err
	}
	return base.Rename(tmp, dst)
}

func Setup(ctx context.Context, root string, status func(string)) (Runtime, error) {
	if err := ctx.Err(); err != nil {
		return Runtime{}, err
	}
	if !filepath.IsAbs(root) {
		return Runtime{}, errors.New("오디오북 저장 경로를 확인해 주세요.")
	}
	if status == nil {
		status = func(string) {}
	}
	r := inspect(ctx, root)
	if err := ctx.Err(); err != nil {
		return r, err
	}
	if r.Ready {
		return r, nil
	}
	if err := os.MkdirAll(root, 0700); err != nil {
		return r, err
	}
	if r.Python == "" {
		status("낭독 도구를 설치하고 있습니다.")
		err := installPackages(ctx, root)
		if ctx.Err() != nil {
			return r, ctx.Err()
		}
		if err != nil {
			return r, err
		}
	}
	if r.Model == "" {
		dir := filepath.Join(root, "supertonic-3")
		for i, file := range modelFiles {
			if ctx.Err() != nil {
				return r, ctx.Err()
			}
			if file.valid(dir) {
				continue
			}
			status(fmt.Sprintf("Supertonic 3 음성 모델 다운로드 중 (%d/%d)", i+1, len(modelFiles)))
			err := file.download(ctx, root, modelClient)
			if ctx.Err() != nil {
				return r, ctx.Err()
			}
			if err != nil {
				return r, err
			}
		}
	}
	status("낭독 도구와 음성 모델을 확인하고 있습니다.")
	r = inspect(ctx, root)
	if err := ctx.Err(); err != nil {
		return r, err
	}
	if !r.Ready {
		return r, errors.New("낭독 환경을 확인하지 못했습니다. Python과 설치 파일을 확인해 주세요.")
	}
	return r, nil
}
