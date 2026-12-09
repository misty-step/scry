package main

import (
	"bytes"
	"crypto/ed25519"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"scry/internal/deployguard"
)

const sha = "20731235"

type world struct {
	dir, bin, attestation, promotion string
	env                              map[string]string
}

// newWorld writes a build, an attestation the witness signed for it, and an
// owner promotion, with the diff from the live build a1bddbbb touching UX.
func newWorld(t *testing.T, edits ...func(payload map[string]any)) world {
	t.Helper()
	dir := t.TempDir()
	wpub, wpriv, _ := ed25519.GenerateKey(rand.Reader)
	opub, opriv, _ := ed25519.GenerateKey(rand.Reader)
	bin := filepath.Join(dir, "scry")
	if err := os.WriteFile(bin, []byte("#!/bin/sh\necho scry\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	sum := sha256.Sum256([]byte("#!/bin/sh\necho scry\n"))
	full := sha + strings.Repeat("a", 32)
	payload := map[string]any{
		"repo": deployguard.Repo, "sha": full, "base_sha": "a1bddbbb" + strings.Repeat("0", 32),
		"changed": []any{map[string]any{"status": "M", "path": "internal/web/server.go"}},
		"build":   map[string]any{"exit_code": 0, "sha": full, "binary_sha256": hex.EncodeToString(sum[:])},
		"tests":   map[string]any{"exit_code": 0, "sha": full, "passed": 1873, "failed": 0},
		"walk": map[string]any{"browser": "Google Chrome 151", "headed": true, "authenticated": true, "mode": "live", "sha": full,
			"requests": []any{map[string]any{"method": "GET", "url": "/study", "status": 200}}, "assets": []any{}, "provider_calls": []any{}},
	}
	for _, edit := range edits {
		edit(payload)
	}
	write := func(name, domain string, p map[string]any, k ed25519.PrivateKey) string {
		raw, err := deployguard.Sign(domain, p, k)
		if err != nil {
			t.Fatal(err)
		}
		path := filepath.Join(dir, name)
		if err := os.WriteFile(path, raw, 0o644); err != nil {
			t.Fatal(err)
		}
		return path
	}
	return world{dir: dir, bin: bin,
		attestation: write("attestation.json", deployguard.AttestationDomain, payload, wpriv),
		promotion: write("promotion.json", deployguard.PromotionDomain, map[string]any{"repo": deployguard.Repo, "sha": full,
			"deck": "scry-learn-gen3", "candidate": "arm-b", "decision": "promote"}, opriv),
		env: map[string]string{"DEPLOY_WITNESS_PUBLIC_KEY": "ed25519:" + hex.EncodeToString(wpub), "DEPLOY_OWNER_PUBLIC_KEY": "ed25519:" + hex.EncodeToString(opub)},
	}
}

func TestGuardCLIAllowsDeniesAndLogsEveryDecision(t *testing.T) {
	w := newWorld(t)
	ledger := filepath.Join(w.dir, "ledger.jsonl")
	run := func(extra ...string) int {
		args := append([]string{"--binary", w.bin, "--sha", sha, "--live-sha", "a1bddbbb", "--attestation", w.attestation, "--ledger", ledger}, extra...)
		return run(args, func(k string) string { return w.env[k] }, &bytes.Buffer{})
	}
	if got := run(); got != 1 {
		t.Fatalf("UX diff without a digest: exit %d, want 1", got)
	}
	if got := run("--promotion", w.promotion); got != 0 {
		t.Fatalf("promoted digest: exit %d, want 0", got)
	}
	if got := run("--path-b-bugfix", "P0 #598"); got != 0 {
		t.Fatalf("Path B: exit %d, want 0", got)
	}
	if got := run("--path-b-bugfix", " "); got != 2 {
		t.Fatalf("blank Path B reason: exit %d, want 2", got)
	}
	// A live build that is not the attested base_sha is unknown scope: Path B can't carry it.
	other := []string{"--binary", w.bin, "--sha", sha, "--live-sha", "cccccccc", "--attestation", w.attestation, "--ledger", ledger, "--path-b-bugfix", "P0"}
	if got := runGuard(other, w.env); got != 1 {
		t.Fatalf("live build is not the attested base: exit %d, want 1", got)
	}
	raw, _ := os.ReadFile(ledger)
	lines := strings.Split(strings.TrimSpace(string(raw)), "\n")
	var allowed, denied struct {
		Allow       bool                    `json:"allow"`
		PathBBugfix string                  `json:"path_b_bugfix"`
		LiveSHA     string                  `json:"live_sha"`
		BaseSHA     *string                 `json:"base_sha"`
		Scope       string                  `json:"scope"`
		Diff        []deployguard.DiffEntry `json:"diff"`
	}
	if len(lines) != 4 || json.Unmarshal([]byte(lines[2]), &allowed) != nil || !allowed.Allow || allowed.PathBBugfix != "P0 #598" ||
		allowed.LiveSHA != "a1bddbbb" || allowed.BaseSHA == nil || allowed.Scope != "attested" || len(allowed.Diff) != 1 || !allowed.Diff[0].UX {
		t.Fatalf("ledger: %s", raw)
	}
	if json.Unmarshal([]byte(lines[3]), &denied) != nil || denied.Allow || denied.BaseSHA != nil || !strings.Contains(denied.Scope, "not the attested base_sha") {
		t.Fatalf("ledger: %s", lines[3])
	}
}

func runGuard(args []string, env map[string]string) int {
	return run(args, func(k string) string { return env[k] }, &bytes.Buffer{})
}

// A walked request without an explicit 100..399 status denies at the CLI,
// even with an owner promotion covering the UX diff.
func TestGuardCLIDeniesAWalkedRequestWithoutAnAnsweredStatus(t *testing.T) {
	for name, edit := range map[string]func(r map[string]any){
		"omitted": func(r map[string]any) { delete(r, "status") },
		"0":       func(r map[string]any) { r["status"] = 0 },
		"403":     func(r map[string]any) { r["status"] = 403 },
		"404":     func(r map[string]any) { r["status"] = 404 },
		"500":     func(r map[string]any) { r["status"] = 500 },
	} {
		w := newWorld(t, func(p map[string]any) {
			walk := p["walk"].(map[string]any)
			r := map[string]any{"method": "GET", "url": "/x", "status": 200}
			edit(r)
			walk["requests"] = append(walk["requests"].([]any), r)
		})
		var out bytes.Buffer
		args := []string{"--binary", w.bin, "--sha", sha, "--live-sha", "a1bddbbb", "--attestation", w.attestation,
			"--promotion", w.promotion, "--ledger", filepath.Join(w.dir, "ledger.jsonl")}
		if got := run(args, func(k string) string { return w.env[k] }, &out); got != 1 || !strings.Contains(out.String(), "zero_404_or_5xx") {
			t.Errorf("status %s: exit %d, want 1 denying zero_404_or_5xx\n%s", name, got, out.String())
		}
	}
}

func TestGuardCLIHelpExitsZero(t *testing.T) {
	for _, args := range [][]string{{"--help"}, {"-h"}, {"-help"}, {"--sha", "x", "--help"}} {
		var out bytes.Buffer
		if got := run(args, func(string) string { return "" }, &out); got != 0 || !strings.Contains(out.String(), "usage: scry-deploy-guard") || !strings.Contains(out.String(), "-live-sha") {
			t.Errorf("%v: exit %d, output %q", args, got, out.String())
		}
	}
	if got := run(nil, func(string) string { return "" }, &bytes.Buffer{}); got != 2 {
		t.Errorf("no arguments: exit %d, want 2", got)
	}
}

type hostEnv struct {
	root      string
	deploy    func(bin string, extra ...string) int
	current   func() string
	untouched func(label string)
}

// newHost stages a host whose live build is a1bddbbb, running the real
// scry-deploy and guard with systemd and the health probe stubbed out.
func newHost(t *testing.T, w world) hostEnv {
	t.Helper()
	for _, tool := range []string{"bash", "flock", "install"} {
		if _, err := exec.LookPath(tool); err != nil {
			t.Skip(tool + " not available")
		}
	}
	guard := filepath.Join(w.dir, "scry-deploy-guard")
	if out, err := exec.Command("go", "build", "-o", guard, ".").CombinedOutput(); err != nil {
		t.Fatalf("build guard: %v\n%s", err, out)
	}
	root := filepath.Join(w.dir, "srv")
	os.MkdirAll(filepath.Join(root, "builds"), 0o755)
	os.WriteFile(filepath.Join(root, "builds", "scry.a1bddbbb"), []byte("old"), 0o755)
	os.Symlink(filepath.Join(root, "builds", "scry.a1bddbbb"), filepath.Join(root, "current"))
	host, _ := filepath.Abs("../../deploy/host")
	// The real library, with systemd and the health probe stubbed out.
	lib := filepath.Join(w.dir, "lib")
	os.MkdirAll(lib, 0o755)
	os.WriteFile(filepath.Join(lib, "scry-lib.sh"), []byte(". "+filepath.Join(host, "scry-lib.sh")+"\n"+
		`switch_to() { ln -sfn "$ROOT/builds/scry.$1" "$ROOT/current"; }`+"\nhealthy() { return 0; }\n"), 0o644)

	deploy := func(bin string, extra ...string) int {
		cmd := exec.Command("bash", append([]string{filepath.Join(host, "scry-deploy"), bin, sha, w.attestation}, extra...)...)
		cmd.Env = append(os.Environ(), "SCRY_DETACHED=1", "SCRY_ROOT="+root, "SCRY_LIB="+lib, "SCRY_GUARD="+guard,
			"DEPLOY_WITNESS_PUBLIC_KEY="+w.env["DEPLOY_WITNESS_PUBLIC_KEY"], "DEPLOY_OWNER_PUBLIC_KEY="+w.env["DEPLOY_OWNER_PUBLIC_KEY"])
		out, err := cmd.CombinedOutput()
		t.Logf("%s", out)
		if ee, ok := err.(*exec.ExitError); ok {
			return ee.ExitCode()
		}
		return 0
	}
	current := func() string { target, _ := os.Readlink(filepath.Join(root, "current")); return filepath.Base(target) }
	untouched := func(label string) {
		t.Helper()
		entries, _ := os.ReadDir(filepath.Join(root, "builds"))
		if current() != "scry.a1bddbbb" || len(entries) != 1 {
			t.Fatalf("%s: host changed: current=%s builds=%d", label, current(), len(entries))
		}
	}
	return hostEnv{root: root, deploy: deploy, current: current, untouched: untouched}
}

// scry-deploy runs the guard on the staged bytes before it installs or
// switches anything, and a denied build leaves the host exactly as it was.
func TestScryDeployInstallsOnlyWhatTheGuardAllows(t *testing.T) {
	w := newWorld(t)
	h := newHost(t, w)
	root, deploy, current, untouched := h.root, h.deploy, h.current, h.untouched

	if got := deploy(w.bin); got != 3 {
		t.Fatalf("UX diff without a digest: exit %d, want 3", got)
	}
	untouched("no digest")
	swapped := filepath.Join(w.dir, "other")
	os.WriteFile(swapped, []byte("#!/bin/sh\necho stand-in\n"), 0o755)
	if got := deploy(swapped, "--promotion", w.promotion); got != 3 {
		t.Fatalf("unattested binary: exit %d, want 3", got)
	}
	untouched("swapped binary")
	if got := deploy(w.bin, "--promotion", w.promotion); got != 0 {
		t.Fatalf("promoted digest: exit %d, want 0", got)
	}
	if current() != "scry."+sha {
		t.Fatalf("current = %s, want scry.%s", current(), sha)
	}
	if good, _ := os.ReadFile(filepath.Join(root, "good.log")); strings.TrimSpace(string(good)) != sha {
		t.Fatalf("good.log = %q", good)
	}
	if ledger, _ := os.ReadFile(filepath.Join(root, "deploy-guard.jsonl")); strings.Count(string(ledger), "\n") != 3 {
		t.Fatalf("ledger lines: %s", ledger)
	}
}

// The caller chooses only --promotion or --path-b-bugfix. Every other guard
// input (the binary, SHA, live SHA, ledger, trust roots) is host-owned, so
// scry-deploy refuses any other argument before the lock, the guard or the
// staged build, and the host is left exactly as it was.
func TestScryDeployRejectsCallerOverridesOfHostOwnedGuardInputs(t *testing.T) {
	w := newWorld(t)
	h := newHost(t, w)
	stand := filepath.Join(w.dir, "stand-in")
	os.WriteFile(stand, []byte("#!/bin/sh\necho stand-in\n"), 0o755)
	key := filepath.Join(w.dir, "attacker.pub")
	os.WriteFile(key, []byte(w.env["DEPLOY_WITNESS_PUBLIC_KEY"]), 0o644)
	for _, c := range []struct {
		bin  string
		args []string
	}{
		{w.bin, []string{"--promotion", w.promotion, "--witness-key", key}},
		{w.bin, []string{"--witness-key", key}},
		{w.bin, []string{"--promotion", w.promotion, "--live-sha", "a1bddbbb"}},
		{w.bin, []string{"--live-sha", sha, "--path-b-bugfix", "P0"}},
		// Go's flag package keeps the last value: a trailing --binary would vouch
		// for the attested build while scry-deploy installs the stand-in.
		{stand, []string{"--promotion", w.promotion, "--binary", w.bin}},
		{w.bin, []string{"--promotion", w.promotion, "--sha", sha + strings.Repeat("a", 32)}},
		{w.bin, []string{"--promotion", w.promotion, "--ledger", os.DevNull}},
		{w.bin, []string{"-promotion", w.promotion}},
		{w.bin, []string{"--promotion=" + w.promotion}},
		{w.bin, []string{"--promotion", w.promotion, "--promotion", w.promotion}},
		{w.bin, []string{"--promotion"}},
		{w.bin, []string{"--promotion", "--live-sha"}},
		{w.bin, []string{"--path-b-bugfix", ""}},
		{w.bin, []string{"--promotion", w.promotion, "extra"}},
	} {
		if got := h.deploy(c.bin, c.args...); got != 64 {
			t.Errorf("%q: exit %d, want 64", c.args, got)
		}
		h.untouched(strings.Join(c.args, " "))
		for _, name := range []string{".lock", "deploy-guard.jsonl", "deploy.log", "good.log", "bad.log"} {
			if _, err := os.Stat(filepath.Join(h.root, name)); err == nil {
				t.Fatalf("%q: host wrote %s", c.args, name)
			}
		}
	}
	// The allowlisted choice still deploys.
	if got := h.deploy(w.bin, "--promotion", w.promotion); got != 0 || h.current() != "scry."+sha {
		t.Fatalf("promoted digest: exit %d, current %s", got, h.current())
	}
}

// signer signs attestations and promotions for any build under one witness and
// one owner key, so a ledger can span several builds.
type signer struct {
	t          *testing.T
	dir, bin   string
	wpriv, opr ed25519.PrivateKey
	env        map[string]string
	n          int
}

func newSigner(t *testing.T) *signer {
	t.Helper()
	dir := t.TempDir()
	wpub, wpriv, _ := ed25519.GenerateKey(rand.Reader)
	opub, opriv, _ := ed25519.GenerateKey(rand.Reader)
	bin := filepath.Join(dir, "scry")
	os.WriteFile(bin, []byte("#!/bin/sh\necho scry\n"), 0o755)
	return &signer{t: t, dir: dir, bin: bin, wpriv: wpriv, opr: opriv,
		env: map[string]string{"DEPLOY_WITNESS_PUBLIC_KEY": "ed25519:" + hex.EncodeToString(wpub), "DEPLOY_OWNER_PUBLIC_KEY": "ed25519:" + hex.EncodeToString(opub)}}
}

func (s *signer) write(domain string, payload map[string]any, key ed25519.PrivateKey) string {
	s.t.Helper()
	raw, err := deployguard.Sign(domain, payload, key)
	if err != nil {
		s.t.Fatal(err)
	}
	s.n++
	path := filepath.Join(s.dir, fmt.Sprintf("signed-%d.json", s.n))
	os.WriteFile(path, raw, 0o644)
	return path
}

// attest signs a non-UX build of full SHA sha, diffed against base.
func (s *signer) attest(full, base string) string {
	sum := sha256.Sum256([]byte("#!/bin/sh\necho scry\n"))
	return s.write(deployguard.AttestationDomain, map[string]any{
		"repo": deployguard.Repo, "sha": full, "base_sha": base,
		"changed": []any{map[string]any{"status": "M", "path": "internal/store/store.go"}},
		"build":   map[string]any{"exit_code": 0, "sha": full, "binary_sha256": hex.EncodeToString(sum[:])},
		"tests":   map[string]any{"exit_code": 0, "sha": full, "passed": 1873, "failed": 0},
		"walk": map[string]any{"browser": "Google Chrome 151", "headed": true, "authenticated": true, "mode": "live", "sha": full,
			"requests": []any{map[string]any{"method": "GET", "url": "/study", "status": 200}}, "assets": []any{}, "provider_calls": []any{}},
	}, s.wpriv)
}

func (s *signer) promote(full string, extra map[string]any) string {
	p := map[string]any{"repo": deployguard.Repo, "sha": full, "deck": "scry-learn-gen3", "candidate": "arm-b", "decision": "promote"}
	for k, v := range extra {
		p[k] = v
	}
	return s.write(deployguard.PromotionDomain, p, s.opr)
}

// The upgrade path on scry-prod: its ledger already holds the pre-fix guard's
// ALLOW for 9011360… (no high_water, no sequence). The next forward build is
// allowed, a replay of an older build is denied, and only the owner rolls back.
func TestGuardCLIUpgradesTheLegacyProductionLedgerAndBlocksSilentDowngrades(t *testing.T) {
	s := newSigner(t)
	const legacy = `{"at":"2026-12-09T06:52:50Z","repo":"misty-step/scry","live_sha":"2073123","allow":true,` +
		`"sha":"9011360623d6413b8da986ce3e2a7fd0afb0515b","base_sha":"207312353d6b0ef5b34cd457908969d88bbb0d44","scope":"attested",` +
		`"preconditions":null,"facts":[{"fact":"zero_401_or_stub","ok":true,"reasons":[]},{"fact":"zero_svg_standins","ok":true,"reasons":[]},` +
		`{"fact":"zero_404_or_5xx","ok":true,"reasons":[]},{"fact":"real_authenticated_browser_walk","ok":true,"reasons":[]},` +
		`{"fact":"clean_build_and_tests","ok":true,"reasons":[]},{"fact":"owner_promotion_digest","ok":true,"reasons":[]}],` +
		`"diff":[{"status":"M","path":"internal/store/store.go","ux":false}],"ux_paths":null,"promotion":null}` + "\n"
	const mark, prev = "9011360623d6413b8da986ce3e2a7fd0afb0515b", "207312353d6b0ef5b34cd457908969d88bbb0d44"
	next, after := "4c1d2e3f"+strings.Repeat("4", 32), "5e6f7a8b"+strings.Repeat("5", 32)
	ledger := filepath.Join(s.dir, "deploy-guard.jsonl")
	os.WriteFile(ledger, []byte(legacy), 0o644)
	guard := func(sha, live, attestation string, extra ...string) (int, string) {
		var out bytes.Buffer
		args := append([]string{"--binary", s.bin, "--sha", sha, "--live-sha", live, "--attestation", attestation, "--ledger", ledger}, extra...)
		return run(args, func(k string) string { return s.env[k] }, &out), out.String()
	}
	last := func() deployguard.Decision {
		raw, _ := os.ReadFile(ledger)
		lines := strings.Split(strings.TrimSpace(string(raw)), "\n")
		var d deployguard.Decision
		json.Unmarshal([]byte(lines[len(lines)-1]), &d)
		return d
	}

	// The build before the legacy mark, with its old digest: the pre-fix guard
	// (a ledger it never read) allows the downgrade; this guard denies it.
	oldAtt, oldDigest := s.attest(prev, strings.Repeat("1", 40)), s.promote(prev, nil)
	blind := filepath.Join(s.dir, "blind.jsonl")
	if got := run([]string{"--binary", s.bin, "--sha", "2073123", "--live-sha", "9011360", "--attestation", oldAtt, "--promotion", oldDigest, "--ledger", blind},
		func(k string) string { return s.env[k] }, &bytes.Buffer{}); got != 0 {
		t.Fatalf("negative control: with no ledger history the replay is allowed (the pre-fix behavior): exit %d", got)
	}
	if got, out := guard("2073123", "9011360", oldAtt, "--promotion", oldDigest); got != 1 || !strings.Contains(out, "silent_downgrade") {
		t.Fatalf("replaying an older build over the legacy mark: exit %d\n%s", got, out)
	}

	// Upgrade: the next forward commit, attested against the legacy mark.
	nextAtt := s.attest(next, mark)
	if got, out := guard(next[:7], "9011360", nextAtt); got != 0 || last().HighWater != (deployguard.HighWater{SHA: mark, Move: "forward"}) {
		t.Fatalf("forward from the legacy mark: exit %d %+v\n%s", got, last().HighWater, out)
	}
	// (Live is now the build itself, not its attested base: unknown scope, so a digest.)
	if got, _ := guard(next[:7], next[:7], nextAtt, "--promotion", s.promote(next, nil)); got != 0 || last().HighWater.Move != "same" {
		t.Fatalf("same-SHA redeploy: exit %d %+v", got, last().HighWater)
	}
	legacyAtt := s.attest(mark, prev)
	if got, out := guard("9011360", next[:7], legacyAtt, "--promotion", s.promote(mark, nil)); got != 1 ||
		!strings.Contains(out, "9011360 was deployed and then superseded 4c1d2e3") {
		t.Fatalf("replaying the superseded legacy build: exit %d\n%s", got, out)
	}
	if got, out := guard(after[:8], next[:7], s.attest(after, mark)); got != 1 || !strings.Contains(out, "a stale attestation") {
		t.Fatalf("an attestation diffed against the superseded mark: exit %d\n%s", got, out)
	}

	// The owner's rollback from the mark, once; it also names the candidate, so
	// it covers the unknown diff scope of a rollback.
	rollback := s.promote(mark, map[string]any{"rollback": true, "rollback_from": next[:7]})
	if got, out := guard("9011360", next[:7], legacyAtt, "--promotion", rollback); got != 0 || last().HighWater.Move != "rollback" {
		t.Fatalf("owner rollback: exit %d\n%s", got, out)
	}
	if got, _ := guard(after[:8], "9011360", s.attest(after, mark)); got != 0 {
		t.Fatalf("forward again from the rolled-back mark: exit %d", got)
	}
	if got, out := guard("9011360", after[:8], legacyAtt, "--promotion", rollback); got != 1 || !strings.Contains(out, "not the high-water mark") {
		t.Fatalf("the spent rollback from an old mark: exit %d\n%s", got, out)
	}

	// A torn last line is an unknown mark; the next decision lands on its own line.
	f, _ := os.OpenFile(ledger, os.O_APPEND|os.O_WRONLY, 0o644)
	f.WriteString(`{"repo":"misty-step/scry","allow":tr`)
	f.Close()
	if got, out := guard(after[:8], after[:8], s.attest(after, mark)); got != 1 || !strings.Contains(out, "deploy ledger is unreadable") {
		t.Fatalf("torn ledger: exit %d\n%s", got, out)
	}
	raw, _ := os.ReadFile(ledger)
	lines := strings.Split(strings.TrimSuffix(string(raw), "\n"), "\n")
	if lines[len(lines)-2] != `{"repo":"misty-step/scry","allow":tr` || !strings.HasPrefix(lines[len(lines)-1], `{"at":`) {
		t.Fatalf("the torn line must stay its own line:\n%s", raw)
	}
}

// scry-deploy's health gate reverts a build that fails /healthz and records
// the revert, so the guard's mark follows the live build: the fix deploys
// forward from it, and the reverted build cannot be replayed.
func TestScryDeployHealthRevertMovesTheHighWaterMarkBack(t *testing.T) {
	s := newSigner(t)
	w := world{dir: s.dir, bin: s.bin, env: s.env}
	h := newHost(t, w)
	lib := filepath.Join(s.dir, "lib", "scry-lib.sh")
	raw, _ := os.ReadFile(lib)
	// Builds named bad* fail the health gate.
	os.WriteFile(lib, append(raw, []byte(`healthy() { case "$(current_sha)" in bad*) return 1;; esac; }`+"\n")...), 0o644)
	host, _ := filepath.Abs("../../deploy/host")
	guard := filepath.Join(s.dir, "scry-deploy-guard")
	deploy := func(sha, attestation string) int {
		cmd := exec.Command("bash", filepath.Join(host, "scry-deploy"), s.bin, sha, attestation)
		cmd.Env = append(os.Environ(), "SCRY_DETACHED=1", "SCRY_ROOT="+h.root, "SCRY_LIB="+filepath.Dir(lib), "SCRY_GUARD="+guard,
			"DEPLOY_WITNESS_PUBLIC_KEY="+s.env["DEPLOY_WITNESS_PUBLIC_KEY"], "DEPLOY_OWNER_PUBLIC_KEY="+s.env["DEPLOY_OWNER_PUBLIC_KEY"])
		out, err := cmd.CombinedOutput()
		t.Logf("%s", out)
		if ee, ok := err.(*exec.ExitError); ok {
			return ee.ExitCode()
		}
		return 0
	}
	good, bad, fix := "c00d0001"+strings.Repeat("1", 32), "bad00002"+strings.Repeat("2", 32), "f1c00003"+strings.Repeat("3", 32)
	if got := deploy(good[:8], s.attest(good, "a1bddbbb"+strings.Repeat("0", 32))); got != 0 || h.current() != "scry."+good[:8] {
		t.Fatalf("first deploy: exit %d current %s", got, h.current())
	}
	badAtt := s.attest(bad, good)
	if got := deploy(bad[:8], badAtt); got != 1 || h.current() != "scry."+good[:8] {
		t.Fatalf("unhealthy build: exit %d current %s, want 1 and back on %s", got, h.current(), good[:8])
	}
	ledger, _ := os.ReadFile(filepath.Join(h.root, "deploy-guard.jsonl"))
	if l := deployguard.ReadLedger(ledger); l.Problem != "" || l.HighWater != good[:8] || !reflect.DeepEqual(l.Superseded, []string{good[:8], bad[:8]}) {
		t.Fatalf("after the revert: %+v\n%s", l, ledger)
	}
	if got := deploy(fix[:8], s.attest(fix, good)); got != 0 || h.current() != "scry."+fix[:8] {
		t.Fatalf("the fix, attested against the reverted-to build: exit %d current %s", got, h.current())
	}
	if got := deploy(bad[:8], badAtt); got != 3 || h.current() != "scry."+fix[:8] {
		t.Fatalf("replaying the reverted build: exit %d, want 3", got)
	}
}

// A spent rollback re-encoded in uppercase hex verifies (hex decodes in either
// case) but is still the same signature: the guard logs it canonically and
// denies the replay.
func TestGuardCLIDeniesARollbackReplayedInAnotherHexCase(t *testing.T) {
	s := newSigner(t)
	ledger := filepath.Join(s.dir, "deploy-guard.jsonl")
	guard := func(sha, live, attestation string, extra ...string) (int, string) {
		var out bytes.Buffer
		args := append([]string{"--binary", s.bin, "--sha", sha, "--live-sha", live, "--attestation", attestation, "--ledger", ledger}, extra...)
		return run(args, func(k string) string { return s.env[k] }, &out), out.String()
	}
	one, two := "c0de0001"+strings.Repeat("1", 32), "c0de0002"+strings.Repeat("2", 32)
	oneAtt := s.attest(one, "a1bddbbb"+strings.Repeat("0", 32))
	if got, out := guard(one[:8], "a1bddbbb", oneAtt); got != 0 {
		t.Fatalf("bootstrap: %d\n%s", got, out)
	}
	twoAtt := s.attest(two, one)
	if got, out := guard(two[:8], one[:8], twoAtt); got != 0 {
		t.Fatalf("forward: %d\n%s", got, out)
	}
	rollback := s.promote(one, map[string]any{"rollback": true, "rollback_from": two[:8]})
	raw, _ := os.ReadFile(rollback)
	var env map[string]any
	json.Unmarshal(raw, &env)
	sig := env["signature"].(string)
	upper := filepath.Join(s.dir, "upper.json")
	os.WriteFile(upper, []byte(strings.Replace(string(raw), sig, "ed25519:"+strings.ToUpper(strings.TrimPrefix(sig, "ed25519:")), 1)), 0o644)
	if got, out := guard(one[:8], two[:8], oneAtt, "--promotion", upper); got != 0 {
		t.Fatalf("the uppercase spelling is a valid rollback: %d\n%s", got, out)
	}
	if l := deployguard.ReadLedger(mustRead(t, ledger)); !reflect.DeepEqual(l.Rollbacks, []string{sig}) {
		t.Fatalf("logged %v, want the canonical %s", l.Rollbacks, sig)
	}
	// The owner moves the mark back to two; the one→… rollback from two must stay spent.
	back := s.promote(two, map[string]any{"rollback": true, "rollback_from": one[:8]})
	if got, out := guard(two[:8], one[:8], twoAtt, "--promotion", back); got != 0 {
		t.Fatalf("owner moves the mark back: %d\n%s", got, out)
	}
	for _, p := range []string{rollback, upper} {
		if got, out := guard(one[:8], two[:8], oneAtt, "--promotion", p); got != 1 || !strings.Contains(out, "rollback promotion was already used") {
			t.Fatalf("replay %s: %d\n%s", filepath.Base(p), got, out)
		}
	}
}

func mustRead(t *testing.T, path string) []byte {
	t.Helper()
	raw, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	return raw
}
