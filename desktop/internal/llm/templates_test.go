package llm

import (
	"bytes"
	"log"
	"os"
	"strings"
	"testing"

	"github.com/stretchr/testify/require"
)

func TestTemplatesCRUD(t *testing.T) {
	dir := t.TempDir()
	store := NewTemplates(dir, nil)
	list, err := store.List()
	require.NoError(t, err)
	require.Equal(t, DefaultTemplateID, list.DefaultID)
	require.Len(t, list.Templates, 4)
	for i, id := range []string{"work-call", "brief", "one-on-one", "interview"} {
		require.Equal(t, id, list.Templates[i].ID)
	}
	require.Equal(t, promptMain, list.Templates[0].Prompt)
	first, err := store.Create(" Первый ", " Инструкция \n")
	require.NoError(t, err)
	require.True(t, strings.HasPrefix(first.ID, "custom-"))
	require.Equal(t, "Первый", first.Name)
	require.Equal(t, "Инструкция", first.Prompt)
	require.False(t, first.BuiltIn)
	second, err := store.Create("Второй", "Текст")
	require.NoError(t, err)
	changed, err := store.Update(first.ID, "Изменённый", "Новый текст")
	require.NoError(t, err)
	require.False(t, changed.Modified)
	require.NoError(t, store.SetDefault(first.ID))
	reopened := NewTemplates(dir, nil)
	list, err = reopened.List()
	require.NoError(t, err)
	require.Equal(t, first.ID, list.DefaultID)
	require.Equal(t, []SummaryTemplate{changed, second}, list.Templates[4:])
	info, err := os.Stat(store.path)
	require.NoError(t, err)
	require.EqualValues(t, 0o600, info.Mode().Perm())
	_, err = store.Delete(first.ID)
	require.NoError(t, err)
	list, err = reopened.List()
	require.NoError(t, err)
	require.Equal(t, DefaultTemplateID, list.DefaultID)
	require.Equal(t, []SummaryTemplate{second}, list.Templates[4:])
	_, err = store.Update("missing", "Название", "Текст")
	require.ErrorIs(t, err, ErrTemplateNotFound)
	_, err = store.Delete("missing")
	require.ErrorIs(t, err, ErrTemplateNotFound)
	require.ErrorIs(t, store.SetDefault("missing"), ErrTemplateNotFound)
}

func TestBuiltInReset(t *testing.T) {
	store := NewTemplates(t.TempDir(), nil)
	for _, original := range builtInTemplates() {
		changed, err := store.Update(original.ID, "Моё название", "Мой текст")
		require.NoError(t, err)
		require.True(t, changed.BuiltIn)
		require.True(t, changed.Modified)
		restored, err := store.Update(original.ID, original.Name, original.Prompt)
		require.NoError(t, err)
		require.Equal(t, original, restored)
		state, err := store.loadLocked()
		require.NoError(t, err)
		require.NotContains(t, state.BuiltIn, original.ID)
		_, err = store.Update(original.ID, "Другое", "Другое")
		require.NoError(t, err)
		require.NoError(t, store.SetDefault(original.ID))
		restored, err = store.Delete(original.ID)
		require.NoError(t, err)
		require.Equal(t, original, restored)
		list, err := store.List()
		require.NoError(t, err)
		require.Equal(t, original.ID, list.DefaultID)
	}
}

func TestTemplateValidation(t *testing.T) {
	store := NewTemplates(t.TempDir(), nil)
	for _, tc := range []struct{ name, prompt string }{
		{" ", "Текст"}, {strings.Repeat("я", 81), "Текст"}, {"Имя", " \n"}, {"Имя", strings.Repeat("я", 20001)},
	} {
		_, err := store.Create(tc.name, tc.prompt)
		require.ErrorIs(t, err, ErrInvalidTemplate)
		_, err = store.Update("brief", tc.name, tc.prompt)
		require.ErrorIs(t, err, ErrInvalidTemplate)
	}
	_, err := store.Create(" "+strings.Repeat("я", 80)+" ", "\n"+strings.Repeat("я", 20000)+"\n")
	require.NoError(t, err)
	for i := 1; i < 50; i++ {
		_, err := store.Create("Имя", "Текст")
		require.NoError(t, err)
	}
	_, err = store.Create("Лишний", "Текст")
	require.ErrorIs(t, err, ErrInvalidTemplate)
	_, err = store.Update("brief", "Имя", "Текст")
	require.NoError(t, err)
}

func TestTemplateSelection(t *testing.T) {
	store := NewTemplates(t.TempDir(), nil)
	require.NoError(t, store.SetDefault("interview"))
	for _, tc := range []struct{ explicit, folder, want string }{
		{"brief", "one-on-one", "brief"}, {"", "one-on-one", "one-on-one"}, {"", "", "interview"}, {"", "deleted", "interview"},
	} {
		got, err := store.Resolve(tc.explicit, tc.folder)
		require.NoError(t, err)
		require.Equal(t, tc.want, got.ID)
	}
	_, err := store.Resolve("deleted", "brief")
	require.ErrorIs(t, err, ErrTemplateNotFound)
	custom, err := store.Create("Свой", "Текст")
	require.NoError(t, err)
	_, err = store.Delete(custom.ID)
	require.NoError(t, err)
	got, err := store.Resolve("", custom.ID)
	require.NoError(t, err)
	require.Equal(t, "interview", got.ID)
	require.NoError(t, os.WriteFile(store.path, []byte(`{"defaultId":"deleted"}`), 0o600))
	got, err = store.Resolve("", "deleted")
	require.NoError(t, err)
	require.Equal(t, DefaultTemplateID, got.ID)
}

func TestBrokenTemplatesFallback(t *testing.T) {
	var logs bytes.Buffer
	store := NewTemplates(t.TempDir(), log.New(&logs, "", 0))
	for _, raw := range []string{`{`, `null`, `{"custom":[{"id":"custom-aa","name":"","prompt":"text"}]}`, `{"builtIn":{"unknown":{"name":"n","prompt":"p"}}}`} {
		require.NoError(t, os.WriteFile(store.path, []byte(raw), 0o600))
		_, err := store.List()
		require.Error(t, err)
		got, err := store.Resolve("brief", "interview")
		require.NoError(t, err)
		require.Equal(t, builtInTemplates()[0], got)
	}
	require.Contains(t, logs.String(), "используется work-call")
}
