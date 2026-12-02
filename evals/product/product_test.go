package product

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"math"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"
	"unicode/utf8"

	"scry/evals/trial"
	"scry/internal/ai"
	"scry/internal/alert"
	"scry/internal/app"
	"scry/internal/billing"
	"scry/internal/deck"
	"scry/internal/exact"
	"scry/internal/srs"
	"scry/internal/store"
	"scry/internal/web"
)

// TestProductEvals runs every case of cases.jsonl as a subtest and, with
// SCRY_EVAL_OUT set, records one eval-trial/v1 receipt per trial.
func TestProductEvals(t *testing.T) {
	cases, err := Load()
	if err != nil {
		t.Fatal(err)
	}
	live := liveJudge(t)
	for _, c := range cases {
		arm := trial.Offline
		if c.Kind == "grade_live" {
			if live == nil {
				t.Run(c.ID, func(t *testing.T) {
					t.Skip("live model mode: set SCRY_EVAL_LIVE=1 and OPENROUTER_API_KEY (spends money)")
				})
				continue
			}
			arm = trial.Arm{Name: "live", Model: live.RequestedModel(), Reasoning: "none"}
		} else if c.Kind == "grade_path" || c.Kind == "override_bounds" {
			arm.Model = ai.FakeJudgeModel // Scry's own test-mode grading chain
		}
		trial.Run(t, Suite, c.ID, arm, func(tc *trial.Case) {
			tc.Metric("kind", c.Kind)
			runCase(tc, c, live)
		})
	}
}

// TestCorpusShape keeps the corpus honest: every kind has cases, and the
// families the brief names are covered.
func TestCorpusShape(t *testing.T) {
	cases, err := Load()
	if err != nil {
		t.Fatal(err)
	}
	per := map[string]int{}
	for _, c := range cases {
		per[c.Kind]++
	}
	for _, k := range Kinds {
		if per[k] == 0 {
			t.Errorf("kind %s has no cases", k)
		}
	}
	if len(cases) < 60 {
		t.Errorf("corpus has %d cases; keep at least 60", len(cases))
	}
}

func runCase(tc *trial.Case, c Case, live *ai.Jev) {
	switch c.Kind {
	case "fsrs_transition":
		runFSRS(tc, c)
	case "sched2_working_set":
		runSched2(tc, c)
	case "override_bounds":
		runOverride(tc, c)
	case "review_lead":
		runReviewLead(tc, c)
	case "clamp_explanation":
		runClamp(tc, c)
	case "markdown_blocks":
		runMarkdownBlocks(tc, c)
	case "markdown_roundtrip":
		runMarkdownRoundtrip(tc, c)
	case "agent_items":
		runAgentItems(tc, c)
	case "judge_gate":
		runJudgeGate(tc, c)
	case "exact_diff":
		runExactDiff(tc, c)
	case "shown_why":
		runShownWhy(tc, c)
	case "grade_path":
		runGradePath(tc, c)
	case "grade_live":
		runGradeLive(tc, c, live)
	default:
		tc.Fatal("kind", fmt.Errorf("no runner for %q", c.Kind))
	}
}

func decode(tc *trial.Case, c Case, in, want any) {
	if err := Decode(c.Input, in); err != nil {
		tc.Fatal("fixture.input", err)
	}
	if err := Decode(c.Expect, want); err != nil {
		tc.Fatal("fixture.expect", err)
	}
}

var t0 = time.Date(2026, 11, 17, 9, 0, 0, 0, time.UTC)

const day = 24 * time.Hour

func near(a, b float64) bool { return math.Abs(a-b) < 1e-6 }

// --- FSRS state machine -----------------------------------------------------

