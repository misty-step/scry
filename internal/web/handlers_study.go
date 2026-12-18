package web

import (
	"bytes"
	"context"
	"errors"
	"io"
	"math"
	"net/http"
	"strconv"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"scry/internal/ai"
	"scry/internal/app"
	"scry/internal/exact"
	"scry/internal/references"
	"scry/internal/repair"
	"scry/internal/speech"
	"scry/internal/srs"
	"scry/internal/starter"
	"scry/internal/store"
	"scry/internal/studio"
)

func readLimited(r *http.Request, limit int64) ([]byte, error) {
	b, err := io.ReadAll(io.LimitReader(r.Body, limit+1))
	if err != nil {
		return nil, err
	}
	if int64(len(b)) > limit {
		return nil, errors.New("body too large")
	}
	return b, nil
}

type shelfTile struct {
	Set   starter.Set
	Count int
	Added bool
}

// shelfSummary is what the shelf's "Start studying" bar says: how many
// starter sets are in the library and how many cards they hold.
type shelfSummary struct {
	Sets, Cards int
}

func (s shelfSummary) String() string {
	if s.Sets == 0 {
		return "Your library has cards"
	}
	return plural(s.Sets, "set", "sets") + " added · " + plural(s.Cards, "card", "cards")
}

func shelfTiles(added map[string]bool) ([]shelfTile, shelfSummary) {
	var tiles []shelfTile
	var sum shelfSummary
	for _, set := range starter.All() {
		t := shelfTile{Set: set, Count: set.Count(), Added: added[set.Slug]}
		if t.Added {
			sum.Sets++
			sum.Cards += t.Count
		}
		tiles = append(tiles, t)
	}
	return tiles, sum
}

func (s *Server) shelf(w http.ResponseWriter, r *http.Request, c *rc) error {
	items, _, err := c.us.Counts(r.Context(), s.App.Now())
	if err != nil {
		return err
	}
	return s.renderShelf(w, r, c, "library", items > 0)
}

func (s *Server) renderShelf(w http.ResponseWriter, r *http.Request, c *rc, nav string, hasItems bool) error {
	added, err := c.us.StarterAdded(r.Context())
	if err != nil {
		return err
	}
	tiles, sum := shelfTiles(added)
	return s.render(w, r, c, http.StatusOK, "shelf.html", map[string]any{
		"Title": "Starter sets", "Nav": nav, "Tiles": tiles, "HasItems": hasItems, "Summary": sum.String(),
		"Just": r.URL.Query().Get("added"), "ApplicationLink": s.applicationLink(r.Context(), c),
	})
}

// wantsJSON reports whether the page's own script asked for a JSON answer
// to update in place, instead of the redirect a plain form post gets.
func wantsJSON(r *http.Request) bool {
	return strings.Contains(r.Header.Get("Accept"), "application/json")
}

// shelfAdd adds a starter set. A plain form post redirects back to the
// tile; the shelf's script asks for JSON and confirms in place, so the
// page neither reloads nor scrolls.
func (s *Server) shelfAdd(w http.ResponseWriter, r *http.Request, c *rc) error {
	set, ok := starter.Get(r.FormValue("slug"))
	if !ok {
		if wantsJSON(r) {
			writeJSON(w, http.StatusNotFound, map[string]string{"error": "That starter set isn't on the shelf."})
			return nil
		}
		return store.ErrNotFound
	}
	if _, _, err := c.us.AddStarterSet(r.Context(), set, s.App.Now()); err != nil {
		return err
	}
	if wantsJSON(r) {
		added, err := c.us.StarterAdded(r.Context())
		if err != nil {
			return err
		}
		_, sum := shelfTiles(added)
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "slug": set.Slug, "cards": set.Count(),
			"sets": sum.Sets, "total_cards": sum.Cards, "summary": sum.String(), "study": "/study"})
		return nil
	}
	return back(w, r, "/shelf?added="+set.Slug+"#"+set.Slug)
}

// judgedView is the post-answer review on screen.
type judgedView struct {
	Kind           string
	Verdict        srs.Verdict
	Grade          string
	MarkIcon       string
	Why            string
	GeneralWhy     bool
	Edited         bool
	Answer         string
	Expected       string
	Ops            []exact.Op
	ExactCount     string
	ReviewID       int64
	Practice       bool
	Explainable    bool
	Explanation    string
	Skipped        bool
	Reveal         bool
	CorePrompt     string
	ExtendedPrompt bool
}

func reviewPromptContent(text string, exact bool) (string, bool) {
	const reviewPromptLeadChars = 176
	lead, extended := reviewLead(text, reviewPromptLeadChars)
	return richReviewLead(text, exact, lead, extended)
}

func isReviewCloze(item store.Item) bool {
	return !item.Exact && strings.Contains(item.Prompt, "[…]")
}

// reviewLead keeps a complete short text or a complete opening sentence.
// Older/imported cards with no concise lead use an explicit full-text link
// rather than a clipped excerpt passed off as the answer.
func reviewLead(s string, max int) (string, bool) {
	compact := strings.Join(strings.Fields(s), " ")
	if utf8.RuneCountInString(compact) <= max {
		return compact, strings.ContainsAny(s, "\r\n")
	}
	for i, r := range compact {
		if !sentenceEnd(compact, i, r) {
			continue
		}
		end := i + 1 // all three delimiters are ASCII
		if utf8.RuneCountInString(compact[:end]) <= max {
			return compact[:end], true
		}
		break // the first complete sentence doesn't fit
	}
	return "", true
}

// sentenceEnd reports whether r at byte i of a whitespace-compacted text
// ends a sentence: a '.', '?' or '!' followed by a space, where a period is
// not a decimal point, an internal abbreviation dot, a title or an initial.
func sentenceEnd(compact string, i int, r rune) bool {
	if r != '.' && r != '?' && r != '!' {
		return false
	}
	end := i + 1 // all three delimiters are ASCII
	if end >= len(compact) || compact[end] != ' ' {
		return false
	}
	return r != '.' || !reviewAbbreviation(compact[:i])
}

// Prefer the complete original to a speculative break in a name, title or
// abbreviation. An initial is never a sentence boundary in a compact lead.
func reviewAbbreviation(beforePeriod string) bool {
	word := beforePeriod[strings.LastIndexByte(beforePeriod, ' ')+1:]
	word = strings.TrimLeft(word, "\"'“‘([{")
	switch strings.ToLower(word) {
	case "mr", "mrs", "ms", "mx", "dr", "prof", "rev", "hon", "st", "sr", "jr",
		"gen", "capt", "lt", "col", "sgt", "mt", "vs", "etc", "fig", "eq", "no", "vol",
		"approx", "dept", "est", "inc", "ltd", "jan", "feb", "mar", "apr", "jun", "jul",
		"aug", "sep", "sept", "oct", "nov", "dec":
		return true
	}
	for part := range strings.SplitSeq(word, ".") {
		r, n := utf8.DecodeRuneInString(part)
		if !unicode.IsLetter(r) || n != len(part) {
			return false
		}
	}
	return true
}

// verdictBadge is the verdict in words, with its icon.
func verdictBadge(v srs.Verdict) (label, icon string) {
	switch v {
	case srs.Right:
		return "Correct", "verdict-right"
	case srs.Close:
		return "Almost", "verdict-close"
	}
	return "Incorrect", "verdict-missed"
}

