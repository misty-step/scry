package deployguard

import (
	"crypto/ed25519"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"os"
	"reflect"
	"strings"
	"testing"
)

const (
	sha     = "20731235aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
	live    = "a1bddbbb"
	binHash = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
)

type key struct {
	pub  string
	priv ed25519.PrivateKey
}

func newKey(t *testing.T) key {
	t.Helper()
	pub, priv, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	return key{"ed25519:" + hex.EncodeToString(pub), priv}
}

func zero() *int { z := 0; return &z }

func evidence() Attestation {
	var a Attestation
	a.Repo, a.SHA, a.Base = Repo, sha, live+strings.Repeat("0", 32)
	a.Changed = []Change{{"M", "internal/store/store.go"}}
	a.Build = Step{ExitCode: zero(), SHA: sha, BinarySHA256: binHash}
	a.Tests = Step{ExitCode: zero(), SHA: sha, Passed: 1873}
	a.Walk.Browser, a.Walk.Headed, a.Walk.Authenticated, a.Walk.Mode, a.Walk.SHA = "Google Chrome 151", true, true, "live", sha
	a.Walk.Requests = []Observation{{Method: "GET", URL: "/study", Status: 200}, {Method: "POST", URL: "/study/learn/move", Status: 303}}
	a.Walk.Assets = []Observation{{URL: "/media/plate.webp", ContentType: "image/webp", ProviderRequestID: "gen-1"}}
	a.Walk.ProviderCalls = []Observation{{Provider: "openrouter", Status: 200}}
	return a
}

func sign(t *testing.T, domain string, v any, k key) []byte {
	t.Helper()
	raw, _ := json.Marshal(v)
	var m map[string]any
	if err := json.Unmarshal(raw, &m); err != nil {
		t.Fatal(err)
	}
	out, err := Sign(domain, m, k.priv)
	if err != nil {
		t.Fatal(err)
	}
	return out
}

type fixture struct {
	t              *testing.T
	witness, owner key
}

func newFixture(t *testing.T) fixture { return fixture{t, newKey(t), newKey(t)} }

func (f fixture) promo(over map[string]any) []byte {
	p := map[string]any{"repo": Repo, "sha": sha, "deck": "scry-learn-gen3", "candidate": "arm-b",
		"decision": "promote", "promoted_by": "phaedrus", "promoted_at": "2026-12-09T00:00:00Z"}
	for k, v := range over {
		p[k] = v
	}
	return sign(f.t, PromotionDomain, p, f.owner)
}

func (f fixture) run(mutate func(*Attestation), in Input) Decision {
	a := evidence()
	if mutate != nil {
		mutate(&a)
	}
	if in.Attestation == nil {
		in.Attestation = sign(f.t, AttestationDomain, a, f.witness)
	}
	in.SHA, in.BinarySHA256, in.WitnessKey, in.OwnerKey = sha[:8], binHash, f.witness.pub, f.owner.pub
	if in.LiveSHA == "" {
		in.LiveSHA = live
	}
	return Evaluate(in)
}

func failed(d Decision) []string {
	var out []string
	for _, f := range d.Facts {
		if !f.OK {
			out = append(out, f.Fact)
		}
	}
	return out
}

func uxEdit(a *Attestation) {
	a.Changed = append(a.Changed, Change{"M", "internal/web/server.go"})
}

func ptr(s string) *string { return &s }

func TestPassAllowsANonUXDeployWithSixFacts(t *testing.T) {
	d := newFixture(t).run(nil, Input{})
	if !d.Allow || len(d.Facts) != 6 || len(d.UXPaths) != 0 {
		t.Fatalf("want ALLOW with six facts: %+v", d)
	}
}

