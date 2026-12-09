// Package deployguard is Scry's deploy authority (Council #1, 2026-12-09):
// facts veto, the owner promotes a digest. A build ships only when a
// witness-signed attestation for its exact SHA and binary proves six
// non-model facts. No model is consulted; every check is an exact join.
//
// The envelopes match overmind's scripts/deploy-guard.mjs byte for byte:
// Ed25519 over domain + "\n" + canonical JSON of the payload without
// "signature", so `node scripts/deploy-guard.mjs sign …` in overmind signs
// what this package verifies.
package deployguard

import (
	"bytes"
	"crypto/ed25519"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"math"
	"regexp"
	"sort"
	"strconv"
	"strings"
)

const (
	AttestationDomain = "misty-deploy-attestation/v1"
	PromotionDomain   = "misty-promotion-digest/v1"
	Repo              = "misty-step/scry"
)

// Facts are the six vetoes, in report order.
var Facts = []string{"zero_401_or_stub", "zero_svg_standins", "zero_404_or_5xx",
	"real_authenticated_browser_walk", "clean_build_and_tests", "owner_promotion_digest"}

// uxDirs are directories a person sees. internal/web renders every page and
// its copy, so handlers count, not only templates and static files.
var uxDirs = map[string]bool{"web": true, "docs": true, "public": true, "app": true,
	"components": true, "static": true, "templates": true}

// IsUXPath reports whether a changed file is part of a deployed UX surface.
func IsUXPath(path string) bool {
	if strings.HasSuffix(path, "_test.go") {
		return false
	}
	dirs := strings.Split(path, "/")
	ux := false
	for _, d := range dirs[:len(dirs)-1] {
		if d == "testdata" {
			return false
		}
		ux = ux || uxDirs[d]
	}
	return ux
}

type Change struct {
	Status string `json:"status"`
	Path   string `json:"path"`
}

// Step counts are pointers so an omitted count is a veto, never a zero.
type Step struct {
	ExitCode     *int   `json:"exit_code"`
	SHA          string `json:"sha"`
	BinarySHA256 string `json:"binary_sha256"`
	Passed       *int   `json:"passed"`
	Failed       *int   `json:"failed"`
	Skipped      bool   `json:"skipped"`
}

type Observation struct {
	Method            string `json:"method"`
	URL               string `json:"url"`
	Status            int    `json:"status"`
	Stub              bool   `json:"stub"`
	Provider          string `json:"provider"`
	ContentType       string `json:"content_type"`
	ProviderRequestID string `json:"provider_request_id"`
}

// Attestation is the witness-signed evidence. BaseSHA is the live build the
// witness diffed against (overmind's base_sha); Changed is that diff. A nil
// slice means the field was omitted or null, which is never read as empty.
type Attestation struct {
	Repo    string   `json:"repo"`
	SHA     string   `json:"sha"`
	BaseSHA string   `json:"base_sha"`
	Changed []Change `json:"changed"`
	Build   Step     `json:"build"`
	Tests   Step     `json:"tests"`
	Walk    struct {
		Browser       string        `json:"browser"`
		Headed        bool          `json:"headed"`
		Authenticated bool          `json:"authenticated"`
		Mode          string        `json:"mode"`
		SHA           string        `json:"sha"`
		Requests      []Observation `json:"requests"`
		Assets        []Observation `json:"assets"`
		ProviderCalls []Observation `json:"provider_calls"`
	} `json:"walk"`
}

type Promotion struct {
	Repo      string `json:"repo"`
	SHA       string `json:"sha"`
	Deck      string `json:"deck"`
	Candidate string `json:"candidate"`
	Decision  string `json:"decision"`
}

// Input is everything the host knows: the build it is asked to install and
// the build that is live now. LiveSHA "" means the diff scope is unknown.
type Input struct {
	Attestation, Promotion []byte
	PathB                  *string
	SHA, LiveSHA           string
	BinarySHA256           string
	WitnessKey, OwnerKey   string
}

