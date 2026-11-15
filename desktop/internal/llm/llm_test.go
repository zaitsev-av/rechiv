package llm

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

type fakeLLM struct {
	mu       sync.Mutex
	models   string
	status   int
	answer   func(system, user string) string
	requests []map[string]any
}

type fakeTransport struct{ handler http.Handler }

func (f fakeTransport) RoundTrip(r *http.Request) (*http.Response, error) {
	if r.URL.Host != "llm.test" {
		return nil, errors.New("unreachable")
	}
	rec := httptest.NewRecorder()
	f.handler.ServeHTTP(rec, r)
	return rec.Result(), nil
}

type testLLMServer struct {
	URL    string
	client *Client
}

func (f *fakeLLM) server(t *testing.T) testLLMServer {
	handler := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer key" {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		switch r.URL.Path {
		case "/models":
			_, _ = w.Write([]byte(f.models))
		case "/chat/completions":
			var body map[string]any
			require.NoError(t, json.NewDecoder(r.Body).Decode(&body))
			f.mu.Lock()
			f.requests = append(f.requests, body)
			f.mu.Unlock()
			if f.status != 0 {
				w.WriteHeader(f.status)
				return
			}
			messages := body["messages"].([]any)
			system := messages[0].(map[string]any)["content"].(string)
			user := messages[1].(map[string]any)["content"].(string)
			_ = json.NewEncoder(w).Encode(map[string]any{"choices": []any{map[string]any{"message": map[string]any{"content": f.answer(system, user)}}}})
		}
	})
	client := newClient()
	client.HTTP.Transport = fakeTransport{handler: handler}
	return testLLMServer{URL: "http://llm.test", client: client}
}

func newClient() *Client {
	client := NewClient()
	client.now = func() time.Time { return time.Date(2026, 10, 19, 12, 0, 0, 0, time.UTC) }
	return client
}

func TestCheck(t *testing.T) {
	fake := &fakeLLM{models: `{"data":[{"id":"Qwen-72B"}]}`}
	server := fake.server(t)
	client := server.client
	ctx := context.Background()

	assert.Equal(t, CheckResult{"ok", "Модель «Qwen-72B» доступна"}, client.Check(ctx, Config{URL: server.URL, Model: "qwen-72b", APIKey: "key"}))
	assert.Equal(t, "warning", client.Check(ctx, Config{URL: server.URL, Model: "other", APIKey: "key"}).State)
	assert.Equal(t, CheckResult{"error", "Токен не принят: сервис вернул отказ в доступе"}, client.Check(ctx, Config{URL: server.URL, Model: "x", APIKey: "bad"}))
	assert.Equal(t, "error", client.Check(ctx, Config{URL: "http://127.0.0.1:1", Model: "x", APIKey: "key"}).State)

	fake.models = `{"object":"list"}`
	assert.Equal(t, "Адрес и токен приняты, список моделей сервис не отдаёт", client.Check(ctx, Config{URL: server.URL, Model: "x", APIKey: "key"}).Detail)
}

func TestSummaryFitsContext(t *testing.T) {
	fake := &fakeLLM{models: `{"data":[{"id":"Qwen","max_model_len":100000}]}`, answer: func(_, _ string) string { return "# Итоги" }}
	server := fake.server(t)

	summary, err := server.client.Summary(context.Background(), Config{URL: server.URL, Model: "qwen", APIKey: "key"}, []byte(`{"date": "2026-10-19", "segments": [{"text": "привет"}]}`), promptBrief)
	require.NoError(t, err)
	assert.Equal(t, Summary{Content: "# Итоги", CreatedAt: "2026-10-19T12:00:00.000Z", Model: "Qwen"}, summary)
	require.Len(t, fake.requests, 1)
	assert.Equal(t, "Qwen", fake.requests[0]["model"], "имя модели берётся из списка сервиса")
	assert.NotContains(t, fake.requests[0], "max_tokens")
	assert.Equal(t, promptBrief+"\n\n"+promptCitations, fake.requests[0]["messages"].([]any)[0].(map[string]any)["content"])
	user := fake.requests[0]["messages"].([]any)[1].(map[string]any)["content"]
	assert.Equal(t, `{"date":"2026-10-19","segments":[{"text":"привет"}]}`, user, "транскрипт уходит компактным JSON")
}

