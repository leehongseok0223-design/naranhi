package main

import (
	"context"
	"errors"
	"testing"
)

func TestDirectReadingLifecycle(t *testing.T) {
	a := &App{ctx: t.Context()}
	// A rejected sentence exercises the app session lifecycle without opening
	// the user's model or launching a subprocess.
	bad := func() {
		if _, err := a.ReadAloud("", "F1", "auto"); err == nil {
			t.Fatal("empty sentence accepted")
		}
	}
	bad()
	s := a.audio.reading
	if s == nil || !s.Active() {
		t.Fatal("no live reader")
	}
	a.audio.stop(true)
	if !s.Active() {
		t.Fatal("local reading stopped in privacy mode")
	}
	a.StopReadAloud()
	if s.Active() || a.audio.reading != nil {
		t.Fatal("session survived stop")
	}
	bad()
	s = a.audio.reading
	ctx, end, err := a.audio.begin(t.Context(), false)
	if err != nil {
		t.Fatal(err)
	}
	if s.Active() {
		t.Fatal("model kept loaded during export")
	}
	bad()
	a.StopReadAloud()
	if ctx.Err() != nil || a.audio.reading != nil {
		t.Fatal("read-aloud stop interrupted export")
	}
	end()
	bad()
	s = a.audio.reading
	a.audio.shutdown()
	if s.Active() {
		t.Fatal("session survived shutdown")
	}
	if _, err := a.ReadAloud("다음 문장", "F1", "auto"); !errors.Is(err, context.Canceled) {
		t.Fatal("restarted during shutdown", err)
	}
}