type FactResult struct {
	Fact    string   `json:"fact"`
	OK      bool     `json:"ok"`
	Reasons []string `json:"reasons"`
}

// DiffEntry is one attested change, classified.
type DiffEntry struct {
	Status string `json:"status"`
	Path   string `json:"path"`
	UX     bool   `json:"ux"`
}

type Decision struct {
	Allow         bool         `json:"allow"`
	SHA           string       `json:"sha"`
	BaseSHA       *string      `json:"base_sha"`
	Scope         string       `json:"scope"`
	Preconditions []string     `json:"preconditions"`
	Facts         []FactResult `json:"facts"`
	Diff          []DiffEntry  `json:"diff"`
	UXPaths       []string     `json:"ux_paths"`
	Promotion     *Promotion   `json:"promotion"`
	PathBBugfix   string       `json:"path_b_bugfix,omitempty"`
}

// sameSHA accepts the short SHAs Scry's builds are named by.
func sameSHA(full, short string) bool {
	full, short = strings.ToLower(full), strings.ToLower(short)
	return len(short) >= 7 && strings.HasPrefix(full, short)
}

var (
	svg     = regexp.MustCompile(`(?i)image/svg|\.svg(?:[?#]|$)`)
	fullSHA = regexp.MustCompile(`^[0-9a-f]{40}$`)
)

// ScopeProblem says why the attested diff scope can't be trusted, or "" when
// it can: the witness must sign a full base_sha, it must be the live build
// the host is replacing, and the attested diff must be present.
func ScopeProblem(a Attestation, liveSHA string) string {
	switch {
	case !fullSHA.MatchString(a.BaseSHA):
		return "attestation commits to no base_sha"
	case liveSHA == "":
		return "no live build to compare (first deploy)"
	case !sameSHA(a.BaseSHA, liveSHA):
		return fmt.Sprintf("live build %s is not the attested base_sha %s", liveSHA, a.BaseSHA)
	case a.Changed == nil:
		return "attestation records no changed list"
	}
	return ""
}