func runFSRS(tc *trial.Case, c Case) {
	var in struct {
		Stability    float64 `json:"stability"`
		StabilityNaN bool    `json:"stability_nan"`
		Difficulty   float64 `json:"difficulty"`
		Reps         int     `json:"reps"`
		Lapses       int     `json:"lapses"`
		ElapsedDays  float64 `json:"elapsed_days"`
		IntervalDays float64 `json:"interval_days"`
		Verdict      string  `json:"verdict"`
		Lenient      bool    `json:"lenient"`
	}
	var want struct {
		Error                   string   `json:"error"`
		IntervalDays            *float64 `json:"interval_days"`
		Reps                    *int     `json:"reps"`
		Lapses                  *int     `json:"lapses"`
		Stability               string   `json:"stability"`
		StabilityEq             *float64 `json:"stability_eq"`
		CloseGrowsLessThanRight bool     `json:"close_grows_less_than_right"`
	}
	decode(tc, c, &in, &want)
	s := srs.State{Stability: in.Stability, Difficulty: in.Difficulty, Reps: in.Reps, Lapses: in.Lapses}
	if in.StabilityNaN {
		s.Stability = math.NaN()
	}
	now := t0
	if in.Reps > 0 {
		s.Last = now.Add(-time.Duration(in.ElapsedDays * float64(day)))
		s.Due = s.Last.Add(time.Duration(in.IntervalDays * float64(day)))
	}
	v := srs.Verdict(in.Verdict)
	var n srs.State
	var err error
	if in.Lenient {
		n = srs.Next(s, v, now)
	} else {
		n, err = srs.NextChecked(s, v, now)
	}
	switch want.Error {
	case "":
		if !tc.Check("no_error", err == nil, "%v", err) {
			return
		}
	case "invalid_verdict":
		tc.Check("error.invalid_verdict", errors.Is(err, srs.ErrInvalidVerdict), "got %v", err)
		var te *srs.TransitionError
		tc.Check("error.names_transition", errors.As(err, &te) && te.Verdict == v, "got %v", err)
		return
	case "invalid_state":
		tc.Check("error.invalid_state", errors.Is(err, srs.ErrInvalidState), "got %v", err)
		return
	}
	interval := n.Due.Sub(now).Hours() / 24
	tc.Metric("interval_days", interval)
	tc.Metric("stability_after", n.Stability)
	tc.Check("post.valid_state", srs.ValidateState(n) == nil, "%v", srs.ValidateState(n))
	tc.Check("post.min_interval", n.Due.Sub(now) >= srs.MinInterval, "due %s after now", n.Due.Sub(now))
	tc.Check("post.last_is_now", n.Last.Equal(now), "last %s", n.Last)
	if want.IntervalDays != nil {
		tc.Check("interval_days", near(interval, *want.IntervalDays), "got %v, want %v", interval, *want.IntervalDays)
	}
	if want.Reps != nil {
		tc.Check("reps", n.Reps == *want.Reps, "got %d, want %d", n.Reps, *want.Reps)
	}
	if want.Lapses != nil {
		tc.Check("lapses", n.Lapses == *want.Lapses, "got %d, want %d", n.Lapses, *want.Lapses)
	}
	if want.StabilityEq != nil {
		tc.Check("stability_eq", math.Abs(n.Stability-*want.StabilityEq) < 1e-4, "got %v, want %v", n.Stability, *want.StabilityEq)
	}
	switch want.Stability {
	case "grow":
		tc.Check("stability.grows", n.Stability > s.Stability, "%v -> %v", s.Stability, n.Stability)
	case "shrink":
		tc.Check("stability.shrinks", n.Stability < s.Stability, "%v -> %v", s.Stability, n.Stability)
	case "same":
		tc.Check("stability.same", near(n.Stability, s.Stability), "%v -> %v", s.Stability, n.Stability)
	}
	if want.CloseGrowsLessThanRight {
		right := srs.Next(s, srs.Right, now)
		close := srs.Next(s, srs.Close, now)
		tc.Check("close_grows_less_than_right", close.Stability < right.Stability && close.Due.Before(right.Due.Add(time.Second)),
			"close %v (due %s) vs right %v (due %s)", close.Stability, close.Due, right.Stability, right.Due)
	}
}

// --- A real store: one learner with an active plan ---------------------------

// countingModel is Scry's test-mode model with a count of judge calls.
type countingModel struct {
	*ai.Fake
	mu    sync.Mutex
	calls int
}

func (m *countingModel) Judge(ctx context.Context, in ai.JudgeInput) (ai.Judgment, ai.Usage, error) {
	m.mu.Lock()
	m.calls++
	m.mu.Unlock()
	return m.Fake.Judge(ctx, in)
}

func (m *countingModel) judgeCalls() int {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.calls
}

type world struct {
	tc    *trial.Case
	ctx   context.Context
	st    *store.Store
	app   *app.App
	model *countingModel
	user  store.User
	us    *store.UserStore
	mu    sync.Mutex
	clock time.Time
	ideas map[string]int64
	n     int
}

