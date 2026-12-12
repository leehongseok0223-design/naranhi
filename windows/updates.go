package main

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"time"
)

const version = "1.15"

var channel = "github"

var numbered = regexp.MustCompile(`^v[0-9]{1,6}\.[0-9]{1,6}(\.[0-9]{1,6})?$`)

func newer(tag, current string) bool {
	if !numbered.MatchString(tag) || !numbered.MatchString("v"+current) {
		return false
	}
	a, b := strings.Split(tag[1:]+".0", "."), strings.Split(current+".0", ".")
	for i := 0; i < 3; i++ {
		x, _ := strconv.Atoi(a[i])
		y, _ := strconv.Atoi(b[i])
		if x != y {
			return x > y
		}
	}
	return false
}
func update(w http.ResponseWriter, r *http.Request) {
	if channel == "store" {
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(map[string]string{"channel": "store"})
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 10*time.Second)
	defer cancel()
	req, _ := http.NewRequestWithContext(ctx, "GET", "https://api.github.com/repos/leehongseok0223-design/naranhi/releases/latest", nil)
	req.Header.Set("User-Agent", "Naranhi")
	client := &http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	res, err := client.Do(req)
	if err != nil {
		w.WriteHeader(503)
		return
	}
	defer res.Body.Close()
	var release struct {
		Tag               string `json:"tag_name"`
		Draft, Prerelease bool
		Assets            []struct{ Name string }
	}
	if res.StatusCode != 200 || json.NewDecoder(io.LimitReader(res.Body, 1<<20)).Decode(&release) != nil {
		w.WriteHeader(503)
		return
	}
	next := ""
	if !release.Draft && !release.Prerelease && newer(release.Tag, version) {
		for _, a := range release.Assets {
			if a.Name == "Naranhi-Windows-x64.zip" {
				next = release.Tag[1:]
			}
		}
	}
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]string{"current": version, "next": next})
}
