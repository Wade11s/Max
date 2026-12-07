package ingest

import (
	"strings"
	"testing"
)

func TestCJKOutweighsLetters(t *testing.T) {
	cases := []struct {
		name    string
		cjk     int
		letters int
		want    bool
	}{
		{name: "empty", cjk: 0, letters: 0, want: false},
		{name: "latin only", cjk: 0, letters: 120, want: false},
		{name: "cjk equal to letters", cjk: 5, letters: 5, want: false},
		{name: "cjk just above half", cjk: 6, letters: 5, want: true},
		{name: "letters dominate", cjk: 1, letters: 9, want: false},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := cjkOutweighsLetters(tc.cjk, tc.letters); got != tc.want {
				t.Fatalf("cjkOutweighsLetters(%d, %d) = %v, want %v", tc.cjk, tc.letters, got, tc.want)
			}
		})
	}
}

func TestHasConcatenatedTextKeepsCJKDominantText(t *testing.T) {
	cjk := strings.Repeat("这是一个没有空格的段落", 40) + " Latin words here."
	if hasConcatenatedText(cjk) {
		t.Fatal("CJK-dominant text was flagged as concatenated")
	}
	joined := strings.Repeat("RetrievalAugmentedGenerationforKnowledgeIntensiveNLP", 20)
	if !hasConcatenatedText(joined) {
		t.Fatal("joined Latin text passed as readable")
	}
}