func newWorld(tc *trial.Case) *world {
	t := tc.T()
	st, err := store.Open(filepath.Join(t.TempDir(), "eval.db"))
	if err != nil {
		tc.Fatal("world.open", err)
	}
	t.Cleanup(func() { st.Close() })
	w := &world{tc: tc, ctx: context.Background(), st: st, clock: t0, model: &countingModel{Fake: &ai.Fake{}}, ideas: map[string]int64{}}
	cfg := app.DefaultConfig()
	cfg.TestMode = true
	w.app = &app.App{Store: st, Pay: billing.Fake{}, Model: w.model, Explainer: &ai.FakeExplainer{}, Alert: &alert.Recorder{},
		Log: slog.New(slog.NewTextHandler(io.Discard, nil)), Now: w.now, Cfg: cfg}
	if w.user, err = st.CreateUser(w.ctx, "eval@example.com", "eval", "UTC", w.clock); err != nil {
		tc.Fatal("world.user", err)
	}
	w.us = st.For(w.user.ID)
	if err := w.us.SaveSubscription(w.ctx, store.Subscription{UserID: w.user.ID, CustomerRef: "cus_eval", SubscriptionRef: "sub_eval",
		PaymentRef: "tok_test_ok_Visa_4242", Status: "active", PeriodStart: w.clock, PeriodEnd: w.clock.AddDate(50, 0, 0),
		AllowanceMicros: 1 << 50}); err != nil {
		tc.Fatal("world.plan", err)
	}
	// The idea tree every store case uses: a deck, an idea inside it, another deck.
	w.idea("focus", "")
	w.idea("child", "focus")
	w.idea("other", "")
	return w
}

func (w *world) now() time.Time {
	w.mu.Lock()
	defer w.mu.Unlock()
	return w.clock
}

func (w *world) advance(d time.Duration) {
	w.mu.Lock()
	w.clock = w.clock.Add(d)
	w.mu.Unlock()
}

func (w *world) idea(name, parent string) int64 {
	if id, ok := w.ideas[name]; ok {
		return id
	}
	var pid int64
	if parent != "" {
		pid = w.ideas[parent]
	}
	id, err := w.us.CreateIdea(w.ctx, pid, name, "", "", w.now())
	if err != nil {
		w.tc.Fatal("world.idea", err)
	}
	w.ideas[name] = id
	return id
}

func (w *world) scope(name string) int64 {
	if name == "" || name == "all" {
		return 0
	}
	id, ok := w.ideas[name]
	if !ok {
		w.tc.Fatal("fixture.scope", fmt.Errorf("unknown scope %q", name))
	}
	return id
}

func (w *world) card(idea string, exactText bool, q, a string) int64 {
	w.n++
	if q == "" {
		q, a = fmt.Sprintf("question %d", w.n), fmt.Sprintf("answer %d", w.n)
	}
	id, err := w.us.AddItem(w.ctx, store.NewItem{IdeaID: w.idea(idea, ""), Prompt: q, Answer: a, Exact: exactText}, w.now())
	if err != nil {
		w.tc.Fatal("world.card", err)
	}
	w.advance(time.Second) // oldest first, as Library adds them
	return id
}

// score records one scored (or practice) review with a stored stability.
func (w *world) score(id int64, rep int, verdict srs.Verdict, stability float64, practice bool, at, due time.Time) {
	next := srs.State{Stability: stability, Difficulty: 5, Reps: rep, Last: at, Due: due}
	if practice {
		next = srs.State{}
	}
	if _, err := w.us.RecordReview(w.ctx, store.Review{ItemID: id, At: at, Verdict: verdict, Practice: practice}, next, false); err != nil {
		w.tc.Fatal("world.score", err)
	}
}

// finish answers every card of the open session and moves on; it returns
// how many cards were answered and how many of them were new.
func (w *world) finish() (answered, fresh int) {
	for range 100 {
		s, err := w.us.ActiveSession(w.ctx)
		if err != nil {
			w.tc.Fatal("world.session", err)
		}
		if s == nil || s.Current() == nil {
			return
		}
		cur := s.Current().Item
		if cur.Sched.Reps == 0 {
			fresh++
		}
		if _, err := w.app.Answer(w.ctx, w.user, cur.ID, "an answer", "typed"); err != nil {
			w.tc.Fatal("world.answer", err)
		}
		if err := w.app.Next(w.ctx, w.user, false); err != nil {
			w.tc.Fatal("world.next", err)
		}
		answered++
	}
	return
}

// --- [SCHED-2] working set -------------------------------------------------

type histSpec struct {
	Verdict   string  `json:"verdict"`
	Stability float64 `json:"stability"`
	Practice  bool    `json:"practice"`
}

type cardSpec struct {
	Idea    string     `json:"idea"`
	Count   int        `json:"count"`
	History []histSpec `json:"history"`
	Removed bool       `json:"removed"`
	Pending bool       `json:"pending"`
	Due     bool       `json:"due"`
}

type choicesSpec struct {
	Due      *bool `json:"due"`
	New      *bool `json:"new"`
	Practice *bool `json:"practice"`
	Paused   *bool `json:"paused"`
	Override *bool `json:"override"`
}