// telemetryView is the card's schedule and history as the review shows
// them. Every value is read from the stored schedule (srs.State on the
// item) and the review history; nothing here is computed for effect.
//
// One basis (DESIGN.md, Post-answer review): the event ("Next review") and
// the gap ("Interval") are both measured on the same clock from the stored
// instants, so "today" can never sit beside "1 day". The event says how
// long from now; the interval says how long after the graded answer.
type telemetryView struct {
	NextShort     string
	IntervalShort string
	NextDate      string // "Tue, Nov 24", in the learner's time zone
	NextRel       string // "in 1 day", "in 5 hours", "due now"
	NextISO       string // RFC 3339 instant, for <time datetime>
	Interval      string // "1 day": the gap from the last graded review to the next
	After         string // "after this answer": what the interval is measured from
	Stability     string // "3.7 days": FSRS stability
	Difficulty    string // "5.2 / 10": FSRS difficulty
	Trail         []trailMark
	Total         int
	Lapses        int
	Practice      int // practice attempts, which never move the schedule
}

// trailMark is one recent verdict in the "Reviews" fact: a record of what
// happened, oldest first, never a streak count.
type trailMark struct {
	Verdict srs.Verdict
	Label   string // Correct, Almost Correct, Incorrect
	Icon    string
}

// trailLen is how many recent verdicts the review shows.
const trailLen = 8

func daysLabel(n int) string { return plural(n, "day", "days") }

// spanLabel says how long a stretch of time is, on the schedule's one
// clock. The span is rounded to the nearest hour first: under half an hour
// it reads in minutes, from 1 to 21 rounded hours in hours, and from 22
// rounded hours (21 h 30 min) up in whole days, rounded.
func spanLabel(d time.Duration) string {
	n, unit := spanParts(d)
	return plural(n, unit, unit+"s")
}

func spanParts(d time.Duration) (int, string) {
	d = max(d, 0)
	switch h := int(math.Round(d.Hours())); {
	case h < 1:
		return max(int(math.Ceil(d.Minutes())), 1), "minute"
	case h < 22:
		return h, "hour"
	}
	return max(int(math.Round(d.Hours()/24)), 1), "day"
}

func shortSpan(d time.Duration) string {
	n, unit := spanParts(d)
	return strconv.Itoa(n) + unit[:1]
}

// untilLabel is how long from now the next review is.
func untilLabel(due, now time.Time) string {
	if !due.After(now) {
		return "due now"
	}
	return "in " + spanLabel(due.Sub(now))
}

func telemetry(u store.User, it store.Item, counts store.ReviewCounts, history []store.Review, practice bool, now time.Time) telemetryView {
	due := it.Sched.Due.In(u.Location())
	t := telemetryView{NextRel: untilLabel(it.Sched.Due, now), NextISO: due.Format(time.RFC3339), NextDate: due.Format("Mon, Jan 2"),
		Total: counts.Total, Lapses: it.Sched.Lapses, Practice: counts.Practice}
	t.NextShort = "Due now"
	if it.Sched.Due.IsZero() {
		t.NextShort, t.NextRel, t.NextISO, t.NextDate = "Next review unavailable", "next review unavailable", "", ""
	} else if it.Sched.Due.After(now) {
		t.NextShort = "Next " + t.NextRel
	}
	if !due.IsZero() && due.Year() != now.In(u.Location()).Year() {
		t.NextDate = due.Format("Mon, Jan 2, 2006")
	}
	if !it.Sched.Last.IsZero() && it.Sched.Due.After(it.Sched.Last) {
		t.IntervalShort = shortSpan(it.Sched.Due.Sub(it.Sched.Last)) + " interval"
		t.Interval, t.After = spanLabel(it.Sched.Due.Sub(it.Sched.Last)), "after this answer"
		if practice {
			t.After = "after the last graded answer"
		}
	}
	if it.Sched.Reps > 0 {
		t.Stability = strconv.FormatFloat(it.Sched.Stability, 'f', 1, 64) + " days"
		t.Difficulty = strconv.FormatFloat(it.Sched.Difficulty, 'f', 1, 64) + " / 10"
	}
	// History is newest first; the trail reads oldest first, graded
	// answers only (a practice attempt moves nothing).
	for _, r := range history {
		if r.Practice || !r.Verdict.Valid() {
			continue
		}
		label, icon := verdictBadge(r.Verdict)
		t.Trail = append([]trailMark{{Verdict: r.Verdict, Label: label, Icon: icon}}, t.Trail...)
		if len(t.Trail) == trailLen {
			break
		}
	}
	return t
}

// exactLabel names the exact text a card is a line of. While the card
// waits, check the entire label (including the retry suffix) and drop
// any candidate that quotes the answer.
func exactLabel(it store.Item, answered, retry bool) string {
	if !it.Exact {
		return ""
	}
	label := neutralExactTitle
	if it.TextTitle != "" {
		label += " · " + it.TextTitle
	}
	var line, numberOnly string
	if it.LineNo > 0 {
		number := strconv.Itoa(it.LineNo)
		line = " · line " + number
		numberOnly = "Line " + number
	}
	if answered {
		return label + line
	}
	suffix := ""
	if retry {
		suffix = " · again"
	}
	for _, candidate := range []string{label + line, neutralExactTitle + line, numberOnly} {
		if candidate != "" && !quotesAnswer(candidate+suffix, it.Answer) {
			return candidate + suffix
		}
	}
	return ""
}

// studyPurpose is Study's one-line purpose. [STUDY-1]: there is no rail;
// Study's heading and this line are for screen readers only.
const studyPurpose = "Recall what's due today"

// waitingSubject keeps the API due queue's strict answer-word guard.
func waitingSubject(ctx context.Context, c *rc, it store.Item, place store.IdeaPlace, near ...string) (string, string) {
	answers := append([]string{it.Answer}, near...)
	place, siblings := studySubjectCards(ctx, c, it, place)
	for _, sib := range siblings {
		answers = append(answers, sib.Answer)
	}
	return studySubjectIcon(place, spoilerSafeHeader(place, answers))
}

// waitingCardSubject is shared by the visible Study card and its prepared
// HTML. Keep card metadata so exact lines remain protected at any length.
func waitingCardSubject(ctx context.Context, c *rc, it store.Item, place store.IdeaPlace, near []store.Item) (string, string) {
	place, siblings := studySubjectCards(ctx, c, it, place)
	label := cardSpoilerSafeHeader(place, it, append(siblings, near...))
	return studySubjectIcon(place, label)
}

func studySubjectCards(ctx context.Context, c *rc, it store.Item, place store.IdeaPlace) (store.IdeaPlace, []store.Item) {
	siblings, err := c.us.Items(ctx, it.IdeaID)
	if err != nil {
		place.Topic = ""
		return place, nil
	}
	return place, siblings
}

// Keep the starter icon only when the label actually names the deck.
func studySubjectIcon(place store.IdeaPlace, label string) (string, string) {
	if place.Topic != "" && (label == place.Topic || label == place.Topic+" · "+neutralSetLabel(place)) {
		if set, ok := starter.Get(strings.TrimPrefix(place.Origin, "starter:")); ok {
			return label, set.Icon
		}
	}
	return label, "cards"
}

func reviewPath(place store.IdeaPlace) string {
	if place.Nested && place.Topic != "" && !strings.EqualFold(strings.TrimSpace(place.Topic), strings.TrimSpace(place.Title)) {
		return place.Topic + " / " + place.Title
	}
	return place.Title
}

