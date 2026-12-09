package deployguard

import (
	"reflect"
	"strings"
	"testing"
	"time"
)

func allowLine(sha string, extra ...string) string {
	return `{"at":"t","repo":"misty-step/scry","allow":true,"sha":"` + sha + `"` + strings.Join(extra, "") + "}\n"
}

func denyLine(sha string) string {
	return `{"repo":"misty-step/scry","allow":false,"sha":"` + sha + `"}` + "\n"
}

func revertLine(from, to string) string {
	return `{"at":"t","repo":"misty-step/scry","event":"revert","sha":"` + from + `","live_sha":"` + to + `"}` + "\n"
}

func TestReadLedgerTracksTheHighWaterMark(t *testing.T) {
	if got := ReadLedger(nil); !reflect.DeepEqual(got, Ledger{}) {
		t.Fatalf("fresh ledger: %+v", got)
	}
	got := ReadLedger([]byte(allowLine("1111111") + denyLine("4444444") + allowLine("2222222") + allowLine("2222222") +
		`{"repo":"misty-step/overmind","allow":true,"sha":"` + strings.Repeat("5", 40) + `"}` + "\n" +
		allowLine("3333333", `,"high_water":{"sha":"2222222","move":"forward"}`) + revertLine("3333333", "2222222") + denyLine("1111111") +
		allowLine("1111111", `,"high_water":{"sha":"2222222","move":"rollback","rollback_signature":"ed25519:`+strings.Repeat("AB", 64)+`"}`)))
	// A spent rollback is recorded by its canonical lowercase identity.
	want := Ledger{HighWater: "1111111", Superseded: []string{"1111111", "2222222", "3333333"}, Rollbacks: []string{"ed25519:" + strings.Repeat("ab", 64)}}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("got %+v, want %+v", got, want)
	}
}

func TestReadLedgerFailsClosedOnATornOrTamperedLine(t *testing.T) {
	for raw, want := range map[string]string{
		allowLine("1111111") + `{"repo":"misty-step/scry","allow":tr`: "line 2 is not newline-terminated",
		allowLine("1111111") + "\n" + allowLine("2222222"):            "line 2 is not a JSON object",
		"garbage\n":                             "line 1 is not a JSON object",
		"[1]\n":                                 "line 1 is not a JSON object",
		"null\n":                                "line 1 is not a JSON object",
		`{"allow":true,"sha":"1111111"}` + "\n": "line 1 names no repo",
		`{"repo":7,"allow":true}` + "\n":        "line 1 names no repo",
		`{"repo":"misty-step/scry","allow":"true","sha":"1111111"}` + "\n": "line 1 records no allow decision",
		`{"repo":"misty-step/scry","sha":"1111111"}` + "\n":                "line 1 records no allow decision",
		allowLine("abc"):          `line 1 allows "abc", not a build SHA`,
		allowLine("ZZZZZZZZ"):     `line 1 allows "ZZZZZZZZ"`,
		revertLine("1111111", ""): "line 1 is not a host revert",
		`{"repo":"misty-step/scry","event":"rollback","sha":"1111111"}` + "\n": "line 1 is not a host revert",
	} {
		got := ReadLedger([]byte(raw))
		if !strings.Contains(got.Problem, want) || got.HighWater != "" {
			t.Errorf("%q: got %+v, want problem %q", raw, got, want)
		}
	}
}

// The fixture deploys 20731235 against base_sha/live a1bddbbb.
func TestHighWaterMarkAllowsBootstrapSameAndForward(t *testing.T) {
	f := newFixture(t)
	for name, c := range map[string]struct {
		ledger string
		move   string
	}{
		"fresh ledger":                {"", "bootstrap"},
		"redeploying the mark":        {allowLine(live) + allowLine("20731235"), "same"},
		"forward from the mark":       {allowLine("cccccccc") + allowLine(live), "forward"},
		"full-SHA mark":               {allowLine(live + strings.Repeat("0", 32)), "forward"},
		"after a host revert to live": {allowLine(live) + allowLine("cccccccc") + revertLine("cccccccc", live), "forward"},
	} {
		d := f.run(nil, Input{Ledger: ReadLedger([]byte(c.ledger))})
		if !d.Allow || d.HighWater.Move != c.move {
			t.Errorf("%s: want ALLOW %s, got %+v %+v", name, c.move, d.HighWater, d.Preconditions)
		}
	}
}

