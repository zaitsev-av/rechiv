package api

import (
	"encoding/json"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/stretchr/testify/require"
	"rechiv/desktop/internal/llm"
)

func TestSummaryTemplateRoutes(t *testing.T) {
	server, _ := newTestServer(t, healthyEngine())
	dir := t.TempDir()
	WithSummaryTemplates(llm.NewTemplates(dir, nil))(server)
	call := func(method, path, body string, code int) *httptest.ResponseRecorder {
		t.Helper()
		rec := httptest.NewRecorder()
		server.ServeHTTP(rec, request(method, "/settings/summary-templates"+path, strings.NewReader(body), testAPIToken))
		require.Equal(t, code, rec.Code, rec.Body.String())
		return rec
	}
	var list llm.TemplateList
	require.NoError(t, json.Unmarshal(call("GET", "", "", 200).Body.Bytes(), &list))
	require.Len(t, list.Templates, 4)
	var custom llm.SummaryTemplate
	require.NoError(t, json.Unmarshal(call("POST", "", `{"name":" Свой ","prompt":" Текст "}`, 201).Body.Bytes(), &custom))
	require.Equal(t, "Свой", custom.Name)
	require.False(t, custom.BuiltIn)
	require.JSONEq(t, `{"defaultId":"`+custom.ID+`"}`, call("PUT", "/default", `{"id":"`+custom.ID+`"}`, 200).Body.String())
	call("PUT", "/"+custom.ID, `{"name":"Новое","prompt":"Новый текст"}`, 200)
	call("DELETE", "/"+custom.ID, "", 204)
	require.NoError(t, json.Unmarshal(call("GET", "", "", 200).Body.Bytes(), &list))
	require.Equal(t, "work-call", list.DefaultID)
	require.Contains(t, call("PUT", "/brief", `{"name":"Другое","prompt":"Текст"}`, 200).Body.String(), `"modified":true`)
	require.Contains(t, call("DELETE", "/brief", "", 200).Body.String(), `"modified":false`)
	for _, tc := range []struct {
		method, path, body string
		code               int
	}{
		{"PUT", "/default", `{"id":"missing"}`, 422},
		{"PUT", "/missing", `{"name":"Имя","prompt":"Текст"}`, 404},
		{"DELETE", "/missing", "", 404},
		{"POST", "", `{"name":" ","prompt":"Текст"}`, 422},
		{"PUT", "/brief", `{"name":"Имя","prompt":" "}`, 422},
		{"POST", "", `{"name":"` + strings.Repeat("я", 81) + `","prompt":"Текст"}`, 422},
		{"POST", "", `{"name":"Имя","prompt":"` + strings.Repeat("я", 20001) + `"}`, 422},
		{"POST", "", `{`, 400},
	} {
		call(tc.method, tc.path, tc.body, tc.code)
	}
	for i := 0; i < 50; i++ {
		call("POST", "", `{"name":"Имя","prompt":"Текст"}`, 201)
	}
	call("POST", "", `{"name":"Имя","prompt":"Текст"}`, 422)
	for _, tc := range []struct{ method, path string }{{"GET", ""}, {"POST", ""}, {"PUT", "/brief"}, {"DELETE", "/brief"}, {"PUT", "/default"}} {
		rec := httptest.NewRecorder()
		server.ServeHTTP(rec, request(tc.method, "/settings/summary-templates"+tc.path, nil, ""))
		require.Equal(t, 401, rec.Code)
	}
	require.NoError(t, os.WriteFile(filepath.Join(dir, "summary_templates.json"), []byte(`{`), 0o600))
	call("GET", "", "", 500)
}

func TestSummaryEditKeepsTemplate(t *testing.T) {
	server, control := newTestServer(t, healthyEngine())
	session, err := control.CreateSession("")
	require.NoError(t, err)
	_, err = control.WriteSummary(session.SessionID, llm.Summary{Content: "Старое", TemplateID: "brief", TemplateName: "Кратко"}, false)
	require.NoError(t, err)
	for _, tc := range []struct{ body, want string }{
		{`{"content":"Правка"}`, `{"content":"Правка","templateId":"brief","templateName":"Кратко"}`},
		{`{"content":"Правка 2","templateName":"Своё"}`, `{"content":"Правка 2","templateId":"brief","templateName":"Своё"}`},
		{`{"content":"Правка 3","templateId":"","templateName":""}`, `{"content":"Правка 3","templateId":"","templateName":""}`},
	} {
		rec := httptest.NewRecorder()
		server.ServeHTTP(rec, request("PUT", "/sessions/"+session.SessionID+"/summary", strings.NewReader(tc.body), testAPIToken))
		require.Equal(t, 200, rec.Code, rec.Body.String())
		require.JSONEq(t, tc.want, rec.Body.String())
		raw, err := os.ReadFile(control.SummaryPath(session.SessionID))
		require.NoError(t, err)
		require.JSONEq(t, tc.want, string(raw))
	}
}