// Evaluate returns the decision for one deploy. It never errors: anything it
// cannot prove is a veto.
func Evaluate(in Input) Decision {
	reasons := map[string][]string{}
	veto := func(fact, format string, args ...any) {
		reasons[fact] = append(reasons[fact], fmt.Sprintf(format, args...))
	}
	var pre []string
	var a Attestation
	if err := verifyEnvelope(AttestationDomain, in.Attestation, in.WitnessKey, &a); err != nil {
		pre = append(pre, "attestation: "+err.Error())
	}
	if a.Repo != Repo {
		pre = append(pre, fmt.Sprintf("attestation is for %q, not %s", a.Repo, Repo))
	}
	if !sameSHA(a.SHA, in.SHA) {
		pre = append(pre, fmt.Sprintf("attestation is for %q, not %s", a.SHA, in.SHA))
	}
	if a.Build.BinarySHA256 == "" || !strings.EqualFold(a.Build.BinarySHA256, in.BinarySHA256) {
		pre = append(pre, "binary is not the attested build")
	}
	w := a.Walk

	// 1. No 401 and no stand-in: live mode, provider calls succeed, nothing stubbed.
	if w.Mode != "live" {
		veto(Facts[0], "walk ran in mode %q, not live", w.Mode)
	}
	if w.ProviderCalls == nil {
		veto(Facts[0], "walk.provider_calls is missing (record [] when no provider was called)")
	}
	for _, r := range w.Requests {
		if r.Status == 401 {
			veto(Facts[0], "401 on %s %s", r.Method, r.URL)
		}
	}
	for _, c := range w.ProviderCalls {
		if c.Status < 200 || c.Status >= 400 {
			veto(Facts[0], "provider %s answered %d", c.Provider, c.Status)
		}
	}
	for _, group := range [][]Observation{w.Requests, w.ProviderCalls, w.Assets} {
		for _, r := range group {
			if r.Stub {
				veto(Facts[0], "stub response %s%s", r.URL, r.Provider)
			}
		}
	}

	// 2. Generated media is real: raster or video with a provider request ID.
	if w.Assets == nil {
		veto(Facts[1], "walk.assets (media) is missing (record [] when the walk showed no media)")
	}
	for _, asset := range w.Assets {
		if svg.MatchString(asset.ContentType) || svg.MatchString(asset.URL) {
			veto(Facts[1], "SVG stand-in %s", asset.URL)
		}
		if strings.TrimSpace(asset.ProviderRequestID) == "" {
			veto(Facts[1], "asset %s has no provider request ID", asset.URL)
		}
	}

	// 3. Every walked route answered. POST→303→GET→404 ends in a 404 and fails here.
	// Strict schema (overmind parity): every request carries an HTTP status in
	// 100..399. An omitted, null or non-integer status decodes to 0 and is not
	// evidence of an answer; 401 is fact 1's veto.
	if len(w.Requests) == 0 {
		veto(Facts[2], "no walked routes recorded")
	}
	loaded := false
	for _, r := range w.Requests {
		if r.Status == 0 {
			veto(Facts[2], "no status on %s %s", r.Method, r.URL)
		} else if r.Status != 401 && (r.Status < 100 || r.Status >= 400) {
			veto(Facts[2], "%d on %s %s", r.Status, r.Method, r.URL)
		}
		loaded = loaded || (r.Status >= 200 && r.Status < 300)
	}

	// 4. A headed, signed-in Chrome walk of the running candidate at this SHA.
	if !strings.Contains(strings.ToLower(w.Browser), "chrom") {
		veto(Facts[3], "browser %q is not Chrome", w.Browser)
	}
	if !w.Headed {
		veto(Facts[3], "walk was not headed")
	}
	if !w.Authenticated {
		veto(Facts[3], "walk was not signed in")
	}
	if !sameSHA(w.SHA, in.SHA) {
		veto(Facts[3], "walk ran against %q", w.SHA)
	}
	if !loaded {
		veto(Facts[3], "walk loaded no page")
	}

	// 5. Build and the full suite exited 0 at this SHA, and the suite ran.
	for i, step := range []Step{a.Build, a.Tests} {
		name := []string{"build", "tests"}[i]
		if step.ExitCode == nil || *step.ExitCode != 0 {
			veto(Facts[4], "%s did not exit 0", name)
		}
		if !sameSHA(step.SHA, in.SHA) {
			veto(Facts[4], "%s ran at %q", name, step.SHA)
		}
	}
	if p := a.Tests.Passed; p == nil || *p < 1 {
		veto(Facts[4], "tests.passed is %s, not a count above 0", count(p))
	}
	if f := a.Tests.Failed; f == nil || *f != 0 {
		veto(Facts[4], "tests.failed is %s, not 0", count(f))
	}
	if a.Tests.Skipped {
		veto(Facts[4], "test suite was skipped")
	}

	// 6. A UX change ships only as an owner-promoted digest, or a logged narrow Path B fix.
	// The scope is the witness-attested base_sha diff; anything unproven is unknown scope.
	d := Decision{SHA: in.SHA, Preconditions: pre, Scope: "attested"}
	unknown := ScopeProblem(a, in.LiveSHA)
	var ux []Change
	if unknown == "" {
		d.BaseSHA = &a.BaseSHA
		d.Diff = []DiffEntry{}
		for _, c := range a.Changed {
			d.Diff = append(d.Diff, DiffEntry{c.Status, c.Path, IsUXPath(c.Path)})
			if IsUXPath(c.Path) {
				ux = append(ux, c)
				d.UXPaths = append(d.UXPaths, c.Path)
			}
		}
	} else {
		d.Scope = unknown
	}
	if unknown != "" || len(ux) > 0 {
		scope := fmt.Sprintf("%d UX path(s) changed", len(ux))
		if unknown != "" {
			scope = "unknown diff scope (" + unknown + ")"
		}
		p, why := checkPromotion(in)
		switch {
		case why == "":
			d.Promotion = p
		case in.PathB != nil:
			// Path B is a narrow fix to existing files: every path in the whole
			// diff, UX or not, must be a plain modification.
			var redesign []string
			if unknown != "" {
				redesign = append(redesign, "unknown scope ("+unknown+")")
			}
			for _, c := range d.Diff {
				if c.Status != "M" {
					redesign = append(redesign, c.Status+" "+c.Path)
				}
			}
			if len(redesign) > 0 {
				veto(Facts[5], "Path B allows only edits to existing files: %s", strings.Join(redesign, ", "))
			} else {
				d.PathBBugfix = strings.TrimSpace(*in.PathB)
			}
		default:
			veto(Facts[5], "%s; %s", scope, why)
		}
	}

	d.Allow = len(pre) == 0
	for _, f := range Facts {
		ok := len(pre) == 0 && len(reasons[f]) == 0
		d.Allow = d.Allow && ok
		d.Facts = append(d.Facts, FactResult{Fact: f, OK: ok, Reasons: append([]string{}, reasons[f]...)})
	}
	return d
}

