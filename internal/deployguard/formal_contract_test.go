package deployguard

// The guard against its formal model, formal/deploy_guard.qnt (scry_fixed).
//
//  1. Executable model check: every action sequence of the Quint model (the
//     witness attests, the owner signs a rollback, the host reverts, and any
//     still-valid attestation is replayed with no promotion, an old promotion
//     digest, or any rollback the owner ever signed) up to depth steps, run
//     through the real Evaluate and ReadLedger over a real JSONL ledger with
//     real Ed25519 signatures. noSilentDowngrade must hold for the guard and
//     FAIL for the negative-control mutant: the pre-fix guard, whose ledger was
//     write-only.
//  2. When quint is installed: the model's runs, and Apalache (quint verify,
//     Java 17+) proving scry_fixed and refuting scry_buggy.

import (
	"fmt"
	"os/exec"
	"path/filepath"
	"reflect"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"testing"
	"time"
)

const none = -1 // the pre-guard live build

var versions = []int{0, 1, 2}

func full(v int) string  { return strings.Repeat(strconv.Itoa(v+2), 40) }
func short(v int) string { return full(v)[:8] }

type modelState struct {
	ledger                  []byte
	hwm                     int
	superseded, deployed    []int
	attested, grants, spent []string
	trace                   []string
}

func (s modelState) key() string {
	return fmt.Sprint(s.hwm, s.superseded, s.deployed, s.attested, s.grants, s.spent)
}

func addInt(list []int, v int) []int {
	if slices.Contains(list, v) {
		return list
	}
	out := append(slices.Clone(list), v)
	slices.Sort(out)
	return out
}

func addStr(list []string, v string) []string {
	if slices.Contains(list, v) {
		return list
	}
	out := append(slices.Clone(list), v)
	slices.Sort(out)
	return out
}

type exploration struct {
	counterexample []string
	states         int
	tally          map[string]int
}

type world2 struct {
	f            fixture
	attestations map[string][]byte // "v/base"
	digests      map[int][]byte    // an old plain promotion digest for every build
	grants       map[string][]byte // "from>to" rollback promotions
}

func newModelWorld(t *testing.T) world2 {
	f := newFixture(t)
	w := world2{f: f, attestations: map[string][]byte{}, digests: map[int][]byte{}, grants: map[string][]byte{}}
	for _, v := range versions {
		for _, base := range append([]int{none}, versions...) {
			if base < v {
				a := evidence()
				a.SHA, a.BaseSHA, a.Build.SHA, a.Tests.SHA, a.Walk.SHA = full(v), full(base), full(v), full(v), full(v)
				w.attestations[fmt.Sprintf("%d/%d", v, base)] = sign(t, AttestationDomain, a, f.witness)
			}
		}
		w.digests[v] = f.promo(map[string]any{"sha": full(v)})
		for _, from := range versions {
			if from != v {
				w.grants[fmt.Sprintf("%d>%d", from, v)] = f.promo(map[string]any{"sha": full(v), "rollback": true, "rollback_from": short(from)})
			}
		}
	}
	return w
}

// explore runs breadth-first over the model's actions (or only the given
// trace) and returns the first trace that breaks noSilentDowngrade.
func (w world2) explore(read func([]byte) Ledger, depth int, only []string) exploration {
	res := exploration{tally: map[string]int{}}
	start := modelState{hwm: none}
	seen := map[string]bool{start.key(): true}
	frontier := []modelState{start}
	res.states = 1
	for step := 0; step < depth; step++ {
		var next []modelState
		for _, s := range frontier {
			type move struct {
				action string
				n      modelState
			}
			var moves []move
			for _, v := range versions {
				if v > s.hwm {
					n := s
					n.attested = addStr(s.attested, fmt.Sprintf("%d/%d", v, s.hwm))
					moves = append(moves, move{fmt.Sprintf("witnessAttests(%d)", v), n})
				}
				if s.hwm != none && v != s.hwm {
					n := s
					n.grants = addStr(s.grants, fmt.Sprintf("%d>%d", s.hwm, v))
					moves = append(moves, move{fmt.Sprintf("ownerSignsRollback(%d)", v), n})
				}
				if s.hwm != none && v != s.hwm && slices.Contains(s.deployed, v) {
					// scry-deploy's health-gate revert or scry-rollback: record_revert's line.
					n := s
					n.ledger = append(slices.Clone(s.ledger), fmt.Sprintf(`{"at":"t","repo":"misty-step/scry","event":"revert","sha":"%s","live_sha":"%s"}`+"\n", short(s.hwm), short(v))...)
					n.hwm, n.superseded = v, addInt(s.superseded, s.hwm)
					moves = append(moves, move{fmt.Sprintf("hostRevert(%d)", v), n})
				}
			}
			for _, att := range s.attested {
				var v, base int
				fmt.Sscanf(att, "%d/%d", &v, &base)
				promotions := []string{"", "digest"}
				for _, g := range s.grants {
					if strings.HasSuffix(g, fmt.Sprintf(">%d", v)) {
						promotions = append(promotions, g)
					}
				}
				for _, p := range promotions {
					action := fmt.Sprintf("deploy(%d, %d)", v, base)
					in := Input{Attestation: w.attestations[att], SHA: short(v), LiveSHA: short(s.hwm), BinarySHA256: binHash,
						WitnessKey: w.f.witness.pub, OwnerKey: w.f.owner.pub, Ledger: read(s.ledger)}
					switch p {
					case "":
					case "digest":
						in.Promotion, action = w.digests[v], fmt.Sprintf("deploy(%d, %d, old digest)", v, base)
					default:
						in.Promotion, action = w.grants[p], fmt.Sprintf("deploy(%d, %d, rollback %s)", v, base, p)
					}
					if only != nil && action != only[step] {
						continue
					}
					d := Evaluate(in)
					n := s
					n.ledger = append(append(slices.Clone(s.ledger), LedgerLine(time.Unix(0, 0), short(s.hwm), d)...), '\n')
					if !d.Allow {
						res.tally["deny"]++
						moves = append(moves, move{action, n})
						continue
					}
					res.tally[d.HighWater.Move]++
					// noSilentDowngrade: forward, the same build, or the owner's rollback from the mark it replaced.
					if v < s.hwm && p != fmt.Sprintf("%d>%d", s.hwm, v) {
						res.counterexample = append(slices.Clone(s.trace), action)
						return res
					}
					if d.HighWater.Move == "rollback" {
						n.spent = addStr(s.spent, p)
					}
					if s.hwm != none && s.hwm != v {
						n.superseded = addInt(s.superseded, s.hwm)
					}
					n.hwm, n.deployed = v, addInt(s.deployed, v)
					moves = append(moves, move{action, n})
				}
			}
			for _, m := range moves {
				if only != nil && m.action != only[step] {
					continue
				}
				if strings.HasPrefix(m.action, "hostRevert") {
					res.tally["revert"]++
				}
				if k := m.n.key(); !seen[k] {
					seen[k] = true
					res.states++
					m.n.trace = append(slices.Clone(s.trace), m.action)
					next = append(next, m.n)
				}
			}
		}
		frontier = next
	}
	return res
}

