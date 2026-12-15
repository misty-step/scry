package app

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"time"
	"unicode/utf8"

	"scry/internal/ai"
	"scry/internal/references"
	"scry/internal/srs"
	"scry/internal/store"
	"scry/internal/studio"
)

// Mastery states. Every card and concept sits on the 0–5 ladder:
// Queued is level 0 (never studied, never cold-quizzed), Learning is
// levels 1–3 (the Socratic tutor and plates are active) and Mastering
// is levels 4–5 (FSRS keeps it). A missed review pulls a card back to
// Learning: FSRS drops its stability, and a latest Missed verdict caps it
// at level 2 regardless.
//
// The state word is derived on every read from the card's FSRS schedule
// and its Learn run; it is never stored in SQLite, sent in the JSON API or
// kept in a run's body. So the owner's rename of levels 4–5 from
// "Maintaining" to "Mastering" (2026-12-09) changes the label only and
// needs no migration: every existing card and run reads as before.
const (
	Queued    = "Queued"
	Learning  = "Learning"
	Mastering = "Mastering"
)

type Mastery struct {
	Level int
	State string
}

func masteryState(level int) string {
	switch {
	case level <= 0:
		return Queued
	case level <= 3:
		return Learning
	default:
		return Mastering
	}
}

// stabilityLevel places an FSRS stability (days to 90% recall) on 1–5.
func stabilityLevel(days float64) int {
	switch {
	case days < 2:
		return 1
	case days < 7:
		return 2
	case days < 21:
		return 3
	case days < 60:
		return 4
	default:
		return 5
	}
}

// MasteryOf places one card. last is its latest graded verdict ("" when
// unknown); run is its Learn-stage record, if any.
func MasteryOf(s srs.State, last srs.Verdict, run store.LearnRun) Mastery {
	tutor := min(max(run.Level, 1), 3)
	if s.Reps == 0 {
		if run.Level == 0 && run.LearnedAt.IsZero() {
			return Mastery{0, Queued}
		}
		return Mastery{tutor, Learning}
	}
	level := stabilityLevel(s.Stability)
	if last == srs.Missed && level > 2 {
		level = 2
	}
	return Mastery{level, masteryState(level)}
}

// ConceptMastery summarises a concept's cards: Queued when none has been
// studied, Mastering when every card is mastered, Learning otherwise.
// Its level is the cards' mean, rounded down.
func ConceptMastery(cards []Mastery) Mastery {
	sum, queued, mastered := 0, 0, 0
	for _, c := range cards {
		sum += c.Level
		switch c.State {
		case Queued:
			queued++
		case Mastering:
			mastered++
		}
	}
	return masteryFromCounts(len(cards), sum, mastered, queued == len(cards))
}

func masteryFromCounts(cards, levels, mastered int, allQueued bool) Mastery {
	if cards == 0 || allQueued {
		return Mastery{0, Queued}
	}
	if mastered == cards {
		return Mastery{levels / cards, Mastering}
	}
	return Mastery{levels / cards, Learning}
}

// Preview is a read-only choice. Only teaching and checks need lesson content.
const (
	PhasePreview = "preview"
	PhaseTeach   = "teach"
	PhaseCheck   = "check"
	PhaseRetry   = "retry"
	PhaseDone    = "done"
)

// LearnTurn is one tutor question and the learner's reply with the
// model judge's verdict. Skipped marks "I don't know".
type LearnTurn struct {
	Phase     string      `json:"phase"`
	Question  string      `json:"question"`
	Claim     string      `json:"claim,omitempty"`
	Answer    string      `json:"answer,omitempty"`
	Verdict   srs.Verdict `json:"verdict,omitempty"`
	Feedback  string      `json:"feedback,omitempty"`
	Reference string      `json:"reference,omitempty"`
	Skipped   bool        `json:"skipped,omitempty"`
}

type LearnChat struct {
	Ask   string `json:"ask"`
	Reply string `json:"reply"`
}

