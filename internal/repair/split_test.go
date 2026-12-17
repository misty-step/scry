package repair

import "testing"

func TestStory_SPLIT1_AutomaticEditsPreserveContent(t *testing.T) {
	original := Card{"Who wrote Middlemarch, and in which century was it published?", "George Eliot. The nineteenth century."}
	p := Split{Card{"Who wrote Middlemarch?", "George Eliot."}, Card{"In which century was Middlemarch published?", "The nineteenth century."}, "An author and a publication date are separate facts."}
	if !p.Valid(original) || !p.Extractive(original) {
		t.Fatal("lossless extraction rejected")
	}
	for _, q := range []string{original.Question, "Who   WROTE Middlemarch?", "  ", "[…]"} {
		bad := p
		bad.Second.Question = q
		if bad.Valid(original) {
			t.Errorf("unsafe second question %q", q)
		}
	}
	for _, a := range []string{"The 19th century.", "The nineteenth century, in England.", "Nineteenth."} {
		changed := p
		changed.Second.Answer = a
		if changed.Extractive(original) {
			t.Errorf("unattested wording %q", a)
		}
	}
	// A real false positive from the starter evaluation. Both property names
	// were supplied to the learner, inverting the direction of recall.
	good := Card{"Which two properties define a public good?", "Non-rivalry and non-excludability."}
	inverted := Split{Card{"What does non-rivalry mean?", "Non-rivalry."}, Card{"What does non-excludability mean?", "Non-excludability."}, "Two definitions."}
	if inverted.Extractive(good) {
		t.Fatal("new cues must require review")
	}
}
