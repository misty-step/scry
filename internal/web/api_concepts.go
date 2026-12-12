package web

import (
	"errors"
	"fmt"
	"net/http"
	"strings"

	"scry/internal/app"
	"scry/internal/store"
)

type materialInput struct {
	app.AgentResource
	ID *int64 `json:"id"`
}

type conceptPatch struct {
	Pinned        *bool              `json:"pinned"`
	Prerequisites []store.Foundation `json:"prerequisites"`
	VariantGroups [][]int64          `json:"variantGroups"`
	MergeSections []int64            `json:"mergeSections"`
	Materials     []materialInput    `json:"ideaResources"`
	Link          []int64            `json:"linkIdeas"`
	Unlink        []int64            `json:"unlinkIdeas"`
}

type conceptCreate struct {
	Title     string          `json:"title"`
	Summary   string          `json:"summary"`
	Materials []materialInput `json:"ideaResources"`
	Link      []int64         `json:"linkIdeas"`
}

func materialChanges(in conceptPatch, self int64) (store.IdeaConnections, error) {
	out := store.IdeaConnections{Pinned: in.Pinned, Prerequisites: in.Prerequisites, VariantGroups: in.VariantGroups, MergeSections: in.MergeSections}
	for _, p := range in.Prerequisites {
		if p.ConceptID <= 0 || p.ConceptID == self || p.Confidence < 0 || p.Confidence > 1 {
			return out, &app.FieldError{Field: "prerequisites", Msg: "Choose another concept and a confidence between zero and one."}
		}
	}
	seenVariants := map[int64]bool{}
	for _, group := range in.VariantGroups {
		if len(group) < 2 {
			return out, &app.FieldError{Field: "variantGroups", Msg: "A group needs at least two cards."}
		}
		for _, id := range group {
			if id <= 0 || seenVariants[id] {
				return out, &app.FieldError{Field: "variantGroups", Msg: "Each card must appear only once."}
			}
			seenVariants[id] = true
		}
	}

	if len(in.Materials) > app.MaxAgentResources {
		return out, &app.FieldError{Field: "ideaResources", Msg: "Send at most five study materials at once."}
	}
	materialIDs := map[int64]bool{}
	for i, item := range in.Materials {
		field := fmt.Sprintf("ideaResources[%d]", i)
		r, err := app.StudyMaterial(item.AgentResource)
		if err != nil {
			return out, &app.FieldError{Field: field, Msg: err.Error()}
		}
		if item.ID != nil {
			r.ID = *item.ID
			if self == 0 || r.ID < 1 || materialIDs[r.ID] {
				return out, &app.FieldError{Field: field + ".id", Msg: "An edit needs a distinct positive material ID; omit it when attaching."}
			}
			materialIDs[r.ID] = true
		}
		out.Materials = append(out.Materials, r)
	}
	seen := map[int64]bool{}
	for _, list := range []struct {
		field string
		ids   []int64
	}{{"linkIdeas", in.Link}, {"unlinkIdeas", in.Unlink}} {
		if len(list.ids) > app.MaxAgentRelatedIdeas {
			return out, &app.FieldError{Field: list.field, Msg: "Send at most eight linked idea IDs per field."}
		}
		for _, id := range list.ids {
			if id < 1 || id == self || seen[id] {
				return out, &app.FieldError{Field: list.field, Msg: "Use distinct positive IDs of other ideas; do not both link and unlink an idea."}
			}
			seen[id] = true
		}
	}
	out.Link, out.Unlink = in.Link, in.Unlink
	return out, nil
}

func (s *Server) apiConceptCreate(w http.ResponseWriter, r *http.Request, a *apiCtx) error {
	var in conceptCreate
	if !apiDecode(w, r, &in, `{"title":"…","ideaResources":[{"title":"…","kind":"article","url":"https://…"}]}`) {
		return nil
	}
	title, summary := strings.TrimSpace(in.Title), strings.TrimSpace(in.Summary)
	if title == "" || len(title) > 120 {
		return &app.FieldError{Field: "title", Msg: "An idea title is 1 to 120 bytes."}
	}
	if len(summary) > 300 {
		return &app.FieldError{Field: "summary", Msg: "An idea summary is at most 300 bytes."}
	}
	if len(in.Materials) == 0 {
		return &app.FieldError{Field: "ideaResources", Msg: "Attach at least one study material to start this idea."}
	}
	changes, err := materialChanges(conceptPatch{Materials: in.Materials, Link: in.Link}, 0)
	if err != nil {
		return err
	}
	id, err := a.us.CreateConcept(r.Context(), title, summary, changes, s.App.Now())
	if errors.Is(err, store.ErrConceptExists) {
		return &app.FieldError{Field: "title", Msg: err.Error()}
	}
	if err != nil {
		return err
	}
	w.Header().Set("Location", fmt.Sprintf("/api/v1/ideas/%d", id))
	return s.writeAPIIdea(w, r, a, id, http.StatusCreated)
}