// LearnState is the stored tutor run for one card.
type LearnState struct {
	AssistedSession int64       `json:"assisted_session,omitempty"` // help on a waiting card, with no review
	Phase           string      `json:"phase"`
	Step            int         `json:"step"`
	Level           int         `json:"-"`                   // stored once in learn_runs.level
	ReviewID        int64       `json:"review_id,omitempty"` // bind a lesson to the original pending review
	Turns           []LearnTurn `json:"turns,omitempty"`
	Chat            []LearnChat `json:"chat,omitempty"`
}

// LearnStage is everything the Study page shows for a card in its Learn
// stage. Question is the tutor's one current question, empty outside the
// question phases.
type LearnStage struct {
	Item     store.Item
	Concept  string
	Topic    string
	Pack     ai.LearnPack
	Plate    *studio.Figure
	State    LearnState
	Mastery  Mastery
	Question *LearnTurn
	Last     *LearnTurn // the most recent judged turn, for feedback
	Total    int        // questions in the current phase
}

const maxLearnChat = 6

// ErrLearnClosed is returned for a Learn action on a card that is not in
// a Learn stage the learner can act on.
var ErrLearnClosed = errors.New("learn stage closed")

func (a *App) learnInput(ctx context.Context, us *store.UserStore, it store.Item) (ai.LearnInput, store.IdeaPlace) {
	place, _ := us.IdeaPlace(ctx, it.IdeaID)
	in := ai.LearnInput{Question: it.Prompt, Expected: it.Answer, Concept: it.IdeaTitle}
	if in.Concept == "" {
		in.Concept = place.Title
	}
	if idea, err := us.Idea(ctx, it.IdeaID); err == nil {
		in.Summary = idea.Summary
	}
	return in, place
}

// learnPack is the card's Learn content: reviewed curated copy when the
// concept has some, otherwise the model's pack, cached for seven days,
// with a deterministic card-grounded fallback.
func (a *App) learnPack(ctx context.Context, uid int64, it store.Item, in ai.LearnInput, place store.IdeaPlace) (ai.LearnPack, *studio.Figure) {
	return a.lessonContent(ctx, uid, it, in, place, true)
}

// A follow-up uses the same worked example without ever commissioning a
// second lesson if the original was a fallback or the cache expired.
func (a *App) lessonContent(ctx context.Context, uid int64, it store.Item, in ai.LearnInput, place store.IdeaPlace, generate bool) (ai.LearnPack, *studio.Figure) {
	if studio.IsDelayedJudgment(in.Question, in.Expected) {
		return ai.LearnPack{
			Framing: "You study a word pair. Why does waiting, then seeing only the first word, help you predict what you’ll remember tomorrow?",
			What:    "Right away, the answer may still be in mind. Waiting lets that freshness fade. Hiding the answer makes you retrieve it from memory.",
			Example: "Study river → glass. Five minutes later, the pair may still look familiar. If you see only river, can you recall glass?",
			Why:     "A judgment of learning is a prediction of later recall. Trying to recall the answer from the cue gives you a preview of that test.",
			Checks:  []ai.LearnProbe{{Question: "You wait five minutes but read both words before predicting recall. What evidence are you missing?", Answer: "Whether the cue alone can bring back the second word."}},
		}, nil
	}
	fallback := ai.FakeLearnPack(in)
	topic := references.TutorCardTopic(in.Question, in.Expected, in.Concept)
	why, steps := cardExample(topic.Title, in.Question, in.Expected)
	if len(steps) > 0 {
		fallback.Why = why
		fallback.Example = steps[0].Body + " " + steps[1].Body
	}
	if curated, ok := studio.CuratedLearn(place.Title, place.Topic); ok {
		pack := ai.LearnPack{What: fallback.What, Why: curated.Why, Like: curated.Like, Example: curated.Example}
		if fallback.Example != "" {
			pack.Example = fallback.Example
		}
		for _, p := range curated.Checks {
			pack.Checks = append(pack.Checks, ai.LearnProbe{Claim: p.Claim, Question: p.Question, Answer: p.Answer})
		}
		return ai.CleanLearnPack(pack), curated.Plate
	}
	teacher, model := a.learnTeacher()
	if teacher == nil {
		if lesson, _ := studio.Curated(topic.Title); fallback.Example == "" && lesson.Example != "" {
			fallback.Example = lesson.Example
		}
		return fallback, nil
	}
	const kind = "learn-pack-v4"
	key := []any{in, model}
	if !generate {
		body, _ := a.Store.For(uid).TutorCache(ctx, it.IdeaID, tutorCacheKey(kind, key), a.now())
		var pack ai.LearnPack
		if len(body) > 0 && json.Unmarshal(body, &pack) == nil {
			return pack, nil
		}
		return fallback, nil
	}
	pack := tutorCached(ctx, a, uid, it.IdeaID, kind, key, fallback, ai.ExplainTimeout,
		func(work context.Context) (ai.LearnPack, bool) {
			reservation, err := a.reserve(work, uid, a.ExplainBudget())
			if err != nil {
				return ai.LearnPack{}, false
			}
			p, use, err := teacher.LearnPack(work, model, in)
			if use.Model != "" {
				a.settle(uid, reservation, "judge", use, 0)
			}
			if err != nil {
				a.Log.WarnContext(work, "learn provider unavailable")
				return ai.LearnPack{}, false
			}
			return p, ai.SafeLearnPack(p) && p.What != ""
		})
	return pack, nil
}