func (s *Server) studyData(ctx context.Context, c *rc, sess *store.StudySession) map[string]any {
	if entries, err := s.App.PreviewQueue(ctx, c.user, sess); err == nil {
		preview := *sess
		preview.Entries = entries
		sess = &preview
	} else {
		s.Log.ErrorContext(ctx, "study: reading eligible queue", "err", err)
	}
	return s.studyCardData(ctx, c, sess, nil)
}

// A prepared card keeps the same remaining mix if a previous card is
// snoozed. Derive both the strokes and counts from the eligible session.
func sessionProgress(sess *store.StudySession, current int) ([]string, string) {
	ticks := make([]string, len(sess.Entries))
	var reviews, fresh, practice int
	for i, e := range sess.Entries {
		switch {
		case i == current:
			ticks[i] = "current"
		case i < current || e.Review != nil:
			ticks[i] = "complete"
		case sess.Mode.IsPractice():
			ticks[i] = "practice"
			practice++
		case e.Item.Sched.New():
			ticks[i] = "new"
			fresh++
		default:
			ticks[i] = "review"
			reviews++
		}
	}
	var groups []string
	if practice > 0 {
		groups = append(groups, plural(practice, "practice card", "practice cards"))
	}
	if reviews > 0 {
		groups = append(groups, plural(reviews, "review", "reviews"))
	}
	if fresh > 0 {
		groups = append(groups, strconv.Itoa(fresh)+" new")
	}
	return ticks, strings.Join(groups, " · ")
}

