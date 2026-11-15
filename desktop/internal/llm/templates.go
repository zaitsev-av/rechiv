package llm

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"unicode/utf8"
)

const DefaultTemplateID = "work-call"

var ErrTemplateNotFound = errors.New("Шаблон не найден")
var ErrInvalidTemplate = errors.New("Некорректный шаблон")

type SummaryTemplate struct {
	ID       string `json:"id"`
	Name     string `json:"name"`
	Prompt   string `json:"prompt"`
	BuiltIn  bool   `json:"builtIn"`
	Modified bool   `json:"modified"`
}

type TemplateList struct {
	DefaultID string            `json:"defaultId"`
	Templates []SummaryTemplate `json:"templates"`
}

type templateText struct {
	Name   string `json:"name"`
	Prompt string `json:"prompt"`
}

type templateFile struct {
	DefaultID string                  `json:"defaultId"`
	BuiltIn   map[string]templateText `json:"builtIn"`
	Custom    []SummaryTemplate       `json:"custom"`
}

type Templates struct {
	mu     sync.Mutex
	path   string
	logger *log.Logger
}

func NewTemplates(dataDir string, logger *log.Logger) *Templates {
	if logger == nil {
		logger = log.Default()
	}

	return &Templates{path: filepath.Join(dataDir, "summary_templates.json"), logger: logger}
}

func builtInTemplates() []SummaryTemplate {
	return []SummaryTemplate{
		{ID: DefaultTemplateID, Name: "Рабочий созвон", Prompt: promptMain, BuiltIn: true},
		{ID: "brief", Name: "Кратко", Prompt: promptBrief, BuiltIn: true},
		{ID: "one-on-one", Name: "Встреча один на один", Prompt: promptOneOnOne, BuiltIn: true},
		{ID: "interview", Name: "Интервью", Prompt: promptInterview, BuiltIn: true},
	}
}

func validateTemplate(name, prompt string) (templateText, error) {
	text := templateText{strings.TrimSpace(name), strings.TrimSpace(prompt)}
	if n := utf8.RuneCountInString(text.Name); n < 1 || n > 80 {
		return text, fmt.Errorf("%w: название должно содержать от 1 до 80 символов", ErrInvalidTemplate)
	}

	if n := utf8.RuneCountInString(text.Prompt); n < 1 || n > 20000 {
		return text, fmt.Errorf("%w: инструкция должна содержать от 1 до 20000 символов", ErrInvalidTemplate)
	}

	return text, nil
}

func (s *Templates) loadLocked() (templateFile, error) {
	state := templateFile{DefaultID: DefaultTemplateID, BuiltIn: map[string]templateText{}, Custom: []SummaryTemplate{}}

	raw, err := os.ReadFile(s.path)
	if errors.Is(err, os.ErrNotExist) {
		return state, nil
	}

	if err != nil {
		return state, err
	}

	if err := json.Unmarshal(raw, &state); err != nil {
		return state, err
	}

	if strings.TrimSpace(string(raw)) == "null" {
		return state, errors.New("Файл шаблонов повреждён")
	}

	originals := map[string]bool{}
	for _, t := range builtInTemplates() {
		originals[t.ID] = true
	}

	for id, t := range state.BuiltIn {
		if !originals[id] {
			return state, errors.New("Неизвестный встроенный шаблон")
		}
		value, err := validateTemplate(t.Name, t.Prompt)
		if err != nil {
			return state, err
		}
		state.BuiltIn[id] = value
	}

	if len(state.Custom) > 50 {
		return state, fmt.Errorf("%w: можно создать не больше 50 своих шаблонов", ErrInvalidTemplate)
	}

	seen := map[string]bool{}
	for i, t := range state.Custom {
		suffix := strings.TrimPrefix(t.ID, "custom-")
		if _, err := hex.DecodeString(suffix); err != nil || suffix == "" || suffix == t.ID || seen[t.ID] {
			return state, errors.New("Некорректный id своего шаблона")
		}
		value, err := validateTemplate(t.Name, t.Prompt)
		if err != nil {
			return state, err
		}
		state.Custom[i] = SummaryTemplate{ID: t.ID, Name: value.Name, Prompt: value.Prompt}
		seen[t.ID] = true
	}

	if state.BuiltIn == nil {
		state.BuiltIn = map[string]templateText{}
	}

	return state, nil
}

func (state templateFile) view() TemplateList {
	list := TemplateList{DefaultID: state.DefaultID, Templates: builtInTemplates()}
	for i := range list.Templates {
		t := &list.Templates[i]
		if changed, ok := state.BuiltIn[t.ID]; ok {
			t.Modified = changed.Name != t.Name || changed.Prompt != t.Prompt
			t.Name, t.Prompt = changed.Name, changed.Prompt
		}
	}

	list.Templates = append(list.Templates, state.Custom...)
	if _, ok := list.find(list.DefaultID); !ok {
		list.DefaultID = DefaultTemplateID
	}

	return list
}