// Learn uses the configured explanation adapter. FakeExplainer does not
// teach, so ordinary test mode uses the deterministic pack and replies,
// while an explicit SCRY_AI_MODE=live preview uses the same tutor as live.
func (a *App) learnTeacher() (ai.LearnTeacher, string) {
	teacher, ok := a.Explainer.(ai.LearnTeacher)
	if !ok {
		return nil, ""
	}
	return teacher, ai.ExplainModel(a.Explainer)
}

// Mastery places one of the learner's cards on the 0–5 ladder.
func (a *App) Mastery(ctx context.Context, u store.User, it store.Item) Mastery {
	us := a.Store.For(u.ID)
	run, _ := us.LearnRun(ctx, it.ID)
	return cardMastery(ctx, us, it, run)
}

func cardMastery(ctx context.Context, us *store.UserStore, it store.Item, run store.LearnRun) Mastery {
	var verdict string
	if it.Sched.Reps > 0 {
		it.Sched.Stability, verdict, _ = us.LastGradedEvidence(ctx, it.ID)
	}
	return MasteryOf(it.Sched, srs.Verdict(verdict), run)
}

// NeedsLearn reports whether Study should open this card in its Learn
// stage instead of asking it: a Queued card is never cold-quizzed.
func (a *App) NeedsLearn(ctx context.Context, u store.User, it store.Item) bool {
	if !a.Cfg.LearnFirst || it.Exact || it.Sched.Reps != 0 {
		return false
	}
	run, err := a.Store.For(u.ID).LearnRun(ctx, it.ID)
	return err == nil && needsLearnFirst(it, run)
}

func needsLearnFirst(it store.Item, run store.LearnRun) bool {
	return !it.Exact && it.Sched.Reps == 0 && run.LearnedAt.IsZero()
}

func (a *App) loadLearn(ctx context.Context, us *store.UserStore, item int64) (store.LearnRun, LearnState, error) {
	run, err := us.LearnRun(ctx, item)
	if err != nil {
		return run, LearnState{}, err
	}
	var st LearnState
	if len(run.Body) > 0 {
		if err := json.Unmarshal(run.Body, &st); err != nil {
			return run, LearnState{}, err
		}
	}
	st.Level = run.Level
	if st.Phase == "" || st.Phase == "diagnose" {
		st.Phase, st.Step = PhasePreview, 0
	}
	return run, st, nil
}