// studyCardData renders the reviewed or current card, or a specific waiting
// card for the browser's read-only lookahead buffer.
func (s *Server) studyCardData(ctx context.Context, c *rc, sess *store.StudySession, waiting *store.SessionEntry) map[string]any {
	data := map[string]any{"Title": "Study", "Nav": "study", "Session": true, "Purpose": studyPurpose, "StudyID": sess.ID}
	var shown *store.SessionEntry
	remaining := 0
	for i := range sess.Entries {
		e := &sess.Entries[i]
		if e.Review == nil {
			remaining++
			continue
		}
		if e.Review.ID == sess.PendingReviewID {
			shown = e
		}
	}
	var pendingReview *store.Review
	if waiting == nil && sess.PendingReviewID != 0 {
		if shown != nil {
			pendingReview = shown.Review
		} else if rv, err := c.us.Review(ctx, sess.PendingReviewID); err == nil {
			// A practice attempt: the entry keeps its first review.
			pendingReview = &rv
			for i := range sess.Entries {
				if sess.Entries[i].Item.ID == rv.ItemID {
					shown = &sess.Entries[i]
				}
			}
		}
	}
	cur := waiting
	if cur == nil {
		cur = sess.Current()
	}
	judged := pendingReview != nil && shown != nil
	var shouldRemind bool
	if judged {
		d := app.ParseDetail(*pendingReview)
		j := judgedView{Verdict: pendingReview.Verdict, Answer: pendingReview.Answer,
			Why:      ai.ShownWhy(pendingReview.Verdict, pendingReview.Reason, pendingReview.Answer),
			Skipped:  strings.TrimSpace(pendingReview.Answer) == "",
			Reveal:   pendingReview.Reveal,
			Expected: shown.Item.Answer, ReviewID: pendingReview.ID, Practice: pendingReview.Practice}
		j.Grade, j.MarkIcon = verdictBadge(pendingReview.Verdict)
		j.GeneralWhy = j.Why == ai.PlainWhy(j.Verdict)
		j.Edited = pendingReview.GradedPrompt != "" && (pendingReview.GradedPrompt != shown.Item.Prompt || pendingReview.GradedExpected != shown.Item.Answer)
		if j.Skipped {
			j.MarkIcon = "books"
		}
		switch {
		case shown.Item.Exact:
			j.Kind, j.Ops = "exact", d.Ops
			if j.Skipped {
				j.ExactCount = ai.HistoryWhy(pendingReview.Verdict, pendingReview.Reason)
			}
		case pendingReview.Verdict == srs.Missed:
			j.Kind = "missed"
		case pendingReview.Verdict == srs.Close:
			j.Kind = "close"
		default:
			j.Kind = "right"
		}
		j.CorePrompt, j.ExtendedPrompt = reviewPromptContent(shown.Item.Prompt, shown.Item.Exact)
		j.Explainable = j.Kind != "exact" && (j.Skipped || j.Verdict != srs.Right) && pendingReview.Explainable()
		if j.Explainable {
			if cached, err := app.CachedExplanation(ctx, c.us, *pendingReview); err == nil {
				j.Explanation = cached
			}
		}
		credits, err := c.us.CreditFeedback(ctx, pendingReview.ID)
		if err != nil {
			s.Log.ErrorContext(ctx, "reading review credits", "err", err)
		}
		data["ImplicitCredits"] = credits
		data["Judged"] = j
		data["LearnConcept"] = studyStudioPath(shown.Item.IdeaID, store.StudioReview{Session: sess.ID, Review: pendingReview.ID, Card: shown.Item.ID})
		data["Cloze"] = isReviewCloze(shown.Item)
		data["ActivePractice"] = sess.Mode.IsPractice()
		cur = shown
		// The schedule this answer left the card with, and its history.
		counts, err := c.us.ReviewCounts(ctx, shown.Item.ID)
		if err == nil {
			history, _ := c.us.History(ctx, shown.Item.ID)
			data["Telemetry"] = telemetry(c.user, shown.Item, counts, history, pendingReview.Practice, s.App.Now())
			// The Strugglometer (Slice 75): a card missed again and again is
			// offered bridge cards here, after its answer is in (never while
			// it waits); a held or bridge card says so.
			if bs, err := c.us.BridgeState(ctx, shown.Item.ID); err == nil {
				// An active bridge's review names the card it leads up
				// to, as the bridge's own page does (DESIGN.md, Held).
				it := shown.Item
				bv := bridgeViewFor(ctx, c, it, app.StruggleOf(it, history, bs), "study")
				bv.Cleared = clearedLine(ctx, c, *pendingReview)
				data["Bridge"] = bv
				data["SuggestPause"] = bv.Struggle.Struggling && j.Verdict == srs.Missed && !j.Skipped && !j.Practice
				connections, err := relatedBridges(ctx, c, it, bv)
				if err != nil {
					s.Log.ErrorContext(ctx, "reading review connections", "err", err, "item", it.ID)
				}
				data["RelatedBridges"] = connections
			}
		}
		// Keep teaching anchored to the graded snapshot, even after an edit.
		// The comparison needs no model calls or network lookups.
		it := shown.Item
		sources := lessonSources{IdeaID: it.IdeaID, CSRF: c.sess.CSRF}
		if it.Material.ID == 0 {
			sources.Materials = s.cardConnected(ctx, c, it)
		} else {
			// Keep the cited reading even after a move, without dropping any
			// attachments or listing the source a second time as a connection.
			materials, err := c.us.LessonMaterials(ctx, it.ID, -1)
			if err != nil {
				s.Log.ErrorContext(ctx, "reading review materials", "err", err, "item", it.ID)
				sources.Materials = s.cardConnected(ctx, c, it)
			} else {
				sources.Materials = newConnected(materials)
			}
		}
		if !it.Exact {
			question, expected := it.Prompt, it.Answer
			if pendingReview.GradedPrompt != "" {
				question, expected = pendingReview.GradedPrompt, pendingReview.GradedExpected
			}
			topic := references.TutorCardTopic(question, expected, it.IdeaTitle)
			if contrast := app.ReviewDistinction(question, expected); contrast != nil && !j.Edited && !isReviewCloze(it) {
				data["Contrast"] = contrast
				data["TryRecall"] = studio.IsDelayedJudgment(question, expected)
				data["ReviewExample"] = contrast.Example
			} else {
				data["ReviewExample"] = app.ReviewExample(question, expected, it.IdeaTitle)
			}
			shouldRemind = j.Verdict != srs.Right && !j.Edited && !j.Skipped && !j.Practice && !isReviewCloze(it)
			data["SpacingPractice"] = topic.Title == references.SpacingEffect
			sources.suggest(topic)
		}
		if sources.Count() > 0 {
			data["ReviewSources"] = sources
		}
		data["Last"] = remaining == 0
		data["EditPrompt"], data["EditAnswer"], data["EditIdea"] = shown.Item.Prompt, shown.Item.Answer, shown.Item.IdeaTitle
		data["IdeaTitles"], _ = c.us.StudyIdeaTitles(ctx, "")
		data["EditField"] = ""
	}
	// [STUDY-1]: the Study screen shows only the current card: no answered
	// rows above it and no upcoming cards below it, while it waits or in
	// its review. The subject header still guards against answers from the
	// next few cards as well as siblings in the library.
	var related map[int64]bool
	relatedOK := true
	if !judged && cur != nil {
		var err error
		if related, err = c.us.RelatedIDs(ctx, cur.Item.ID); err != nil {
			relatedOK = false
		}
	}
	if cur != nil {
		// [STUDY-1], [AX-5]: no creator line or creation date on the Study
		// screen (they stay on the card's own page); only Copy ID.
		data["Item"] = cur.Item
		if card, e := c.us.PlanCard(ctx, cur.Item.ID, s.App.Now()); e == nil && card.Foundation == 0 && card.Prompt == cur.Item.Prompt && card.Reference == cur.Item.Answer {
			data["SplitRevision"] = repair.Card{Question: cur.Item.Prompt, Answer: cur.Item.Answer}.Revision()
			ceiling := s.App.SplitBudget()
			data["SplitCeiling"] = ceiling
			if settings, err := c.us.SplitSettings(ctx); err == nil && settings.Remaining > 0 && settings.Ceiling == ceiling {
				data["SplitGrant"] = settings.Generation
				data["SplitAuto"] = settings.Automatic
			}
		}
		if !judged && cur.HelpDraft != nil {
			data["HelpDraft"], data["Last"] = *cur.HelpDraft, remaining == 1
		} else if !judged && cur.Review == nil {
			data["CanPause"], data["Draft"] = true, cur.AnswerDraft
		}
		if m, err := s.App.ConceptMastery(ctx, c.user, cur.Item.IdeaID); err == nil {
			data["ConceptState"] = m.State
		} else {
			s.Log.ErrorContext(ctx, "study: reading concept state", "err", err)
		}
		data["SnoozeDropsEntry"] = !judged && cur.Review == nil
		// The count is the card's place among the session's cards as they
		// stand: a card snoozed or removed from the session leaves no gap.
		data["Position"] = cur.Position
		for i := range sess.Entries {
			if &sess.Entries[i] == cur {
				data["Position"] = i + 1
				data["SessionTicks"], data["SessionMix"] = sessionProgress(sess, i)
				break
			}
		}
		data["ExactLabel"] = exactLabel(cur.Item, judged, sess.RetryItemID == cur.Item.ID)
		// The prompt as the waiting card shows it; the review shows the
		// card's own prompt.
		data["Prompt"] = cur.Item.Prompt
		if !judged {
			data["Prompt"] = waitingPrompt(cur.Item)
			data["Cloze"] = isReviewCloze(cur.Item)
		}
		visuals := s.cardVisuals(ctx, c.us, cur.Item.ID, judged)
		if judged {
			// A reminder is useful only after the answer is in. Fall back
			// to the normal explanation when the evidence is inconclusive.
			if shouldRemind && visuals.Reveal.ID == 0 && visuals.Front.ID == 0 {
				if foundation, err := c.us.ReviewFoundation(ctx, cur.Item.IdeaID, s.App.Now()); err != nil {
					s.Log.WarnContext(ctx, "could not read prerequisite", "err", err)
				} else if foundation != nil {
					data["Reminder"] = foundation
				}
			}
			if visuals.Reveal.ID != 0 {
				data["QuizReveal"] = visualView(visuals.Reveal)
			}
			// [DIAGRAM-STUDY-1]: the concept's animated step diagram takes
			// the supplemental slot; a static image shows only without one.
			j := data["Judged"].(judgedView)
			if j.Explainable && !j.Skipped && !j.Edited && !isReviewCloze(cur.Item) && visuals.Front.ID == 0 {
				data["ReviewCheck"] = lessonCheckPath(cur.Item.IdeaID, cur.Item.ID, sess.ID, j.ReviewID)
				chat := s.App.ReviewChat(ctx, c.us, cur.Item.ID, j.ReviewID)
				if n := len(chat); n > 0 {
					data["Questions"], data["Latest"] = chat[:n-1], chat[n-1]
				}
			}
			d, source := s.App.ConceptDiagram(ctx, c.us, cur.Item.IdeaID)
			// An explicit attachment takes precedence. A curated card example
			// is more specific than a diagram matched to the whole topic.
			if source != app.DiagramFromIdea && !j.Edited && !cur.Item.Exact && studio.IsDelayedJudgment(cur.Item.Prompt, cur.Item.Answer) {
				if plate, ok := studio.CuratedDiagramByID("delayed-judgment"); ok {
					d, source = plate, app.DiagramFromCurated
				}
			}
			if d != nil {
				data["StudyDiagram"] = newDiagramView(d, source)
			} else if visuals.Supplemental.ID != 0 {
				data["SupplementalVisual"] = visualView(visuals.Supplemental)
			}
		} else if visuals.Front.ID != 0 {
			data["QuizFront"] = quizFront(visuals.Front, cur.Item.Answer)
			data["Prompt"] = quizPrompt(cur.Item)
		}
		// [STUDYFAST-2]: a waiting card whose concept has a step diagram
		// warms the engine (asset URLs only, never the spec), so its review
		// mounts the diagram with no script round-trip.
		if !judged {
			if d, _ := s.App.ConceptDiagram(ctx, c.us, cur.Item.IdeaID); d != nil {
				data["DiagramWarm"] = map[string]string{"Rough": assetURL("rough.js"), "Engine": assetURL("diagram.js")}
			}
		}
		var near []store.Item
		if !judged {
			for _, e := range sess.Entries {
				if len(near) == 3 {
					break
				}
				if e.Review != nil || e.Position <= cur.Position {
					continue
				}
				if relatedOK && !related[e.Item.ID] {
					if _, ok := cueWhile(e.Item, cur.Item.Answer); !ok {
						continue
					}
				}
				near = append(near, e.Item)
			}
		}
		place, _ := c.us.IdeaPlace(ctx, cur.Item.IdeaID)
		data["DeckKey"] = place.TopicID
		if waiting == nil {
			data["TopicRetry"] = sess.RetryItemID
		}
		if judged {
			data["Header"] = reviewPath(place)
		} else {
			data["Header"], data["DeckIcon"] = waitingCardSubject(ctx, c, cur.Item, place, near)
		}
	}
	data["Total"] = len(sess.Entries)
	if sess.Scope != 0 {
		data["Focused"] = s.focusedLine(ctx, c, sess, cur, judged)
	}
	if sess.StudioParentID != 0 {
		if origin, err := c.us.SuspendedStudioReview(ctx, sess.StudioParentID); err == nil {
			data["BackToReview"] = studioReviewPath(origin)
		}
	}
	return data
}

