package agent

import (
	"strings"
	"testing"
	"unicode/utf8"
)

func TestStreamedMessageShowsOnlyDecodedAnswerText(t *testing.T) {
	full := `Thinking first. <final_json>{"message":"灯下，\"Capture\" 要 boring。\n第二段 \ud83d\ude00 \u6587","quotes":["The ferry left at six."]}</final_json>`
	want := "灯下，\"Capture\" 要 boring。\n第二段 😀 文"
	prev := ""
	for i := 0; i <= len(full); i++ {
		got := StreamedMessage(full[:i])
		if !utf8.ValidString(got) {
			t.Fatalf("prefix %d gave invalid UTF-8 %q", i, got)
		}
		if strings.ContainsAny(got, "{}") || strings.Contains(got, `\u`) || strings.Contains(got, "final_json") {
			t.Fatalf("prefix %d leaked envelope syntax: %q", i, got)
		}
		if !strings.HasPrefix(want, got) || !strings.HasPrefix(got, prev) {
			t.Fatalf("prefix %d = %q, not a growing prefix of the answer (prev %q)", i, got, prev)
		}
		prev = got
	}
	if prev != want {
		t.Fatalf("final = %q, want %q", prev, want)
	}
}

func TestStreamedMessageIsEmptyBeforeTheAnswer(t *testing.T) {
	for _, text := range []string{"", "preamble", "<final_json>{", `<final_json>{"quotes":[]`} {
		if got := StreamedMessage(text); got != "" {
			t.Fatalf("StreamedMessage(%q) = %q", text, got)
		}
	}
}
