package main

import (
	"bytes"
	"crypto/ed25519"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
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