// focusedLine describes a focused session for assistive technology.
// Its "Focused · <topic>" label is spoiler-safe like
// the place line. While a card waits, the topic is checked against the
// answers of every card in the focused idea and in the session; when none
// is safe the line reads "Focused" alone. An interleaved session never
// shows it.
func (s *Server) focusedLine(ctx context.Context, c *rc, sess *store.StudySession, cur *store.SessionEntry, judged bool) string {
	place, err := c.us.IdeaPlace(ctx, sess.Scope)
	if err != nil {
		return "Focused"
	}
	if judged || cur == nil {
		return "Focused · " + revealedHeader(place)
	}
	answers, complete, err := c.us.FocusedAnswers(ctx, sess.Scope)
	if err != nil || !complete {
		return "Focused"
	}
	answers = append(answers, cur.Item.Answer)
	for _, e := range sess.Entries {
		answers = append(answers, e.Item.Answer)
	}
	label := spoilerSafeHeader(place, answers)
	if label == "" || label == "Current set" {
		return "Focused"
	}
	return "Focused · " + label
}

func (s *Server) study(w http.ResponseWriter, r *http.Request, c *rc) error {
	// /study, the navigation's Study and "g s" always open every deck
	// interleaved ([S111-1]; DESIGN.md: Library's "Study this idea" is
	// secondary to the navigation's Study, which always opens every deck),
	// so a focused session open from Library gives way to one across every
	// deck. Only a study action's own redirect (studyOn) goes on with the
	// open session whatever its scope, so answering, Next, Snooze, Delete or
	// Edit card inside a focused session stays in it.
	start := s.App.StudyAll
	if r.URL.Query().Get("on") == "1" {
		start = s.App.Study
		if id := positiveID(r.URL.Query().Get("resume")); id != 0 {
			review := positiveID(r.URL.Query().Get("review"))
			err := c.us.ResumeStudioReview(r.Context(), id, review, s.App.Now())
			if errors.Is(err, store.ErrNotFound) {
				return back(w, r, studyOn(""))
			}
			if err != nil {
				return err
			}
			// Remove the one-time handoff so refreshing or navigating back
			// later cannot reactivate a different session.
			return back(w, r, studyOn(""))
		}
	}
	if r.URL.Query().Get("choose") != "" {
		return s.studyChoice(w, r, c, 0)
	}
	sess, err := start(r.Context(), c.user)
	if err != nil {
		return err
	}
	if sess == nil {
		items, _, err := c.us.Counts(r.Context(), s.App.Now())
		if err != nil {
			return err
		}
		if items == 0 {
			// A saved question or source can exist before the first card.
			reading, err := c.us.QueuedReading(r.Context())
			if err != nil {
				return err
			}
			note := s.studyNote(r, c)
			if reading == nil && note == nil {
				// First visit, including Clerk and installed app launches. Keep
				// the study URL so the next visit resumes the chosen material.
				return s.renderShelf(w, r, c, "study", false)
			}
			return s.render(w, r, c, http.StatusOK, "study_empty.html", map[string]any{"Title": "Study", "Nav": "study", "Purpose": studyPurpose, "Reading": reading,
				"Note": note})
		}
		return s.renderDone(w, r, c, nil, 0)
	}
	data := s.studyData(r.Context(), c, sess)
	if _, judged := data["Judged"]; judged && r.URL.Query().Get("kept") == "1" {
		data["ExplainOpen"], data["AskError"] = true, "Saved in Topics."
	}
	if _, judged := data["Judged"]; judged && r.URL.Query().Get("saved") == "1" {
		data["Saved"], data["EditOpen"] = true, true
	}
	data["Note"] = s.studyNote(r, c)
	if err := s.applyLearn(r.Context(), r, c, data); err != nil {
		return err
	}
	return s.render(w, r, c, http.StatusOK, "study.html", data)
}

func (s *Server) studyIdeaSuggestions(w http.ResponseWriter, r *http.Request, c *rc) error {
	query := strings.TrimSpace(r.URL.Query().Get("q"))
	if len(query) > app.MaxIdeaTitleLen {
		writeJSON(w, http.StatusOK, []string{})
		return nil
	}
	titles, err := c.us.StudyIdeaTitles(r.Context(), query)
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, titles)
	return nil
}

// studyEdit saves an edit made in the post-answer review: the card's
// question, correct answer and idea (S106-5). The card must be the
// learner's own (the scoped store answers 404 for anyone else's), no field
// may be empty, and nothing but the card's text and idea change: not the
// grade on screen, not the schedule, not the session. The review's script asks for JSON and
// updates the panel in place; a plain form post returns to the review.
func (s *Server) studyEdit(w http.ResponseWriter, r *http.Request, c *rc) error {
	id, _ := strconv.ParseInt(r.FormValue("item_id"), 10, 64)
	prompt, answer, idea := r.FormValue("prompt"), r.FormValue("answer"), r.FormValue("idea")
	_, withIdea := r.PostForm["idea"]
	var it store.Item
	var err error
	if withIdea {
		// The review's form (S106-5): question, correct answer and idea.
		it, err = s.App.EditCardIdea(r.Context(), c.user, id, prompt, answer, idea)
	} else {
		// A form without the idea field: the card keeps its idea.
		it, err = s.App.EditCard(r.Context(), c.user, id, prompt, answer)
	}
	var fe *app.FieldError
	switch {
	case errors.As(err, &fe):
		if wantsJSON(r) {
			// An expected outcome the script shows in words, so it is a
			// normal answer (a 4xx would log an error in the console).
			writeJSON(w, http.StatusOK, map[string]any{"saved": false, "error": fe.Msg, "field": fe.Field})
			return nil
		}
		sess, serr := c.us.ActiveSession(r.Context())
		if serr != nil || sess == nil {
			return back(w, r, studyOn(""))
		}
		data := s.studyData(r.Context(), c, sess)
		if _, judged := data["Judged"]; !judged {
			return back(w, r, studyOn(""))
		}
		data["EditOpen"], data["EditError"], data["EditField"], data["EditPrompt"], data["EditAnswer"] = true, fe.Msg, fe.Field, prompt, answer
		if withIdea {
			data["EditIdea"] = idea
		}
		return s.render(w, r, c, http.StatusUnprocessableEntity, "study.html", data)
	case errors.Is(err, store.ErrNotFound):
		if wantsJSON(r) {
			writeJSON(w, http.StatusNotFound, map[string]string{"error": "That card isn't in your library."})
			return nil
		}
		return err
	case err != nil:
		return err
	}
	if wantsJSON(r) {
		// Edits update the visible text and concept, not the review snapshot.
		place, _ := c.us.IdeaPlace(r.Context(), it.IdeaID)
		mastery, _ := s.App.ConceptMastery(r.Context(), c.user, it.IdeaID)
		corePrompt, extendedPrompt := reviewPromptContent(it.Prompt, it.Exact)
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "saved": true, "item_id": it.ID, "prompt": it.Prompt, "answer": it.Answer,
			"core_prompt": corePrompt, "extended_prompt": extendedPrompt,
			"prompt_html": reviewContent(it.Prompt, it.Exact), "answer_html": reviewContent(it.Answer, it.Exact),
			"core_prompt_html": reviewContent(corePrompt, it.Exact),
			"concept_state":    mastery.State,
			"cloze":            isReviewCloze(it), "concept_path": studioPath(it.IdeaID), "idea": it.IdeaTitle, "header": reviewPath(place), "topic_id": place.TopicID})
		return nil
	}
	return back(w, r, studyOn("saved=1"))
}