func (a *App) saveLearn(ctx context.Context, us *store.UserStore, item int64, st LearnState, learned bool) error {
	body, _ := json.Marshal(st)
	return us.SaveLearnRun(ctx, item, st.Level, body, learned, a.now())
}

// TeachWaiting keeps a learner's effort separate from independent recall.
// First exposure without a draft still leads into the ordinary first quiz.
func (a *App) TeachWaiting(ctx context.Context, u store.User, session, item int64, draft string) error {
	us := a.Store.For(u.ID)
	s, err := us.ActiveSession(ctx)
	if err != nil {
		return err
	}
	if s == nil || s.Phase() != store.PhaseAsking || (session != 0 && session != s.ID) {
		return ErrStale
	}
	cur := s.Current()
	if cur == nil || cur.Item.ID != item || cur.Item.Exact || cur.HelpDraft != nil {
		return ErrStale
	}
	run, err := us.LearnRun(ctx, item)
	if err != nil {
		return err
	}
	if cur.Item.Sched.Reps == 0 && cur.AnswerDraft == "" && strings.TrimSpace(draft) == "" && run.LearnedAt.IsZero() {
		return a.LearnMove(ctx, u, item, 0, PhaseTeach)
	}
	st := LearnState{Phase: PhaseTeach, Level: max(run.Level, 1), AssistedSession: s.ID}
	body, _ := json.Marshal(st)
	err = us.BeginAssistance(ctx, s.ID, item, s.Mode.IsPractice(), ai.Clip(draft, MaxAnswerLen), st.Level, body, a.now())
	if errors.Is(err, store.ErrIllegalTransition) {
		return ErrStale
	}
	return err
}

// LearnStage resumes a lesson. A queued card has no stored state until
// the learner chooses an action. Incomplete diagnostics from earlier
// versions resume at the same choice without dropping previous turns.
func (a *App) LearnStage(ctx context.Context, u store.User, itemID, reviewID int64) (LearnStage, error) {
	us := a.Store.For(u.ID)
	it, err := us.Item(ctx, itemID)
	if err != nil {
		return LearnStage{}, err
	}
	run, st, err := a.loadLearn(ctx, us, it.ID)
	if err != nil {
		return LearnStage{}, err
	}
	if reviewID != 0 && st.ReviewID != reviewID {
		st = LearnState{Phase: PhaseTeach, ReviewID: reviewID, Level: max(run.Level, 1)}
		if err := a.saveLearn(ctx, us, it.ID, st, false); err != nil {
			return LearnStage{}, err
		}
		run.Level = st.Level
	}
	if st.ReviewID != 0 {
		// An edit after the review must not change the question or silently
		// substitute a new reference answer for the practice attempt.
		rv, err := us.Review(ctx, st.ReviewID)
		if err != nil {
			return LearnStage{}, err
		}
		if rv.ItemID != itemID || it.Exact {
			return LearnStage{}, ErrLearnClosed
		}
		if rv.GradedPrompt != "" {
			it.Prompt, it.Answer = rv.GradedPrompt, rv.GradedExpected
		}
	}
	stage := LearnStage{Item: it, State: st}
	stage.Mastery = cardMastery(ctx, us, it, run)
	switch st.Phase {
	case PhasePreview:
		return stage, nil
	case PhaseRetry:
		// A retry is a single tutor turn, never a second scheduled review.
		// Don't load the lesson, a diagram or references while answering.
		stage.Question = &LearnTurn{Phase: PhaseRetry, Question: it.Prompt}
		stage.Pack.Checks = []ai.LearnProbe{{Question: it.Prompt, Answer: it.Answer}}
		stage.Total = 1
		return stage, nil
	case PhaseTeach, PhaseCheck, PhaseDone:
	default:
		return LearnStage{}, ErrLearnClosed
	}
	in, place := a.learnInput(ctx, us, it)
	stage.Concept, stage.Topic = in.Concept, place.Topic
	if st.Phase != PhaseDone {
		stage.Pack, stage.Plate = a.learnPack(ctx, u.ID, it, in, place)
		stage.Total = len(stage.Pack.Checks)
	}
	if st.Phase == PhaseCheck {
		if st.Step < 0 || st.Step >= stage.Total {
			// An expired or unavailable pack may no longer offer this check.
			stage.State.Phase = PhaseTeach
			return stage, nil
		}
		q := stage.Pack.Checks[st.Step]
		stage.Question = &LearnTurn{Phase: PhaseCheck, Question: q.Question, Claim: q.Claim}
	}
	if n := len(st.Turns); n > 0 && (st.Phase == PhaseDone || st.Step > 0) && (st.Turns[n-1].Phase == PhaseCheck || st.Turns[n-1].Phase == PhaseRetry) {
		stage.Last = &st.Turns[n-1]
	}
	return stage, nil
}

