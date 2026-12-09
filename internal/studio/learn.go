package studio

import "strings"

// LearnCurated is reviewed Learn-stage copy for one concept: why it
// matters, one concrete analogy and one worked example, plus Socratic
// probes. The card's own answer always supplies "what it is".
type LearnCurated struct {
	Why, Like, Example string
	// Diagnostic and Checks are question/answer pairs; a check's Claim is
	// the confident misconception it asks the learner to weigh.
	Diagnostic []Probe
	Checks     []Probe
	Plate      *Figure
}

type Probe struct{ Claim, Question, Answer string }

// learnPlate is a self-hosted conceptual plate drawn for the Learn stage.
func learnPlate(name, alt, caption string) *Figure {
	return &Figure{Asset: "learn-" + name + ".svg", Alt: alt, Caption: caption, Width: 480, Height: 360}
}

// CuratedLearn finds reviewed Learn copy by concept title, then by its
// top-level topic title. Titles match case-insensitively.
func CuratedLearn(concept, topic string) (LearnCurated, bool) {
	for _, key := range []string{concept, topic} {
		if c, ok := curatedLearn[strings.ToLower(strings.TrimSpace(key))]; ok {
			return c, true
		}
	}
	return LearnCurated{}, false
}

var curatedLearn = map[string]LearnCurated{
	"reasoning from the ground up": {
		Why:     "Copying how things are usually done copies their mistakes too; starting from what must be true shows options nobody tried.",
		Like:    "Like a cook who knows why bread rises rather than one who can only follow the recipe: change the oven or the flour and only the first can adapt.",
		Example: "Battery packs looked too costly to make cheaply. Pricing the raw metals inside one showed the materials were a small share of the price, so the cost lay in how packs were built.",
		Diagnostic: []Probe{
			{Question: "When you copy how something is usually done, what do you carry along with it without checking?", Answer: "Its assumptions and mistakes, which you inherit without testing whether they are true."},
		},
		Checks: []Probe{{
			Claim:    "First-principles thinking means ignoring everything other people already know.",
			Question: "Is that right? What does it actually ask you to drop?",
			Answer:   "No. It keeps verified facts and drops unexamined conventions, then rebuilds from the facts.",
		}},
		Plate: learnPlate("ground-up", "A finished arch on the left is taken apart into its basic blocks, which are rebuilt on the right into a different, sturdier shape.",
			"Break it down to what must be true, then build something new from those parts."),
	},
	"odds, payoffs and base rates": {
		Why:     "A likely small win can be worth less than an unlikely large one; weighing both keeps you from judging a bet by its odds alone.",
		Like:    "Like deciding on an umbrella: a 30% chance of rain is worth acting on if getting wet ruins a suit, not if it only dampens a sleeve.",
		Example: "A $10 ticket with a 1 in 100 chance of $500: 0.01 × $500 = $5 expected back, less than the $10 it costs, so the bet loses money on average.",
		Diagnostic: []Probe{
			{Question: "Why isn't the chance of winning alone enough to tell you whether a bet is worth taking?", Answer: "Because what you win or lose matters too; a likely outcome can be small and an unlikely one large."},
		},
		Checks: []Probe{{
			Claim:    "A bet you win 90% of the time is always a good bet.",
			Question: "Does that hold? What would make it a bad bet?",
			Answer:   "No. If the 10% loss is large enough, probability times payoff can still be negative overall.",
		}},
		Plate: learnPlate("expected-value", "A bet branches into outcomes; each branch multiplies its probability by its payoff, and the products are added into one expected value.",
			"Weight each outcome by its probability, then add them up."),
	},
	"second-order thinking": {
		Why:     "The first effect of a decision is the obvious one; the effects that follow often decide whether it was a good idea.",
		Like:    "Like the story of a cobra bounty: paying for dead snakes led people to breed cobras, so a reward meant to cut their number grew it.",
		Example: "A city widens a road to cut traffic. First effect: faster trips. Second effect: faster trips draw more drivers, and within a few years the road is as crowded as before.",
		Diagnostic: []Probe{
			{Question: "After a decision's first effect, what question should you ask next?", Answer: "And then what? What does that effect cause in turn."},
		},
		Checks: []Probe{{
			Claim:    "If a policy hits its target number, the policy worked.",
			Question: "Is that safe to conclude? What could go wrong?",
			Answer:   "Not necessarily. People can game the number, so the measure improves while the real goal does not.",
		}},
		Plate: learnPlate("second-order", "One decision sends out a first ripple and then wider second and third ripples, with the outer ring marked in blue.",
			"Ask “and then what?”: later ripples often matter more than the first."),
	},
	"nato phonetic alphabet": {
		Why:     "Over a noisy radio or phone line, letters like B, D and P sound alike; one agreed word per letter can't be mistaken for another.",
		Like:    "Like saying “M as in Mike” to someone on a bad phone line, except every operator in the world agrees on the same word.",
		Example: "Spelling the code BD7 over a crackling radio: “Bravo Delta Seven” arrives intact even when static swallows part of each word.",
		Diagnostic: []Probe{
			{Question: "Why spell letters with whole words instead of saying the letters themselves?", Answer: "Letters such as B, D and P sound alike over noise; distinct words cannot be confused."},
		},
		Checks: []Probe{{
			Claim:    "Any word starting with the right letter works just as well.",
			Question: "Is that so? Why agree on one fixed word per letter?",
			Answer:   "No. A fixed shared word is recognised instantly and was chosen to stay distinct across accents and static.",
		}},
		Plate: learnPlate("nato", "A crackling signal blurs the letters B, D and P together; through a clear channel they arrive as three distinct words: Bravo, Delta, Papa.",
			"Distinct code words survive noise that blurs single letters."),
	},
	"spoons and cups": {
		Why:     "US recipes jump between spoons and cups; knowing how the measures nest lets you scale or swap them without a chart.",
		Like:    "Like coins: three teaspoons make a tablespoon the way small coins add up to a larger one, and sixteen tablespoons make a cup.",
		Example: "Halving a recipe that needs 1 tablespoon of oil: you need half a tablespoon, which is 1½ teaspoons.",
		Diagnostic: []Probe{
			{Question: "Which is larger, a teaspoon or a tablespoon?", Answer: "A tablespoon."},
		},
		Checks: []Probe{{
			Claim:    "A tablespoon is twice a teaspoon.",
			Question: "Is that right? How many teaspoons really fit in a tablespoon?",
			Answer:   "No. A tablespoon holds three teaspoons.",
		}},
		Plate: learnPlate("spoons", "Three small teaspoons pour into one tablespoon, and sixteen tablespoons fill one cup.",
			"US measures nest: 3 teaspoons, 1 tablespoon; 16 tablespoons, 1 cup."),
	},
}