// Snooze and Delete in Study (S106-5). Each acts at once on one of the
// learner's own cards, waiting or in its review, and goes straight to the
// next card (or the session's end) under one quiet line. Another
// learner's card is a 404; a repeated or stale post is harmless.

// studyNote is the one quiet line Study shows after Snooze, Delete or a
// restore, read from the redirect's query.
type studyNote struct {
	Text                string
	RestoreID           int64 // offer "Restore" for this removed card
	TopicID, PauseEvent int64
}

// noteQuery is the part of a Study URL that carries the quiet line on.
func noteQuery(r *http.Request) string {
	q := r.URL.Query()
	switch q.Get("note") {
	case "snoozed", "restored", "queued":
		return "note=" + q.Get("note")
	case "removed":
		if id, err := strconv.ParseInt(q.Get("card"), 10, 64); err == nil && id > 0 {
			return "note=removed&card=" + strconv.FormatInt(id, 10)
		}
	}
	return ""
}

func (s *Server) studyNote(r *http.Request, c *rc) *studyNote {
	q := r.URL.Query()
	switch q.Get("note") {
	case "paused":
		id, event := positiveID(q.Get("topic")), positiveID(q.Get("event"))
		if ok, err := c.us.CurrentPause(r.Context(), id, event); err == nil && ok {
			// A paused topic's title may give away the next answer.
			return &studyNote{TopicID: id, PauseEvent: event}
		}
	case "queued":
		return &studyNote{Text: "Saved for later."}
	case "snoozed":
		return &studyNote{Text: "Snoozed until tomorrow."}
	case "restored":
		return &studyNote{Text: "Card restored."}
	case "removed":
		id, err := strconv.ParseInt(q.Get("card"), 10, 64)
		if err != nil || id <= 0 {
			return nil
		}
		// Offered only while the card is the learner's and still removed.
		if del, err := c.us.ItemRemovedAt(r.Context(), id); err != nil || del.IsZero() {
			return nil
		}
		return &studyNote{Text: "Card removed", RestoreID: id}
	}
	return nil
}

// afterManage goes on to the next card, or to the session's end once
// nothing is left, carrying the quiet line.
func (s *Server) afterManage(w http.ResponseWriter, r *http.Request, c *rc, note string) error {
	sess, err := c.us.ActiveSession(r.Context())
	if err != nil {
		return err
	}
	if sess == nil {
		return back(w, r, "/study/done?"+note)
	}
	return back(w, r, studyOn(note))
}

func (s *Server) studySnooze(w http.ResponseWriter, r *http.Request, c *rc) error {
	id, _ := strconv.ParseInt(r.FormValue("item_id"), 10, 64)
	if err := s.App.SnoozeCard(r.Context(), c.user, id); err != nil {
		return err
	}
	return s.afterManage(w, r, c, "note=snoozed")
}

func (s *Server) studyDelete(w http.ResponseWriter, r *http.Request, c *rc) error {
	id, _ := strconv.ParseInt(r.FormValue("item_id"), 10, 64)
	if err := s.App.DeleteCard(r.Context(), c.user, id); err != nil {
		return err
	}
	return s.afterManage(w, r, c, "note=removed&card="+strconv.FormatInt(id, 10))
}

// studyRestore is "Restore" on the quiet line after Delete: the card is
// back in its idea and in study (a card still waiting in the open session
// is back in it).
func (s *Server) studyRestore(w http.ResponseWriter, r *http.Request, c *rc) error {
	id, _ := strconv.ParseInt(r.FormValue("item_id"), 10, 64)
	if err := s.App.RestoreCard(r.Context(), c.user, id); err != nil {
		return err
	}
	return back(w, r, studyOn("note=restored"))
}

const activeSetPause = "New cards are paused."

func scopedStudy(scope int64) string {
	if scope != 0 {
		return "/study/idea/" + strconv.FormatInt(scope, 10)
	}
	return "/study"
}

// renderDone advertises the same choices as Study without reserving cards.
func (s *Server) renderDone(w http.ResponseWriter, r *http.Request, c *rc, sess *store.StudySession, scope int64) error {
	ctx, now := r.Context(), s.App.Now()
	next, err := c.us.NextFSRSReview(ctx, scope)
	if err != nil {
		return err
	}
	choices, err := s.App.StudyChoices(ctx, c.user, scope)
	if err != nil {
		return err
	}
	head, title, line := "Nothing due.", "Nothing due", ""
	note := s.studyNote(r, c)
	data := map[string]any{"Nav": "study", "Note": note}
	if sess != nil {
		if sess.StudioParentID != 0 {
			if origin, err := c.us.SuspendedStudioReview(ctx, sess.StudioParentID); err == nil {
				data["BackToReview"] = studioReviewPath(origin)
			}
		}
		head, title, line = "Done.", "Done", ""
		data["Summary"] = s.App.Summarize(sess)
		data["CompletedSession"] = sess.ID
	}
	action, href := "Browse study materials", "/library"
	switch {
	case choices.Due:
		action, href, line = "Continue due reviews", scopedStudy(scope), ""
	case choices.Practice:
		action, href, line = "Keep practicing", scopedStudy(scope)+"?choose=practice", ""
		data["PracticeChoice"] = true
		if choices.Paused {
			if sess == nil {
				// [STUDY-1], [SCHED-2]: the pause status opens the centered
				// Study column, directly below the visually hidden Study
				// heading (the navigation already marks Study).
				head, title = "Study", "Study"
				data["HeadHidden"], data["Purpose"] = true, studyPurpose
			}
			line = activeSetPause
		}
		if choices.Override {
			data["OverrideHref"] = scopedStudy(scope) + "?choose=introduce"
		}
	case choices.New:
		action, href, line = "Study new cards", scopedStudy(scope), ""
	case choices.Unseen:
		line = "That's today's " + strconv.Itoa(app.DailyNewCards) + " new cards. More come tomorrow."
	}
	if !next.IsZero() {
		data["CanRemind"] = s.App.Push != nil
		data["NextISO"], data["NextRelative"] = apiTime(next), untilLabel(next, now)
		data["NextWindow"] = next.In(c.user.Location()).Format("Mon, Jan 2, 2006 · 3:04 PM MST")
	}
	if r.URL.Query().Get("rest") == "1" {
		if sess == nil {
			head, title = "Done.", "Done"
			data["HeadHidden"] = false
		}
		data["Rest"] = true
	} else if !choices.Due && scope == 0 && note == nil && data["BackToReview"] == nil {
		// The scheduled session is already over. A failed optional lookup must
		// never block completion or change the choices the learner earned.
		if plan, e := c.us.PracticeChoices(ctx, now); e == nil {
			if p := nextExercise(plan, ""); p != nil {
				w.Header().Set("Cache-Control", "private, no-store")
				if sess == nil || r.URL.Query().Get("more") == "1" {
					showExercise(data, p, plan.Goal.Revision)
					title = "Practice"
				} else {
					// Finish means stop. No prompt, reply field or charge until
					// the learner explicitly asks for another turn.
					data["MorePractice"] = true
				}
			}
		} else {
			s.Log.WarnContext(ctx, "could not load optional practice")
		}
	}
	if sess == nil && scope == 0 && !choices.Due && !choices.New && data["Exercise"] == nil && data["Rest"] == nil && (note == nil || note.TopicID != 0) {
		// An unstarted reading can be in the queue without any cards.
		// Offer it even when today's new-card budget is full.
		if reading, e := c.us.QueuedReading(ctx); e == nil && reading != nil {
			data["Reading"] = reading
		}
		if note != nil && !choices.Practice {
			action, href = "Choose a new topic", "/shelf"
		}
	}
	data["Title"], data["Head"], data["Line"] = title, head, line
	data["Action"], data["ActionHref"] = action, href
	if scope == 0 && data["Exercise"] == nil && data["BackToReview"] == nil {
		data["ApplicationLink"] = s.applicationLink(ctx, c)
	}
	return s.render(w, r, c, http.StatusOK, "done.html", data)
}

