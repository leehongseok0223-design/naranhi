package main

import (
	"strings"
	"testing"
)

func TestIndexDoesNotNavigate(t *testing.T) {
	path := testLibrary(t)
	a := startReader(t)
	if err := a.InitializeLibrary(); err != nil {
		t.Fatal(err)
	}
	v := openPaper(t, a, path)
	id := v.Paper.ID
	if _, err := a.Read(id, 3); err != nil {
		t.Fatal(err)
	}
	items, err := a.Excerpts(id)
	if err != nil {
		t.Fatal(err)
	}
	for i, part := range []string{"How long", "Each student", "The 24", "Longer reading"} {
		if !strings.Contains(items[i], part) {
			t.Fatal(i, items[i])
		}
	}
	hits, err := a.SearchLibrary([]string{id}, "reading   time")
	if err != nil || len(hits) != 3 {
		t.Fatalf("hits %v, %v", hits, err)
	}
	if _, err := a.Preview(id, 1); err != nil {
		t.Fatal(err)
	}
	p, _ := a.paper(id)
	if p.Page != 3 || a.page != 3 {
		t.Fatal("search changed active page")
	}
	if err := a.SaveMarks(id, []Mark{{ID: "red", Page: 3, Kind: "underline", Side: "original", Rects: [][]float64{{0, .2, .3, .01}}}}); err != nil {
		t.Fatal(err)
	}
	if marks, err := a.Marks(id); err != nil || len(marks) != 1 {
		t.Fatal("lost mark", err)
	}
	if err := a.Remove(id); err != nil {
		t.Fatal(err)
	}
	if _, err := a.Excerpts(id); err == nil {
		t.Fatal("deleted document in index")
	}
}
