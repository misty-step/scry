package web

const agentStudyGuide = `## Low-latency voice and agent study

Prefetch 10 due cards with GET /api/v1/study/batch?limit=10 at session start. Keep grading and review commits asynchronous or batched via POST /api/v1/study/reviews/batch while already asking the next prefetched card so the learner never waits between questions.

Reveal the question first. Keep the canonical answer and source metadata private until the learner has attempted recall. Use a model to judge ordinary cards and put its one-line reason in notes. For exact cards, send response_text with the word-for-word grade so Scry can verify it.

Send 1–25 review objects in order, as an array or {"reviews":[...]}. For example: [{"card_id":12,"rating":"correct","client_review_id":"a-unique-attempt-id","notes":"Identifies the defining property."}]. Reuse the same payload and unique per-attempt key after a timeout. Wait for 200 before treating the batch as saved. A replay returns the original schedule and review ID with replayed=true. A failed batch saves nothing.

Add ?prefetch=10 to refill from the same commit, optionally with &idea=ID to scope both the submissions and the refill. Merge returned cards by ID and skip any already buffered. POST /api/v1/study/reviews accepts one review object with the same fields and optional ?prefetch=1 or ?include_next=true. POST /api/v1/reviews still runs the interactive Scry grader for the waiting card and also accepts explicit prefetch.
`

var (
	prefetchQuery     = query("prefetch", "Return this many due cards after review (default 0, capped at 25). Overrides include_next.", object{"type": "integer", "minimum": 0, "default": 0})
	includeNextQuery  = query("include_next", "Shorthand for prefetch=1 when prefetch is omitted.", object{"type": "boolean"})
	studyLimitQuery   = query("limit", "Positive limit, capped at 25.", object{"type": "integer", "minimum": 1, "default": studyDefaultSize})
	studyDateTime     = object{"type": "string", "format": "date-time"}
	studyRating       = object{"oneOf": []object{enum("correct", "almost", "incorrect", "good", "hard", "again", "right", "close", "missed"), {"type": "integer", "minimum": 1, "maximum": 3}}}
	studyKey          = object{"type": "string", "minLength": 1, "maxLength": 128, "description": "Per-attempt retry key, at most 128 bytes. Both key fields share the learner's namespace."}
	studyInput        = agentStudyInputSchema()
	studyReviewsInput = object{"oneOf": []object{
		{"type": "array", "items": studyInput, "minItems": 1, "maxItems": studyBatchSize},
		schema(object{"reviews": object{"type": "array", "items": studyInput, "minItems": 1, "maxItems": studyBatchSize}}, "reviews"),
	}}
	studySchedule = schema(object{
		"due_at": studyDateTime, "due": stringSchema, "new": object{"type": "boolean"}, "state": enum("new", "review"),
		"reps": object{"type": "integer"}, "lapses": object{"type": "integer"}, "stability_days": object{"type": "number"},
		"difficulty": object{"type": "number"}, "last_review_at": studyDateTime,
	}, "due_at", "due", "new", "state", "reps", "lapses", "stability_days", "difficulty")
	studyCard = schema(object{
		"id": idSchema, "ref": stringSchema, "question": stringSchema, "answer": stringSchema, "idea": stringSchema,
		"idea_id": idSchema, "deck_id": idSchema, "idea_summary": stringSchema, "exact": object{"type": "boolean"},
		"text_title": stringSchema, "line_number": idSchema, "source": stringSchema, "created_by": stringSchema,
		"created_at": studyDateTime, "source_idea_id": idSchema, "source_material_id": idSchema, "source_material_title": stringSchema,
		"schedule": studySchedule,
	}, "id", "ref", "question", "answer", "idea", "idea_id", "deck_id", "exact", "created_by", "created_at", "schedule")
	studyBatchResponse = schema(object{
		"cards": array(studyCard), "batch_size": object{"type": "integer"}, "has_more": object{"type": "boolean"},
		"total_due": object{"type": "integer"}, "server_time": studyDateTime,
		"latency_ms": object{"type": "number", "description": "Server processing time after authentication, through the due query. In POST responses this also includes processing the review request."},
	}, "cards", "batch_size", "has_more", "total_due", "server_time", "latency_ms")
	studyReviewResult = schema(object{
		"card_id": idSchema, "review_id": idSchema, "rating": enum("correct", "almost", "incorrect"), "reason": stringSchema,
		"reviewed_at": studyDateTime, "duration_ms": object{"type": "integer"}, "schedule": studySchedule, "replayed": object{"type": "boolean"},
	}, "card_id", "review_id", "rating", "reason", "reviewed_at", "schedule", "replayed")
)

func agentStudyInputSchema() object {
	out := schema(object{
		"card_id": idSchema, "rating": studyRating, "grade": studyRating, "duration_ms": object{"type": "integer", "minimum": 0},
		"reviewed_at": studyDateTime, "idempotency_key": studyKey, "client_review_id": studyKey,
		"response_text": object{"type": "string", "description": "Learner's attempt. Required for exact cards, where Scry verifies the submitted grade."},
		"notes":         object{"type": "string", "maxLength": 2000, "description": "One-line model reason, at most 2,000 bytes."},
	}, "card_id")
	out["anyOf"] = []object{{"required": []string{"rating"}}, {"required": []string{"grade"}}}
	return out
}
