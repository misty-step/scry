package app

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"time"

	"scry/internal/ai"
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
	if len(cards) == 0 {
		return Mastery{0, Queued}
	}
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
	level := sum / len(cards)
	switch {
	case queued == len(cards):
		return Mastery{0, Queued}
	case mastered == len(cards):
		return Mastery{level, Mastering}
	}
	return Mastery{level, Learning}
}

// Learn phases, in order. Diagnose asks what the learner already knows,
// one question at a time; Teach shows the micro-intuition and plate;
// Check asks devil's-advocate questions, one at a time; Done hands back
// to spaced recall.
const (
	PhaseDiagnose = "diagnose"
	PhaseTeach    = "teach"
	PhaseCheck    = "check"
	PhaseDone     = "done"
)

// LearnTurn is one tutor question and the learner's reply with the
// model judge's verdict. Skipped marks "I don't know".
type LearnTurn struct {
	Phase    string      `json:"phase"`
	Question string      `json:"question"`
	Claim    string      `json:"claim,omitempty"`
	Answer   string      `json:"answer,omitempty"`
	Verdict  srs.Verdict `json:"verdict,omitempty"`
	Feedback string      `json:"feedback,omitempty"`
	Skipped  bool        `json:"skipped,omitempty"`
	// reference is what the model judge compares a reply with. It is
	// never stored with the turn or rendered before the reply.
	reference string
}

type LearnChat struct {
	Ask   string `json:"ask"`
	Reply string `json:"reply"`
}

// LearnState is the stored tutor run for one card.
type LearnState struct {
	Phase           string      `json:"phase"`
	Step            int         `json:"step"`
	DiagnosticCount int         `json:"diagnostic_count,omitempty"`
	Level           int         `json:"level"`
	Told            bool        `json:"told,omitempty"`
	Revealed        bool        `json:"revealed,omitempty"` // entered by Teach me on a reviewed card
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
	NewTopic bool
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
	fallback := ai.FakeLearnPack(in)
	if curated, ok := studio.CuratedLearn(place.Title, place.Topic); ok {
		pack := fallback
		pack.Why, pack.Like, pack.Example = curated.Why, curated.Like, curated.Example
		pack.Diagnostic, pack.Checks = nil, nil
		for _, p := range curated.Diagnostic {
			pack.Diagnostic = append(pack.Diagnostic, ai.LearnProbe{Question: p.Question, Answer: p.Answer})
		}
		for _, p := range curated.Checks {
			pack.Checks = append(pack.Checks, ai.LearnProbe{Claim: p.Claim, Question: p.Question, Answer: p.Answer})
		}
		return ai.CleanLearnPack(pack), curated.Plate
	}
	teacher, model := a.learnTeacher()
	if teacher == nil {
		return fallback, nil
	}
	pack := tutorCached(ctx, a, uid, it.IdeaID, "learn-pack-v1", []any{in, model}, fallback, ai.ExplainTimeout,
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
	return MasteryOf(it.Sched, a.lastVerdict(ctx, us, it), run)
}

func (a *App) lastVerdict(ctx context.Context, us *store.UserStore, it store.Item) srs.Verdict {
	if it.Sched.Reps == 0 {
		return ""
	}
	history, err := us.History(ctx, it.ID)
	if err != nil {
		return ""
	}
	for _, r := range history { // newest first
		if !r.Practice && r.Verdict.Valid() {
			return r.Verdict
		}
	}
	return ""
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
		_ = json.Unmarshal(run.Body, &st)
	}
	return run, st, nil
}

func (a *App) saveLearn(ctx context.Context, us *store.UserStore, item int64, st LearnState, learned bool) error {
	body, _ := json.Marshal(st)
	return us.SaveLearnRun(ctx, item, st.Level, body, learned, a.now())
}

