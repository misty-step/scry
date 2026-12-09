package studio

import "strings"

// Grounding is the first thing a learner sees after "I don't know this yet":
// three plain lines, one plate, a few ready follow-ups and one light check.
type Grounding struct {
	What    string `json:"what"`    // what it is
	Why     string `json:"why"`     // why it matters
	Analogy string `json:"analogy"` // a concrete picture
	// Contrast names the neighbouring idea people most often confuse this
	// one with. Empty when there is none worth naming.
	Contrast string `json:"contrast,omitempty"`
	// Reviewed replies to the three quick follow-ups. Empty for groundings
	// a model wrote: the tutor answers those on demand.
	WhyMore string `json:"why_more,omitempty"`
	Example string `json:"example,omitempty"`
	Compare string `json:"compare,omitempty"`
	// The tutor's three questions, asked one at a time. Probe comes before
	// any explanation. Check asks the learner to use the idea in a fresh
	// case. Devil states a plausible wrong claim for the learner to rebut.
	Probe GroundingCheck `json:"probe"`
	Check GroundingCheck `json:"check"`
	Devil GroundingCheck `json:"devil"`
	// Visual describes the plate for image generation: a scene, no text.
	Visual string  `json:"visual,omitempty"`
	Plate  *Figure `json:"-"`
}

type GroundingCheck struct {
	Question string `json:"question"`
	Expected string `json:"expected"`
}

// CuratedGrounding returns the reviewed grounding and local plate for a
// starter card, matched on the card's own question.
func CuratedGrounding(question string) (Grounding, bool) {
	g, ok := curatedGroundings[groundingKey(question)]
	return g, ok
}

func groundingKey(question string) string {
	// Quote marks vary between typed, imported and starter text; they never
	// distinguish one question from another.
	return strings.Join(strings.Fields(strings.NewReplacer("“", "", "”", "", `"`, "", "’", "'", "‘", "'").Replace(strings.ToLower(question))), " ")
}

func learnPlate(name, alt, caption string) *Figure {
	return &Figure{Asset: "learn-" + name + ".svg", Alt: alt, Caption: caption, Width: 960, Height: 720}
}