func (w *world) seed(cards []cardSpec) {
	for _, cs := range cards {
		for range max(cs.Count, 1) {
			id := w.card(cs.Idea, false, "", "")
			at := w.now().Add(-48 * time.Hour)
			due := w.now().Add(20 * day)
			if cs.Due {
				due = w.now().Add(-time.Hour)
				at = due.Add(-day)
			}
			rep := 0
			for i, h := range cs.History {
				if !h.Practice {
					rep++
				}
				w.score(id, rep, srs.Verdict(h.Verdict), h.Stability, h.Practice, at.Add(time.Duration(i)*time.Hour), due)
			}
			if cs.Pending {
				if _, err := w.st.DB().ExecContext(w.ctx, `INSERT INTO first_presentations (user_id, item_id, day, session_id, at, shown) VALUES (?, ?, ?, 0, ?, 1)`,
					w.user.ID, id, app.LearnerDay(w.user, w.now()), w.now().Unix()); err != nil {
					w.tc.Fatal("world.pending", err)
				}
			}
			if cs.Removed {
				if err := w.us.RemoveItem(w.ctx, id, w.now()); err != nil {
					w.tc.Fatal("world.remove", err)
				}
			}
		}
	}
}

func checkChoices(tc *trial.Case, prefix string, got app.StudyChoices, want *choicesSpec) {
	if want == nil {
		return
	}
	for _, f := range []struct {
		name string
		want *bool
		got  bool
	}{{"due", want.Due, got.Due}, {"new", want.New, got.New}, {"practice", want.Practice, got.Practice},
		{"paused", want.Paused, got.Paused}, {"override", want.Override, got.Override}} {
		if f.want != nil {
			tc.Check(prefix+"."+f.name, f.got == *f.want, "got %v, want %v (all: %+v)", f.got, *f.want, got)
		}
	}
}

func runSched2(tc *trial.Case, c Case) {
	var in struct {
		Cards []cardSpec `json:"cards"`
		Scope string     `json:"scope"`
	}
	var want struct {
		Active  int          `json:"active"`
		Pending int          `json:"pending"`
		Gated   bool         `json:"gated"`
		Choices *choicesSpec `json:"choices"`
	}
	decode(tc, c, &in, &want)
	w := newWorld(tc)
	w.seed(in.Cards)
	scope := w.scope(in.Scope)
	active, pending, err := w.us.WorkingSet(w.ctx, scope)
	if err != nil {
		tc.Fatal("working_set", err)
	}
	cap := app.WorkingCap(scope)
	tc.Metric("active", active)
	tc.Metric("pending", pending)
	tc.Metric("cap", cap)
	tc.Check("active", active == want.Active, "got %d, want %d", active, want.Active)
	tc.Check("pending", pending == want.Pending, "got %d, want %d", pending, want.Pending)
	tc.Check("gated", (active >= cap) == want.Gated, "active %d cap %d, want gated=%v", active, cap, want.Gated)
	choices, err := w.app.StudyChoices(w.ctx, w.user, scope)
	if err != nil {
		tc.Fatal("choices", err)
	}
	checkChoices(tc, "choices", choices, want.Choices)
}

// --- [SCHED-2] single-session override bounds -------------------------------

