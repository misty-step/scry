package exact

import (
	"strings"
	"testing"
)

const line1 = "I believe in one God, the Father Almighty,"

func kinds(r Result) string {
	var b []string
	for _, o := range r.Ops {
		b = append(b, string(o.Kind))
	}
	return strings.Join(b, " ")
}

func TestPerfectIgnoresCaseAndPunctuation(t *testing.T) {
	r := Diff(line1, "i believe in one god the father almighty")
	if !r.Perfect() || r.Verdict() != "right" || r.Why() != "Word for word." {
		t.Fatalf("got %+v %q", r, r.Why())
	}
}

func TestOneMissingOneSwapped(t *testing.T) {
	// "one" is left out; "Lord" stands where "Father" belongs.
	r := Diff(line1, "I believe in God, the Lord Almighty")
	if r.Missing != 1 || r.Swapped != 1 || r.Extra != 0 {
		t.Fatalf("counts %+v", r)
	}
	if got := r.Why(); got != "One word missing, one swapped." {
		t.Fatalf("why = %q", got)
	}
	if got := kinds(r); got != "same same same missing same same wrong same" {
		t.Fatalf("ops = %s", got)
	}
	for _, o := range r.Ops {
		if o.Kind == Wrong && (o.Word != "Lord" || o.Fix != "Father") {
			t.Fatalf("swap = %+v", o)
		}
		if o.Kind == Missing && o.Word != "one" {
			t.Fatalf("missing = %+v", o)
		}
	}
	if r.Verdict() != "missed" {
		t.Fatalf("verdict = %s", r.Verdict())
	}
}

func TestExtraAndMissed(t *testing.T) {
	r := Diff("Alfa Bravo Charlie", "Alfa really Bravo Charlie")
	if r.Extra != 1 || r.Why() != "One extra word." {
		t.Fatalf("%+v %q", r, r.Why())
	}
	r = Diff(line1, "something else entirely")
	if r.Verdict() != "missed" {
		t.Fatalf("verdict = %s (%+v)", r.Verdict(), r)
	}
	r = Diff(line1, "")
	if r.Missing != 8 || r.Why() != "Eight words missing." || r.Verdict() != "missed" {
		t.Fatalf("%+v %q", r, r.Why())
	}
	r = Diff("a b c d", "a x y d z")
	if r.Why() != "Two words swapped, one extra." {
		t.Fatalf("why = %q", r.Why())
	}
}

func TestAcceptedFolding(t *testing.T) {
	for _, answer := range []string{"DONT stop", "Don't stop!", "DON’T stop."} {
		r := Diff("Don't stop.", answer)
		if r.Missing+r.Swapped+r.Extra != 0 {
			t.Fatal(r)
		}
	}
	r := Diff("Don't stop.", "don't go")
	if r.Swapped != 1 || len(r.Ops) != 2 {
		t.Fatal(r)
	}
}

func TestExact_KeepNumericSignsAndSeparators(t *testing.T) {
	for _, pair := range [][2]string{
		{"3.14", "314"}, {"-3", "3"}, {"Take 1/4 cup", "Take 14 cup"},
		{"Meet at 12:30.", "Meet at 1230."}, {"(.5)", "5"}, {"-.5", ".5"}, {"5%", "5"},
	} {
		if r := Diff(pair[0], pair[1]); r.Verdict() != "missed" || r.Swapped != 1 {
			t.Errorf("%q accepted as %q or wrong diff: %+v", pair[1], pair[0], r)
		}
	}
	if r := Diff("“It’s -3.14,” she said.", "its -3.14 she said"); !r.Perfect() {
		t.Errorf("prose punctuation should still fold: %+v", r)
	}
}

func TestExact_UnicodeEquivalenceKeepsOriginalSpelling(t *testing.T) {
	if r := Diff("E\u0301cole!", "école"); !r.Perfect() || r.Ops[0].Word != "E\u0301cole!" {
		t.Fatalf("equivalent accent or original text lost: %+v", r)
	}
	if r := Diff("école", "ecole"); r.Perfect() {
		t.Fatal("dropping an accent changes the word")
	}
}

func TestExact_PunctuationOnlyTargetRequiresLiteralAnswer(t *testing.T) {
	if r := Diff("...", ""); r.Missing != 1 || r.Verdict() != "missed" || r.Ops[0].Word != "..." {
		t.Errorf("blank reply: %+v", r)
	}
	if Diff("...", "…").Perfect() || !Diff("...", "...").Perfect() {
		t.Fatal("a punctuation-only target must match literally")
	}
}