func TestSummaryMapReduce(t *testing.T) {
	// Окно меньше транскрипта: реплики делятся на части, затем части сводятся.
	window := estimateTokens(promptMap) + outputReserve + 20
	fake := &fakeLLM{
		models: `{"data":[{"id":"m","max_model_len":` + jsonInt(window) + `}]}`,
		answer: func(system, user string) string {
			if system == promptMap {
				return "часть [00:01:02]"
			}
			return "итог: " + user
		},
	}
	server := fake.server(t)
	segments := make([]string, 6)
	for i := range segments {
		segments[i] = `{"text":"` + strings.Repeat("слово ", 5) + `"}`
	}
	transcript := `{"date":"2026-10-19","segments":[` + strings.Join(segments, ",") + `]}`

	summary, err := server.client.Summary(context.Background(), Config{URL: server.URL, Model: "m", APIKey: "key"}, []byte(transcript), promptInterview)
	require.NoError(t, err)
	assert.True(t, summary.Chunked)
	assert.True(t, strings.HasPrefix(summary.Content, "итог: --- Часть 1 из "))
	assert.Greater(t, len(fake.requests), 2)
	finalInstruction := fake.requests[len(fake.requests)-1]["messages"].([]any)[0].(map[string]any)["content"].(string)
	assert.Equal(t, promptInterview+"\n\n"+strings.Replace(promptCitations, "Время бери только из поля start реплик транскрипта", "Время бери только из таймкодов промежуточных саммари", 1), finalInstruction)
	assert.Contains(t, summary.Content, "часть [00:01:02]")
	assert.Contains(t, promptMap, "Сохраняй таймкоды [ЧЧ:ММ:СС] реплик у каждого решения, задачи, цитаты и факта — они понадобятся при финальной сборке.")
	for _, request := range fake.requests[:len(fake.requests)-1] {
		assert.Equal(t, promptMap, request["messages"].([]any)[0].(map[string]any)["content"])
		user := request["messages"].([]any)[1].(map[string]any)["content"].(string)
		assert.Contains(t, user, `"date":"2026-10-19"`, "каждая часть сохраняет поля транскрипта")
	}
}

func TestSummaryErrors(t *testing.T) {
	fake := &fakeLLM{models: `{"data":[]}`, status: http.StatusTooManyRequests}
	server := fake.server(t)
	_, err := server.client.Summary(context.Background(), Config{URL: server.URL, Model: "m", APIKey: "key"}, []byte(`{"segments":[]}`), promptMain)
	require.EqualError(t, err, "Слишком много запросов, попробуйте позже")

	_, err = server.client.Summary(context.Background(), Config{URL: server.URL, Model: "m", APIKey: "bad"}, []byte(`{"segments":[]}`), promptMain)
	require.EqualError(t, err, "Неверный API-токен")

	_, err = server.client.Summary(context.Background(), Config{URL: server.URL, Model: "m", APIKey: "key"}, []byte(`{`), promptMain)
	require.ErrorContains(t, err, "транскрипт повреждён")
}

func TestTopic(t *testing.T) {
	answer := "«Планирование релиза.»"
	fake := &fakeLLM{models: `{"data":[]}`, answer: func(_, _ string) string { return answer }}
	server := fake.server(t)
	config := Config{URL: server.URL, Model: "m", APIKey: "key"}

	topic, err := server.client.Topic(context.Background(), config, "текст")
	require.NoError(t, err)
	assert.Equal(t, "Планирование релиза", topic)
	assert.EqualValues(t, 128, fake.requests[0]["max_tokens"])
	assert.Equal(t, promptTopic, fake.requests[0]["messages"].([]any)[0].(map[string]any)["content"])

	answer = "две\nстроки"
	_, err = server.client.Topic(context.Background(), config, "текст")
	require.EqualError(t, err, "LLM вернул некорректную тему")
}

func jsonInt(value int) string {
	raw, _ := json.Marshal(value)
	return string(raw)
}

func TestSummaryBudgetUsesTemplateLength(t *testing.T) {
	transcript := []byte(`{"segments":[{"text":"` + strings.Repeat("я", 3000) + `"}]}`)
	for _, tc := range []struct {
		prompt  string
		chunked bool
	}{
		{"Краткая инструкция", false}, {strings.Repeat("я", 4500), true},
	} {
		fake := &fakeLLM{
			models: `{"data":[{"id":"m","max_model_len":` + jsonInt(outputReserve+2000) + `}]}`,
			answer: func(_, _ string) string { return "Саммари" },
		}
		server := fake.server(t)
		summary, err := server.client.Summary(context.Background(), Config{URL: server.URL, Model: "m", APIKey: "key"}, transcript, tc.prompt)
		require.NoError(t, err)
		require.Equal(t, tc.chunked, summary.Chunked)
		final := fake.requests[len(fake.requests)-1]
		require.True(t, strings.HasPrefix(final["messages"].([]any)[0].(map[string]any)["content"].(string), tc.prompt+"\n\nПосле каждого ключевого решения"))
	}
}