// LearnAnswer judges the learner's reply to the tutor's current question
// with the model judge (a one-line reason, no keyword matching), stores
// the turn and moves the run on. skip records "I don't know" without a
// judgment. It never touches the card's FSRS schedule.
func (a *App) LearnAnswer(ctx context.Context, u store.User, itemID int64, phase string, step int, answer string, skip bool) error {
	us := a.Store.For(u.ID)
	stage, err := a.LearnStage(ctx, u, itemID, 0)
	if err != nil {
		return err
	}
	st := stage.State
	if stage.Question == nil || st.Step != step || (phase != "" && st.Phase != phase) {
		return ErrLearnClosed // a double submit or a stale tab: show where the run stands
	}
	turn := *stage.Question
	reference := stage.Pack.Checks[step].Answer
	answer = NormalizeAnswer(answer)
	if skip || answer == "" || strings.EqualFold(strings.TrimRight(strings.ReplaceAll(answer, "’", "'"), ".! "), "I don't know") {
		turn.Skipped = true
		turn.Reference = reference
	} else {
		turn.Answer = answer
		if _, err := a.Plan(ctx, u.ID); err != nil {
			return err
		}
		reservation, err := a.reserve(ctx, u.ID, a.JudgeBudget())
		if err != nil {
			return err
		}
		question := turn.Question
		if turn.Claim != "" {
			question = "Someone claims: “" + turn.Claim + "” " + question
		}
		j, _, err := a.judge(ctx, u.ID, itemID, reservation, ai.JudgeInput{Question: question, Expected: reference, Answer: answer})
		if err != nil || !j.Verdict.Valid() || strings.TrimSpace(j.Reason) == "" {
			return ErrJudgeUnavailable
		}
		turn.Verdict = j.Verdict
		turn.Feedback = ai.Clip(ai.PlainLine(ai.ShownWhy(j.Verdict, j.Reason, answer)), 260)
		if j.Verdict != srs.Right {
			turn.Reference = reference
		}
	}
	st.Turns = append(st.Turns, turn)
	st.Step++
	if turn.Verdict == srs.Right && turn.Phase != PhaseRetry {
		st.Level = min(st.Level+1, 3)
	}
	if st.Step >= stage.Total {
		st.Phase, st.Step = PhaseDone, 0
	}
	return a.saveLearn(ctx, us, itemID, st, false)
}

// LearnMove advances only along a choice offered on the current screen.
// The redirected GET loads any required lesson content once.
func (a *App) LearnMove(ctx context.Context, u store.User, itemID, reviewID int64, to string) error {
	us := a.Store.For(u.ID)
	_, st, err := a.loadLearn(ctx, us, itemID)
	if err != nil {
		return err
	}
	switch {
	case to == PhaseRetry && st.AssistedSession != 0 && reviewID == 0 && (st.Phase == PhaseTeach || st.Phase == PhaseDone):
		st.Phase = PhaseRetry
	case to == PhaseRetry && reviewID > 0:
		// Enter directly from the tutor drawer, or repeat after feedback.
		if st.ReviewID != reviewID {
			st = LearnState{ReviewID: reviewID, Level: max(st.Level, 1)}
		}
		st.Phase = PhaseRetry
	case to == PhaseTeach && (st.Phase == PhasePreview || st.Phase == PhaseDone):
		st.Phase, st.Level = PhaseTeach, max(st.Level, 1)
	case to == PhaseCheck && st.Phase == PhaseTeach:
		st.Phase = PhaseCheck
	default:
		return ErrLearnClosed
	}
	st.Step = 0
	return a.saveLearn(ctx, us, itemID, st, false)
}