func TestHighWaterMarkDeniesASilentDowngrade(t *testing.T) {
	f := newFixture(t)
	for name, c := range map[string]struct {
		ledger, live, want string
		mutate             func(*Attestation)
	}{
		"replay of a superseded build":  {allowLine("20731235") + allowLine(live), live, "silent_downgrade: 20731235 was deployed and then superseded a1bddbbb", nil},
		"replay after a host revert":    {allowLine(live) + allowLine("20731235") + revertLine("20731235", live), live, "20731235 was deployed and then superseded a1bddbbb", nil},
		"stale attestation":             {allowLine(live) + allowLine("cccccccc"), "cccccccc", "attested base_sha " + live + strings.Repeat("0", 32) + " is not the high-water mark (a stale attestation) cccccccc", nil},
		"host moved without the ledger": {allowLine("cccccccc"), live, `live build "a1bddbbb" is not the high-water mark cccccccc`, nil},
		"no live build":                 {allowLine(live), "-", `live build "" is not the high-water mark`, nil},
		"no base_sha":                   {allowLine(live), live, "no base_sha cannot be proven newer", func(a *Attestation) { a.BaseSHA = "" }},
	} {
		in := Input{Ledger: ReadLedger([]byte(c.ledger)), LiveSHA: c.live, Promotion: f.promo(nil)}
		if c.live == "-" {
			in.LiveSHA = ""
			d := Evaluate(Input{Attestation: sign(t, AttestationDomain, evidence(), f.witness), SHA: sha[:8], BinarySHA256: binHash,
				WitnessKey: f.witness.pub, OwnerKey: f.owner.pub, Ledger: in.Ledger, Promotion: in.Promotion})
			if d.Allow || !strings.Contains(strings.Join(d.Preconditions, "\n"), c.want) {
				t.Errorf("%s: %+v", name, d.Preconditions)
			}
			continue
		}
		d := f.run(c.mutate, in)
		got := strings.Join(d.Preconditions, "\n")
		if d.Allow || !strings.Contains(got, c.want) || !strings.HasSuffix(got, "(monotonic_high_water); the promotion is not a rollback promotion (rollback: true)") ||
			len(failed(d)) != 6 || d.HighWater.Move != "" {
			t.Errorf("%s: want DENY %q even with an old promotion digest, got %q %+v", name, c.want, got, d.HighWater)
		}
	}
}