func runOverride(tc *trial.Case, c Case) {
	var in struct {
		Active int    `json:"active"`
		Unseen int    `json:"unseen"`
		Scope  string `json:"scope"`
	}
	var want struct {
		Before                  *choicesSpec `json:"before"`
		ScheduledNew            int          `json:"scheduled_new"`
		FirstOverrideNewMax     int          `json:"first_override_new_max"`
		DayTotalNew             int          `json:"day_total_new"`
		After                   *choicesSpec `json:"after"`
		OverrideAfterExhaustion bool         `json:"override_after_exhaustion"`
		NextDay                 *choicesSpec `json:"next_day"`
	}
	decode(tc, c, &in, &want)
	w := newWorld(tc)
	idea := in.Scope
	if idea == "" || idea == "all" {
		idea = "other"
	}
	w.seed([]cardSpec{{Idea: idea, Count: in.Active, History: []histSpec{{Verdict: "right", Stability: 2}}}})
	for range in.Unseen {
		w.card(idea, false, "", "")
	}
	scope := w.scope(in.Scope)
	before, err := w.app.StudyChoices(w.ctx, w.user, scope)
	if err != nil {
		tc.Fatal("choices.before", err)
	}
	checkChoices(tc, "before", before, want.Before)

	// Pressing Study (scheduled) while the set is full admits no new card.
	s, err := w.app.ChooseStudy(w.ctx, w.user, scope, store.StudyScheduled)
	if err != nil {
		tc.Fatal("study.scheduled", err)
	}
	schedNew := 0
	if s != nil {
		for _, e := range s.Entries {
			if e.Item.Sched.Reps == 0 {
				schedNew++
			}
		}
		w.finish()
	}
	tc.Check("scheduled_new", schedNew == want.ScheduledNew, "a gated scheduled session admitted %d new cards, want %d", schedNew, want.ScheduledNew)

	// The override, session after session, until it is no longer offered.
	total, sessions, first := 0, 0, -1
	for range 20 {
		s, err := w.app.ChooseStudy(w.ctx, w.user, scope, store.StudyOverride)
		if err != nil {
			tc.Fatal("study.override", err)
		}
		if s == nil {
			break
		}
		sessions++
		tc.Check("override.session_cap", len(s.Entries) <= 15, "override session has %d entries", len(s.Entries))
		_, fresh := w.finish()
		if first < 0 {
			first = fresh
		}
		total += fresh
	}
	tc.Metric("override_sessions", sessions)
	tc.Metric("first_override_new", first)
	tc.Metric("day_total_new", total)
	if want.FirstOverrideNewMax == 0 {
		tc.Check("no_override_session", sessions == 0, "%d override sessions opened, want none", sessions)
	} else {
		tc.Check("first_override_new_max", first >= 1 && first <= want.FirstOverrideNewMax, "first override admitted %d, want 1..%d", first, want.FirstOverrideNewMax)
	}
	tc.Check("day_total_new", total == want.DayTotalNew, "override admitted %d new cards today, want %d", total, want.DayTotalNew)
	presented, err := w.us.PresentedOn(w.ctx, app.LearnerDay(w.user, w.now()))
	if err != nil {
		tc.Fatal("presented", err)
	}
	tc.Check("daily_limit_respected", len(presented) <= app.DailyNewCards, "%d first presentations today", len(presented))
	after, err := w.app.StudyChoices(w.ctx, w.user, scope)
	if err != nil {
		tc.Fatal("choices.after", err)
	}
	checkChoices(tc, "after", after, want.After)
	again, err := w.app.ChooseStudy(w.ctx, w.user, scope, store.StudyOverride)
	if err != nil {
		tc.Fatal("study.override_again", err)
	}
	tc.Check("override_after_exhaustion", (again != nil) == want.OverrideAfterExhaustion, "override session after the day's allowance: %v", again != nil)
	if want.NextDay != nil {
		w.advance(day)
		next, err := w.app.StudyChoices(w.ctx, w.user, scope)
		if err != nil {
			tc.Fatal("choices.next_day", err)
		}
		checkChoices(tc, "next_day", next, want.NextDay)
	}
}

// --- Compact review lead ([REV-1]) -----------------------------------------

func runReviewLead(tc *trial.Case, c Case) {
	var in struct {
		Text  Text   `json:"text"`
		Max   int    `json:"max"`
		Field string `json:"field"`
	}
	var want struct {
		Lead     string `json:"lead"`
		Extended bool   `json:"extended"`
	}
	decode(tc, c, &in, &want)
	max := in.Max
	if max == 0 {
		max = web.ReviewAnswerLeadChars
		if in.Field == "prompt" {
			max = web.ReviewPromptLeadChars
		}
	}
	s := in.Text.String()
	lead, extended := web.ReviewLead(s, max)
	compact := strings.Join(strings.Fields(s), " ")
	tc.Metric("input_runes", utf8.RuneCountInString(s))
	tc.Metric("lead_runes", utf8.RuneCountInString(lead))
	tc.Check("lead", lead == want.Lead, "got %q, want %q", lead, want.Lead)
	tc.Check("extended", extended == want.Extended, "got %v, want %v", extended, want.Extended)
	tc.Check("within_budget", utf8.RuneCountInString(lead) <= max, "%d runes > %d", utf8.RuneCountInString(lead), max)
	tc.Check("lead_is_prefix", strings.HasPrefix(compact, lead), "lead %q is not a prefix of the text", lead)
	tc.Check("never_clipped_mid_sentence", lead == "" || lead == compact || strings.ContainsAny(lead[len(lead)-1:], ".?!"),
		"lead %q ends mid-sentence", lead)
}

// --- Explanation clamp -----------------------------------------------------

func runClamp(tc *trial.Case, c Case) {
	var in struct {
		Text Text `json:"text"`
	}
	var want struct {
		Exact          *string `json:"exact"`
		Ellipsis       bool    `json:"ellipsis"`
		NoWordBoundary bool    `json:"no_word_boundary"`
	}
	decode(tc, c, &in, &want)
	src := in.Text.String()
	got := ai.ClampExplanation(src)
	runes := utf8.RuneCountInString(got)
	tc.Metric("runes", runes)
	tc.Check("one_line", !strings.ContainsAny(got, "\r\n"), "%q", got)
	tc.Check("max_chars", runes <= ai.ExplainMaxChars, "%d runes", runes)
	tc.Check("ellipsis", strings.HasSuffix(got, "…") == want.Ellipsis, "got %q", got)
	if want.Exact != nil {
		tc.Check("exact", got == *want.Exact, "got %q, want %q", got, *want.Exact)
	}
	if want.Ellipsis && !want.NoWordBoundary {
		body := strings.TrimSuffix(got, "…")
		flat := strings.Join(strings.Fields(src), " ")
		tc.Check("cut_at_word", strings.HasPrefix(flat, body) && (len(body) == len(flat) || strings.ContainsAny(flat[len(body):len(body)+1], " ,;:.")),
			"cut %q is not at a word boundary", body)
	}
}

