// Package studio contains the teaching content rendered in a Concept Learning Studio.
package studio

import "strings"

type Lesson struct {
	Intuition string    `json:"intuition"`
	Why       string    `json:"why"`
	Example   string    `json:"example"`
	Steps     [3]string `json:"steps"`
}

type Figure struct {
	Asset, Alt, Caption string
	Width, Height       int
}

// Curated lessons have a reviewed explanation, a worked example and optional local art.
func Curated(title string) (Lesson, *Figure) {
	switch strings.ToLower(strings.TrimSpace(title)) {
	case "montessori & waldorf":
		return Lesson{
				Intuition: "Both approaches give children time to work with their hands. Montessori gives children freedom within a prepared environment. Waldorf early education relies on rhythm, imitation and imaginative play.",
				Why:       "Montessori materials often isolate one skill and give the child a way to notice an error independently. In a Waldorf kindergarten, repeated routines and open-ended materials give children predictable opportunities to imitate, tell stories and transform objects in play.",
				Example:   "In a Montessori room, a child fits cylinders into a block and can see when a cylinder sits too high. In a Waldorf room, a teacher winds wool as part of the morning rhythm, and children use scraps and blocks to make a pretend market.",
				Steps:     [3]string{"Compare the approaches", "See what guides learning", "Visit two classrooms"},
			}, plate("montessori-waldorf", "Wooden geometric materials beside wool, yarn and dried ferns.",
				"Prepared materials for independent work and open-ended materials for imaginative play.")
	case "rex fundamentals":
		return Lesson{
				Intuition: "Think of a coordinated agent workflow as a set of machines with distinct jobs. A coordinator hands off a bounded task, a worker returns an artifact, and a check decides whether the result is ready.",
				Why:       "Explicit inputs and outputs make each stage observable and repeatable. A coordinator can keep a record of what already finished, retry timeouts without repeating completed work and escalate failures with the evidence attached.",
				Example:   "To turn meeting notes into a brief, send the worker a single set of notes and a template. Have a separate check verify that decisions and action owners appear in the source. Save the draft and the check result so a retry can resume at the failed stage.",
				Steps:     [3]string{"Define the handoff", "Make stages observable", "Check the artifact"},
			}, plate("rex-fundamentals", "Three interconnected brass machines arranged around a taller central machine.",
				"Each machine has a distinct job, and its output gives the next stage something to work with.")
	case "nicene creed":
		return Lesson{
				Intuition: "The Nicene Creed organizes a shared confession around the Father, the Son and the Holy Spirit. Its central claim about the Son is that he shares the Father’s divine being.",
				Why:       "Nicaea in 325 used the Greek term homoousios, meaning ‘of the same substance,’ to mark this claim. The form traditionally associated with Constantinople in 381 gives a fuller confession of the Spirit and ends with the Church, baptism, resurrection and the life to come.",
				Example:   "Read the Son’s clauses in order. ‘Begotten, not made’ distinguishes his relation to the Father from the making of creation. ‘Of one substance with the Father’ says what the relation entails. The move to incarnation and resurrection then shifts from who the Son is to what he does.",
				Steps:     [3]string{"Trace the confession", "Unpack the key terms", "Read the Son’s clauses"},
			}, plate("nicene-creed", "A domed church and a row of stone arches beneath circular mosaic designs.",
				"Three articles organize the Creed’s confession of the Father, the Son and the Holy Spirit.")
	case "cognitive & memory science":
		return Lesson{
				Intuition: "Recognition tells you that something looks familiar. Recall tells you whether you can bring it to mind from a cue. Those are different demands on memory.",
				Why:       "Rereading supplies the answer and can make it feel easy. Retrieval practice rehearses finding it, while spacing spreads that practice across occasions. Testing yourself after a delay gives you a better signal about what you can still recall.",
				Example:   "Read that a hippocampal injury can make it hard to form new episodic memories. Close the page and explain that effect from the cue ‘hippocampus.’ Check the answer, then try tomorrow from a new cue: ‘Why can someone remember childhood but struggle to remember yesterday?’",
				Steps:     [3]string{"Separate recall from recognition", "Recall after a delay", "Try a different cue"},
			}, plate("cognitive-memory-science", "An hourglass pours sand into a blue spiral on a paper ground.",
				"Delayed recall reveals which cues still lead to the memory after time has passed.")
	case "vygotsky & scaffolding":
		return Lesson{
				Intuition: "Vygotsky’s zone of proximal development is the gap between what a learner can do alone and what they can do with guidance. Scaffolding is the temporary support that helps them work in that gap.",
				Why:       "A tutor can take on a piece of the task the learner cannot yet manage, freeing them to try the next productive move. The tutor adjusts the help in response to the learner and withdraws it as the learner takes responsibility.",
				Example:   "A learner adds the denominators in 1/3 + 1/6. Sketch two equal-length fraction bars and ask them to count sixths. For 1/4 + 1/8, offer only a reminder to find a common unit. Then ask them to solve a new sum without the sketch or prompt.",
				Steps:     [3]string{"Find the reachable task", "Offer just enough help", "Fade the support"},
			}, plate("vygotsky-scaffolding", "Timber scaffolding supports three unfinished stone arches among evergreen trees.",
				"Support carries the part of the task the learner is still learning to do independently.")
	case "learning science":
		return Lesson{
			Intuition: "Desirable difficulties make practice more effortful in ways that help later recall. Start with a pre-test, ask why a fact is true as you learn it, then use retrieval practice across spaced sessions.",
			Why:       "A pre-test can direct attention to the answer once it appears. Elaborative interrogation links the answer to prior knowledge. Retrieval practice exercises recall, and spacing brings the idea back after some forgetting. The challenge helps when you can make progress and check your answer.",
			Example:   "Before a lesson on tides, predict why there are often two high tides per day. Read the explanation, correct your prediction and ask why the Moon’s pull differs across Earth. Tomorrow, draw both tidal bulges from memory. Check the drawing and try it again a few days later.",
			Steps:     [3]string{"Predict before studying", "Explain the cause", "Recall across days"},
		}, learningPlate()
	case "ozymandias":
		return Lesson{
				Intuition: "Shelley gives a ruler’s boast and the evidence against it in the same scene. A broken statue still declares the ruler’s power while an empty desert stretches around it.",
				Why:       "The traveler’s description frames the inscription, so the reader hears the boast after seeing the ruined face. The sculptor’s rendering of the ruler’s expression survives in fragments even though the works he expected people to admire have vanished.",
				Example:   "Read ‘Look on my Works, ye Mighty, and despair!’ as a command to rival kings. Then read ‘Nothing beside remains.’ The second line makes the same command sound like a warning about what will happen to the rivals’ works as well.",
				Steps:     [3]string{"Picture the ruin", "Find the frame", "Reread the boast"},
			}, plate("ozymandias", "Two fragmentary stone legs and a fallen sculpted face in an empty desert.",
				"The inscription promises enduring power. The landscape supplies the answer.")
	case "systems & agent engineering (2026-11-28)":
		return Lesson{
				Intuition: "An agent is a component of a system with limited time, capacity and permissions. Decide what the system should do under pressure before expanding what the agent can attempt.",
				Why:       "Queues, deadlines and retry budgets bound how one failure affects other requests. Durable state lets work resume after a restart. Monitoring the user-visible outcome alongside latency and saturation shows whether the system is actually doing its job.",
				Example:   "A document-processing agent receives a burst of uploads. Queue jobs with stable IDs, cap concurrent workers and give each tool call a deadline. Record completed attempts so a retry skips finished work, and alert when the age of the oldest queued job exceeds the promised turnaround.",
				Steps:     [3]string{"Set service boundaries", "Watch the system", "Handle a burst"},
			}, plate("systems-agent-engineering", "A lighthouse overlooks paper boats moving through rolling water.",
				"A reliable service gives each unit of work boundaries and a way to report its progress.")
	case "agent & harness engineering":
		return Lesson{
				Intuition: "The model proposes what to do. The harness supplies the tools, state and guardrails that let those proposals become repeatable work.",
				Why:       "A harness controls which actions are available, what evidence comes back and when to stop. Persisted checkpoints let another run pick up the work, while an evaluation against observable outcomes exposes failures a confident summary could hide.",
				Example:   "Give a documentation agent a workspace and a failing link check. It can edit pages and rerun the checker. The harness records the diff and the exit status, stops at a fixed budget and reports success only after the links pass.",
				Steps:     [3]string{"Define the runtime", "Collect verifiable evidence", "Run a bounded task"},
			}, plate("agent-harness-engineering", "A rough stone sits beside geometric wireframes and construction lines.",
				"The harness defines what the model can act on and what evidence counts as finished.")
	case "gettysburg address, opening":
		return Lesson{
				Intuition: "Lincoln opens at the nation’s founding. ‘Four score and seven years ago’ counts 87 years back from 1863 to 1776, bringing the Declaration of Independence into a Civil War dedication.",
				Why:       "The sentence moves from birth to purpose. ‘Brought forth’ and ‘conceived in Liberty’ give the nation a birth story. ‘Dedicated to the proposition that all men are created equal’ makes equality the founding claim that the next sentence puts to a test.",
				Example:   "Using the familiar Bliss text, recall the opening in three units: ‘Four score and seven years ago,’ then the forefathers bringing forth a new nation, then what the nation was conceived in and dedicated to. Compare the wording with your assigned manuscript before practicing it word for word.",
				Steps:     [3]string{"Count back to 1776", "Trace the founding claim", "Recall in three units"},
			}, plate("gettysburg-address", "A lantern and folded papers on a wooden table overlook distant hills.",
				"Lincoln starts with the founding promise of equality before turning to its test in 1863.")
	case "elaborative interrogation":
		return Lesson{
			Intuition: "When you learn a fact, ask yourself why it is true. Answer in your own words by connecting the fact to something you already understand.",
			Why:       "Explaining the cause ties the new fact to knowledge you can already retrieve. A specific, accurate connection gives you another way to recall the fact later.",
			Example:   "A metal spoon feels colder than a wooden one in the same room. Why? Metal carries heat away from your hand faster. What you feel is the rate of heat loss, even when both spoons have the same temperature.",
			Steps:     [3]string{"Read the fact", "Ask why", "Make the link"},
		}, learningPlate()
	case "pre-testing effect":
		return Lesson{
			Intuition: "Try to answer a focused question before you study the answer. Even an incorrect attempt can improve later memory for that material when you study the correction.",
			Why:       "The attempt gives you a specific gap to fill, so the answer is more noticeable when you encounter it. The benefit is clearest for the material you were asked about. Look up the answer soon so you can replace the guess.",
			Example:   "Before reading about pollination, guess how a fig wasp reaches a fig’s flowers. Read the explanation, then tell yourself what your guess missed. Later, close the text and answer the same question from memory.",
			Steps:     [3]string{"Make a prediction", "Study the correction", "Test the new memory"},
		}, learningPlate()
	case "opportunity cost", "scarcity and opportunity cost":
		return Lesson{
			Intuition: "The cost of a choice includes the value of the best alternative you give up by making it.",
			Why:       "Time, money and attention are limited. Comparing a choice with its best available alternative shows the trade-off, even when the choice is free.",
			Example:   "You go to a free concert instead of working a shift that would pay $80. If the shift was your best alternative, the concert's opportunity cost is the $80 you would have earned.",
			Steps:     [3]string{"Make a choice", "Find the alternative", "Value what you give up"},
		}, nil
	}
	return Lesson{}, nil
}

func plate(name, alt, caption string) *Figure {
	return &Figure{Asset: "studio-" + name + ".webp", Alt: alt, Caption: caption, Width: 960, Height: 720}
}

func learningPlate() *Figure {
	return plate("learning-science", "Stepping stones cross a stream toward a path through a birch grove.",
		"Each step asks you to reach a little beyond what comes easily.")
}

// Tutorial is plain text that can be rendered as an interactive worked example.
type Tutorial struct {
	Title       string         `json:"title,omitempty"`
	Why         string         `json:"why,omitempty"`
	Explanation string         `json:"explanation"`
	Simpler     string         `json:"simpler,omitempty"`
	Steps       []TutorialStep `json:"steps"`
}

type TutorialStep struct {
	Label string `json:"label"`
	Body  string `json:"body"`
}