// diagnosticQuestions opens with prior knowledge only for a new concept;
// every diagnostic then asks the card question and one transfer probe.
func diagnosticQuestions(it store.Item, in ai.LearnInput, pack ai.LearnPack, newTopic bool) []LearnTurn {
	var qs []LearnTurn
	if newTopic {
		known := in.Summary
		if known == "" {
			known = in.Expected
		}
		qs = append(qs, LearnTurn{Phase: PhaseDiagnose, Question: "Before we start: what do you already know about " + in.Concept + "? One line is enough.", reference: known})
	}
	qs = append(qs, LearnTurn{Phase: PhaseDiagnose, Question: it.Prompt, reference: it.Answer})
	probes := pack.Diagnostic
	if len(probes) == 0 {
		probes = ai.FakeLearnPack(in).Diagnostic
	}
	p := probes[0]
	qs = append(qs, LearnTurn{Phase: PhaseDiagnose, Question: p.Question, reference: p.Answer})
	return qs
}

func checkQuestions(it store.Item, pack ai.LearnPack) []LearnTurn {
	var qs []LearnTurn
	for _, p := range pack.Checks {
		qs = append(qs, LearnTurn{Phase: PhaseCheck, Question: p.Question, Claim: p.Claim, reference: p.Answer})
	}
	if len(qs) == 0 {
		qs = append(qs, LearnTurn{Phase: PhaseCheck, Question: "Say it back in one line: " + ai.PlainLine(it.Prompt), reference: it.Answer})
	}
	return qs
}

// LearnStage builds the Learn stage for one of the learner's cards,
// starting a run when there is none. revealed marks a run entered by
// Teach me; it skips the diagnostic and opens on the micro-intuition.
func (a *App) LearnStage(ctx context.Context, u store.User, itemID int64, revealed bool) (LearnStage, error) {
	us := a.Store.For(u.ID)
	it, err := us.Item(ctx, itemID)
	if err != nil {
		return LearnStage{}, err
	}
	in, place := a.learnInput(ctx, us, it)
	pack, plate := a.learnPack(ctx, u.ID, it, in, place)
	run, st, err := a.loadLearn(ctx, us, it.ID)
	if err != nil {
		return LearnStage{}, err
	}
	newTopic := st.DiagnosticCount == 3 || (st.DiagnosticCount == 0 && a.newTopic(ctx, us, it))
	// A new run starts the first time, and whenever Teach me opens a card
	// whose last lesson has ended. Teach me skips the diagnostic: the
	// learner has said they don't know it yet.
	if st.Phase == "" || (revealed && !st.Revealed) {
		st = LearnState{Phase: PhaseDiagnose, Level: max(run.Level, 0), Chat: st.Chat, DiagnosticCount: 2}
		if newTopic {
			st.DiagnosticCount = 3
		}
		if revealed || it.Sched.Reps != 0 {
			st.Phase, st.Revealed, st.Level = PhaseTeach, true, max(st.Level, 1)
		}
		if err := a.saveLearn(ctx, us, it.ID, st, false); err != nil {
			return LearnStage{}, err
		}
		run.Level = st.Level
		run.Body = []byte("{}")
	}
	stage := LearnStage{Item: it, Concept: in.Concept, Topic: place.Topic, Pack: pack, Plate: plate, State: st, NewTopic: newTopic}
	var qs []LearnTurn
	switch st.Phase {
	case PhaseDiagnose:
		qs = diagnosticQuestions(it, in, pack, newTopic)
	case PhaseCheck:
		qs = checkQuestions(it, pack)
	}
	stage.Total = len(qs)
	if st.Step < len(qs) {
		q := qs[st.Step]
		stage.Question = &q
	}
	for i := len(st.Turns) - 1; i >= 0; i-- {
		if st.Turns[i].Phase == st.Phase || st.Phase == PhaseTeach || st.Phase == PhaseDone {
			stage.Last = &st.Turns[i]
			break
		}
	}
	if stage.Last != nil && stage.Last.Phase == PhaseDiagnose && st.Phase != PhaseDiagnose {
		stage.Last = nil // the diagnostic's last word is not news once teaching starts
	}
	run.Level = st.Level
	stage.Mastery = MasteryOf(it.Sched, a.lastVerdict(ctx, us, it), run)
	return stage, nil
}

// newTopic reports whether every card of this card's concept is still Queued.
func (a *App) newTopic(ctx context.Context, us *store.UserStore, it store.Item) bool {
	items, err := us.Items(ctx, it.IdeaID)
	if err != nil {
		return false
	}
	runs, _ := us.LearnLevels(ctx)
	for _, other := range items {
		if other.ID == it.ID {
			continue
		}
		if MasteryOf(other.Sched, "", runs[other.ID]).State != Queued {
			return false
		}
	}
	return true
}

