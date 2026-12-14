package library

import (
	"errors"
	"testing"
)

func TestPreviewCommitConflictUndo(t *testing.T) {
	s := openStore(t, ":memory:")
	requireOK(t, s.Initialize())
	empty := []Collection{}
	created := []Collection{{ID: "f", Name: "연구"}}
	before := EntryState{Metadata: Metadata{Title: "A"}, Organization: Classification{Tags: []string{}, FolderIDs: []string{}}}
	after := EntryState{Metadata: Metadata{Title: "B", Journal: "Journal"}, Organization: Classification{Tags: []string{"교육"}, FolderIDs: []string{"f"}}, Memo: "메모"}
	for _, id := range []string{one, two} {
		_, err := s.Register(id, "x", "A", 1)
		requireOK(t, err)
	}
	plan := BatchEdit{empty, created, []Edit{{one, before, after}, {two, before, after}}}
	requireOK(t, s.SetMemo(two, "경합"))
	if !errors.Is(s.ApplyBatch(plan), conflict) {
		t.Fatal("stale edits accepted")
	}
	if m, _ := s.Metadata(one); m.Title != "A" {
		t.Fatal("partial update")
	}
	requireOK(t, s.SetMemo(two, ""))
	requireOK(t, s.ApplyBatch(plan))
	if m, _ := s.Metadata(two); m.Title != "B" {
		t.Fatal("missing update")
	}
	undo := BatchEdit{created, empty, []Edit{{one, after, before}, {two, after, before}}}
	requireOK(t, s.SetData("organization", "demo", `{"folderIDs":["f"],"tags":[]}`))
	if !errors.Is(s.ApplyBatch(undo), conflict) {
		t.Fatal("would orphan new records")
	}
	requireOK(t, s.SetData("organization", "demo", `{"folderIDs":[],"tags":[]}`))
	requireOK(t, s.ApplyBatch(undo))
	if p, _ := s.Get(one); p.Title != "A" || p.Memo != "" {
		t.Fatal("undo failed")
	}
}