func (s *Server) apiConceptPatch(w http.ResponseWriter, r *http.Request, a *apiCtx) error {
	id, err := pathID(r)
	if err != nil {
		return err
	}
	if _, err = a.us.Idea(r.Context(), id); err != nil {
		return err
	}
	var in conceptPatch
	if !apiDecode(w, r, &in, `{"ideaResources":[{"title":"…","kind":"article","url":"https://…"}],"linkIdeas":[42]}`) {
		return nil
	}
	if in.Pinned == nil && len(in.Materials)+len(in.Link)+len(in.Unlink)+len(in.Prerequisites)+len(in.VariantGroups)+len(in.MergeSections) == 0 {
		apiError(w, http.StatusUnprocessableEntity, "Send at least one concept change.")
		return nil
	}
	changes, err := materialChanges(in, id)
	if err != nil {
		return err
	}
	if err = a.us.ChangeIdeaConnections(r.Context(), id, changes, s.App.Now()); err != nil {
		if errors.Is(err, store.ErrPrerequisiteCycle) {
			return &app.FieldError{Field: "prerequisites", Msg: err.Error()}
		}
		if errors.Is(err, store.ErrDuplicateMaterial) {
			return &app.FieldError{Field: "ideaResources", Msg: err.Error()}
		}
		return err
	}
	return s.writeAPIIdea(w, r, a, id, http.StatusOK)
}

var (
	conceptDetailSchema = schema(object{
		"idea":          object{"type": "object"},
		"items":         array(object{"type": "object"}),
		"related_ideas": array(schema(object{"id": idSchema, "title": stringSchema}, "id", "title")),
		"resources":     array(schema(object{"id": idSchema, "title": stringSchema, "kind": stringSchema, "url": stringSchema, "body": stringSchema}, "id", "title", "kind")),
	}, "idea", "items", "related_ideas", "resources")
	conceptMaterialFields = object{
		"title": object{"type": "string", "minLength": 1, "maxLength": app.MaxResourceTitleChars},
		"kind":  enum("article", "video", "explainer", "diagram", "link"),
		"url":   object{"type": "string", "format": "uri", "maxLength": app.MaxResourceURLBytes, "description": "An absolute HTTP(S) source URL. Provide a URL, body, or both."},
		"body":  object{"type": "string", "maxLength": app.MaxResourceBodyChars, "description": "A note or an excerpt, rendered as plain text."},
	}
	conceptCreateSchema = schema(object{
		"title":         object{"type": "string", "minLength": 1, "maxLength": 120},
		"summary":       object{"type": "string", "maxLength": 300},
		"ideaResources": object{"type": "array", "minItems": 1, "maxItems": app.MaxAgentResources, "items": conceptMaterialSchema(false)},
		"linkIdeas":     conceptLinkSchema("Live idea IDs to link to."),
	}, "title", "ideaResources")
	conceptPatchSchema = schema(object{
		"pinned":        object{"type": "boolean", "description": "Prioritize this concept’s own cards when planning Study sessions."},
		"prerequisites": array(schema(object{"conceptId": idSchema, "confidence": object{"type": "number", "minimum": 0, "maximum": 1}}, "conceptId", "confidence")),
		"variantGroups": array(object{"type": "array", "minItems": 2, "uniqueItems": true, "items": idSchema}),
		"mergeSections": object{"type": "array", "uniqueItems": true, "items": idSchema, "description": "Move every card in these direct child sections into this concept."},
		"ideaResources": object{"type": "array", "maxItems": app.MaxAgentResources, "items": conceptMaterialSchema(true)},
		"linkIdeas":     conceptLinkSchema("Live idea IDs to link to."),
		"unlinkIdeas":   conceptLinkSchema("Live idea IDs to unlink from. Does not change the outline hierarchy."),
	})
)

func conceptMaterialSchema(edit bool) object {
	fields := object{}
	for k, v := range conceptMaterialFields {
		fields[k] = v
	}
	if edit {
		fields["id"] = object{"type": "integer", "minimum": 1, "description": "Omit to attach. Send an existing material ID to replace its fields in place."}
	}
	o := schema(fields, "title", "kind")
	o["anyOf"] = []object{{"required": []string{"url"}}, {"required": []string{"body"}}}
	return o
}

func conceptLinkSchema(desc string) object {
	return object{"type": "array", "uniqueItems": true, "items": idSchema, "maxItems": app.MaxAgentRelatedIdeas, "description": desc}
}