// LearnAsk answers an optional inline follow-up ("Why?", "Another
// example", "Compare to …" or the learner's own question) in place. Live
// replies come from the explanation model on a reserved budget; test mode
// uses FakeLearn. Provider failure keeps the run and says so.
func (a *App) LearnAsk(ctx context.Context, u store.User, itemID int64, ask string) error {
	us := a.Store.For(u.ID)
	lines := strings.Split(strings.ReplaceAll(ask, "\r\n", "\n"), "\n")
	for i, line := range lines {
		lines[i] = ai.PlainLine(line)
	}
	ask = ai.Clip(strings.TrimSpace(strings.Join(lines, "\n")), 300)
	_, st, err := a.loadLearn(ctx, us, itemID)
	if err != nil || ask == "" {
		return err
	}
	if st.Phase != PhaseTeach && st.Phase != PhaseDone {
		return ErrLearnClosed
	}
	it, err := us.Item(ctx, itemID)
	if err != nil {
		return err
	}
	var submitted string
	if st.ReviewID != 0 {
		rv, err := us.Review(ctx, st.ReviewID)
		if err != nil {
			return err
		}
		if rv.ItemID != it.ID {
			return ErrLearnClosed
		}
		if rv.GradedPrompt != "" {
			it.Prompt, it.Answer = rv.GradedPrompt, rv.GradedExpected
		}
		submitted = rv.Answer
	}
	var previous LearnChat
	if n := len(st.Chat); n > 0 {
		previous = st.Chat[n-1]
	}
	if n := len(st.Turns); n > 0 && st.Turns[n-1].Answer != "" {
		t := st.Turns[n-1]
		submitted = strings.TrimSpace(t.Claim+" "+t.Question) + " — " + t.Answer
	}
	reply, err := a.learnReply(ctx, u, it, submitted, previous, ask)
	if errors.Is(err, ErrJudgeUnavailable) {
		reply = "Couldn't answer that just now. Try again."
	} else if err != nil {
		return err
	}
	st.Chat = appendChat(st.Chat, LearnChat{Ask: ask, Reply: reply})
	return a.saveLearn(ctx, us, itemID, st, false)
}

func appendChat(chat []LearnChat, turn LearnChat) []LearnChat {
	chat = append(chat, turn)
	return chat[max(0, len(chat)-maxLearnChat):]
}

// Resolve a follow-up against one exchange and the graded attempt. Never
// request a new lesson or a judgment to answer a question.
func (a *App) learnReply(ctx context.Context, u store.User, it store.Item, submitted string, previous LearnChat, ask string) (string, error) {
	in, place := a.learnInput(ctx, a.Store.For(u.ID), it)
	pack, _ := a.lessonContent(ctx, u.ID, it, in, place, false)
	in.Example = pack.Example
	in.PreviousAsk, in.PreviousReply = previous.Ask, previous.Reply
	in.Attempt = ai.Clip(ai.PlainLine(submitted), 600)
	reply := ""
	if teacher, model := a.learnTeacher(); teacher != nil {
		reservation, err := a.reserve(ctx, u.ID, a.ExplainBudget())
		if err != nil {
			return "", err
		}
		work, cancel := context.WithTimeout(ctx, 20*time.Second)
		text, use, err := teacher.LearnReply(work, model, in, ask)
		cancel()
		a.settle(u.ID, reservation, "judge", use, 0)
		if err == nil {
			reply = text
		} else {
			a.Log.WarnContext(ctx, "learn follow-up unavailable", "user", u.ID)
		}
	} else if a.Cfg.TestMode {
		reply = ai.FakeLearnReply(in, pack, ask)
	}
	if strings.TrimSpace(reply) == "" || !ai.SafeTutorText(reply) {
		return "", ErrJudgeUnavailable
	}
	return reply, nil
}