func count(n *int) string {
	if n == nil {
		return "missing"
	}
	return strconv.Itoa(*n)
}

func checkPromotion(in Input) (*Promotion, string) {
	if len(in.Promotion) == 0 {
		return nil, "no Owner Verdict Promotion Digest"
	}
	var p Promotion
	if err := verifyEnvelope(PromotionDomain, in.Promotion, in.OwnerKey, &p); err != nil {
		return nil, "promotion " + err.Error()
	}
	if p.Repo != Repo || !sameSHA(p.SHA, in.SHA) {
		return nil, fmt.Sprintf("promotion is for %s@%s, not this build", p.Repo, p.SHA)
	}
	if p.Decision != "promote" || strings.TrimSpace(p.Deck) == "" || strings.TrimSpace(p.Candidate) == "" {
		return nil, "promotion names no promoted Verdict candidate"
	}
	return &p, ""
}

// verifyEnvelope checks a {...payload, "signature": "ed25519:<hex>"} envelope
// and decodes the payload into out.
func verifyEnvelope(domain string, raw []byte, key string, out any) error {
	if strings.TrimSpace(key) == "" {
		return fmt.Errorf("no trusted public key is configured")
	}
	pub, err := parsePublicKey(key)
	if err != nil {
		return err
	}
	dec := json.NewDecoder(bytes.NewReader(raw))
	dec.UseNumber()
	var env map[string]any
	if err := dec.Decode(&env); err != nil {
		return fmt.Errorf("not a JSON object")
	}
	sig, _ := env["signature"].(string)
	delete(env, "signature")
	sigBytes, err := hex.DecodeString(strings.TrimPrefix(sig, "ed25519:"))
	if !strings.HasPrefix(sig, "ed25519:") || err != nil || len(sigBytes) != ed25519.SignatureSize {
		return fmt.Errorf("signature is missing or malformed")
	}
	msg, err := Canonical(env)
	if err != nil {
		return err
	}
	if !ed25519.Verify(pub, []byte(domain+"\n"+msg), sigBytes) {
		return fmt.Errorf("signature does not verify")
	}
	// encoding/json matches keys case-insensitively (even "ſtatus" for
	// "status"); overmind reads only the exact key. Decode the signed payload
	// with every non-exact key dropped, so {"Status": 200} is no status here
	// too. Shape errors surface as vetoes on zero values.
	exact, _ := json.Marshal(exactKeys(env))
	_ = json.Unmarshal(exact, out)
	return nil
}

var wireKey = regexp.MustCompile(`^[a-z0-9_]+$`)

// exactKeys drops every object key that is not lowercase ASCII, the only
// spelling of a wire field name.
func exactKeys(v any) any {
	switch v := v.(type) {
	case map[string]any:
		out := make(map[string]any, len(v))
		for k, x := range v {
			if wireKey.MatchString(k) {
				out[k] = exactKeys(x)
			}
		}
		return out
	case []any:
		out := make([]any, len(v))
		for i, x := range v {
			out[i] = exactKeys(x)
		}
		return out
	}
	return v
}