// LearnAnswer judges the learner's reply to the tutor's current question
// with the model judge (a one-line reason, no keyword matching), stores
// the turn and moves the run on. skip records "I don't know" without a
// judgment. It never touches the card's FSRS schedule.
func (a *App) LearnAnswer(ctx context.Context, u store.User, itemID int64, phase string, step int, answer string, skip bool) (LearnStage, error) {
	us := a.Store.For(u.ID)
	stage, err := a.LearnStage(ctx, u, itemID, false)
	if err != nil {
		return stage, err
	}
	st := stage.State
	if stage.Question == nil || st.Step != step || (phase != "" && st.Phase != phase) {
		return stage, ErrLearnClosed // a double submit or a stale tab: show where the run stands
	}
	turn := *stage.Question
	reference := turn.reference
	turn.reference = ""
	answer = NormalizeAnswer(answer)
	if skip || answer == "" || strings.EqualFold(strings.TrimRight(strings.ReplaceAll(answer, "’", "'"), ".! "), "I don't know") {
		if st.Phase == PhaseDiagnose {
			return a.LearnMove(ctx, u, itemID, "tell")
		}
		turn.Skipped = true
		turn.Feedback = "No answer given. The point: " + reference
	} else {
		turn.Answer = answer
		if _, err := a.Plan(ctx, u.ID); err != nil {
			return stage, err
		}
		reservation, err := a.reserve(ctx, u.ID, a.JudgeBudget())
		if err != nil {
			return stage, err
		}
		j, _, err := a.judge(ctx, u.ID, itemID, reservation, ai.JudgeInput{Question: turn.Question, Expected: reference, Answer: answer})
		if err != nil || !j.Verdict.Valid() || strings.TrimSpace(j.Reason) == "" {
			return stage, ErrJudgeUnavailable
		}
		turn.Verdict = j.Verdict
		turn.Feedback = ai.Clip(ai.PlainLine(ai.ShownWhy(j.Verdict, j.Reason, answer)), 260)
		// The opening diagnostic may share its reference with the next
		// prompt. Save the point for the explanation instead of spoiling it.
		if st.Phase == PhaseCheck && j.Verdict != srs.Right {
			turn.Feedback += " The point: " + reference
		}
	}
	st.Turns = append(st.Turns, turn)
	st.Step++
	switch st.Phase {
	case PhaseDiagnose:
		right := 0
		for _, t := range st.Turns {
			if t.Phase == PhaseDiagnose && t.Verdict == srs.Right {
				right++
			}
		}
		st.Level = min(max(right, 1), 3)
		switch {
		case st.Step >= stage.Total && right == stage.Total:
			st.Phase, st.Step = PhaseDone, 0 // already knows it: straight to recall
		case st.Step >= stage.Total:
			st.Phase, st.Step = PhaseTeach, 0
		}
	case PhaseCheck:
		if turn.Verdict == srs.Right {
			st.Level = min(st.Level+1, 3)
		}
		if st.Step >= stage.Total {
			st.Phase, st.Step = PhaseDone, 0
		}
	}
	if err := a.saveLearn(ctx, us, itemID, st, false); err != nil {
		return stage, err
	}
	return a.LearnStage(ctx, u, itemID, false)
}

// LearnMove changes phase on the learner's request: "tell" is the Show
// me escape hatch (straight to the micro-intuition), "check" starts
// the devil's-advocate checks and "teach" reopens the explanation.
func (a *App) LearnMove(ctx context.Context, u store.User, itemID int64, to string) (LearnStage, error) {
	us := a.Store.For(u.ID)
	stage, err := a.LearnStage(ctx, u, itemID, false)
	if err != nil {
		return stage, err
	}
	st := stage.State
	switch to {
	case "tell":
		st.Told = true
		st.Phase, st.Step = PhaseTeach, 0
		st.Level = max(st.Level, 1)
	case "check":
		if st.Phase != PhaseTeach {
			return stage, ErrLearnClosed
		}
		st.Phase, st.Step = PhaseCheck, 0
	case "teach":
		if st.Phase != PhaseDone {
			return stage, ErrLearnClosed
		}
		st.Phase, st.Step = PhaseTeach, 0
	default:
		return stage, ErrLearnClosed
	}
	if err := a.saveLearn(ctx, us, itemID, st, false); err != nil {
		return stage, err
	}
	return a.LearnStage(ctx, u, itemID, false)
}

