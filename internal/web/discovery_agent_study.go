package web

const speechBodyHelp = "Send raw audio/wav bytes (16-bit PCM, mono or stereo, 8–96 kHz, up to 6 MiB and 120 seconds)."

const agentStudyGuide = `## Choosing a lesson

GET /api/v1/ideas/{id}/study-fit returns card exposure and one optional next step without starting Study. A bridge is an existing prerequisite. A difficulty means two recent written attempts on the same version were almost correct or incorrect. Neither is proof of a missing skill.

POST /api/v1/items/{id}/check with {} or a review_id for one optional exercise. Show the claim and question, then send check_id and answer with the same optional review_id. The result includes a reason and reference. Never count this assisted answer as a review.

## Low-latency voice and agent study

POST ` + studySpeechPath + ` transcribes one spoken draft. ` + speechBodyHelp + ` The response contains text and caught. If caught is false, keep the draft and try again or type. Let the learner edit and confirm the words before submitting a review. Transcription uses the learner's allowance and the monthly speech budget. It never grades or changes a schedule.

For voice agents such as Muse, prefetch five due cards with GET /api/v1/study/batch?limit=5. Read voice.spoken_prompt aloud. Queue model grades locally and ask the next prefetched question while the grades are saving.

When the buffer reaches prefetch.recommended_refill_at, flush in the background with POST /api/v1/study/reviews/batch. Send {"reviews":[{"card_id":12,"rating":"correct","client_review_id":"a-unique-attempt-id","notes":"Identifies the defining property."}],"prefetch_next":true,"exclude_card_ids":[13,14]}. The same response saves reviews and returns next_batch with up to five voice-ready cards. Use prefetch_limit to request a different size (up to 20). Merge by card ID, keeping any card that became current during the request out of the refill. Reuse each client_review_id and its review payload on retry.

For a separate background fetch, pass prefetch.cursor as cursor, or send comma-separated buffered IDs as exclude_ids. Keep the same idea scope when continuing a cursor. When prefetch.has_more is false there is no further page in that snapshot. For a larger initial buffer, GET /api/v1/study/batch?limit=10 requests the existing default.

Reveal the question first. Keep the canonical answer and source metadata private until the learner has attempted recall. Use a model to judge ordinary cards and put its one-line reason in notes. For exact cards, send response_text with the word-for-word grade so Scry can verify it.

Send 1–25 review objects in order, as an array or {"reviews":[...]}. For example: [{"card_id":12,"rating":"correct","client_review_id":"a-unique-attempt-id","notes":"Identifies the defining property."}]. Reuse the same payload and unique per-attempt key after a timeout. Wait for 200 before treating the batch as saved. A replay returns the original schedule and review ID with replayed=true. A failed batch saves nothing.

Add ?prefetch=10 to refill from the same commit, optionally with &idea=ID to scope both the submissions and the refill. Merge returned cards by ID and skip any already buffered. POST /api/v1/study/reviews accepts one review object with the same fields and optional ?prefetch=1 or ?include_next=true. POST /api/v1/reviews still runs the interactive Scry grader for the waiting card and also accepts explicit prefetch.
`

var (
	prefetchQuery     = query("prefetch", "Return this many due cards after review (default 0, capped at 25). Overrides include_next.", object{"type": "integer", "minimum": 0, "default": 0})
	includeNextQuery  = query("include_next", "Shorthand for prefetch=1 when prefetch is omitted.", object{"type": "boolean"})
	studyLimitQuery   = query("limit", "Positive limit, capped at 25.", object{"type": "integer", "minimum": 1, "default": studyDefaultSize})
	voiceLimitQuery   = query("prefetch_limit", "Size of next_batch (capped at 20). Overrides the body limit.", voiceLimitSchema)
	studyCursorQuery  = query("cursor", "Opaque exclusion cursor from the preceding batch.", stringSchema)
	studyExcludeQuery = query("exclude_ids", "Comma-separated card IDs to skip. Can be combined with cursor.", stringSchema)
	voiceLimitSchema  = object{"type": "integer", "minimum": 0}
	studyDateTime     = object{"type": "string", "format": "date-time"}
	studyRating       = object{"oneOf": []object{enum("correct", "almost", "incorrect", "good", "hard", "again", "right", "close", "missed"), {"type": "integer", "minimum": 1, "maximum": 3}}}
	studyKey          = object{"type": "string", "minLength": 1, "maxLength": 128, "description": "Per-attempt retry key, at most 128 bytes. Both key fields share the learner's namespace."}
	studyInput        = agentStudyInputSchema()
	studyReviewsInput = object{"oneOf": []object{
		{"type": "array", "items": studyInput, "minItems": 1, "maxItems": studyBatchSize},
		schema(object{
			"reviews":        object{"type": "array", "items": studyInput, "minItems": 1, "maxItems": studyBatchSize},
			"prefetch_next":  object{"type": "boolean", "description": "Return next_batch with five cards unless a positive limit is supplied."},
			"prefetch_limit": voiceLimitSchema, "exclude_card_ids": array(idSchema),
		}, "reviews"),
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
		"voice":    schema(object{"spoken_prompt": stringSchema, "spoken_answer": stringSchema, "bridge_cue": stringSchema}, "spoken_prompt", "spoken_answer", "bridge_cue"),
	}, "id", "ref", "question", "answer", "idea", "idea_id", "deck_id", "exact", "created_by", "created_at", "schedule", "voice")
	studyBatchResponse = schema(object{
		"cards": array(studyCard), "batch_size": object{"type": "integer"}, "has_more": object{"type": "boolean"},
		"total_due": object{"type": "integer"}, "server_time": studyDateTime,
		"prefetch":   schema(object{"cursor": stringSchema, "recommended_refill_at": object{"type": "integer"}, "has_more": object{"type": "boolean"}}, "cursor", "recommended_refill_at", "has_more"),
		"latency_ms": object{"type": "number", "description": "Server processing time after authentication, through the due query. In POST responses this also includes processing the review request."},
	}, "cards", "batch_size", "has_more", "total_due", "server_time", "latency_ms", "prefetch")
	studyReviewResult = schema(object{
		"implicitCredits": array(schema(object{"conceptId": idSchema, "title": stringSchema, "relation": enum("prerequisite", "same_concept_variant"), "deltaDays": object{"type": "number"}}, "conceptId", "title", "relation", "deltaDays")),
		"card_id":         idSchema, "review_id": idSchema, "rating": enum("correct", "almost", "incorrect"), "reason": stringSchema,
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