func TestSummaryBudgetIncludesCitations(t *testing.T) {
	prompt := "Моя инструкция"
	transcript := []byte(`{"segments":[{"start":"00:01:00","end":"00:01:10","text":"` + strings.Repeat("я", 3000) + `"}]}`)
	window := outputReserve + estimateTokens(string(transcript)) + estimateTokens(prompt+"\n\n"+promptCitations)
	for _, margin := range []int{0, -1} {
		fake := &fakeLLM{
			models: `{"data":[{"id":"m","max_model_len":` + jsonInt(window+margin) + `}]}`,
			answer: func(_, _ string) string { return "Факт [00:01:05]" },
		}
		server := fake.server(t)
		summary, err := server.client.Summary(t.Context(), Config{URL: server.URL, Model: "m", APIKey: "key"}, transcript, prompt)
		require.NoError(t, err)
		assert.Equal(t, margin < 0, summary.Chunked)
	}
}

func TestSummaryNormalizesCitations(t *testing.T) {
	for _, window := range []int{100000, outputReserve + estimateTokens(promptMap) + 20} {
		fake := &fakeLLM{
			models: `{"data":[{"id":"m","max_model_len":` + jsonInt(window) + `}]}`,
			answer: func(_, _ string) string {
				return "Факт [01:02] [00:01:20]. Задача [00:02:15]. Нет [00:10:00]. [00:01:20](url)"
			},
		}
		server := fake.server(t)
		transcript := []byte(`{"segments":[{"start":"00:01:02","end":"00:01:30"},{"start":"00:02:00","end":"00:02:10"}]}`)
		summary, err := server.client.Summary(t.Context(), Config{URL: server.URL, Model: "m", APIKey: "key"}, transcript, promptMain)
		require.NoError(t, err)
		assert.Equal(t, window < 100000, summary.Chunked)
		assert.Equal(t, "Факт [00:01:02]. Задача [00:02:00]. Нет. [00:01:20](url)", summary.Content)
	}
}

func TestSummaryLeavesUnreadableSegmentTimes(t *testing.T) {
	content := "Факт [1:20] [00:99:00]"
	fake := &fakeLLM{models: `{"data":[]}`, answer: func(_, _ string) string { return content }}
	server := fake.server(t)
	for _, transcript := range []string{`{}`, `{"segments":[]}`, `{"segments":"broken"}`, `{"segments":[{"start":10,"end":20}]}`, `{"segments":[{"text":"привет"}]}`} {
		summary, err := server.client.Summary(t.Context(), Config{URL: server.URL, Model: "m", APIKey: "key"}, []byte(transcript), promptMain)
		require.NoError(t, err)
		assert.Equal(t, content, summary.Content)
	}
}

func TestSummaryKeepsStoredTemplates(t *testing.T) {
	store := NewTemplates(t.TempDir(), nil)
	_, err := store.Update("brief", "Мой краткий", "Моя краткая инструкция")
	require.NoError(t, err)
	_, err = store.Create("Мой шаблон", "Моя инструкция")
	require.NoError(t, err)
	before, err := os.ReadFile(store.path)
	require.NoError(t, err)
	list, err := store.List()
	require.NoError(t, err)
	fake := &fakeLLM{models: `{"data":[]}`, answer: func(_, _ string) string { return "Итоги" }}
	server := fake.server(t)
	for _, template := range list.Templates {
		_, err := server.client.Summary(t.Context(), Config{URL: server.URL, Model: "m", APIKey: "key"}, []byte(`{"segments":[]}`), template.Prompt)
		require.NoError(t, err)
		request := fake.requests[len(fake.requests)-1]
		assert.Equal(t, template.Prompt+"\n\n"+promptCitations, request["messages"].([]any)[0].(map[string]any)["content"])
		assert.NotContains(t, template.Prompt, "После каждого ключевого решения")
	}
	after, err := os.ReadFile(store.path)
	require.NoError(t, err)
	assert.Equal(t, before, after)
	reloaded, err := store.List()
	require.NoError(t, err)
	assert.Equal(t, list, reloaded)
}