// --- Markdown card blocks: atomic vs compound boundaries ---------------------

type cardJSON struct {
	Idea     string `json:"idea"`
	Question Text   `json:"question"`
	Answer   Text   `json:"answer"`
	Exact    bool   `json:"exact"`
}

func runMarkdownBlocks(tc *trial.Case, c Case) {
	var in struct {
		Markdown Text `json:"markdown"`
	}
	var want struct {
		Structured    bool       `json:"structured"`
		Cards         []cardJSON `json:"cards"`
		ErrorContains string     `json:"error_contains"`
	}
	decode(tc, c, &in, &want)
	cards, structured, err := deck.ParseMarkdown(in.Markdown.String())
	tc.Metric("cards", len(cards))
	tc.Check("structured", structured == want.Structured, "got %v, want %v", structured, want.Structured)
	if want.ErrorContains != "" {
		tc.Check("refused_in_words", err != nil && strings.Contains(err.Error(), want.ErrorContains), "got %v, want it to contain %q", err, want.ErrorContains)
		tc.Check("refusal_adds_nothing", len(cards) == 0, "%d cards came back with the refusal", len(cards))
		return
	}
	tc.Check("no_error", err == nil, "%v", err)
	if !tc.Check("card_count", len(cards) == len(want.Cards), "got %d cards, want %d: %+v", len(cards), len(want.Cards), cards) {
		return
	}
	for i, wc := range want.Cards {
		g := cards[i]
		tc.Check(fmt.Sprintf("card%d.idea", i+1), g.Idea == wc.Idea, "got %q, want %q", g.Idea, wc.Idea)
		tc.Check(fmt.Sprintf("card%d.question", i+1), g.Question == wc.Question.String(), "got %q, want %q", g.Question, wc.Question.String())
		tc.Check(fmt.Sprintf("card%d.answer", i+1), g.Answer == wc.Answer.String(), "got %q, want %q", g.Answer, wc.Answer.String())
	}
}

func runMarkdownRoundtrip(tc *trial.Case, c Case) {
	var in struct {
		Cards []cardJSON `json:"cards"`
	}
	var want struct {
		Equal bool `json:"equal"`
	}
	decode(tc, c, &in, &want)
	var cards []deck.Card
	for _, cj := range in.Cards {
		cards = append(cards, deck.Card{Idea: cj.Idea, Question: cj.Question.String(), Answer: cj.Answer.String(), Exact: cj.Exact})
	}
	var buf bytes.Buffer
	if err := deck.WriteMarkdown(&buf, cards); err != nil {
		tc.Fatal("write", err)
	}
	back, structured, err := deck.ParseMarkdown(buf.String())
	tc.Check("structured", structured, "export did not read back as structured")
	tc.Check("no_error", err == nil, "%v", err)
	equal := len(back) == len(cards)
	for i := 0; equal && i < len(cards); i++ {
		equal = back[i] == deck.Clean(cards[i])
	}
	tc.Metric("export_bytes", buf.Len())
	tc.Check("roundtrip_equal", equal == want.Equal, "equal=%v; wrote:\n%s\nread back: %+v", equal, buf.String(), back)
}

// --- Card creation through the agent path (AgentAdd, all or none) ------------

func runAgentItems(tc *trial.Case, c Case) {
	var in struct {
		Source    Text       `json:"source"`
		FillValid int        `json:"fill_valid"`
		Items     []cardJSON `json:"items"`
	}
	var want struct {
		Added         int    `json:"added"`
		ErrorContains string `json:"error_contains"`
	}
	decode(tc, c, &in, &want)
	w := newWorld(tc)
	var items []app.AgentItem
	for i := range in.FillValid {
		items = append(items, app.AgentItem{Question: fmt.Sprintf("What is fact %d?", i+1), Answer: fmt.Sprintf("Fact %d", i+1), Idea: "Batch"})
	}
	for _, it := range in.Items {
		items = append(items, app.AgentItem{Question: it.Question.String(), Answer: it.Answer.String(), Idea: it.Idea, Exact: it.Exact})
	}
	ids, err := w.app.AgentAdd(w.ctx, store.AgentToken{UserID: w.user.ID, Name: "eval agent"}, in.Source.String(), items)
	count, _, cerr := w.us.Counts(w.ctx, w.now().Add(1000*day))
	if cerr != nil {
		tc.Fatal("counts", cerr)
	}
	tc.Metric("sent", len(items))
	tc.Metric("library", count)
	if want.ErrorContains != "" {
		tc.Check("refused_in_words", err != nil && strings.Contains(err.Error(), want.ErrorContains), "got %v, want it to contain %q", err, want.ErrorContains)
		tc.Check("all_or_none", count == 0 && len(ids) == 0, "a refused request added %d cards", count)
		return
	}
	tc.Check("no_error", err == nil, "%v", err)
	tc.Check("added", len(ids) == want.Added && count == want.Added, "ids %d, library %d, want %d", len(ids), count, want.Added)
}

