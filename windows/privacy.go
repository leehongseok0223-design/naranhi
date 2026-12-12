package main

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"sync"
)

// This flag lives outside the library so an import cannot silently enable AI.
type privacyGate struct {
	mu     sync.Mutex
	marker string
	online context.Context
	stop   context.CancelFunc
}

func (g *privacyGate) private() bool {
	_, err := os.Lstat(g.marker)
	return !os.IsNotExist(err)
}

func (g *privacyGate) settings(w http.ResponseWriter, r *http.Request) {
	b, e := io.ReadAll(http.MaxBytesReader(w, r.Body, 3))
	if e != nil {
		w.WriteHeader(400)
		return
	}
	g.mu.Lock()
	defer g.mu.Unlock()
	switch string(b) {
	case "on":
		if !g.private() {
			f, err := os.OpenFile(g.marker, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
			if err != nil {
				e = err
			} else {
				e = f.Close()
			}
		}
		if g.stop != nil {
			g.stop()
			g.stop = nil
		}
	case "off":
		e = os.Remove(g.marker)
		if os.IsNotExist(e) {
			e = nil
		}
	case "":
	default:
		w.WriteHeader(400)
		return
	}
	if e != nil {
		w.WriteHeader(500)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(g.private())
}

func (g *privacyGate) external(r *http.Request) (*http.Request, func()) {
	g.mu.Lock()
	defer g.mu.Unlock()
	if g.private() {
		return nil, nil
	}
	if g.stop == nil {
		g.online, g.stop = context.WithCancel(context.Background())
	}
	ctx, cancel := context.WithCancel(r.Context())
	remove := context.AfterFunc(g.online, cancel)
	return r.WithContext(ctx), func() { remove(); cancel() }
}

func newGate(root string) *privacyGate {
	return &privacyGate{marker: filepath.Join(root, "privacy")}
}