func (s *Server) afterStudy(w http.ResponseWriter, r *http.Request, c *rc) error {
	active, err := c.us.HasActiveSession(r.Context())
	if err != nil {
		return err
	}
	if !active {
		return back(w, r, "/study/done")
	}
	return back(w, r, studyOn(""))
}

func (s *Server) studyAnswer(w http.ResponseWriter, r *http.Request, c *rc) error {
	itemID, _ := strconv.ParseInt(r.FormValue("item_id"), 10, 64)
	draft, via := r.FormValue("answer"), r.FormValue("via")
	answer := draft
	if r.FormValue("reveal") == "1" {
		answer, via = "", "reveal"
	}
	ctx := timedAnswer(r, s.App.Now())
	review, err := s.App.Answer(ctx, c.user, itemID, answer, via)
	// Only a committed answer can request automatic feedback. A stale tab
	// also redirects to the current review, which may be a different card.
	if err == nil && r.Header.Get("X-Requested-With") == "fetch" && review.Explainable() &&
		review.Verdict != srs.Right && !review.Reveal && strings.TrimSpace(review.Answer) != "" &&
		ai.ShownWhy(review.Verdict, review.Reason, review.Answer) == ai.PlainWhy(review.Verdict) {
		return back(w, r, studyOn("feedback="+strconv.FormatInt(review.ID, 10)))
	}
	if err == nil || errors.Is(err, app.ErrStale) {
		return s.afterStudy(w, r, c)
	}
	return s.studyAnswerFailed(w, r, c, err, draft)
}

// studyAnswerFailed re-renders Study with the words for a judgment that
// could not run (a model outage or the allowance), keeping the draft.
func (s *Server) studyAnswerFailed(w http.ResponseWriter, r *http.Request, c *rc, err error, draft string) error {
	status, msg, link, href := http.StatusServiceUnavailable, "", "", "/billing"
	switch {
	case errors.Is(err, app.ErrJudgeUnavailable):
		msg = "Couldn't check that just now. Your answer is still here; press Enter to try again."
	case errors.Is(err, app.ErrAllowance) && c.sub.NoCard():
		status = http.StatusPaymentRequired
		msg = "You've used the trial's allowance, so Scry can't judge this answer yet. Add a card to keep going."
		link, href = "Add a card", "/signup/card"
	case errors.Is(err, app.ErrAllowance):
		status = http.StatusPaymentRequired
		msg = "You've reached this month's allowance, so Scry can't judge this answer yet. It resets on " +
			c.sub.PeriodEnd.In(c.user.Location()).Format("January 2") + "."
		link = "Top up in Billing"
	default:
		return err
	}
	sess, serr := c.us.ActiveSession(r.Context())
	if serr != nil || sess == nil {
		return back(w, r, studyOn(""))
	}
	data := s.studyData(r.Context(), c, sess)
	data["Message"], data["MessageLink"], data["MessageHref"], data["Draft"] = msg, link, href, draft
	if err := s.applyLearn(r.Context(), r, c, data); err != nil {
		return err
	}
	return s.render(w, r, c, status, "study.html", data)
}

// studyPrefetch reads the same active queue that Next uses. It never
// presents or introduces a card, advances the session or records a review.
func (s *Server) studyPrefetch(w http.ResponseWriter, r *http.Request, c *rc) error {
	ctx := r.Context()
	sess, err := c.us.ActiveSession(ctx)
	if err != nil {
		return err
	}
	type preview struct {
		Item int64  `json:"item"`
		HTML string `json:"html"`
	}
	cards := make([]preview, 0, 3)
	session, _ := strconv.ParseInt(r.URL.Query().Get("session"), 10, 64)
	from, _ := strconv.ParseInt(r.URL.Query().Get("item"), 10, 64)
	if sess == nil || sess.ID != session || from == 0 {
		writeJSON(w, http.StatusOK, cards)
		return nil
	}
	var current int64
	if sess.PendingReviewID != 0 {
		review, err := c.us.Review(ctx, sess.PendingReviewID)
		if err != nil {
			return err
		}
		current = review.ItemID
	} else if entry := sess.Current(); entry != nil {
		current = entry.Item.ID
	}
	if current != from {
		writeJSON(w, http.StatusOK, cards)
		return nil
	}

	entries, err := s.App.PreviewQueue(ctx, c.user, sess)
	if err != nil {
		return err
	}
	sess.Entries = entries
	for i := range entries {
		entry := &entries[i]
		if entry.Review != nil || entry.Item.ID == from {
			continue
		}
		if s.App.NeedsLearn(ctx, c.user, entry.Item) {
			break // a Queued card opens its Learn stage from the server
		}
		data := s.studyCardData(ctx, c, sess, entry)
		data["CSRF"] = c.sess.CSRF
		var buf bytes.Buffer
		if err := s.pages["study.html"].ExecuteTemplate(&buf, "main", data); err != nil {
			return err
		}
		cards = append(cards, preview{Item: entry.Item.ID, HTML: buf.String()})
		if len(cards) == cap(cards) {
			break
		}
	}
	writeJSON(w, http.StatusOK, cards)
	return nil
}

func (s *Server) studyNext(w http.ResponseWriter, r *http.Request, c *rc) error {
	session, _ := strconv.ParseInt(r.FormValue("study_id"), 10, 64)
	review, _ := strconv.ParseInt(r.FormValue("review_id"), 10, 64)
	from := store.SessionObserved{SessionID: session, PendingReviewID: review}
	if err := s.App.NextFrom(r.Context(), c.user, r.FormValue("again") == "1", from); err != nil {
		return err
	}
	return s.afterStudy(w, r, c)
}