// --- Grading contract: Decisions gates, exact texts, shown why --------------

func runJudgeGate(tc *trial.Case, c Case) {
	var in struct {
		Choice     string             `json:"choice"`
		Confidence *float64           `json:"confidence"`
		Probs      map[string]float64 `json:"probs"`
	}
	var want struct {
		Verdict string `json:"verdict"`
		Error   string `json:"error"`
	}
	decode(tc, c, &in, &want)
	v, err := ai.Decide(in.Choice, in.Confidence, in.Probs)
	tc.Metric("verdict", string(v))
	switch want.Error {
	case "uncertain":
		tc.Check("uncertain", errors.Is(err, ai.ErrDecisionUncertain), "got %q, %v", v, err)
		tc.Check("no_guessed_grade", v == "", "an uncertain decision still graded %q", v)
	case "unavailable":
		tc.Check("unavailable", errors.Is(err, ai.ErrDecisionUnavailable), "got %q, %v", v, err)
		tc.Check("no_guessed_grade", v == "", "an unreadable decision still graded %q", v)
	default:
		tc.Check("no_error", err == nil, "%v", err)
		tc.Check("verdict", string(v) == want.Verdict, "got %q, want %q", v, want.Verdict)
	}
}

func runExactDiff(tc *trial.Case, c Case) {
	var in struct {
		Text   Text `json:"text"`
		Answer Text `json:"answer"`
	}
	var want struct {
		Verdict     string `json:"verdict"`
		Differences *int   `json:"differences"`
		Why         string `json:"why"`
	}
	decode(tc, c, &in, &want)
	r := exact.Diff(in.Text.String(), in.Answer.String())
	tc.Metric("differences", r.Differences())
	tc.Check("verdict", r.Verdict() == want.Verdict, "got %q, want %q", r.Verdict(), want.Verdict)
	if want.Differences != nil {
		tc.Check("differences", r.Differences() == *want.Differences, "got %d, want %d", r.Differences(), *want.Differences)
	}
	if want.Why != "" {
		tc.Check("why", r.Why() == want.Why, "got %q, want %q", r.Why(), want.Why)
	}
	tc.Check("binary_verdict", r.Verdict() == "right" || r.Verdict() == "missed", "exact texts are never %q", r.Verdict())
}

func runShownWhy(tc *trial.Case, c Case) {
	var in struct {
		Verdict string `json:"verdict"`
		Reason  string `json:"reason"`
		Answer  string `json:"answer"`
	}
	var want struct {
		Shown string `json:"shown"`
	}
	decode(tc, c, &in, &want)
	v := srs.Verdict(in.Verdict)
	reason := strings.ReplaceAll(in.Reason, "{criterion}", ai.CriterionSentence(v))
	got := ai.ShownWhy(v, reason, in.Answer)
	tc.Check("shown", got == want.Shown, "got %q, want %q", got, want.Shown)
	for _, crit := range []srs.Verdict{srs.Right, srs.Close, srs.Missed} {
		tc.Check("never_shows_rubric", got != ai.CriterionSentence(crit), "the grader's rubric sentence reached the learner: %q", got)
	}
}