func TestOnlyAnUnspentOwnerRollbackFromTheMarkLiftsADowngrade(t *testing.T) {
	f := newFixture(t)
	ledger := allowLine("20731235") + allowLine("cccccccc")
	rollback := func(over map[string]any) []byte {
		return f.promo(merge(map[string]any{"rollback": true, "rollback_from": "cccccccc" + strings.Repeat("c", 32)}, over))
	}
	good := rollback(nil)
	d := f.run(nil, Input{Ledger: ReadLedger([]byte(ledger)), LiveSHA: "cccccccc", Promotion: good})
	if !d.Allow || d.HighWater.Move != "rollback" || d.HighWater.SHA != "cccccccc" || !strings.HasPrefix(d.HighWater.RollbackSignature, "ed25519:") ||
		d.Promotion == nil || !d.Promotion.Rollback {
		t.Fatalf("owner rollback: %+v %+v", d.HighWater, d.Preconditions)
	}
	bare := sign(t, PromotionDomain, map[string]any{"repo": Repo, "sha": sha, "rollback": true, "rollback_from": "cccccccc"}, f.owner)
	if d := f.run(nil, Input{Ledger: ReadLedger([]byte(ledger)), LiveSHA: "cccccccc", Promotion: bare}); d.Allow ||
		len(d.Preconditions) != 0 || !reflect.DeepEqual(failed(d), []string{"owner_promotion_digest"}) {
		t.Errorf("a bare rollback lifts the downgrade but is no UX digest: %+v %v", d.Preconditions, failed(d))
	}
	spent := ledger + allowLine("20731235", `,"high_water":{"sha":"cccccccc","move":"rollback","rollback_signature":"`+string(sigOf(t, good))+`"}`) + allowLine("cccccccc")
	for name, c := range map[string]struct {
		ledger    string
		promotion []byte
		want      string
	}{
		"no promotion":      {ledger, nil, "no owner-signed rollback promotion"},
		"plain digest":      {ledger, f.promo(nil), "not a rollback promotion"},
		"rollback string":   {ledger, rollback(map[string]any{"rollback": "true"}), "not a rollback promotion"},
		"witness signed":    {ledger, sign(t, PromotionDomain, map[string]any{"repo": Repo, "sha": sha, "rollback": true, "rollback_from": "cccccccc"}, f.witness), "signature does not verify"},
		"other build":       {ledger, rollback(map[string]any{"sha": "bbbbbbbb" + strings.Repeat("b", 32)}), "not this build"},
		"other repo":        {ledger, rollback(map[string]any{"repo": "misty-step/overmind"}), "not this build"},
		"from another mark": {ledger, rollback(map[string]any{"rollback_from": "a1bddbbb"}), `from "a1bddbbb", not the high-water mark cccccccc`},
		"from nothing":      {ledger, rollback(map[string]any{"rollback_from": ""}), `from "", not the high-water mark`},
		"already used":      {spent, good, "rollback promotion was already used"},
		"unreadable ledger": {ledger + "torn", good, "deploy ledger is unreadable"},
	} {
		d := f.run(nil, Input{Ledger: ReadLedger([]byte(c.ledger)), LiveSHA: "cccccccc", Promotion: c.promotion})
		if got := strings.Join(d.Preconditions, "\n"); d.Allow || !strings.Contains(got, c.want) {
			t.Errorf("%s: want DENY %q, got %q", name, c.want, got)
		}
	}
}

func merge(a, b map[string]any) map[string]any {
	for k, v := range b {
		a[k] = v
	}
	return a
}

func sigOf(t *testing.T, envelope []byte) string {
	t.Helper()
	i := strings.Index(string(envelope), `"signature":"`)
	if i < 0 {
		t.Fatal("no signature")
	}
	rest := string(envelope)[i+len(`"signature":"`):]
	return rest[:strings.Index(rest, `"`)]
}

// legacyLine is the ALLOW live scry-prod's /srv/scry/deploy-guard.jsonl
// already holds, as the pre-fix guard (#599) wrote it: no high_water field,
// no sequence, no event, and a short live_sha beside a full sha.
const legacyLine = `{"at":"2026-12-09T06:52:50Z","repo":"misty-step/scry","live_sha":"2073123","allow":true,` +
	`"sha":"9011360623d6413b8da986ce3e2a7fd0afb0515b","base_sha":"207312353d6b0ef5b34cd457908969d88bbb0d44","scope":"attested",` +
	`"preconditions":null,"facts":[{"fact":"zero_401_or_stub","ok":true,"reasons":[]},{"fact":"zero_svg_standins","ok":true,"reasons":[]},` +
	`{"fact":"zero_404_or_5xx","ok":true,"reasons":[]},{"fact":"real_authenticated_browser_walk","ok":true,"reasons":[]},` +
	`{"fact":"clean_build_and_tests","ok":true,"reasons":[]},{"fact":"owner_promotion_digest","ok":true,"reasons":[]}],` +
	`"diff":[{"status":"M","path":"internal/store/store.go","ux":false}],"ux_paths":null,"promotion":null}` + "\n"

