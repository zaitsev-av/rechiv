package llm

import (
	"fmt"
	"regexp"
	"strings"
	"unicode/utf8"
)

type segmentTime struct {
	Start string `json:"start"`
	End   string `json:"end"`
}

var citationPattern = regexp.MustCompile(`\[(\d{1,2}:\d{2}(?::\d{2})?)\]`)

func citationSeconds(value string) (int, bool) {
	parts := strings.Split(value, ":")
	if len(parts) != 2 && len(parts) != 3 {
		return 0, false
	}

	total := 0
	for i, part := range parts {
		if len(part) < 1 || len(part) > 2 || (i > 0 && len(part) != 2) {
			return 0, false
		}
		n := 0
		for _, digit := range part {
			if digit < '0' || digit > '9' {
				return 0, false
			}
			n = n*10 + int(digit-'0')
		}
		if (len(parts) == 2 || i > 0) && n >= 60 {
			return 0, false
		}
		total = total*60 + n
	}

	return total, true
}

func normalizeCitations(content string, segments []segmentTime) string {
	if len(segments) == 0 {
		return content
	}

	type interval struct{ start, end int }

	times := make([]interval, len(segments))
	for i, segment := range segments {
		start, startOK := citationSeconds(segment.Start)
		end, endOK := citationSeconds(segment.End)

		if len(segment.Start) != 8 || len(segment.End) != 8 || !startOK || !endOK || end < start {
			return content
		}

		times[i] = interval{start, end}
	}

	findStart := func(seconds int) (int, bool) {
		for _, segment := range times {
			if seconds == segment.start {
				return segment.start, true
			}
		}
		for _, segment := range times {
			if seconds >= segment.start && seconds <= segment.end {
				return segment.start, true
			}
		}
		nearest, distance := 0, 16
		for _, segment := range times {
			delta := seconds - segment.start
			if delta < 0 {
				delta = -delta
			}
			if delta < distance {
				nearest, distance = segment.start, delta
			}
		}

		return nearest, distance <= 15
	}

	out := make([]byte, 0, len(content))
	cursor, previousEnd := 0, -1
	previous := ""
	for _, match := range citationPattern.FindAllStringSubmatchIndex(content, -1) {
		if match[1] < len(content) && content[match[1]] == '(' {
			continue
		}

		out = append(out, content[cursor:match[0]]...)
		cursor = match[1]
		seconds, valid := citationSeconds(content[match[2]:match[3]])
		start, found := findStart(seconds)
		if !valid || !found {
			trimmed := strings.TrimRight(string(out), " \t")
			hadSpace := len(trimmed) < len(out)
			out = out[:len(trimmed)]
			for cursor < len(content) && (content[cursor] == ' ' || content[cursor] == '\t') {
				cursor++
				hadSpace = true
			}
			next, _ := utf8.DecodeRuneInString(content[cursor:])
			if hadSpace && len(out) > 0 && out[len(out)-1] != '\n' && out[len(out)-1] != '\r' && cursor < len(content) && !strings.ContainsRune("\r\n.,;:!?…)]}»", next) {
				out = append(out, ' ')
			}
			continue
		}

		citation := fmt.Sprintf("[%02d:%02d:%02d]", start/3600, start/60%60, start%60)
		if citation == previous && previousEnd >= 0 && strings.Trim(string(out[previousEnd:]), " \t") == "" {
			out = out[:previousEnd]
			continue
		}
		out = append(out, citation...)
		previous, previousEnd = citation, len(out)
	}
	out = append(out, content[cursor:]...)

	return string(out)
}