func (list TemplateList) find(id string) (SummaryTemplate, bool) {
	for _, t := range list.Templates {
		if t.ID == id {
			return t, true
		}
	}

	return SummaryTemplate{}, false
}

func (s *Templates) List() (TemplateList, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	state, err := s.loadLocked()
	if err != nil {
		return TemplateList{}, err
	}

	return state.view(), nil
}

func (s *Templates) Resolve(explicitID, folderID string) (SummaryTemplate, error) {
	list, err := s.List()
	if err != nil {
		s.logger.Printf("summary templates: %v; используется %s", err, DefaultTemplateID)
		return builtInTemplates()[0], nil
	}

	if explicitID != "" {
		if t, ok := list.find(explicitID); ok {
			return t, nil
		}
		return SummaryTemplate{}, ErrTemplateNotFound
	}

	for _, id := range []string{folderID, list.DefaultID, DefaultTemplateID} {
		if t, ok := list.find(id); ok {
			return t, nil
		}
	}

	return builtInTemplates()[0], nil
}

func (s *Templates) saveLocked(state templateFile) error {
	raw, err := json.MarshalIndent(state, "", "  ")
	if err != nil {
		return err
	}

	if err := os.MkdirAll(filepath.Dir(s.path), 0o700); err != nil {
		return err
	}

	file, err := os.CreateTemp(filepath.Dir(s.path), ".summary_templates-*.tmp")
	if err != nil {
		return err
	}

	defer os.Remove(file.Name())
	if _, err := file.Write(raw); err != nil {
		file.Close()
		return err
	}

	if err := file.Close(); err != nil {
		return err
	}

	return os.Rename(file.Name(), s.path)
}

func (s *Templates) Create(name, prompt string) (SummaryTemplate, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	value, err := validateTemplate(name, prompt)
	if err != nil {
		return SummaryTemplate{}, err
	}

	state, err := s.loadLocked()
	if err != nil {
		return SummaryTemplate{}, err
	}

	if len(state.Custom) >= 50 {
		return SummaryTemplate{}, fmt.Errorf("%w: можно создать не больше 50 своих шаблонов", ErrInvalidTemplate)
	}

	var id string
	for {
		var random [16]byte
		if _, err := rand.Read(random[:]); err != nil {
			return SummaryTemplate{}, err
		}
		id = "custom-" + hex.EncodeToString(random[:])
		if _, exists := state.view().find(id); !exists {
			break
		}
	}

	t := SummaryTemplate{ID: id, Name: value.Name, Prompt: value.Prompt}
	state.Custom = append(state.Custom, t)

	return t, s.saveLocked(state)
}

func (s *Templates) Update(id, name, prompt string) (SummaryTemplate, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	state, err := s.loadLocked()
	if err != nil {
		return SummaryTemplate{}, err
	}

	t, ok := state.view().find(id)
	if !ok {
		return SummaryTemplate{}, ErrTemplateNotFound
	}

	value, err := validateTemplate(name, prompt)
	if err != nil {
		return SummaryTemplate{}, err
	}

	t.Name, t.Prompt = value.Name, value.Prompt
	if t.BuiltIn {
		for _, original := range builtInTemplates() {
			if original.ID == id {
				t.Modified = t.Name != original.Name || t.Prompt != original.Prompt
			}
		}
		if t.Modified {
			state.BuiltIn[id] = value
		} else {
			delete(state.BuiltIn, id)
		}
	} else {
		for i := range state.Custom {
			if state.Custom[i].ID == id {
				state.Custom[i] = t
			}
		}
	}

	return t, s.saveLocked(state)
}

func (s *Templates) Delete(id string) (SummaryTemplate, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	state, err := s.loadLocked()
	if err != nil {
		return SummaryTemplate{}, err
	}

	t, ok := state.view().find(id)
	if !ok {
		return SummaryTemplate{}, ErrTemplateNotFound
	}

	if t.BuiltIn {
		delete(state.BuiltIn, id)
		t, _ = state.view().find(id)
	} else {
		for i := range state.Custom {
			if state.Custom[i].ID == id {
				state.Custom = append(state.Custom[:i], state.Custom[i+1:]...)
				break
			}
		}
		if state.DefaultID == id {
			state.DefaultID = DefaultTemplateID
		}
	}

	return t, s.saveLocked(state)
}

func (s *Templates) SetDefault(id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()

	state, err := s.loadLocked()
	if err != nil {
		return err
	}

	if _, ok := state.view().find(id); !ok {
		return ErrTemplateNotFound
	}

	state.DefaultID = id

	return s.saveLocked(state)
}
