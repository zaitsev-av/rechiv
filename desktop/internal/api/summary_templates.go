package api

import (
	"errors"
	"net/http"

	"rechiv/desktop/internal/llm"
)

func WithSummaryTemplates(templates *llm.Templates) Option {
	return func(s *Server) { s.summaryTemplates = templates }
}

func (s *Server) templateError(w http.ResponseWriter, err error, missingStatus int) {
	switch {
	case errors.Is(err, llm.ErrTemplateNotFound):
		writeError(w, missingStatus, err.Error())
	case errors.Is(err, llm.ErrInvalidTemplate):
		writeError(w, http.StatusUnprocessableEntity, err.Error())
	default:
		s.internalError(w, err)
	}
}

func (s *Server) getSummaryTemplates(w http.ResponseWriter, r *http.Request) {
	list, err := s.summaryTemplates.List()
	if err != nil {
		s.internalError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, list)
}

func (s *Server) saveSummaryTemplate(w http.ResponseWriter, r *http.Request, create bool) {
	var body struct {
		Name   string `json:"name"`
		Prompt string `json:"prompt"`
	}
	if err := decodeJSON(r, &body); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	var template llm.SummaryTemplate
	var err error
	status := http.StatusOK
	if create {
		template, err = s.summaryTemplates.Create(body.Name, body.Prompt)
		status = http.StatusCreated
	} else {
		template, err = s.summaryTemplates.Update(r.PathValue("id"), body.Name, body.Prompt)
	}
	if err != nil {
		s.templateError(w, err, http.StatusNotFound)
		return
	}
	writeJSON(w, status, template)
}

func (s *Server) createSummaryTemplate(w http.ResponseWriter, r *http.Request) {
	s.saveSummaryTemplate(w, r, true)
}
func (s *Server) updateSummaryTemplate(w http.ResponseWriter, r *http.Request) {
	s.saveSummaryTemplate(w, r, false)
}

func (s *Server) deleteSummaryTemplate(w http.ResponseWriter, r *http.Request) {
	template, err := s.summaryTemplates.Delete(r.PathValue("id"))
	if err != nil {
		s.templateError(w, err, http.StatusNotFound)
		return
	}
	if template.BuiltIn {
		writeJSON(w, http.StatusOK, template)
	} else {
		w.WriteHeader(http.StatusNoContent)
	}
}

func (s *Server) defaultSummaryTemplate(w http.ResponseWriter, r *http.Request) {
	var body struct {
		ID string `json:"id"`
	}
	if err := decodeJSON(r, &body); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	if err := s.summaryTemplates.SetDefault(body.ID); err != nil {
		s.templateError(w, err, http.StatusUnprocessableEntity)
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"defaultId": body.ID})
}
