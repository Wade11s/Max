package pi

import (
	"strings"
	"testing"

	"github.com/Wade11s/Max/internal/agent"
)

func TestSpawnArgsIsolateEveryAttempt(t *testing.T) {
	target := agent.Target{Provider: "magpie", Model: "dgx-spark/Inkling-2-Mini"}
	args := spawnArgs(target)
	cases := []struct {
		name  string
		flag  string
		value string
	}{
		{"rpc mode", "--mode", "rpc"},
		{"no session", "--no-session", ""},
		{"no tools", "--no-tools", ""},
		{"no extensions", "--no-extensions", ""},
		{"no mcp", "--no-mcp", ""},
		{"no skills", "--no-skills", ""},
		{"no prompt templates", "--no-prompt-templates", ""},
		{"no context files", "--no-context-files", ""},
		{"no approval", "--no-approve", ""},
		{"thinking off", "--thinking", "off"},
		{"pinned model", "--model", target.Name()},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			value, ok := argValue(args, tc.flag)
			if !ok {
				t.Fatalf("%s missing from spawn args %v", tc.flag, args)
			}
			if value != tc.value {
				t.Fatalf("%s = %q, want %q", tc.flag, value, tc.value)
			}
		})
	}
}

func argValue(args []string, flag string) (string, bool) {
	for index, arg := range args {
		if arg != flag {
			continue
		}
		if index+1 < len(args) && !strings.HasPrefix(args[index+1], "--") {
			return args[index+1], true
		}
		return "", true
	}
	return "", false
}