func TestLegacyProductionLedgerUpgradesToTheNextForwardDeploy(t *testing.T) {
	const legacySHA, legacyBase = "9011360623d6413b8da986ce3e2a7fd0afb0515b", "207312353d6b0ef5b34cd457908969d88bbb0d44"
	// A legacy DENY line and the legacy ALLOW: the mark is the ALLOW's sha, nothing fails closed.
	ledger := ReadLedger([]byte(`{"at":"2026-12-09T06:40:00Z","repo":"misty-step/scry","live_sha":"2073123","allow":false,"sha":"9011360"}` + "\n" + legacyLine))
	if want := (Ledger{HighWater: legacySHA}); !reflect.DeepEqual(ledger, want) {
		t.Fatalf("legacy ledger: got %+v, want %+v", ledger, want)
	}
	f := newFixture(t)
	const next = "4c1d2e3f5a6b7c8d9e0f1a2b3c4d5e6f7a8b9c0d"
	attest := func(sha, base string) []byte {
		a := evidence()
		a.SHA, a.BaseSHA, a.Build.SHA, a.Tests.SHA, a.Walk.SHA = sha, base, sha, sha, sha
		return sign(t, AttestationDomain, a, f.witness)
	}
	evaluate := func(att []byte, sha, live string, promotion []byte) Decision {
		return Evaluate(Input{Attestation: att, SHA: sha, LiveSHA: live, BinarySHA256: binHash, WitnessKey: f.witness.pub,
			OwnerKey: f.owner.pub, Ledger: ledger, Promotion: promotion})
	}
	// The next forward commit, attested against the legacy mark, whether the host
	// names builds by full or short SHA.
	for _, c := range []struct{ sha, live string }{{next[:7], legacySHA}, {next[:8], legacySHA[:7]}, {next, legacySHA}} {
		d := evaluate(attest(next, legacySHA), c.sha, c.live, nil)
		if !d.Allow || d.HighWater != (HighWater{SHA: legacySHA, Move: "forward"}) {
			t.Errorf("forward from the legacy mark (%s over %s): %+v %+v", c.sha, c.live, d.HighWater, d.Preconditions)
		}
	}
	// Redeploying the legacy build is idempotent; the build before it, attested
	// against its own older base, is a silent downgrade even with an old digest.
	if d := evaluate(attest(legacySHA, legacyBase), legacySHA[:7], legacySHA, f.promo(map[string]any{"sha": legacySHA})); !d.Allow || d.HighWater.Move != "same" {
		t.Errorf("same-SHA redeploy: %+v %+v", d.HighWater, d.Preconditions)
	}
	older := "2073123" + strings.Repeat("5", 33)
	d := evaluate(attest(older, strings.Repeat("1", 40)), "2073123", legacySHA, f.promo(map[string]any{"sha": older}))
	if d.Allow || !strings.Contains(strings.Join(d.Preconditions, "\n"), "silent_downgrade: attested base_sha "+strings.Repeat("1", 40)+" is not the high-water mark (a stale attestation) "+legacySHA) {
		t.Errorf("older build over the legacy mark: %+v", d.Preconditions)
	}
	// After the forward deploy is logged by the new guard, the legacy build is superseded.
	upgraded := ReadLedger(append([]byte(legacyLine), LedgerLine(time.Now(), legacySHA, evaluate(attest(next, legacySHA), next[:7], legacySHA, nil))...))
	if upgraded.Problem == "" {
		t.Fatalf("a line without its newline must fail closed")
	}
	upgraded = ReadLedger(append(append([]byte(legacyLine), LedgerLine(time.Now(), legacySHA, evaluate(attest(next, legacySHA), next[:7], legacySHA, nil))...), '\n'))
	if want := (Ledger{HighWater: next[:7], Superseded: []string{legacySHA}}); !reflect.DeepEqual(upgraded, want) {
		t.Fatalf("legacy + new line: got %+v, want %+v", upgraded, want)
	}
}

