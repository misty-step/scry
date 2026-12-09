package app

import (
	"context"
	"errors"
	"fmt"
	"time"

	"scry/internal/srs"
	"scry/internal/starter"
	"scry/internal/store"
)

// Demo account details, used only by seeded test mode.
const (
	DemoEmail      = "phaedrus@example.com"
	DemoPassword   = "know-thyself"
	DemoAgentToken = "scry_demo_reading_agent_token"
)

// SeedDemo fills an empty database with one learner mid-way through their
// first month: a library with history, items due today, cards its API
// tokens added and a billing ledger. It does nothing if the demo account exists.
func (a *App) SeedDemo(ctx context.Context) error {
	if _, err := a.Store.UserByEmail(ctx, DemoEmail); err == nil {
		return nil
	} else if !errors.Is(err, store.ErrNotFound) {
		return err
	}
	now := a.now()
	u, err := a.SignUp(ctx, DemoEmail, DemoPassword, "UTC")
	if err != nil {
		return err
	}
	us := a.Store.For(u.ID)
	if err := us.SetAbout(ctx, "I write for a living, read philosophy and history, cook most nights, and want the foundations of science to stick."); err != nil {
		return err
	}

	// The plan: trial started 20 days ago, first charge 13 days ago.
	tok, err := a.Pay.Tokenize("4242 4242 4242 4242", "12/"+now.AddDate(3, 0, 0).Format("06"), "123", now)
	if err != nil {
		return err
	}
	if err := a.StartTrial(ctx, u, tok, a.CardTerms(store.Subscription{})); err != nil {
		return err
	}
	sub, err := us.Subscription(ctx)
	if err != nil {
		return err
	}
	trialStart := now.AddDate(0, 0, -20)
	paid := trialStart.AddDate(0, 0, a.Cfg.TrialDays)
	sub.Status, sub.TrialEnd = "active", paid
	sub.PeriodStart, sub.PeriodEnd = paid, paid.AddDate(0, 1, 0)
	sub.AllowanceMicros, sub.UsedMicros = a.Cfg.AllowanceMicros, a.Cfg.AllowanceMicros*62/100
	sub.TopupMicros = 1_200_000
	if err := us.SaveSubscription(ctx, sub); err != nil {
		return err
	}
	if _, err := a.Store.DB().ExecContext(ctx, `UPDATE ledger SET at = ? WHERE user_id = ?`, trialStart.Unix(), u.ID); err != nil {
		return err
	}
	for _, e := range []store.LedgerEntry{
		{At: paid, Kind: "charge", Description: "Scry, " + period(sub.PeriodStart, sub.PeriodEnd), AmountCents: a.Cfg.PriceCents, Status: "paid", Ref: "seed-charge-1"},
		{At: now.AddDate(0, 0, -4), Kind: "topup", Description: "Top-up", AmountCents: a.Cfg.TopupCents, Status: "paid", Ref: "seed-topup-1"},
	} {
		if err := us.AddLedger(ctx, e); err != nil {
			return err
		}
	}

	// The library: four starter sets, three of them partly learned. Due
	// reviews and new cards are spread unevenly across the decks (S111-1),
	// so Study's interleaving can be watched: two decks have many due
	// reviews, kitchen numbers a few among many new cards, the Creeds none.
	for _, slug := range []string{"nato-alphabet", "mental-models", "kitchen-numbers", "the-creeds"} {
		set, ok := starter.Get(slug)
		if !ok {
			continue
		}
		parent, _, err := us.AddStarterSet(ctx, set, now.AddDate(0, 0, -19))
		if err != nil {
			return err
		}
		if slug == "the-creeds" {
			continue
		}
		items, err := us.Items(ctx, parent)
		if err != nil {
			return err
		}
		for i, it := range items {
			// A spread of histories, so some items are due today, some later
			// and some have never been seen.
			type demoReview struct {
				daysAgo int
				v       srs.Verdict
			}
			var plan []demoReview
			k := i % 6
			if slug == "kitchen-numbers" {
				// Sparse: one card due today, one missed yesterday, the rest
				// never seen.
				switch i {
				case 0:
					k = 0
				case 3:
					k = 2
				default:
					k = 5
				}
			}
			switch k {
			case 0:
				plan = []demoReview{{5, srs.Right}} // due yesterday: due today
			case 1:
				plan = []demoReview{{17, srs.Right}, {13, srs.Right}} // well learned
			case 2:
				plan = []demoReview{{6, srs.Right}, {1, srs.Missed}} // missed yesterday: back today
			case 3:
				plan = []demoReview{{2, srs.Right}} // due in a couple of days
			case 4:
				plan = []demoReview{{9, srs.Close}, {7, srs.Right}}
			}
			if slug == "mental-models" {
				switch it.IdeaTitle {
				case "The razors":
					plan = []demoReview{{18, srs.Right}, {14, srs.Right}, {6, srs.Right}}
				case "Map and territory":
					// Mix first introductions with short, future review
					// intervals to show a concept still being learned.
					plan = nil
					if i%2 == 0 {
						plan = []demoReview{{2, srs.Right}}
					}
				}
			}
			state := it.Sched
			for _, p := range plan {
				at := now.Add(-time.Duration(p.daysAgo)*24*time.Hour - time.Hour)
				next, err := srs.NextChecked(state, p.v, at)
				if err != nil {
					return err
				}
				state = next
				reason := "That matches the answer."
				answer := it.Answer
				if p.v != srs.Right {
					reason, answer = "The answer is “"+it.Answer+"”.", ""
				}
				if _, err := us.RecordReview(ctx, store.Review{ItemID: it.ID, At: at, Answer: answer, Verdict: p.v,
					Reason: reason, Detail: "{}", Via: "typed", Judge: "seed"}, state, false); err != nil {
					return err
				}
			}
		}
	}

	// API tokens and the cards their scripts added (S106-4: straight into
	// the library, as POST /api/v1/items does).
	for _, t := range []struct {
		name, token string
	}{{"reading agent", DemoAgentToken}, {"conversation agent", "scry_" + randomToken(30)}} {
		if err := us.CreateToken(ctx, t.name, hashToken(t.token), now.AddDate(0, 0, -10)); err != nil {
			return err
		}
	}
	for _, s := range []store.Suggestion{
		{Agent: "reading agent", Source: "The Federalist Papers", IdeaTitle: "Faction", IdeaSummary: "Groups united against the rights of others are inevitable; the cure is to control their effects.",
			Prompt: "In Federalist No. 10, what does Madison call a group united by a passion adverse to the rights of others?", Answer: "A faction"},
		{Agent: "reading agent", Source: "The Federalist Papers", IdeaTitle: "Faction",
			Prompt: "According to Federalist No. 10, what are the two ways of removing the causes of faction?", Answer: "Destroying liberty, or giving everyone the same opinions and interests"},
		{Agent: "reading agent", Source: "The Federalist Papers", IdeaTitle: "Separation of powers", IdeaSummary: "Each branch must have the means and the motive to resist the others.",
			Prompt: "Complete Madison's line from Federalist No. 51: \"Ambition must be made to…\"", Answer: "…counteract ambition", RelatedIdeas: []string{"Faction"}},
		{Agent: "reading agent", Source: "The Federalist Papers", IdeaTitle: "Separation of powers",
			Prompt: "Which Federalist paper argues for \"energy in the executive\", and who wrote it?", Answer: "Federalist No. 70, by Alexander Hamilton"},
		{Agent: "conversation agent", Source: "Chat about sourdough, " + now.AddDate(0, 0, -2).Format("Jan 2"), IdeaTitle: "Ratios worth knowing",
			Prompt: "In baker's percentages, what does 75% hydration mean?", Answer: "75 grams of water for every 100 grams of flour"},
		{Agent: "conversation agent", Source: "Chat about sourdough, " + now.AddDate(0, 0, -2).Format("Jan 2"), IdeaTitle: "Ratios worth knowing",
			Prompt: "What is the 1:2:3 sourdough ratio, by weight?", Answer: "1 part starter, 2 parts water, 3 parts flour"},
		{Agent: "conversation agent", Source: "Chat about a hiring decision, " + now.AddDate(0, 0, -1).Format("Jan 2"), IdeaTitle: "Reasoning from the ground up",
			Prompt: "Before a hiring decision, what does inversion ask you to list first?", Answer: "The ways the hire could fail, so you can avoid them"},
	} {
		if _, err := us.AddFromAgent(ctx, []store.Suggestion{s}, now.AddDate(0, 0, -1)); err != nil {
			return err
		}
	}
	if err := seedMapConnections(ctx, us, now); err != nil {
		return err
	}
	if err := seedDiagramConcepts(ctx, us, now); err != nil {
		return err
	}
	// F14: never the account's email or password, in any log.
	a.Log.InfoContext(ctx, "demo data seeded", "account", "demo")
	return nil
}

