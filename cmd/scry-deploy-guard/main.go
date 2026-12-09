// scry-deploy-guard decides whether scry-deploy may install a build. It reads
// trusted keys from DEPLOY_WITNESS_PUBLIC_KEY and DEPLOY_OWNER_PUBLIC_KEY,
// reads the ledger's high-water mark, appends every decision to the ledger,
// and exits 0 only on ALLOW.
//
//	scry-deploy-guard --binary <file> --sha <sha> --live-sha <sha|""> --attestation <file>
//	                  [--promotion <file> | --path-b-bugfix "<reason>"] [--ledger <file>]
//
// --live-sha must match the base_sha the witness signed; otherwise the diff
// scope is unknown and only a promotion digest can allow the build. Once the
// ledger holds an ALLOW, a build that is superseded, or whose base_sha or
// --live-sha is not the ledger's latest ALLOW, is a silent downgrade that only
// an owner-signed --promotion {rollback: true, rollback_from: <mark>} lifts.
package main

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
	"time"

	"scry/internal/deployguard"
)

func main() { os.Exit(run(os.Args[1:], os.Getenv, os.Stderr)) }

const usage = "usage: scry-deploy-guard --binary <file> --sha <sha> --live-sha <sha> --attestation <file> [--promotion <file> | --path-b-bugfix <reason>] [--ledger <file>]"

func run(args []string, getenv func(string) string, out io.Writer) int {
	fs := flag.NewFlagSet("scry-deploy-guard", flag.ContinueOnError)
	fs.SetOutput(out)
	fs.Usage = func() {
		fmt.Fprintln(out, usage)
		fmt.Fprintln(out, "Allows a build only when a witness-signed attestation for its SHA, binary and attested base_sha proves six facts. Exit 0 ALLOW, 1 DENY, 2 usage error.")
		fmt.Fprintln(out, "The ledger's latest ALLOW is a high-water mark: a superseded build, or one not attested against it, is a silent downgrade unless --promotion is an owner-signed rollback {rollback: true, rollback_from: <mark>}.")
		fs.PrintDefaults()
	}
	binary := fs.String("binary", "", "build to install")
	sha := fs.String("sha", "", "SHA the build is installed as")
	live := fs.String("live-sha", "", "SHA of the live build; empty means unknown scope")
	attestation := fs.String("attestation", "", "witness-signed attestation")
	promotion := fs.String("promotion", "", "owner-signed Owner Verdict Promotion Digest")
	pathB := fs.String("path-b-bugfix", "", "logged reason for a narrow bugfix that edits only existing UX files")
	ledger := fs.String("ledger", "/srv/scry/deploy-guard.jsonl", "decision log")
	if err := fs.Parse(args); err != nil {
		if errors.Is(err, flag.ErrHelp) {
			return 0
		}
		return 2
	}
	var reason *string
	fs.Visit(func(f *flag.Flag) {
		if f.Name == "path-b-bugfix" {
			reason = pathB
		}
	})
	if *binary == "" || *sha == "" || *attestation == "" || (reason != nil && strings.TrimSpace(*reason) == "") {
		fmt.Fprintln(out, usage)
		return 2
	}
	in := deployguard.Input{PathB: reason, SHA: *sha, LiveSHA: *live,
		WitnessKey: getenv("DEPLOY_WITNESS_PUBLIC_KEY"), OwnerKey: getenv("DEPLOY_OWNER_PUBLIC_KEY")}
	var err error
	if in.Attestation, err = os.ReadFile(*attestation); err != nil {
		fmt.Fprintln(out, "deploy-guard: cannot read attestation")
		return 2
	}
	if *promotion != "" {
		if in.Promotion, err = os.ReadFile(*promotion); err != nil {
			fmt.Fprintln(out, "deploy-guard: cannot read promotion")
			return 2
		}
	}
	bin, err := os.ReadFile(*binary)
	if err != nil {
		fmt.Fprintln(out, "deploy-guard: cannot read binary")
		return 2
	}
	sum := sha256.Sum256(bin)
	in.BinarySHA256 = hex.EncodeToString(sum[:])
	// The ledger is the high-water mark: an unreadable one is an unknown mark.
	if raw, err := os.ReadFile(*ledger); err == nil {
		in.Ledger = deployguard.ReadLedger(raw)
	} else if !errors.Is(err, os.ErrNotExist) {
		in.Ledger = deployguard.Ledger{Problem: "cannot read " + *ledger}
	}

	d := deployguard.Evaluate(in)
	if err := appendLine(*ledger, deployguard.LedgerLine(time.Now(), *live, d)); err != nil {
		fmt.Fprintln(out, "deploy-guard: DENY: cannot write the decision ledger")
		return 1
	}
	for _, p := range d.Preconditions {
		fmt.Fprintln(out, "DENY  "+p)
	}
	for _, f := range d.Facts {
		mark := "PASS "
		if !f.OK {
			mark = "DENY "
		}
		fmt.Fprintf(out, "%s %s %s\n", mark, f.Fact, strings.Join(f.Reasons, "; "))
	}
	if d.PathBBugfix != "" {
		fmt.Fprintf(out, "PATH B bugfix override logged to %s: %s\n", *ledger, d.PathBBugfix)
	}
	if !d.Allow {
		fmt.Fprintf(out, "deploy-guard: DENY %s\n", *sha)
		return 1
	}
	fmt.Fprintf(out, "deploy-guard: ALLOW %s\n", *sha)
	return 0
}

func appendLine(path string, line []byte) error {
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return err
	}
	f, err := os.OpenFile(path, os.O_APPEND|os.O_CREATE|os.O_RDWR, 0o644)
	if err != nil {
		return err
	}
	// Never glue a decision onto a torn last line: the torn line stays its own
	// (denying) line until the owner repairs it.
	last := []byte{'\n'}
	if st, err := f.Stat(); err == nil && st.Size() > 0 {
		_, _ = f.ReadAt(last, st.Size()-1)
	}
	if last[0] != '\n' {
		line = append([]byte{'\n'}, line...)
	}
	if _, err := f.Write(append(line, '\n')); err != nil {
		f.Close()
		return err
	}
	return f.Close()
}