func TestModelCheckTheGuardNeverSilentlyDowngrades(t *testing.T) {
	w := newModelWorld(t)
	res := w.explore(ReadLedger, 7, nil)
	if res.counterexample != nil {
		t.Fatalf("silent downgrade: %s", strings.Join(res.counterexample, " → "))
	}
	// Not vacuous: every kind of ALLOW, and denials, were reached.
	if res.states < 500 {
		t.Fatalf("explored only %d states", res.states)
	}
	for _, move := range []string{"deny", "bootstrap", "same", "forward", "rollback", "revert"} {
		if res.tally[move] == 0 {
			t.Fatalf("no %s decision reached: %v", move, res.tally)
		}
	}
	t.Logf("%d states, decisions %v", res.states, res.tally)
}

func TestNegativeControlThePreFixWriteOnlyLedgerIsKilled(t *testing.T) {
	w := newModelWorld(t)
	writeOnly := func([]byte) Ledger { return Ledger{} }
	// Shortest: two attestations against the same live build; deploy the newer,
	// then replay the older with an old promotion digest covering its stale scope.
	want := []string{"witnessAttests(0)", "witnessAttests(1)", "deploy(1, -1)", "deploy(0, -1, old digest)"}
	if got := w.explore(writeOnly, 6, nil).counterexample; !reflect.DeepEqual(got, want) {
		t.Fatalf("mutant survived or changed: %v", got)
	}
	// Track 6's trace: a superseded release replayed with its old digest.
	replay := []string{"witnessAttests(0)", "deploy(0, -1)", "witnessAttests(1)", "deploy(1, 0)", "deploy(0, -1, old digest)"}
	if got := w.explore(writeOnly, 5, replay).counterexample; !reflect.DeepEqual(got, replay) {
		t.Fatalf("mutant survived the replay: %v", got)
	}
	fixed := w.explore(ReadLedger, 5, replay)
	if fixed.counterexample != nil || !reflect.DeepEqual(fixed.tally, map[string]int{"deny": 1, "bootstrap": 1, "forward": 1}) {
		t.Fatalf("the guard must deny exactly the replay: %v %v", fixed.counterexample, fixed.tally)
	}
}

// quint runs in a temporary directory: Apalache writes _apalache-out/ there.
func quint(t *testing.T, args ...string) (string, error) {
	t.Helper()
	spec, _ := filepath.Abs("../../formal/deploy_guard.qnt")
	cmd := exec.Command("quint", append(args, spec)...)
	cmd.Dir = t.TempDir()
	out, err := cmd.CombinedOutput()
	return string(out), err
}

func TestQuintModelRuns(t *testing.T) {
	if _, err := exec.LookPath("quint"); err != nil {
		t.Skip("quint is not installed")
	}
	for _, main := range []string{"scry_buggy", "scry_fixed"} {
		if out, err := quint(t, "test", "--main="+main); err != nil || !strings.Contains(out, "passing") {
			t.Fatalf("%s: %v\n%s", main, err, out)
		}
	}
}

func TestApalacheProvesTheFixAndRefutesThePreFixGuard(t *testing.T) {
	if _, err := exec.LookPath("quint"); err != nil {
		t.Skip("quint is not installed")
	}
	version, _ := exec.Command("java", "-version").CombinedOutput()
	major := 0
	if m := regexp.MustCompile(`version "(\d+)`).FindSubmatch(version); m != nil {
		major, _ = strconv.Atoi(string(m[1]))
	}
	if major < 17 {
		t.Skip("Apalache needs Java 17+")
	}
	if out, err := quint(t, "verify", "--main=scry_fixed", "--invariant=safety", "--max-steps=8"); err != nil || !strings.Contains(out, "No violation found") {
		t.Fatalf("scry_fixed: %v\n%s", err, out)
	}
	if out, err := quint(t, "verify", "--main=scry_buggy", "--invariant=safety", "--max-steps=8"); err == nil || !strings.Contains(out, "found a counterexample") {
		t.Fatalf("scry_buggy must be refuted: %v\n%s", err, out)
	}
}