func TestMalformedHighWaterOrRollbackMetadataFailsClosed(t *testing.T) {
	sig := "ed25519:" + strings.Repeat("cd", 64)
	hw := func(v string) string { return allowLine("2222222", `,"high_water":`+v) }
	for line, want := range map[string]string{
		hw(`{"sha":"1111111","move":"rollback","rollback_signature":12345}`):                       "line 2: high_water.rollback_signature is not an Ed25519 signature",
		hw(`{"sha":"1111111","move":"rollback"}`):                                                  "line 2: a rollback records no rollback_signature",
		hw(`{"sha":"1111111","move":"rollback","rollback_signature":null}`):                        "rollback_signature is not an Ed25519 signature",
		hw(`{"sha":"1111111","move":"rollback","rollback_signature":""}`):                          "rollback_signature is not an Ed25519 signature",
		hw(`{"sha":"1111111","move":"rollback","rollback_signature":true}`):                        "rollback_signature is not an Ed25519 signature",
		hw(`{"sha":"1111111","move":"rollback","rollback_signature":["` + sig + `"]}`):             "rollback_signature is not an Ed25519 signature",
		hw(`{"sha":"1111111","move":"rollback","rollback_signature":{"s":"` + sig + `"}}`):         "rollback_signature is not an Ed25519 signature",
		hw(`{"sha":"1111111","move":"rollback","rollback_signature":"` + sig[:len(sig)-2] + `"}`):  "rollback_signature is not an Ed25519 signature",
		hw(`{"sha":"1111111","move":"rollback","rollback_signature":"` + sig[8:] + `"}`):           "rollback_signature is not an Ed25519 signature",
		hw(`{"sha":"1111111","move":"rollback","rollback_signature":"` + sig[:len(sig)-1] + `g"}`): "rollback_signature is not an Ed25519 signature",
		hw(`{"sha":"1111111","move":"forward","rollback_signature":"` + sig + `"}`):                "rollback_signature on a move that is not a rollback",
		hw(`12345`):                          "line 2: high_water is not an object",
		hw(`"rollback"`):                     "high_water is not an object",
		hw(`["x"]`):                          "high_water is not an object",
		hw(`true`):                           "high_water is not an object",
		hw(`null`):                           "high_water is not an object",
		hw(`{"sha":"1111111"}`):              "high_water.move  is not a move",
		hw(`{"sha":"1111111","move":""}`):    `high_water.move "" is not a move`,
		hw(`{"sha":"1111111","move":7}`):     "high_water.move 7 is not a move",
		hw(`{"sha":"1111111","move":"up"}`):  `high_water.move "up" is not a move`,
		hw(`{"sha":"xyz","move":"forward"}`): "high_water.sha is not a build SHA",
		hw(`{"sha":7,"move":"forward"}`):     "high_water.sha is not a build SHA",
		`{"repo":"misty-step/scry","allow":false,"sha":"2222222","high_water":{"sha":"1111111","move":"rollback","rollback_signature":7}}` + "\n": "line 2: high_water.rollback_signature is not an Ed25519 signature",
	} {
		l := ReadLedger([]byte(allowLine("1111111") + line))
		if l.HighWater != "" || !strings.Contains(l.Problem, want) {
			t.Errorf("%s: got %+v, want problem %q", line, l, want)
		}
	}
	// What this guard writes is valid: each allowed move, and a denial.
	ok := allowLine("1111111", `,"high_water":{"sha":"","move":"bootstrap"}`) + `{"repo":"misty-step/scry","allow":false,"sha":"4444444","high_water":{"sha":"1111111","move":""}}` + "\n" +
		allowLine("2222222", `,"high_water":{"sha":"1111111","move":"forward"}`) + allowLine("2222222", `,"high_water":{"sha":"2222222","move":"same"}`) +
		allowLine("1111111", `,"high_water":{"sha":"2222222","move":"rollback","rollback_signature":"`+sig+`"}`)
	if got, want := ReadLedger([]byte(ok)), (Ledger{HighWater: "1111111", Superseded: []string{"1111111", "2222222"}, Rollbacks: []string{sig}}); !reflect.DeepEqual(got, want) {
		t.Fatalf("valid lines: got %+v, want %+v", got, want)
	}
	// A deploy over a malformed ledger is denied, even forward from the legacy mark.
	f := newFixture(t)
	if d := f.run(nil, Input{Ledger: ReadLedger([]byte(allowLine(live) + hw(`{"sha":"1111111","move":"rollback","rollback_signature":12345}`)))}); d.Allow ||
		!strings.Contains(strings.Join(d.Preconditions, "\n"), "deploy ledger is unreadable (line 2: high_water.rollback_signature") {
		t.Errorf("malformed ledger: %+v", d.Preconditions)
	}
	// The legacy scry-prod line has no high_water key at all and stays valid.
	if got := ReadLedger([]byte(legacyLine)); got.Problem != "" || got.HighWater != "9011360623d6413b8da986ce3e2a7fd0afb0515b" {
		t.Fatalf("legacy line: %+v", got)
	}
}