func (s *Server) studyDone(w http.ResponseWriter, r *http.Request, c *rc) error {
	if r.URL.Query().Get("rest") == "1" {
		active, err := c.us.HasActiveSession(r.Context())
		if err != nil {
			return err
		}
		if active {
			return back(w, r, studyOn(""))
		}
		if positiveID(r.URL.Query().Get("session")) == 0 {
			return s.renderDone(w, r, c, nil, 0)
		}
	}
	sess, err := c.us.LastEndedSession(r.Context())
	if err != nil {
		return err
	}
	if r.URL.Query().Get("rest") == "1" && (sess == nil || sess.ID != positiveID(r.URL.Query().Get("session")) || sess.Scope != 0 || sess.StudioParentID != 0) {
		return s.renderDone(w, r, c, nil, 0)
	}
	if sess == nil || sess.Reviewed() == 0 {
		// A session that Snooze or Delete emptied before any answer: Study
		// itself says what is next (another card, nothing due, or an empty
		// library), keeping the one quiet line.
		if q := noteQuery(r); q != "" {
			return back(w, r, studyOn(q))
		}
		return back(w, r, studyOn(""))
	}
	return s.renderDone(w, r, c, sess, sess.Scope)
}

// studyExplain is the on-demand "Ask Why?" on a model-judged answer. It
// runs after the verdict and never changes it. With JavaScript it answers
// JSON for the inline result; without, it re-renders the judgment with the
// explanation in place. Unavailable explanations retain a retry control.
func (s *Server) studyExplain(w http.ResponseWriter, r *http.Request, c *rc) error {
	asJSON := r.Header.Get("X-Requested-With") == "fetch" || wantsJSON(r)
	id, _ := strconv.ParseInt(r.FormValue("review_id"), 10, 64)
	ex, err := s.App.Explain(r.Context(), c.user, id)
	if err != nil {
		if !asJSON {
			if errors.Is(err, store.ErrNotFound) || errors.Is(err, app.ErrNotExplainable) {
				return back(w, r, studyOn(""))
			}
			return err
		}
		switch {
		case errors.Is(err, store.ErrNotFound):
			writeJSON(w, http.StatusNotFound, map[string]string{"error": "That answer isn't here to explain."})
		case errors.Is(err, app.ErrNotExplainable):
			writeJSON(w, http.StatusUnprocessableEntity, map[string]string{"error": "An exact text has no explanation: the word-by-word comparison shows what differed."})
		default:
			s.Log.ErrorContext(r.Context(), "explain failed", "err", err, "user", c.user.ID)
			writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "Couldn't explain that just now."})
		}
		return nil
	}
	if asJSON {
		writeJSON(w, http.StatusOK, map[string]any{"text": ex.Text, "fallback": ex.Fallback})
		return nil
	}
	sess, err := c.us.ActiveSession(r.Context())
	if err != nil {
		return err
	}
	if sess == nil {
		return back(w, r, studyOn(""))
	}
	data := s.studyData(r.Context(), c, sess)
	if j, ok := data["Judged"].(judgedView); ok && j.ReviewID == id {
		if !ex.Fallback || j.Skipped {
			j.Explanation = ex.Text
		}
		data["Judged"] = j
		data["ActivePractice"] = sess.Mode.IsPractice()
		data["ExplainOpen"], data["ExplainFallback"] = true, ex.Fallback
	}
	return s.render(w, r, c, http.StatusOK, "study.html", data)
}

// studySpeech hears a recording of a spoken answer and returns its words.
func (s *Server) studySpeech(w http.ResponseWriter, r *http.Request, c *rc) error {
	data, err := readLimited(r, 6<<20)
	if err != nil {
		writeJSON(w, http.StatusRequestEntityTooLarge, map[string]string{"error": "That recording is too long. Try a shorter answer, or type it."})
		return nil
	}
	text, err := s.App.Transcribe(r.Context(), c.user, speech.Audio{Data: data, MIME: r.Header.Get("Content-Type")})
	switch {
	case errors.Is(err, speech.ErrTooLong):
		writeJSON(w, http.StatusRequestEntityTooLarge, map[string]string{"error": "That recording is too long. Try a shorter answer, or type it."})
	case errors.Is(err, speech.ErrAudio):
		// Not a recording Scry's recorder makes; nothing to hear in it.
		writeJSON(w, http.StatusUnsupportedMediaType, map[string]string{"error": "Scry couldn't read that recording. Type your answer instead."})
	case errors.Is(err, app.ErrSpeechLimit):
		writeJSON(w, http.StatusTooManyRequests, map[string]string{"error": "Monthly voice limit reached. Type your answer instead."})
	case errors.Is(err, app.ErrAllowance) && c.sub.UserID == 0:
		// Bearer requests check access without loading the browser's billing context.
		apiError(w, http.StatusPaymentRequired, "Not enough study allowance for this recording.")
	case errors.Is(err, app.ErrAllowance) && c.sub.NoCard():
		writeJSON(w, http.StatusPaymentRequired, map[string]string{"error": "You've used the trial's allowance, so Scry can't listen right now. Type your answer, or add a card in Billing to keep going."})
	case errors.Is(err, app.ErrAllowance):
		writeJSON(w, http.StatusPaymentRequired, map[string]string{"error": "You've reached this month's allowance, so Scry can't listen right now. Type your answer, or top up in Billing."})
	case errors.Is(err, app.ErrSpeechUnavailable):
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "Scry can't listen just now. Type your answer instead."})
	case err != nil:
		return err
	default:
		// The browser filters short and silent recordings locally. Other
		// clients get the same empty result as unrecognized speech.
		writeJSON(w, http.StatusOK, map[string]any{"text": text, "caught": text != ""})
	}
	return nil
}

// studyIdea is "Study this idea" on an idea's page in Library ([S111-1]):
// a focused session over only that idea and the ideas inside it, under the
// same rules as every session. With nothing eligible in it, the idea's page
// says so and the open session stays as it was.
func (s *Server) studyIdea(w http.ResponseWriter, r *http.Request, c *rc) error {
	id, err := pathID(r)
	if err != nil {
		return err
	}
	if r.URL.Query().Get("choose") != "" {
		return s.studyChoice(w, r, c, id)
	}
	sess, err := s.App.StudyIdea(r.Context(), c.user, id)
	if err != nil {
		return err
	}
	if sess == nil {
		choices, err := s.App.StudyChoices(r.Context(), c.user, id)
		if err != nil {
			return err
		}
		if choices.Practice {
			return s.renderDone(w, r, c, nil, id)
		}
		message := "nothingdue"
		if choices.Unseen && !choices.New {
			message = "dailynew"
		}
		return back(w, r, "/library/ideas/"+strconv.FormatInt(id, 10)+"?ok="+message)
	}
	return back(w, r, studyOn(""))
}

func (s *Server) studyChoice(w http.ResponseWriter, r *http.Request, c *rc, scope int64) error {
	var mode store.StudyMode
	switch r.URL.Query().Get("choose") {
	case "practice":
		mode = store.StudyPractice
	case "introduce":
		mode = store.StudyOverride
	default:
		return back(w, r, scopedStudy(scope))
	}
	sess, err := s.App.ChooseStudy(r.Context(), c.user, scope, mode)
	if err != nil {
		return err
	}
	if sess == nil {
		return back(w, r, scopedStudy(scope))
	}
	return back(w, r, studyOn(""))
}

// studyOn is where a study action returns: /study, going on with the open
// session (focused or not) rather than opening every deck afresh.
func studyOn(q string) string {
	if q == "" {
		return "/study?on=1"
	}
	return "/study?on=1&" + q
}