func TestEachMissingFactDeniesOnThatFactAlone(t *testing.T) {
	f := newFixture(t)
	cases := map[string][]func(*Attestation){
		"zero_401_or_stub": {
			func(a *Attestation) { a.Walk.Mode = "test" },
			func(a *Attestation) {
				a.Walk.Requests = append(a.Walk.Requests, Observation{URL: "/api/judge", Status: 401})
			},
			func(a *Attestation) { a.Walk.ProviderCalls[0].Status = 401 }, // Escape 2: OpenRouter 401
			func(a *Attestation) { a.Walk.Requests[0].Stub = true },
		},
		"zero_svg_standins": {
			func(a *Attestation) {
				a.Walk.Assets = append(a.Walk.Assets, Observation{URL: "/static/learn-nato.svg", ContentType: "image/svg+xml", ProviderRequestID: "x"})
			},
			func(a *Attestation) { a.Walk.Assets[0].ContentType = "image/svg+xml; charset=utf-8" },
			func(a *Attestation) { a.Walk.Assets[0].ProviderRequestID = " " },
		},
		"zero_404_or_5xx": {
			func(a *Attestation) {
				a.Walk.Requests = append(a.Walk.Requests, Observation{URL: "/missing", Status: 404})
			},
			func(a *Attestation) { a.Walk.Requests = append(a.Walk.Requests, Observation{URL: "/api", Status: 503}) },
			// Escape 3: POST → 303 /signin?next=<POST path> → GET → 404.
			func(a *Attestation) {
				a.Walk.Requests = append(a.Walk.Requests, Observation{Method: "GET", URL: "/study/learn/move", Status: 404})
			},
		},
		"real_authenticated_browser_walk": {
			func(a *Attestation) { a.Walk.Headed = false },
			func(a *Attestation) { a.Walk.Authenticated = false },
			func(a *Attestation) { a.Walk.Browser = "curl/8.5" },
			func(a *Attestation) { a.Walk.SHA = "bbbbbbbb" },
			func(a *Attestation) { a.Walk.Requests = []Observation{{URL: "/", Status: 303}} },
		},
		"clean_build_and_tests": {
			func(a *Attestation) { one := 1; a.Build.ExitCode = &one },
			func(a *Attestation) { a.Tests.ExitCode = nil },
			func(a *Attestation) { a.Tests.SHA = "bbbbbbbb" },
			func(a *Attestation) { a.Tests.Passed = 0 },
			func(a *Attestation) { a.Tests.Failed = 1 },
			func(a *Attestation) { a.Tests.Skipped = true },
		},
	}
	for fact, mutations := range cases {
		for i, m := range mutations {
			d := f.run(m, Input{})
			if d.Allow || !reflect.DeepEqual(failed(d), []string{fact}) {
				t.Errorf("%s #%d: want only %s to fail, got %v", fact, i, fact, failed(d))
			}
		}
	}
	d := f.run(func(a *Attestation) { a.Walk.Requests = nil }, Input{})
	if !reflect.DeepEqual(failed(d), []string{"zero_404_or_5xx", "real_authenticated_browser_walk"}) {
		t.Errorf("empty walk: %v", failed(d))
	}
}

func TestUnsignedForgedOrMismatchedAttestationDeniesEveryFact(t *testing.T) {
	f := newFixture(t)
	a := evidence()
	raw, _ := json.Marshal(a)
	tampered := strings.Replace(string(sign(t, AttestationDomain, a, f.witness)), `"passed":1873`, `"passed":1874`, 1)
	other := evidence()
	other.Repo = "misty-step/overmind"
	cases := []struct {
		name string
		in   Input
		want string
	}{
		{"unsigned", Input{Attestation: raw}, "signature is missing"},
		{"owner key signed it", Input{Attestation: sign(t, AttestationDomain, a, f.owner)}, "does not verify"},
		{"wrong domain", Input{Attestation: sign(t, PromotionDomain, a, f.witness)}, "does not verify"},
		{"tampered", Input{Attestation: []byte(tampered)}, "does not verify"},
		{"other repo", Input{Attestation: sign(t, AttestationDomain, other, f.witness)}, "not misty-step/scry"},
	}
	for _, c := range cases {
		d := f.run(nil, c.in)
		if d.Allow || !strings.Contains(strings.Join(d.Preconditions, "\n"), c.want) || len(failed(d)) != 6 {
			t.Errorf("%s: %+v", c.name, d.Preconditions)
		}
	}
	d := f.run(func(a *Attestation) { a.SHA = "bbbbbbbb" }, Input{})
	if d.Allow || !strings.Contains(strings.Join(d.Preconditions, ""), "not 20731235") {
		t.Errorf("wrong sha: %v", d.Preconditions)
	}
	d = f.run(func(a *Attestation) { a.Build.BinarySHA256 = strings.Repeat("0", 64) }, Input{})
	if d.Allow || !strings.Contains(strings.Join(d.Preconditions, ""), "binary is not the attested build") {
		t.Errorf("swapped binary: %v", d.Preconditions)
	}
	in := Input{Attestation: sign(t, AttestationDomain, a, f.witness), SHA: sha, BinarySHA256: binHash, LiveSHA: live}
	if d := Evaluate(in); d.Allow || !strings.Contains(d.Preconditions[0], "no trusted public key") {
		t.Errorf("no key: %v", d.Preconditions)
	}
}