func TestASpentRollbackIsSpentInAnyHexCase(t *testing.T) {
	f := newFixture(t)
	good := f.promo(map[string]any{"rollback": true, "rollback_from": "cccccccc"})
	lower := sigOf(t, good)
	respell := func(sig string) []byte { return []byte(strings.Replace(string(good), lower, sig, 1)) }
	hexPart := strings.TrimPrefix(lower, "ed25519:")
	mixed := []byte(hexPart)
	for i := range mixed {
		if i%2 == 1 {
			mixed[i] = strings.ToUpper(string(mixed[i]))[0]
		}
	}
	upper := "ed25519:" + strings.ToUpper(hexPart)
	spellings := map[string][]byte{"lower": good, "upper": respell(upper), "mixed": respell("ed25519:" + string(mixed))}
	if SignatureID(upper) != lower || SignatureID("ed25519:"+strings.Repeat("ab", 63)) != "" || SignatureID("ED25519:"+hexPart) != "" {
		t.Fatal("SignatureID must canonicalize exactly the ed25519:<128 hex> form")
	}
	ledger := allowLine("20731235") + allowLine("cccccccc")
	// Every spelling verifies (hex decodes in either case), and each logs the canonical identity.
	for name, p := range spellings {
		d := f.run(nil, Input{Ledger: ReadLedger([]byte(ledger)), LiveSHA: "cccccccc", Promotion: p})
		if !d.Allow || d.HighWater.Move != "rollback" || d.HighWater.RollbackSignature != lower {
			t.Errorf("%s spelling: %+v %v", name, d.HighWater, d.Preconditions)
		}
	}
	// Whichever spelling was spent, every spelling is spent.
	for spentAs, sp := range spellings {
		spent := ledger + allowLine("20731235", `,"high_water":{"sha":"cccccccc","move":"rollback","rollback_signature":"`+sigOf(t, sp)+`"}`) + allowLine("cccccccc")
		for name, p := range spellings {
			d := f.run(nil, Input{Ledger: ReadLedger([]byte(spent)), LiveSHA: "cccccccc", Promotion: p})
			if d.Allow || !strings.Contains(strings.Join(d.Preconditions, "\n"), "rollback promotion was already used") {
				t.Errorf("spent as %s, replayed as %s: %v", spentAs, name, d.Preconditions)
			}
		}
	}
}

func TestAHostRevertCarryingDecisionMetadataFailsClosed(t *testing.T) {
	base := allowLine("1111111") + allowLine("2222222")
	revert := func(extra string) string {
		return `{"at":"t","repo":"misty-step/scry","event":"revert","sha":"2222222","live_sha":"1111111"` + extra + "}\n"
	}
	for extra, want := range map[string]string{
		`,"high_water":123`:                `line 3: a host revert carries "high_water"`,
		`,"high_water":{"move":"forward"}`: `line 3: a host revert carries "high_water"`,
		`,"high_water":{"sha":"2222222","move":"rollback","rollback_signature":"ed25519:` + strings.Repeat("ab", 64) + `"}`: `carries "high_water"`,
		`,"high_water":null`:  `carries "high_water"`,
		`,"allow":true`:       `carries "allow"`,
		`,"preconditions":[]`: `carries "preconditions"`,
	} {
		l := ReadLedger([]byte(base + revert(extra)))
		if l.HighWater != "" || !strings.Contains(l.Problem, want) {
			t.Errorf("revert with %s: got %+v, want problem %q", extra, l, want)
		}
	}
	for name, line := range map[string]string{
		"event not a string": `{"repo":"misty-step/scry","event":["revert"],"sha":"2222222","live_sha":"1111111"}`,
		"event not revert":   `{"repo":"misty-step/scry","event":"rollback","sha":"2222222","live_sha":"1111111"}`,
		"from not a string":  `{"repo":"misty-step/scry","event":"revert","sha":["2222222"],"live_sha":"1111111"}`,
		"from null":          `{"repo":"misty-step/scry","event":"revert","sha":null,"live_sha":"1111111"}`,
		"to a number":        `{"repo":"misty-step/scry","event":"revert","sha":"2222222","live_sha":1111111}`,
		"to missing":         `{"repo":"misty-step/scry","event":"revert","sha":"2222222"}`,
		"to empty":           `{"repo":"misty-step/scry","event":"revert","sha":"2222222","live_sha":""}`,
		"repo not a string":  `{"repo":["misty-step/scry"],"event":"revert","sha":"2222222","live_sha":"1111111"}`,
		"repo empty":         `{"repo":"","event":"revert","sha":"2222222","live_sha":"1111111"}`,
		"at not a string":    `{"at":1,"repo":"misty-step/scry","event":"revert","sha":"2222222","live_sha":"1111111"}`,
	} {
		if l := ReadLedger([]byte(base + line + "\n")); l.HighWater != "" || l.Problem == "" {
			t.Errorf("%s: got %+v, want a ledger problem", name, l)
		}
	}
	// What record_revert writes moves the mark.
	if l := ReadLedger([]byte(base + revert(""))); l.Problem != "" || l.HighWater != "1111111" {
		t.Fatalf("a clean revert: %+v", l)
	}
}