func reviewChatKey(us *store.UserStore, itemID, reviewID int64) string {
	return tutorCacheKey("review-chat-v1", [3]int64{us.UserID(), itemID, reviewID})
}

// Only the pending, submitted conceptual attempt can have this conversation.
// Resolve both IDs together from the learner's own session. A later edit
// cannot replace the prompt or key that produced the verdict.
func (a *App) pendingChat(ctx context.Context, us *store.UserStore, itemID, reviewID int64) (store.SessionEntry, []LearnChat, error) {
	if itemID <= 0 || reviewID <= 0 {
		return store.SessionEntry{}, nil, ErrLearnClosed
	}
	session, err := us.ActiveSession(ctx)
	if err != nil {
		return store.SessionEntry{}, nil, err
	}
	if session == nil || session.Phase() != store.PhasePendingReview || session.PendingReviewID != reviewID {
		return store.SessionEntry{}, nil, ErrLearnClosed
	}
	for _, entry := range session.Entries {
		r := entry.Review
		if r == nil || r.ID != reviewID || r.ItemID != itemID || entry.Item.ID != itemID {
			continue
		}
		if entry.Item.Exact || !r.Explainable() || (r.Verdict != srs.Close && r.Verdict != srs.Missed) ||
			r.Reveal || strings.TrimSpace(r.Answer) == "" || r.GradedPrompt == "" || r.GradedExpected == "" {
			break
		}
		entry.Item.Prompt, entry.Item.Answer = r.GradedPrompt, r.GradedExpected
		body, err := us.TutorCache(ctx, entry.Item.IdeaID, reviewChatKey(us, itemID, reviewID), a.now())
		var chat []LearnChat
		if err == nil && len(body) > 0 {
			err = json.Unmarshal(body, &chat)
		}
		return entry, chat, err
	}
	return store.SessionEntry{}, nil, ErrLearnClosed
}

// ReviewChat restores the current review's private conversation without
// starting a lesson, generating an explanation or changing the session.
func (a *App) ReviewChat(ctx context.Context, us *store.UserStore, itemID, reviewID int64) []LearnChat {
	_, chat, err := a.pendingChat(ctx, us, itemID, reviewID)
	if err != nil {
		return nil
	}
	return chat
}

// AskReview answers a question about a specific attempt. Keep the thread in
// the private tutor cache, separate from the card's independent Learn run.
func (a *App) AskReview(ctx context.Context, u store.User, itemID, reviewID int64, ask string) (LearnChat, error) {
	if utf8.RuneCountInString(ask) > 300 {
		return LearnChat{}, fieldErr("ask", "Keep your question to 300 characters.")
	}
	ask = ai.PlainLine(ask)
	if ask == "" {
		return LearnChat{}, fieldErr("ask", "Add a question.")
	}
	us := a.Store.For(u.ID)
	key := reviewChatKey(us, itemID, reviewID)
	// Serialize tabs before loading the last turn. A retried request gets
	// the same reply, and a different question can build on that reply.
	release, err := a.claimPractice(ctx, practiceKey{u.ID, "review/" + key})
	if err != nil {
		return LearnChat{}, err
	}
	defer release()
	entry, chat, err := a.pendingChat(ctx, us, itemID, reviewID)
	if err != nil {
		return LearnChat{}, err
	}
	var previous LearnChat
	if n := len(chat); n > 0 {
		previous = chat[n-1]
		if previous.Ask == ask {
			return previous, nil
		}
	} else if why, err := CachedExplanation(ctx, us, *entry.Review); err != nil {
		return LearnChat{}, err
	} else if why != "" {
		previous = LearnChat{Ask: "What did I miss?", Reply: why}
	}
	reply, err := a.learnReply(ctx, u, entry.Item, entry.Review.Answer, previous, ask)
	if err != nil {
		return LearnChat{}, err
	}
	turn := LearnChat{Ask: ask, Reply: reply}
	body, err := json.Marshal(appendChat(chat, turn))
	if err != nil {
		return LearnChat{}, err
	}
	now := a.now()
	if err := us.SaveTutorCache(ctx, entry.Item.IdeaID, key, body, now, now.Add(7*24*time.Hour)); err != nil {
		return LearnChat{}, err
	}
	return turn, nil
}