// seedDiagramConcepts files three systems concepts that have built-in step
// diagrams under one topic, as the reading agent would. Their cards are
// snoozed to tomorrow, like the map's, so the first day's demo Study queue
// is unchanged; /concepts/{id} and /diagrams show the diagrams at once, and
// tomorrow's Study opens each Queued card in its Learn stage beside one.
func seedDiagramConcepts(ctx context.Context, us *store.UserStore, now time.Time) error {
	const topic, source = "How systems agree", "Designing Data-Intensive Applications"
	cards := []store.Suggestion{
		{IdeaTitle: "TCP three-way handshake", IdeaSummary: "SYN, SYN-ACK, ACK: both sides prove they can send and receive before data flows.",
			Prompt: "What three segments open a TCP connection, in order?", Answer: "SYN, then SYN-ACK, then ACK."},
		{IdeaTitle: "TCP three-way handshake",
			Prompt: "Why does each side of a TCP connection pick a random starting sequence number?", Answer: "So stray segments from an old connection can't be mistaken for the new one."},
		{IdeaTitle: "B-tree node split", IdeaSummary: "A full node splits around its middle key, which moves up into the parent.",
			Prompt: "What happens when an insert overflows a B-tree leaf?", Answer: "It splits around its middle key, which moves up into the parent."},
		{IdeaTitle: "B-tree node split",
			Prompt: "When does a B-tree grow taller?", Answer: "Only when the root itself splits, so every leaf stays at the same depth."},
		{IdeaTitle: "Raft leader election", IdeaSummary: "The first follower to time out asks for votes; a majority makes it leader for the term.",
			Prompt: "How does a Raft follower become a candidate?", Answer: "Its election timer runs out without a heartbeat, so it starts a new term and votes for itself."},
		{IdeaTitle: "Raft leader election",
			Prompt: "Why can't two Raft leaders win the same term?", Answer: "Each node votes once per term and winning needs a majority, and two majorities always overlap."},
	}
	for i := range cards {
		cards[i].Agent, cards[i].Source, cards[i].ParentTitle = "reading agent", source, topic
	}
	_, err := us.AddFromAgent(ctx, cards, now.AddDate(0, 0, -1))
	return err
}