// grade_path: one answer through app.Answer on a real store.
func runGradePath(tc *trial.Case, c Case) {
	var in struct {
		Exact     bool   `json:"exact"`
		Question  string `json:"question"`
		Expected  string `json:"expected"`
		Answer    string `json:"answer"`
		Scripted  string `json:"scripted"`
		ModelDown bool   `json:"model_down"`
	}
	var want struct {
		Judge        string   `json:"judge"`
		Verdict      string   `json:"verdict"`
		ModelCalls   int      `json:"model_calls"`
		Recorded     bool     `json:"recorded"`
		Shown        string   `json:"shown"`
		IntervalDays *float64 `json:"interval_days"`
	}
	decode(tc, c, &in, &want)
	w := newWorld(tc)
	if in.Scripted != "" {
		w.model.Fake.Verdicts = []srs.Verdict{srs.Verdict(in.Scripted)}
	}
	if in.ModelDown {
		w.model.Fake.Err = errors.New("provider unreachable")
	}
	id := w.card("focus", in.Exact, in.Question, in.Expected)
	s, err := w.app.StudyAll(w.ctx, w.user)
	if err != nil || s == nil || s.Current() == nil || s.Current().Item.ID != id {
		tc.Fatal("study", fmt.Errorf("the new card is not waiting: %v", err))
	}
	start := time.Now()
	r, err := w.app.Answer(w.ctx, w.user, id, in.Answer, "typed")
	tc.Metric("judge_ms", float64(time.Since(start).Microseconds())/1000)
	tc.Metric("model_calls", w.model.judgeCalls())
	tc.Check("model_calls", w.model.judgeCalls() == want.ModelCalls, "got %d, want %d", w.model.judgeCalls(), want.ModelCalls)
	hist, herr := w.us.History(w.ctx, id)
	if herr != nil {
		tc.Fatal("history", herr)
	}
	tc.Check("recorded", (len(hist) > 0) == want.Recorded, "%d reviews recorded", len(hist))
	if !want.Recorded {
		tc.Check("error_surfaced", err != nil, "a failed judgment returned no error")
		after, _ := w.us.ActiveSession(w.ctx)
		tc.Check("card_still_waiting", after != nil && after.Current() != nil && after.Current().Item.ID == id, "the card no longer waits for its answer")
		it, _ := w.us.Item(w.ctx, id)
		tc.Check("schedule_untouched", it.Sched.Reps == 0, "a failed judgment moved the schedule: %+v", it.Sched)
		return
	}
	if !tc.Check("no_error", err == nil, "%v", err) {
		return
	}
	switch want.Judge {
	case "exact":
		tc.Check("judge", r.Judge == "exact", "got %q", r.Judge)
	case "model":
		tc.Check("judge", r.Judge != "" && r.Judge != "exact", "got %q", r.Judge)
	}
	tc.Check("verdict", string(r.Verdict) == want.Verdict, "got %q, want %q", r.Verdict, want.Verdict)
	tc.Check("one_line_reason", strings.TrimSpace(r.Reason) != "" && !strings.ContainsAny(r.Reason, "\n"), "reason %q", r.Reason)
	if want.Shown != "" {
		got := ai.ShownWhy(r.Verdict, r.Reason, r.Answer)
		tc.Check("shown", got == want.Shown, "got %q, want %q", got, want.Shown)
	}
	it, err := w.us.Item(w.ctx, id)
	if err != nil {
		tc.Fatal("item", err)
	}
	tc.Check("schedule_follows_verdict", it.Sched == srs.Next(srs.State{}, r.Verdict, r.At), "stored %+v, srs.Next says %+v", it.Sched, srs.Next(srs.State{}, r.Verdict, r.At))
	if want.IntervalDays != nil {
		got := it.Sched.Due.Sub(r.At).Hours() / 24
		tc.Check("interval_days", near(got, *want.IntervalDays), "got %v, want %v", got, *want.IntervalDays)
	}
}

// --- Optional live-model mode --------------------------------------------

func liveJudge(t *testing.T) *ai.Jev {
	if os.Getenv("SCRY_EVAL_LIVE") != "1" {
		return nil
	}
	key := os.Getenv("OPENROUTER_API_KEY")
	if key == "" {
		t.Log("SCRY_EVAL_LIVE=1 but OPENROUTER_API_KEY is unset: live cases are skipped")
		return nil
	}
	j, err := ai.NewJev("", key, slog.New(slog.NewTextHandler(io.Discard, nil)))
	if err != nil {
		t.Logf("live judge: %v", err)
		return nil
	}
	return j
}

func runGradeLive(tc *trial.Case, c Case, j *ai.Jev) {
	var in struct {
		Question string   `json:"question"`
		Expected string   `json:"expected"`
		Accepted []string `json:"accepted"`
		Answer   string   `json:"answer"`
	}
	var want struct {
		Verdict string `json:"verdict"`
	}
	decode(tc, c, &in, &want)
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	start := time.Now()
	got, use, err := j.Judge(ctx, ai.JudgeInput{Question: in.Question, Expected: in.Expected, AcceptedAnswers: in.Accepted, Answer: in.Answer})
	tc.Metric("latency_ms", float64(time.Since(start).Microseconds())/1000)
	tc.Metric("input_tokens", use.InputTokens)
	tc.Metric("output_tokens", use.OutputTokens)
	if !tc.Check("judged", err == nil, "%v", err) {
		return
	}
	tc.Check("verdict", string(got.Verdict) == want.Verdict, "got %q, want %q", got.Verdict, want.Verdict)
	tc.Check("one_line_reason", strings.TrimSpace(got.Reason) != "" && !strings.ContainsAny(got.Reason, "\n"), "reason %q", got.Reason)
}