var hexKey = regexp.MustCompile(`^(?:ed25519:)?([0-9a-fA-F]{64})$`)

func parsePublicKey(s string) (ed25519.PublicKey, error) {
	s = strings.TrimSpace(s)
	if m := hexKey.FindStringSubmatch(s); m != nil {
		b, _ := hex.DecodeString(m[1])
		return b, nil
	}
	if b, err := base64.StdEncoding.DecodeString(s); err == nil && len(b) == ed25519.PublicKeySize {
		return b, nil
	}
	return nil, fmt.Errorf("trusted key is not an Ed25519 public key")
}

// Sign returns the envelope for payload. Hosts never call it; tests and
// owner tooling do.
func Sign(domain string, payload map[string]any, priv ed25519.PrivateKey) ([]byte, error) {
	msg, err := Canonical(payload)
	if err != nil {
		return nil, err
	}
	env := map[string]any{}
	for k, v := range payload {
		env[k] = v
	}
	env["signature"] = "ed25519:" + hex.EncodeToString(ed25519.Sign(priv, []byte(domain+"\n"+msg)))
	return json.Marshal(env)
}

// Canonical is overmind's canonicalJson: sorted keys, no whitespace,
// JSON.stringify string and number forms.
func Canonical(v any) (string, error) {
	var b strings.Builder
	var write func(any) error
	write = func(v any) error {
		switch x := v.(type) {
		case nil:
			b.WriteString("null")
		case bool:
			b.WriteString(strconv.FormatBool(x))
		case string:
			writeString(&b, x)
		case json.Number:
			f, err := x.Float64()
			if err != nil {
				return err
			}
			return write(f)
		case float64:
			if math.IsInf(x, 0) || math.IsNaN(x) {
				return fmt.Errorf("non-finite number")
			}
			b.WriteString(jsNumber(x))
		case int:
			b.WriteString(strconv.Itoa(x))
		case []any:
			b.WriteByte('[')
			for i, item := range x {
				if i > 0 {
					b.WriteByte(',')
				}
				if err := write(item); err != nil {
					return err
				}
			}
			b.WriteByte(']')
		case map[string]any:
			keys := make([]string, 0, len(x))
			for k := range x {
				keys = append(keys, k)
			}
			sort.Strings(keys)
			b.WriteByte('{')
			for i, k := range keys {
				if i > 0 {
					b.WriteByte(',')
				}
				writeString(&b, k)
				b.WriteByte(':')
				if err := write(x[k]); err != nil {
					return err
				}
			}
			b.WriteByte('}')
		default:
			return fmt.Errorf("unsupported JSON value %T", v)
		}
		return nil
	}
	err := write(v)
	return b.String(), err
}

func jsNumber(f float64) string {
	if f == 0 {
		return "0" // JSON.stringify(-0) === "0"
	}
	if a := math.Abs(f); a == 0 || (a >= 1e-6 && a < 1e21) {
		return strconv.FormatFloat(f, 'f', -1, 64)
	}
	s := strconv.FormatFloat(f, 'e', -1, 64) // 1e-07 → 1e-7, 1e+21 stays
	return strings.Replace(strings.Replace(s, "e-0", "e-", 1), "e+0", "e+", 1)
}

func writeString(b *strings.Builder, s string) {
	b.WriteByte('"')
	for _, r := range s {
		switch r {
		case '"':
			b.WriteString(`\"`)
		case '\\':
			b.WriteString(`\\`)
		case '\b':
			b.WriteString(`\b`)
		case '\f':
			b.WriteString(`\f`)
		case '\n':
			b.WriteString(`\n`)
		case '\r':
			b.WriteString(`\r`)
		case '\t':
			b.WriteString(`\t`)
		default:
			if r < 0x20 {
				fmt.Fprintf(b, `\u%04x`, r)
			} else {
				b.WriteRune(r)
			}
		}
	}
	b.WriteByte('"')
}