// Keep the new prompts out of the first day's demo Study queue so its
// existing review walkthrough still starts on the same cards.
func seedMapConnections(ctx context.Context, us *store.UserStore, now time.Time) error {
	outline, err := us.Outline(ctx)
	if err != nil {
		return err
	}
	ideas := map[string]int64{}
	for _, idea := range outline {
		if idea.Origin == "starter:mental-models" {
			ideas[idea.Title] = idea.ID
		}
	}
	tomorrow := now.AddDate(0, 0, 1)
	for _, edge := range []struct {
		from, to, title, note, question, answer string
	}{
		{"The razors", "Map and territory", "The cost of a simpler model", "Keep the fewest assumptions that still fit the observations.",
			"What makes a simpler map useful?", "It keeps the details needed for the decision."},
		{"Map and territory", "Odds, payoffs and base rates", "Where a model applies", "A model built on one reference group may fail in another.",
			"What should you check before borrowing a base rate?", "Whether the reference group matches your situation."},
		{"Second-order thinking", "Odds, payoffs and base rates", "Expected consequences", "Weigh each possible consequence by both its likelihood and its impact.",
			"How can you compare uncertain downstream effects?", "Weight each effect by its probability."},
	} {
		material := store.Resource{Kind: "explainer", Title: edge.title, Body: edge.note}
		if err := us.ChangeIdeaConnections(ctx, ideas[edge.from], store.IdeaConnections{Materials: []store.Resource{material}}, now); err != nil {
			return err
		}
		sources, err := us.IdeaResources(ctx, ideas[edge.from])
		if err != nil {
			return err
		}
		var sourceID int64
		for _, source := range sources {
			if source.Title == material.Title {
				sourceID = source.ID
				break
			}
		}
		if sourceID == 0 {
			return fmt.Errorf("demo map: missing source material %q", material.Title)
		}
		ids, err := us.AddFromAgent(ctx, []store.Suggestion{{
			IdeaTitle: edge.from, Prompt: edge.question, Answer: edge.answer, SourceMaterialID: sourceID,
		}}, now)
		if err != nil {
			return err
		}
		if _, err := us.EditItemIdea(ctx, ids[0], edge.question, edge.answer, edge.to, now); err != nil {
			return err
		}
		if err := us.SnoozeItem(ctx, ids[0], tomorrow); err != nil {
			return err
		}
	}
	parent, err := us.AddItem(ctx, store.NewItem{IdeaID: ideas["Second-order thinking"],
		Prompt: "How do you use a premortem to think through second-order effects?",
		Answer: "Imagine the plan failed, work backward to its causes, then examine what each cause would set in motion.",
	}, now)
	if err != nil {
		return err
	}
	cards := []store.BridgeCard{
		{Prompt: "What do you assume at the start of a premortem?", Answer: "That the plan has already failed."},
		{Prompt: "What is a second-order effect?", Answer: "A consequence of a consequence."},
	}
	bridges, err := us.AcceptBridges(ctx, parent, "demo-map-premortem", cards, now)
	if err != nil {
		return err
	}
	if _, err := us.EditItemIdea(ctx, bridges.Bridges[0], cards[0].Prompt, cards[0].Answer, "Reasoning from the ground up", now); err != nil {
		return err
	}
	for _, id := range append(bridges.Bridges, parent) {
		if err := us.SnoozeItem(ctx, id, tomorrow); err != nil {
			return err
		}
	}
	return nil
}
