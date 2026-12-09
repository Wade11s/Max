package agent

import (
	"strconv"
	"strings"
	"unicode/utf16"
	"unicode/utf8"
)

// StreamedMessage decodes the Chat answer streamed so far. Deltas are raw model
// output that ends in a <final_json> envelope, so showing them as they arrive
// would show JSON. This reads only the "message" string of the last open
// envelope and stops at the first incomplete escape or rune, so the reader
// never sees JSON syntax or half a character. The committed answer still comes
// from ParseResult; this is display only.
func StreamedMessage(text string) string {
	start := strings.LastIndex(text, envelopeOpen)
	if start < 0 {
		return ""
	}
	rest := text[start+len(envelopeOpen):]
	key := strings.Index(rest, `"message"`)
	if key < 0 {
		return ""
	}
	rest = strings.TrimLeft(rest[key+len(`"message"`):], " \t\r\n")
	if !strings.HasPrefix(rest, ":") {
		return ""
	}
	rest = strings.TrimLeft(rest[1:], " \t\r\n")
	if !strings.HasPrefix(rest, `"`) {
		return ""
	}
	rest = rest[1:]
	var b strings.Builder
	for i := 0; i < len(rest); {
		c := rest[i]
		if c == '"' {
			break
		}
		if c != '\\' {
			if !utf8.FullRuneInString(rest[i:]) {
				break
			}
			_, size := utf8.DecodeRuneInString(rest[i:])
			b.WriteString(rest[i : i+size])
			i += size
			continue
		}
		if i+1 >= len(rest) {
			break
		}
		if simple, ok := jsonEscapes[rest[i+1]]; ok {
			b.WriteByte(simple)
			i += 2
			continue
		}
		if rest[i+1] != 'u' {
			break
		}
		r, n, ok := decodeUnicodeEscape(rest[i:])
		if !ok {
			break
		}
		b.WriteRune(r)
		i += n
	}
	return b.String()
}

var jsonEscapes = map[byte]byte{'"': '"', '\\': '\\', '/': '/', 'n': '\n', 't': '\t', 'r': '\r', 'b': '\b', 'f': '\f'}

// decodeUnicodeEscape reads \uXXXX, or a \uXXXX\uXXXX surrogate pair, from the
// start of s. ok is false when the escape is not complete yet.
func decodeUnicodeEscape(s string) (rune, int, bool) {
	high, ok := hex4(s)
	if !ok {
		return 0, 0, false
	}
	if !utf16.IsSurrogate(rune(high)) {
		return rune(high), 6, true
	}
	if len(s) < 12 || s[6:8] != `\u` {
		return 0, 0, false
	}
	low, ok := hex4(s[6:])
	if !ok {
		return 0, 0, false
	}
	r := utf16.DecodeRune(rune(high), rune(low))
	return r, 12, r != utf8.RuneError
}

func hex4(s string) (uint64, bool) {
	if len(s) < 6 || s[:2] != `\u` {
		return 0, false
	}
	v, err := strconv.ParseUint(s[2:6], 16, 32)
	return v, err == nil
}