func TestWrongTypedStringFieldsOnDecisionLinesFailClosed(t *testing.T) {
	for name, line := range map[string]string{
		"sha an array":           `{"repo":"misty-step/scry","allow":true,"sha":["2222222"]}`,
		"sha null":               `{"repo":"misty-step/scry","allow":true,"sha":null}`,
		"denied sha a number":    `{"repo":"misty-step/scry","allow":false,"sha":2222222}`,
		"live_sha an object":     `{"repo":"misty-step/scry","allow":true,"sha":"2222222","live_sha":{"s":"1111111"}}`,
		"live_sha null":          `{"repo":"misty-step/scry","allow":true,"sha":"2222222","live_sha":null}`,
		"base_sha an array":      `{"repo":"misty-step/scry","allow":true,"sha":"2222222","base_sha":["` + strings.Repeat("1", 40) + `"]}`,
		"at a number":            `{"at":5,"repo":"misty-step/scry","allow":true,"sha":"2222222"}`,
		"scope a boolean":        `{"repo":"misty-step/scry","allow":true,"sha":"2222222","scope":true}`,
		"allow a string":         `{"repo":"misty-step/scry","allow":"true","sha":"2222222"}`,
		"allow null":             `{"repo":"misty-step/scry","allow":null,"sha":"2222222"}`,
		"high_water.sha array":   `{"repo":"misty-step/scry","allow":true,"sha":"2222222","high_water":{"sha":["1111111"],"move":"forward"}}`,
		"high_water.sha null":    `{"repo":"misty-step/scry","allow":true,"sha":"2222222","high_water":{"sha":null,"move":"forward"}}`,
		"high_water.move array":  `{"repo":"misty-step/scry","allow":true,"sha":"2222222","high_water":{"sha":"1111111","move":["forward"]}}`,
		"high_water.move null":   `{"repo":"misty-step/scry","allow":false,"sha":"2222222","high_water":{"sha":"1111111","move":null}}`,
		"rollback_signature arr": `{"repo":"misty-step/scry","allow":true,"sha":"2222222","high_water":{"sha":"1111111","move":"rollback","rollback_signature":["ed25519:` + strings.Repeat("ab", 64) + `"]}}`,
	} {
		if l := ReadLedger([]byte(allowLine("1111111") + line + "\n")); l.HighWater != "" || l.Problem == "" {
			t.Errorf("%s: got %+v, want a ledger problem", name, l)
		}
	}
	// Legacy lines: base_sha null (unknown scope) and every field a string; no high_water.
	legacyDeny := `{"at":"2026-12-09T06:40:00Z","repo":"misty-step/scry","live_sha":"","allow":false,"sha":"9011360","base_sha":null,"scope":"no live build to compare (first deploy)","preconditions":null,"facts":[],"diff":null,"ux_paths":null,"promotion":null}` + "\n"
	if l := ReadLedger([]byte(legacyDeny + legacyLine)); l.Problem != "" || l.HighWater != "9011360623d6413b8da986ce3e2a7fd0afb0515b" {
		t.Fatalf("legacy lines: %+v", l)
	}
}