// LearnAsk answers an optional inline follow-up ("Why?", "Another
// example", "Compare to …" or the learner's own question) in place. Live
// replies come from the explanation model on a reserved budget; test mode
// uses FakeLearn. Provider failure keeps the run and says so.
func (a *App) LearnAsk(ctx context.Context, u store.User, itemID int64, ask string) (LearnStage, error) {
	us := a.Store.For(u.ID)
	ask = ai.Clip(ai.PlainLine(ask), 300)
	stage, err := a.LearnStage(ctx, u, itemID, false)
	if err != nil || ask == "" {
		return stage, err
	}
	if stage.State.Phase != PhaseTeach && stage.State.Phase != PhaseDone {
		return stage, ErrLearnClosed
	}
	in, _ := a.learnInput(ctx, us, stage.Item)
	reply := ""
	if teacher, model := a.learnTeacher(); teacher != nil {
		reservation, err := a.reserve(ctx, u.ID, a.ExplainBudget())
		if err != nil {
			return stage, err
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
	} else {
		reply = ai.FakeLearnReply(in, stage.Pack, ask)
	}
	if reply == "" || !ai.SafeTutorText(reply) {
		reply = "Couldn't answer that just now. The core idea: " + stage.Pack.What
	}
	st := stage.State
	st.Chat = append(st.Chat, LearnChat{Ask: ask, Reply: reply})
	if len(st.Chat) > maxLearnChat {
		st.Chat = st.Chat[len(st.Chat)-maxLearnChat:]
	}
	if err := a.saveLearn(ctx, us, itemID, st, false); err != nil {
		return stage, err
	}
	return a.LearnStage(ctx, u, itemID, false)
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
	st.Phase, st.Step, st.Revealed = PhaseDone, 0, false
	st.Level = min(max(st.Level, 1), 3)
	return a.saveLearn(ctx, us, itemID, st, true)
}

// Standing is the learner's honest library totals and every concept's
// place on the mastery ladder.
type Standing struct {
	Topics, Concepts, Cards     int
	Queued, Learning, Mastering int // concepts in each state
	ByIdea, ByCard              map[int64]Mastery
	Paused                      map[int64]bool
}

// Standing places every concept (an idea with cards) on the ladder. A
// topic's own entry rolls up the cards of the ideas inside it.
func (a *App) Standing(ctx context.Context, u store.User, outline []store.Idea) (Standing, error) {
	us := a.Store.For(u.ID)
	cards, err := us.CardStandings(ctx)
	if err != nil {
		return Standing{}, err
	}
	runs, err := us.LearnLevels(ctx)
	if err != nil {
		return Standing{}, err
	}
	paused, err := us.PausedTopics(ctx)
	if err != nil {
		return Standing{}, err
	}
	parent := map[int64]int64{}
	for _, idea := range outline {
		parent[idea.ID] = idea.ParentID
	}
	own := map[int64][]Mastery{}
	rolled := map[int64][]Mastery{}
	byCard := make(map[int64]Mastery, len(cards))
	for _, c := range cards {
		m := MasteryOf(srs.State{Reps: c.Reps, Stability: c.Stability, Last: c.LastReview}, srs.Verdict(c.LastVerdict), runs[c.ItemID])
		byCard[c.ItemID] = m
		own[c.IdeaID] = append(own[c.IdeaID], m)
		for id, depth := c.IdeaID, 0; id != 0 && depth < 8; id, depth = parent[id], depth+1 {
			rolled[id] = append(rolled[id], m)
		}
	}
	st := Standing{Cards: len(cards), ByIdea: map[int64]Mastery{}, Paused: paused, ByCard: byCard}
	for _, idea := range outline {
		if idea.ParentID == 0 {
			st.Topics++
		}
		if len(own[idea.ID]) == 0 {
			st.ByIdea[idea.ID] = ConceptMastery(rolled[idea.ID])
			continue
		}
		st.Concepts++
		m := ConceptMastery(own[idea.ID])
		st.ByIdea[idea.ID] = m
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