var curatedGroundings = map[string]Grounding{
	groundingKey("What does it mean to reason from first principles?"): {
		What:     "Break a problem down to the few things that must be true, then build your answer up from those.",
		Why:      "Copying what was done before also copies its hidden assumptions. Starting from the basics shows which limits are real.",
		Analogy:  "Take a chair apart. From the same legs, seat and pegs you can build the chair again, or a bench nobody has built yet.",
		Contrast: "reasoning by analogy",
		WhyMore:  "Every inherited method carries choices made for old constraints. When you rebuild from basic truths, a constraint that no longer applies never enters the answer.",
		Example:  "A battery pack looks too expensive if you compare it with past pack prices. Add up the metals inside at market price and the materials cost far less, so the gap is manufacturing, which can be redesigned.",
		Compare:  "Reasoning by analogy asks what others did in a similar case and adapts it. First principles asks what must be true here and builds from that. Analogy is faster. First principles finds options analogy cannot reach.",
		Check: GroundingCheck{
			Question: "A team says: “We price it this way because every competitor does.” What would reasoning from first principles ask instead?",
			Expected: "What the product must cost and be worth, worked out from basic facts such as materials, effort and value to the buyer, with the price built up from those instead of copied from competitors.",
		},
		Probe: GroundingCheck{
			Question: "Two cooks want a better soup. One tweaks a famous recipe. The other asks what flavour needs at all: salt, fat, acid, heat. Which cook can invent a soup no recipe describes, and why?",
			Expected: "The second cook, because starting from the basic things that must be true lets you build something new instead of adapting what already exists.",
		},
		Devil: GroundingCheck{
			Question: "A sceptic says: “First principles is a waste of time. The existing way already works, so copy it.” What does that miss?",
			Expected: "Copying also copies old assumptions and limits that may no longer hold. It is fine for routine cases, but only reasoning from basic truths shows which limits are real and finds options nobody has tried.",
		},
		Visual: "Three stages on one ground line, left to right: a finished wooden chair; the same chair taken apart into legs, seat, slats and pegs laid out as a kit; a different small bench newly built from those same parts, in cobalt blue.",
		Plate: learnPlate("first-principles", "A chair, then the same chair taken apart into legs, seat, slats and pegs, then a bench built from those parts.",
			"Same parts, new build: go down to what must be true, then build up."),
	},
	groundingKey("Which mental model solves a problem backwards, by asking what would guarantee failure and then avoiding it?"): {
		What:     "Inversion turns the question around. You list what would guarantee failure, then avoid those things.",
		Why:      "Causes of failure are easier to see and agree on than recipes for success, and removing them does most of the work.",
		Analogy:  "To get through a maze, start at the exit and trace back. The dead ends show themselves first.",
		Contrast: "a premortem",
		WhyMore:  "A short list of fatal mistakes is concrete and checkable. “Do great work” is neither. Avoiding the known ways to fail is the cheaper half of succeeding.",
		Example:  "Planning a talk? Ask what would ruin it: running over time, slides nobody can read, no clear point. Fix those three and the talk is already good.",
		Compare:  "A premortem is inversion applied to one project: imagine it has already failed and write down why. Inversion is the general habit. The premortem is one exercise that uses it.",
		Check: GroundingCheck{
			Question: "You want calmer mornings. What question would inversion have you ask first?",
			Expected: "What would guarantee a chaotic morning, such as sleeping late, hunting for keys or checking the phone first, so that those can be avoided.",
		},
		Probe: GroundingCheck{
			Question: "You are asked how to make a dinner party go well, and you draw a blank. What different question could you ask that is easier to answer?",
			Expected: "What would ruin the party or guarantee it fails, so that those things can be avoided.",
		},
		Devil: GroundingCheck{
			Question: "A sceptic says: “Listing ways to fail is just negative thinking. Plan for success instead.” What does that miss?",
			Expected: "Causes of failure are concrete and easier to spot than recipes for success, and avoiding them is part of planning for success, not the opposite of it.",
		},
		Visual: "A simple square maze seen from above. One cobalt blue line traces the solution backwards from the exit to the entrance. Dead ends are plainly visible.",
		Plate: learnPlate("inversion", "A maze seen from above with one line traced backwards from the exit to the entrance, passing the dead ends.",
			"Start from the end you want to avoid or reach, and trace back."),
	},
	groundingKey("Which razor says that, among explanations that fit the facts, you should prefer the one with the fewest assumptions?"): {
		What:     "Occam's razor: when several explanations fit the facts equally well, start with the one that needs the fewest assumptions.",
		Why:      "Every extra assumption is one more thing that can be wrong, so the simpler account is the safer first bet and the easier one to test.",
		Analogy:  "You hear hoofbeats outside a farm. Think horses before zebras. Both fit the sound, but zebras also need an escaped zoo.",
		Contrast: "Hanlon's razor",
		WhyMore:  "Probabilities multiply. An explanation that needs three things to be true at once is less likely than one that needs a single thing, unless the evidence demands the rest.",
		Example:  "Your phone will not charge. A frayed cable explains it with one assumption. A failed battery, a bad socket and a software fault together also explain it, but need three. Check the cable first.",
		Compare:  "Occam's razor chooses between explanations by counting assumptions. Hanlon's razor is narrower: about people's behaviour, it says to assume carelessness before malice. It is Occam's razor applied to motives.",
		Check: GroundingCheck{
			Question: "The office printer has stopped. Explanation A: it is out of paper. Explanation B: someone disabled it remotely. Which does Occam's razor check first, and why?",
			Expected: "Out of paper, because it explains the facts with the fewest assumptions.",
		},
		Probe: GroundingCheck{
			Question: "Your keys are not on the hook. Either you left them in yesterday's coat, or a thief broke in, took only the keys and locked up again. Which do you check first, and what makes it the better first guess?",
			Expected: "The coat, because that explanation needs far fewer things to be true.",
		},
		Devil: GroundingCheck{
			Question: "A sceptic says: “Occam's razor proves the simplest explanation is always the true one.” What is wrong with that?",
			Expected: "It is a rule for where to start, not a proof. It only chooses among explanations that fit the facts equally well, and a more complex one wins when the evidence needs it.",
		},
		Visual: "Two routes between the same two points. One is a long tangled line passing through many small junctions. The other is a single straight cobalt blue line.",
		Plate: learnPlate("occams-razor", "Two routes join the same two points: a long tangled line through many junctions, and one straight line.",
			"Both routes arrive. One needs far fewer things to go right."),
	},
	groundingKey(`What does the saying "the map is not the territory" warn against?`): {
		What:     "A map is a simplified picture of a place, never the place. The saying warns against treating a model or description as if it were reality.",
		Why:      "Models leave things out and go out of date. Decisions go wrong when you trust the picture over what is in front of you.",
		Analogy:  "The sat-nav says the road continues, but the bridge washed out last night. The screen has not changed. The ground has.",
		Contrast: "“all models are wrong”",
		WhyMore:  "A map earns trust by being right often, and that is exactly when you stop checking it. The error shows up at the edges the map-maker never saw.",
		Example:  "An org chart shows who reports to whom. It does not show who people actually ask for help. Reorganise by the chart alone and you can cut the links that did the work.",
		Compare:  "Korzybski's line is the warning: do not confuse the model with the world. George Box's “all models are wrong, but some are useful” is the working attitude that follows: keep the model, and keep checking where it stops matching.",
		Check: GroundingCheck{
			Question: "A dashboard shows customer satisfaction at 95%, yet the support calls are angry. What does “the map is not the territory” tell you to do?",
			Expected: "Trust what is actually happening over the metric: the dashboard is only a model, so go and look at what customers experience, and question or fix the measure.",
		},
		Probe: GroundingCheck{
			Question: "A hiking map shows a footbridge over a stream. You arrive and the bridge is gone. Which do you believe, the map or your eyes, and what does that say about maps?",
			Expected: "Your eyes. The map is only a simplified and possibly outdated picture of the place, not the place itself.",
		},
		Devil: GroundingCheck{
			Question: "A sceptic says: “If maps can be wrong, models are useless, so ignore them.” What is wrong with that?",
			Expected: "A model is still useful where it matches reality. The point is to keep checking it against the ground and to know its limits, not to throw it away.",
		},
		Visual: "Left: a folded paper map showing a road crossing a river on a bridge, the bridge in cobalt blue. Right: the real landscape, where the same bridge is broken and the road stops at the river.",
		Plate: learnPlate("map-territory", "A paper map shows a road crossing a river on a bridge. Beside it, in the real landscape, the bridge is broken.",
			"The map still shows a bridge. The ground does not."),
	},
}