func TestUXDiffWithoutPromotionDigestIsDenied(t *testing.T) {
	f := newFixture(t)
	for name, c := range map[string]struct {
		mutate func(*Attestation)
		live   string
	}{
		"handler copy":        {uxEdit, live},
		"new static plate":    {func(a *Attestation) { a.Changed = []Change{{"A", "internal/web/static/learn-nato.svg"}} }, live},
		"base is not live":    {nil, "cccccccc"},
		"first deploy (none)": {nil, "-"},
	} {
		in := Input{LiveSHA: c.live}
		if c.live == "-" {
			in.LiveSHA = ""
			a := evidence()
			in.Attestation = sign(t, AttestationDomain, a, f.witness)
			in.SHA, in.BinarySHA256, in.WitnessKey = sha, binHash, f.witness.pub
			d := Evaluate(in)
			if d.Allow || !reflect.DeepEqual(failed(d), []string{"owner_promotion_digest"}) {
				t.Errorf("%s: %v", name, failed(d))
			}
			continue
		}
		d := f.run(c.mutate, in)
		if d.Allow || !reflect.DeepEqual(failed(d), []string{"owner_promotion_digest"}) {
			t.Errorf("%s: %v %v", name, failed(d), d.Facts[5].Reasons)
		}
	}
}

func TestUXDiffWithValidPromotionDigestIsAllowed(t *testing.T) {
	f := newFixture(t)
	d := f.run(uxEdit, Input{Promotion: f.promo(nil)})
	if !d.Allow || d.Promotion == nil || d.Promotion.Candidate != "arm-b" || !reflect.DeepEqual(d.UXPaths, []string{"internal/web/server.go"}) {
		t.Fatalf("want ALLOW with promotion: %+v", d)
	}
	if d := f.run(nil, Input{LiveSHA: "cccccccc", Promotion: f.promo(nil)}); !d.Allow {
		t.Errorf("a promoted digest covers unknown scope: %v", d.Facts[5].Reasons)
	}
}

func TestForgedRebuiltOrUndecidedPromotionIsDenied(t *testing.T) {
	f := newFixture(t)
	byWitness := sign(t, PromotionDomain, map[string]any{"repo": Repo, "sha": sha, "deck": "d", "candidate": "c", "decision": "promote"}, f.witness)
	for name, c := range map[string]struct {
		promo []byte
		want  string
	}{
		"witness-signed": {byWitness, "does not verify"},
		"rebuilt sha":    {f.promo(map[string]any{"sha": "dddddddd"}), "not this build"},
		"other repo":     {f.promo(map[string]any{"repo": "misty-step/overmind"}), "not this build"},
		"held":           {f.promo(map[string]any{"decision": "hold"}), "no promoted"},
		"no candidate":   {f.promo(map[string]any{"candidate": ""}), "no promoted"},
		"edited":         {[]byte(strings.Replace(string(f.promo(nil)), "arm-b", "arm-a", 1)), "does not verify"},
	} {
		d := f.run(uxEdit, Input{Promotion: c.promo})
		if d.Allow || !strings.Contains(d.Facts[5].Reasons[0], c.want) {
			t.Errorf("%s: %v", name, d.Facts[5].Reasons)
		}
	}
}

