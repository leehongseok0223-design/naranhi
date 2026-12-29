package audiobook

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"errors"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"time"
	"unicode/utf8"
)

// ReadSession owns a single Python process. One goroutine serializes the pipe
// exchanges so a prefetch cannot receive a previous sentence's audio.
type ReadSession struct {
	ctx      context.Context
	cancel   context.CancelFunc
	requests chan readRequest
	done     chan struct{}
}

type readRequest struct {
	sentence Request
	reply    chan readReply
}

type readReply struct {
	clip string
	err  error
}

func NewReadSession(parent context.Context, root string) *ReadSession {
	return newReadSession(parent, root, 2*time.Minute)
}

func newReadSession(parent context.Context, root string, idle time.Duration) *ReadSession {
	ctx, cancel := context.WithCancel(parent)
	s := &ReadSession{ctx: ctx, cancel: cancel, requests: make(chan readRequest), done: make(chan struct{})}
	go s.serve(root, idle)
	return s
}

func (s *ReadSession) Active() bool { return s.ctx.Err() == nil }

func (s *ReadSession) Stop() {
	s.cancel()
	select {
	case <-s.done:
	case <-time.After(2 * time.Second): // Slow or disconnected model drive.
	}
}

func (s *ReadSession) Read(text, voice, language string) (string, error) {
	if !utf8.ValidString(text) || utf8.RuneCountInString(text) > 300 {
		return "", errors.New("한 번에 300자 이내로 읽을 수 있습니다.")
	}
	r := Request{Title: "본문 낭독", Text: text, Voice: voice, Language: language, Speed: 1}
	if err := r.Validate(); err != nil {
		return "", err
	}
	reply := make(chan readReply, 1)
	select {
	case s.requests <- readRequest{r, reply}:
		// Every accepted request receives exactly one response, even if the
		// worker exits, the user stops playback, or the app is closing.
		result := <-reply
		return result.clip, result.err
	case <-s.ctx.Done():
		return "", s.ctx.Err()
	}
}

func (s *ReadSession) serve(root string, idle time.Duration) {
	defer close(s.done)
	defer s.cancel()
	timer := time.NewTimer(idle)
	defer timer.Stop()
	var worker *readWorker
	for {
		select {
		case <-s.ctx.Done():
			return
		case <-timer.C:
			s.cancel()
			return
		case req := <-s.requests:
			// CommandContext interrupts a stalled write, model load or read.
			deadline := time.AfterFunc(90*time.Second, s.cancel)
			var result readReply
			if worker == nil {
				worker, result.err = startReadWorker(s.ctx, root)
				if worker != nil {
					defer worker.close()
				}
			}
			if result.err == nil {
				result.clip, result.err = worker.exchange(req.sentence)
			}
			deadline.Stop()
			if err := s.ctx.Err(); err != nil {
				result = readReply{err: err}
			}
			if result.err != nil {
				s.cancel()
				req.reply <- result
				return
			}
			req.reply <- result
			timer.Reset(idle)
		}
	}
}

type readWorker struct {
	cmd *exec.Cmd
	in  io.WriteCloser
	out io.Reader
}

var errReadVoice = errors.New("문장을 읽지 못했습니다. 낭독 도구와 목소리 설정을 확인해 주세요.")

func startReadWorker(ctx context.Context, root string) (*readWorker, error) {
	// The worker itself imports the installed packages. Avoid starting a
	// second Python interpreter for the normal runtime probe.
	stamp, err := readFile(root, filepath.Join("venv", "requirements.txt"), int64(len(requirements)))
	if err != nil || !bytes.Equal(stamp, requirements) {
		return nil, errors.New("오디오북에서 낭독 도구를 먼저 준비해 주세요.")
	}
	model := findModel(ctx, root)
	if model == "" {
		return nil, errors.New("오디오북에서 Supertonic 3 음성 모델을 먼저 준비해 주세요.")
	}
	dir, err := os.MkdirTemp("", "naranhi-read-")
	if err != nil {
		return nil, errWrite
	}
	cmd := PythonCommand(ctx, venvPython(root), filepath.Join(dir, "read_aloud.py"), model)
	cmd.Dir = dir
	defer func() {
		if cmd.Process == nil {
			os.RemoveAll(dir)
		}
	}()
	for _, name := range []string{"read_aloud.py", "narrate.py", "nd_text.py", "supertonic_helper.py"} {
		body, err := engine.ReadFile("engine/" + name)
		if err != nil || os.WriteFile(filepath.Join(dir, name), body, 0600) != nil {
			return nil, errWrite
		}
	}
	in, err := cmd.StdinPipe()
	if err != nil {
		return nil, errReadVoice
	}
	out, err := cmd.StdoutPipe()
	if err != nil {
		in.Close()
		return nil, errReadVoice
	}
	if err := cmd.Start(); err != nil {
		return nil, errReadVoice
	}
	// A Windows venv launcher can leave its child holding the other pipe
	// ends. Never let the pending read wait on that process after Stop.
	context.AfterFunc(ctx, func() {
		in.Close()
		out.Close()
	})
	return &readWorker{cmd, in, out}, nil
}

func (w *readWorker) close() {
	w.in.Close()
	_ = w.cmd.Wait()
	os.RemoveAll(w.cmd.Dir)
}

// Only a single bounded, length-prefixed MP3 is accepted per JSON line.
func (w *readWorker) exchange(r Request) (string, error) {
	var size uint32
	if json.NewEncoder(w.in).Encode(r) != nil || binary.Read(w.out, binary.BigEndian, &size) != nil || size < 4 || size > 2<<20 {
		return "", errReadVoice
	}
	data := make([]byte, size)
	if _, err := io.ReadFull(w.out, data); err != nil || data[0] != 0xff || data[1]&0xe0 != 0xe0 {
		return "", errReadVoice
	}
	return "data:audio/mpeg;base64," + base64.StdEncoding.EncodeToString(data), nil
}
