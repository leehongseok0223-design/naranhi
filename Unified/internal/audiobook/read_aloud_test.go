package audiobook

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestReadSessionValidationAndStop(t *testing.T) {
	s := NewReadSession(t.Context(), t.TempDir())
	defer s.Stop()
	for _, test := range [][3]string{{" ", "F1", "auto"}, {"x\x00", "F1", "ko"}, {"문장", "../F1", "en"}, {"문장", "F1", "none"}, {strings.Repeat("가", 301), "M5", "ko"}} {
		if _, err := s.Read(test[0], test[1], test[2]); err == nil || !s.Active() {
			t.Fatal("invalid request reached worker", err)
		}
	}
	if _, err := s.Read("낭독", "F1", "auto"); err == nil || !strings.Contains(err.Error(), "낭독 도구") || s.Active() {
		t.Fatal("missing runtime did not invalidate session", err)
	}
	s.Stop()
	if _, err := s.Read("다음 문장", "F1", "auto"); !errors.Is(err, context.Canceled) {
		t.Fatal(err)
	}
}

type speechPipe struct{ bytes.Buffer }

func (*speechPipe) Close() error { return nil }

func TestReadAloudProtocol(t *testing.T) {
	text := "참고문헌\n정확히 읽어 주세요 [1]."
	for _, tc := range []struct {
		size uint32
		data string
		ok   bool
	}{
		{4, "\xff\xfbxx", true}, {3, "abc", false}, {4, "abcd", false}, {4, "\xff\xfb", false}, {2<<20 + 1, "", false},
	} {
		var input, output speechPipe
		binary.Write(&output, binary.BigEndian, tc.size)
		output.WriteString(tc.data)
		w := readWorker{in: &input, out: &output}
		url, err := w.exchange(Request{Text: text})
		if (err == nil) != tc.ok || (tc.ok && url != "data:audio/mpeg;base64,"+base64.StdEncoding.EncodeToString([]byte(tc.data))) {
			t.Fatal(tc, err)
		}
		var req Request
		if bytes.Count(input.Bytes(), []byte{'\n'}) != 1 || json.Unmarshal(input.Bytes(), &req) != nil || req.Text != text {
			t.Fatal("text was altered or sent over multiple lines")
		}
	}
}

func TestLiveReaderLocal(t *testing.T) {
	root := os.Getenv("NARANHI_AUDIO_TEST_ROOT")
	if root == "" {
		t.Skip("requires an installed Supertonic runtime")
	}
	tmp := t.TempDir()
	for _, key := range []string{"TMPDIR", "TEMP", "TMP"} {
		t.Setenv(key, tmp)
	}
	folders := func() []string {
		paths, err := filepath.Glob(filepath.Join(tmp, "naranhi-read-*"))
		if err != nil {
			t.Fatal(err)
		}
		return paths
	}
	s := newReadSession(t.Context(), root, 750*time.Millisecond)
	defer s.Stop()
	clip := func(text, voice, lang string) {
		start := time.Now()
		url, err := s.Read(text, voice, lang)
		if err != nil || len(url) < 1024 || !strings.HasPrefix(url, "data:audio/mpeg;base64,") {
			t.Fatal(err, len(url))
		}
		t.Logf("%s: %d bytes in %s", voice, len(url), time.Since(start))
	}
	clip("가장 먼저 읽는 문장입니다.", "F1", "ko")
	first := folders()
	if len(first) != 1 {
		t.Fatal(first)
	}
	clip("Next, we will listen to another sentence.", "M3", "auto")
	clip("참고문헌", "F1", "auto")
	if paths := folders(); len(paths) != 1 || paths[0] != first[0] {
		t.Fatal("model restarted", paths, first)
	}
	select {
	case <-s.done:
	case <-time.After(5 * time.Second):
		t.Fatal("idle session did not exit")
	}
	if len(folders()) != 0 {
		t.Fatal("idle worker directory was not removed")
	}

	active := NewReadSession(t.Context(), root)
	defer active.Stop()
	results := make(chan error, 2)
	for range 2 {
		go func() {
			_, err := active.Read(strings.Repeat("첫 문장에서 읽던 본문입니다. ", 15), "M1", "auto")
			results <- err
		}()
	}
	until := time.Now().Add(4 * time.Second)
	for len(folders()) == 0 && time.Now().Before(until) {
		time.Sleep(5 * time.Millisecond)
	}
	active.Stop()
	for range 2 {
		select {
		case err := <-results:
			if !errors.Is(err, context.Canceled) {
				t.Fatal("in-flight request not cancelled", err)
			}
		case <-time.After(3 * time.Second):
			t.Fatal("queued call did not return")
		}
	}
	if len(folders()) != 0 {
		t.Fatal("stopped worker directory was not removed")
	}
}