// LearnFinish leaves the Learn stage for spaced recall. The card keeps
// the tutor's level (1–3, Learning); FSRS takes over from its first
// recall. It records no review and changes no schedule.
func (a *App) LearnFinish(ctx context.Context, u store.User, itemID int64) error {
	us := a.Store.For(u.ID)
	_, st, err := a.loadLearn(ctx, us, itemID)
	if err != nil {
		return err
	}
	if st.AssistedSession != 0 {
		if err := us.FinishAssistance(ctx, st.AssistedSession, itemID); err != nil {
			return err
		}
		a.endIfDone(ctx, us)
		return nil
	}
	st.Phase, st.Step, st.ReviewID = PhaseDone, 0, 0
	st.Level = min(max(st.Level, 1), 3)
	return a.saveLearn(ctx, us, itemID, st, true)
}

// Standing is the learner's honest library totals and every concept's
// place on the mastery ladder.
type Standing struct {
	Topics, Concepts, Cards     int
	Queued, Learning, Mastering int // concepts in each state
	ByIdea                      map[int64]Mastery
	Paused                      map[int64]bool
}

// Standing counts source-only concepts as queued. An empty folder rolls
// up its descendants and does not count as another concept.
func (a *App) Standing(ctx context.Context, u store.User, outline []store.Idea) (Standing, error) {
	us := a.Store.For(u.ID)
	own, err := us.OutlineCounts(ctx)
	if err != nil {
		return Standing{}, err
	}
	paused, err := us.PausedTopics(ctx)
	if err != nil {
		return Standing{}, err
	}
	parent := make(map[int64]int64, len(outline))
	for _, idea := range outline {
		parent[idea.ID] = idea.ParentID
	}
	st := Standing{ByIdea: make(map[int64]Mastery, len(outline)), Paused: paused}
	rolled := map[int64]store.ConceptCounts{}
	for idea, c := range own {
		st.Cards += c.Cards
		for id, depth := parent[idea], 1; id != 0 && depth < 8; id, depth = parent[id], depth+1 {
			total := rolled[id]
			total.Cards += c.Cards
			total.Levels += c.Levels
			total.Mastered += c.Mastered
			rolled[id] = total
		}
	}
	for _, idea := range outline {
		if idea.ParentID == 0 {
			st.Topics++
		}
		c, direct := own[idea.ID]
		if !direct {
			c = rolled[idea.ID]
		}
		m := masteryFromCounts(c.Cards, c.Levels, c.Mastered, c.Levels == 0)
		st.ByIdea[idea.ID] = m
		if !direct {
			continue
		}
		st.Concepts++
		switch m.State {
		case Queued:
			st.Queued++
		case Learning:
			st.Learning++
		default:
			st.Mastering++
		}
	}
	return st, nil
}

// SetTopicPaused steers Study: a paused topic's cards leave interleaved
// sessions until it is resumed. Focusing on it still studies it.
func (a *App) SetTopicPaused(ctx context.Context, u store.User, idea int64, paused bool) error {
	return a.Store.For(u.ID).SetTopicPaused(ctx, idea, paused, a.now())
}