func TestNarrowPathBBugfixIsAllowedAndNamed(t *testing.T) {
	d := newFixture(t).run(uxEdit, Input{PathB: ptr(" P0: lapsed session 404 on Just tell me ")})
	if !d.Allow || d.PathBBugfix != "P0: lapsed session 404 on Just tell me" {
		t.Fatalf("want Path B ALLOW: %+v", d)
	}
}

func TestPathBCannotCarryARedesignOrUnknownScope(t *testing.T) {
	f := newFixture(t)
	for name, c := range map[string]struct {
		mutate func(*Attestation)
		live   string
	}{
		"added UX file": {func(a *Attestation) {
			uxEdit(a)
			a.Changed = append(a.Changed, Change{"A", "internal/web/tutor_panel.go"})
		}, live},
		"deleted UX file": {func(a *Attestation) { a.Changed = []Change{{"D", "internal/web/static/app.css"}} }, live},
		"unknown scope":   {uxEdit, "cccccccc"},
	} {
		d := f.run(c.mutate, Input{LiveSHA: c.live, PathB: ptr("hotfix")})
		if d.Allow || !strings.Contains(d.Facts[5].Reasons[0], "Path B allows only edits") {
			t.Errorf("%s: %+v", name, d.Facts[5])
		}
	}
	if d := f.run(func(a *Attestation) { uxEdit(a); a.Walk.Mode = "test" }, Input{PathB: ptr("hotfix")}); !reflect.DeepEqual(failed(d), []string{"zero_401_or_stub"}) {
		t.Errorf("Path B must not lift a fact veto: %v", failed(d))
	}
}

func TestUXScopeIsDeployedSurfaceDirectories(t *testing.T) {
	for path, want := range map[string]bool{
		"internal/web/server.go": true, "internal/web/static/app.css": true, "web/app.js": true,
		"src/components/Card.tsx": true, "public/logo.png": true,
		"internal/web/server_test.go": false, "internal/web/testdata/page.html": false,
		"internal/store/store.go": false, "deploy/host/scry-deploy": false, "web.md": false,
	} {
		if IsUXPath(path) != want {
			t.Errorf("IsUXPath(%q) != %v", path, want)
		}
	}
}

// The same envelope overmind's `node scripts/deploy-guard.mjs sign` writes
// verifies here, so one owner tool signs for both repos.
func TestVerifiesAnAttestationSignedByOvermindsSigner(t *testing.T) {
	raw, err := os.ReadFile("testdata/overmind-signed-attestation.json")
	if err != nil {
		t.Fatal(err)
	}
	pub, _ := os.ReadFile("testdata/overmind-witness.pub")
	d := Evaluate(Input{Attestation: raw, SHA: "20731235", LiveSHA: "a1bddbbb", BinarySHA256: binHash, WitnessKey: string(pub), PathB: ptr("P0 #598")})
	if !d.Allow {
		t.Fatalf("overmind-signed attestation: %+v", d)
	}
	if d := Evaluate(Input{Attestation: raw, SHA: "20731235", LiveSHA: "a1bddbbb", BinarySHA256: binHash, WitnessKey: newKey(t).pub, PathB: ptr("x")}); d.Allow {
		t.Fatal("another key must not verify it")
	}
}

func TestCanonicalMatchesOvermindWireFormat(t *testing.T) {
	var v any
	dec := json.NewDecoder(strings.NewReader(`{"z":[{"y":"é","b":1},true,null],"2":2,"10":10,"__proto__":{"b":2,"a":1},"n":[1.0,0.5,1e21,1e-7,-0],"s":"\u0001\n\"\\<&>\u2028"}`))
	dec.UseNumber()
	if err := dec.Decode(&v); err != nil {
		t.Fatal(err)
	}
	got, err := Canonical(v)
	want := `{"10":10,"2":2,"__proto__":{"a":1,"b":2},"n":[1,0.5,1e+21,1e-7,0],"s":"\u0001\n\"\\<&>` + "\u2028" + `","z":[{"b":1,"y":"é"},true,null]}`
	if err != nil || got != want {
		t.Fatalf("canonical:\n got %s\nwant %s", got, want)
	}
}
