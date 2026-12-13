package main

import (
	"io"
	"net/http"
	"strings"
	"testing"
	"time"
)

func TestReader(t *testing.T) {
	root := t.TempDir()
	t.Setenv("APPDATA", root)
	t.Setenv("HOME", root)
	launched := make(chan string, 1)
	go serve(func(u string) { launched <- u })
	var u string
	select {
	case u = <-launched:
	case <-time.After(10 * time.Second):
		t.Fatal("no server")
	}
	parts := strings.Split(u, "#")
	base, token := parts[0], parts[1]
	for _, page := range []string{"", "reader.mjs", "layout.mjs", "pdf-export.mjs", "catalog.mjs", "catalog.css", "memo.css", "memo.mjs", "settings.css", "settings.mjs", "research.mjs", "ResearchSkills/NOTICE.md", "ResearchSkills/LICENSE.txt", "pdf.worker.min.mjs"} {
		r, e := http.Get(base + page)
		if e != nil || r.StatusCode != 200 {
			t.Fatal(page, e)
		}
		r.Body.Close()
	}
	revision := strings.Repeat("e", 64)
	send := func(path, body, secret string, status int) string {
		req, _ := http.NewRequest("POST", base+path, strings.NewReader(body))
		req.Header.Set("Origin", strings.TrimSuffix(base, "/"))
		req.Header.Set("X-Naranhi", secret)
		if strings.HasPrefix(path, "pdf-") {
			req.Header.Set("X-PDF-Revision", revision)
		}
		r, e := http.DefaultClient.Do(req)
		if e != nil || r.StatusCode != status {
			t.Fatal(path, e, r)
		}
		defer r.Body.Close()
		data, _ := io.ReadAll(r.Body)
		return string(data)
	}
	id := strings.Repeat("a", 64)
	send("read?key=library", "", "", 403)
	send("privacy", "on", "", 403)
	send("tools?model=codex", "install", "", 403)
	send("tools?model=invalid", "login", token, 400)
	send("tools?model=claude", "custom", token, 400)
	send("backup", "", "", 403)
	send("restore", "", token, 400)
	if send("privacy", "on", token, 200) != "true\n" {
		t.Fatal("private mode")
	}
	for _, route := range []string{"search", "kci", "ask", "status", "translate", "update"} {
		send(route, "", token, 423)
	}
	for _, action := range []string{"check", "install", "login", "install-node"} {
		send("tools?model=codex", action, token, 423)
		send("tools?model=claude", action, token, 423)
	}
	if send("privacy", "", token, 200) != "true\n" {
		t.Fatal("privacy persistence")
	}
	key := id + "-codex_ko_pdf"
	send("pdf-info?key="+key, "", "", 403)
	send("write?key="+id, sourceFixture, token, 200)
	send("pdf-write?key="+key, renderedFixture(revision), token, 200)
	send("pdf-info?key="+key, "", token, 200)
	if send("pdf-read?key="+key, "", token, 200) != renderedFixture(revision) {
		t.Fatal("offline PDF in privacy mode")
	}
	if send("privacy", "off", token, 200) != "false\n" {
		t.Fatal("privacy reset")
	}
	send("write?key=../test", "", token, 400)
	for _, suffix := range []string{"", "-notes", "-codex_ko_pages", "-codex_ko_layout"} {
		send("write?key="+id+suffix, "초안", token, 200)
		send("write?key="+id+suffix, "연구", token, 200)
		if send("read?key="+id+suffix, "", token, 200) != "연구" {
			t.Fatal("save failed")
		}
	}
	send("remove?key="+id, "", token, 200)
	send("read?key="+id+"-notes", "", token, 204)
}

func TestVersions(t *testing.T) {
	for tag, ok := range map[string]bool{"v1.15.1": true, "v1.16": true, "v2.0": true, "v1.15": false, "v1.15.0": false, "v1.9": false, "v2.0-beta": false, "v2.0/site": false} {
		if newer(tag, "1.15") != ok {
			t.Fatal(tag)
		}
	}
}
