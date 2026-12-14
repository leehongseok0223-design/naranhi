package provider

import (
	"context"
	"slices"
	"strings"
	"testing"
)

type previewEvent struct {
	number   int
	body     string
	complete bool
}

func TestPagePreviewFragmentedResponse(t *testing.T) {
	pages := []BatchPage{{Number: 20, Text: "Chapter\n[[NRH_1]]\n[[NRH_abcdef012345_2]]"}, {Number: 22, Text: "Next"}}
	var got []previewEvent
	ctx := WithPagePreview(t.Context(), func(n int, body string, complete bool) {
		got = append(got, previewEvent{n, body, complete})
	})
	write := previewWriter(watchPages(ctx, pages))
	first := ` [ [ 20 , "\t한글 \"인용\" \\n \/ \ud83d\ude80\r\n[[NRH_1]]\u000A[[NRH_abcdef012345_2]]\t" `
	for _, b := range []byte(first) {
		write([]byte{b})
	}
	line := "\t한글 \"인용\" \\n / 🚀"
	want := []previewEvent{
		{20, line, false},
		{20, line + "\r\n[[NRH_1]]", false},
	}
	if !slices.Equal(got, want) {
		t.Fatalf("before the pair closes: %v", got)
	}
	rest := `], [22,"다음\n\n단락"],"NRH_COMPLETE"]`
	write([]byte(rest))
	write([]byte(first + rest))
	final, err := parsePages(first+rest, pages)
	if err != nil {
		t.Fatal(err)
	}
	want = append(want, previewEvent{20, final[20], true}, previewEvent{22, "다음", false}, previewEvent{22, final[22], true})
	if !slices.Equal(got, want) {
		t.Fatalf("got %v, want %v", got, want)
	}
}

func TestPagePreviewStopsAtInvalidPair(t *testing.T) {
	pages := []BatchPage{{Number: 2, Text: "first"}, {Number: 17, Text: "[[NRH_1]] [[NRH_2]]"}}
	for _, invalid := range []string{
		`[2,"duplicate"]`, `[1 7,"wrong\n"]`, `[17.0,"wrong\n"]`, `[17," \n"]`,
		`[17,"[[NRH_1]]"]`, `[17,"[[NRH_2]]\n"]`, `[17,"[[NRH_1]][[NRH_1]]\n"]`,
		`[17,"[[NRH_3]]\n"]`, `[17,"[[NRH_1]][[NRH_2]]","extra"]`,
		`[17,"bad\q\n"]`, `[17,"bad\u00xx\n"]`, "[17,\"bad\xff\\n\"]", "[17,\"bad\nline\\n\"]",
	} {
		count := 0
		ctx := WithPagePreview(t.Context(), func(int, string, bool) { count++ })
		write := previewWriter(watchPages(ctx, pages))
		write([]byte(`[[2,"first"],` + invalid))
		write([]byte(`[17,"[[NRH_1]] [[NRH_2]]"],"NRH_COMPLETE"]`))
		if count != 1 {
			t.Errorf("invalid pair %q, got %d previews", invalid, count)
		}
	}
}

func TestPagePreviewOptInAndCancellation(t *testing.T) {
	pages := []BatchPage{{Number: 1, Text: "first"}, {Number: 3, Text: "last"}}
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	count := 0
	ctx = WithPagePreview(ctx, func(int, string, bool) {
		count++
		cancel()
	})
	if previewWriter(ctx) != nil || previewWriter(watchPages(t.Context(), pages)) != nil ||
		previewWriter(watchPages(ctx, nil)) != nil || previewWriter(watchPages(WithPagePreview(ctx, nil), pages)) != nil {
		t.Fatal("preview enabled without both callback and pages")
	}
	ctx = watchPages(ctx, pages)
	write := previewWriter(ctx)
	write([]byte(`[[1,"a\nb\nc"],[3,"d"]`))
	write([]byte(`,"NRH_COMPLETE"]`))
	if count != 1 || previewWriter(ctx) != nil {
		t.Fatal("preview continued after cancellation")
	}
}

func TestPagePreviewByteLimit(t *testing.T) {
	const pair = `[[3,"valid"]`
	for _, extra := range []int{0, 1} {
		count := 0
		ctx := WithPagePreview(t.Context(), func(int, string, bool) { count++ })
		write := previewWriter(watchPages(ctx, []BatchPage{{Number: 3, Text: "text"}}))
		write([]byte(strings.Repeat(" ", (1<<20)-len(pair)+extra)))
		write([]byte(pair))
		write([]byte(pair))
		if count != 1-extra {
			t.Errorf("limit + %d, got %d previews", extra, count)
		}
	}
}
