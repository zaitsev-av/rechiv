package llm

import (
	"testing"

	"github.com/stretchr/testify/assert"
)

func TestNormalizeCitations(t *testing.T) {
	segments := []segmentTime{
		{Start: "00:01:02", End: "00:01:30"},
		{Start: "00:02:00", End: "00:02:10"},
		{Start: "01:02:03", End: "01:02:04"},
	}
	for _, tc := range []struct{ name, content, want string }{
		{"exact", "Решение [00:01:02].", "Решение [00:01:02]."},
		{"inside", "Решение [00:01:20].", "Решение [00:01:02]."},
		{"inclusive end", "Решение [00:01:30].", "Решение [00:01:02]."},
		{"near before", "Решение [00:01:45].", "Решение [00:02:00]."},
		{"near after", "Решение [00:02:15].", "Решение [00:02:00]."},
		{"nearest start", "Решение [00:01:55].", "Решение [00:02:00]."},
		{"outside tolerance", "Решение [00:02:16].", "Решение."},
		{"missing middle", "До [00:10:00] после", "До после"},
		{"missing spaces", "До  [00:10:00]  после", "До после"},
		{"missing punctuation", "Факт [00:10:00] , дальше", "Факт, дальше"},
		{"missing end", "Факт [00:10:00]  ", "Факт"},
		{"missing newline", "Факт [00:10:00] \nДальше", "Факт\nДальше"},
		{"missing CRLF", "Факт [00:10:00] \r\nДальше", "Факт\r\nДальше"},
		{"missing first", "[00:10:00] Факт", "Факт"},
		{"missing only", "[00:10:00]", ""},
		{"several missing", "Факт [00:10:00] [00:20:00].", "Факт."},
		{"minutes seconds", "Факт [01:02]", "Факт [00:01:02]"},
		{"single digit minutes", "Факт [1:02]", "Факт [00:01:02]"},
		{"single digit hours", "Факт [1:02:03]", "Факт [01:02:03]"},
		{"invalid minutes", "Факт [00:60:00].", "Факт."},
		{"invalid short minutes", "Факт [60:00].", "Факт."},
		{"invalid seconds", "Факт [00:01:60].", "Факт."},
		{"invalid short seconds", "Факт [01:60].", "Факт."},
		{"markdown link", "[00:01:02](url) [00:01:20](url) [99:99](url)", "[00:01:02](url) [00:01:20](url) [99:99](url)"},
		{"link and citation", "[00:01:20](url) [00:01:20]", "[00:01:20](url) [00:01:02]"},
		{"duplicates", "Факт [01:02]  [00:01:20]\t[00:01:02].", "Факт [00:01:02]."},
		{"duplicates around missing", "Факт [01:02] [00:10:00] [00:01:20].", "Факт [00:01:02]."},
		{"different citations", "Факт [01:02] [02:00]", "Факт [00:01:02] [00:02:00]"},
		{"separate lines", "[01:02]\n[01:02]", "[00:01:02]\n[00:01:02]"},
		{"separate statements", "Факт [01:02], ещё [01:02]", "Факт [00:01:02], ещё [00:01:02]"},
		{"unrelated markdown", "# Тема\n\n- **Факт**\n  - [текст](url)", "# Тема\n\n- **Факт**\n  - [текст](url)"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			assert.Equal(t, tc.want, normalizeCitations(tc.content, segments))
		})
	}
}

func TestNormalizeCitationsPriority(t *testing.T) {
	segments := []segmentTime{
		{Start: "00:01:00", End: "00:02:00"},
		{Start: "00:02:00", End: "00:02:10"},
	}
	assert.Equal(t, "[00:02:00]", normalizeCitations("[00:02:00]", segments))
	assert.Equal(t, "[00:01:00]", normalizeCitations("[00:01:59]", segments))
}

func TestNormalizeCitationsUnreadableSegments(t *testing.T) {
	content := "Факт [01:20] [00:99:00] [00:10:00]"
	for _, segments := range [][]segmentTime{
		nil,
		{},
		{{}},
		{{Start: "garbage", End: "00:02:00"}},
		{{Start: "00:99:00", End: "00:02:00"}},
		{{Start: "00:01:00", End: "00:00:00"}},
		{{Start: "00:01:00", End: "00:02:00"}, {}},
	} {
		assert.Equal(t, content, normalizeCitations(content, segments))
	}
}
