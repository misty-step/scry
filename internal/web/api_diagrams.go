package web

import (
	"errors"
	"net/http"

	"scry/internal/app"
	"scry/internal/store"
	"scry/internal/studio"
)

const diagramHint = `{"schema":"diagram_steps_v1","id":"…","concept":"…","viewBox":[560,420],"alt":"…","elements":[…],"steps":[{"label":"…","caption":"…"}]}`

func writeDiagram(w http.ResponseWriter, status int, idea int64, d *studio.Diagram, source string) {
	writeJSON(w, status, object{"idea_id": idea, "source": source, "diagram": d})
}

// apiDiagramGet is GET /api/v1/ideas/{id}/diagram: the step diagram the
// learner sees for the idea (its own, else a curated match).
func (s *Server) apiDiagramGet(w http.ResponseWriter, r *http.Request, a *apiCtx) error {
	id, err := pathID(r)
	if err != nil {
		return err
	}
	if _, err := a.us.Idea(r.Context(), id); err != nil {
		return err
	}
	d, source := s.App.ConceptDiagram(r.Context(), a.us, id)
	if d == nil {
		apiError(w, http.StatusNotFound, "This idea has no step diagram.")
		return nil
	}
	writeDiagram(w, http.StatusOK, id, d, source)
	return nil
}

// apiDiagramPut is PUT /api/v1/ideas/{id}/diagram: attach or replace the
// idea's own step diagram. Structure errors are 400; a spec that breaks a
// rule (a dangling id, a point off the plate, a long caption) is 422 and
// names the field.
func (s *Server) apiDiagramPut(w http.ResponseWriter, r *http.Request, a *apiCtx) error {
	id, err := pathID(r)
	if err != nil {
		return err
	}
	raw, err := readLimited(r, 1<<20)
	if err == nil {
		err = decodeJSON(raw, new(studio.Diagram))
	}
	if err != nil {
		apiError(w, http.StatusBadRequest, badBodyMsg(diagramHint, err))
		return nil
	}
	d, err := s.App.AttachDiagram(r.Context(), a.us, id, raw)
	if err != nil {
		return err
	}
	writeDiagram(w, http.StatusOK, id, d, app.DiagramFromIdea)
	return nil
}

// apiDiagramDelete is DELETE /api/v1/ideas/{id}/diagram. A curated diagram
// for the concept, if any, shows again.
func (s *Server) apiDiagramDelete(w http.ResponseWriter, r *http.Request, a *apiCtx) error {
	id, err := pathID(r)
	if err != nil {
		return err
	}
	if err := a.us.RemoveIdeaDiagram(r.Context(), id); err != nil {
		if errors.Is(err, store.ErrNotFound) {
			apiError(w, http.StatusNotFound, "This idea has no step diagram of its own.")
			return nil
		}
		return err
	}
	writeJSON(w, http.StatusOK, object{"removed": true, "idea_id": id})
	return nil
}

var (
	diagramPoint = object{"type": "array", "items": object{"type": "number"}, "minItems": 2, "maxItems": 2}
	// diagramSchema documents diagram_steps_v1. Validation lives in
	// internal/studio (Validate); this is its public description.
	diagramSchema = object{
		"type": "object", "additionalProperties": false,
		"description": "A hand-drawn step diagram: 2–8 steps, each a label (≤12 chars) and one caption line (≤110 chars). " +
			"Elements appear from step `on` (1-based) until step `off`. Tones name theme colors (ink, body, muted, faint, signal, right, missed); " +
			"the spec holds no colors, markup or script. Coordinates sit inside the 4:3 viewBox.",
		"required": []string{"schema", "id", "concept", "viewBox", "alt", "elements", "steps"},
		"properties": object{
			"schema":  object{"const": studio.DiagramSchema},
			"id":      object{"type": "string", "pattern": "^[a-z0-9][a-z0-9-]{0,47}$"},
			"concept": object{"type": "string", "maxLength": 120},
			"viewBox": diagramPoint,
			"alt":     object{"type": "string", "maxLength": studio.DiagramMaxAlt},
			"elements": object{"type": "array", "minItems": 1, "maxItems": studio.DiagramMaxElements, "items": object{
				"type": "object", "required": []string{"id", "kind"},
				"properties": object{
					"id":   object{"type": "string", "pattern": "^[A-Za-z0-9][A-Za-z0-9-]{0,31}$"},
					"kind": enum("box", "key", "text", "line", "arrow", "circle", "ring", "cross", "packet", "path"),
					"at":   diagramPoint, "from": diagramPoint, "to": diagramPoint,
					"along": object{"type": "array", "items": diagramPoint, "minItems": 2, "maxItems": 2},
					"w":     object{"type": "number"}, "h": object{"type": "number"}, "r": object{"type": "number"},
					"d":    object{"type": "string", "description": "SVG path data (path only)."},
					"text": object{"type": "string", "maxLength": studio.DiagramMaxText},
					"face": enum("hand", "mono", "sans"), "anchor": enum("start", "middle", "end"),
					"tone": enum("ink", "body", "muted", "faint", "signal", "right", "missed"),
					"size": object{"type": "number"}, "weight": object{"enum": []int{400, 500, 700}},
					"fill": enum("hatch"), "paper": object{"type": "boolean"}, "outline": object{"type": "boolean"},
					"dash": object{"type": "boolean"}, "draw": object{"type": "boolean"}, "hot": object{"type": "boolean"}, "recede": object{"type": "boolean"},
					"bend": object{"type": "number"}, "offset": object{"type": "number"}, "side": object{"enum": []int{-1, 1}},
					"on": object{"type": "integer", "minimum": 1}, "off": object{"type": "integer", "minimum": 2},
					"delay": object{"type": "integer", "minimum": 0}, "dur": object{"type": "integer", "minimum": 0},
				},
			}},
			"steps": object{"type": "array", "minItems": studio.DiagramMinSteps, "maxItems": studio.DiagramMaxSteps, "items": object{
				"type": "object", "required": []string{"label", "caption"},
				"properties": object{
					"label":   object{"type": "string", "maxLength": studio.DiagramMaxLabel},
					"caption": object{"type": "string", "maxLength": studio.DiagramMaxCaption},
					"tone":    object{"type": "object", "additionalProperties": enum("ink", "body", "muted", "faint", "signal", "right", "missed")},
					"move":    object{"type": "object", "additionalProperties": diagramPoint},
					"ring":    object{"type": "object", "additionalProperties": object{"type": "number", "minimum": 0, "maximum": 1}},
					"travel": object{"type": "array", "items": schema(object{"id": stringSchema, "from": diagramPoint, "to": diagramPoint,
						"delay": object{"type": "integer"}, "dur": object{"type": "integer"}}, "id", "from", "to")},
				},
			}},
		},
	}
	diagramResponse = schema(object{"idea_id": idSchema, "source": enum(app.DiagramFromIdea, app.DiagramFromCurated), "diagram": diagramSchema},
		"idea_id", "source", "diagram")
)
