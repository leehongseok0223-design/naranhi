package main

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestPrivacyCancelsAndSurvivesRestart(t *testing.T) {
	root := t.TempDir()
	g := newGate(root)
	r := httptest.NewRequest(http.MethodPost, "/translate", nil)
	active, done := g.external(r)
	defer done()
	w := httptest.NewRecorder()
	g.settings(w, httptest.NewRequest(http.MethodPost, "/privacy", strings.NewReader("on")))
	select {
	case <-active.Context().Done():
	case <-time.After(time.Second):
		t.Fatal("in-flight request not cancelled")
	}
	if !newGate(root).private() {
		t.Fatal("choice lost")
	}
	if req, _ := g.external(r); req != nil {
		t.Fatal("unexpected request while private")
	}
	g.settings(w, httptest.NewRequest(http.MethodPost, "/privacy", strings.NewReader("off")))
	next, done := g.external(r)
	defer done()
	if next == nil || next.Context().Err() != nil {
		t.Fatal("not resumed")
	}
}
