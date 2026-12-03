// scry-trials runs Scry's colocated eval rings (evals/product and evals/ax)
// with `go test` and writes their eval-trial/v1 receipts to one JSONL file,
// then validates every row and prints a summary.
//
//	go run ./evals/cmd/scry-trials                       # both rings -> evals/results/trials-<UTC>.jsonl
//	go run ./evals/cmd/scry-trials --out /tmp/trials.jsonl --k 3
//	go run ./evals/cmd/scry-trials --suites ax
//	go run ./evals/cmd/scry-trials --validate /tmp/trials.jsonl
//
// Offline by default: no key, no network beyond loopback. --live adds the
// product ring's live-judge cases (SCRY_EVAL_LIVE=1); they need
// OPENROUTER_API_KEY and spend money.
//
// Exit status: 0 every case passed and every row is valid; 1 a case failed;
// 2 a usage error, the tests could not run, or a row is invalid.
package main

import (
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"time"

	"scry/evals/trial"
)

var suitePkgs = map[string]string{"product": "./evals/product", "ax": "./evals/ax"}

type exitErr struct {
	code int
	msg  string
}

func (e exitErr) Error() string { return e.msg }

func run(args []string, stdout, stderr io.Writer) error {
	fs := flag.NewFlagSet("scry-trials", flag.ContinueOnError)
	fs.SetOutput(stderr)
	out := fs.String("out", "", "receipts file (default evals/results/trials-<UTC timestamp>.jsonl); replaced unless --append")
	appendOut := fs.Bool("append", false, "append to --out instead of replacing it")
	k := fs.Int("k", 1, "trials per case (SCRY_EVAL_K)")
	suites := fs.String("suites", "product,ax", "comma list of: product, ax")
	live := fs.Bool("live", false, "also run live-judge cases (SCRY_EVAL_LIVE=1; needs OPENROUTER_API_KEY; spends money)")
	validate := fs.String("validate", "", "only validate an existing receipts file and summarize it")
	if err := fs.Parse(args); err != nil {
		return exitErr{2, err.Error()}
	}
	if *validate != "" {
		return report(*validate, stdout)
	}
	if *k < 1 || *k > 20 {
		return exitErr{2, "--k must be 1..20"}
	}
	var pkgs []string
	for _, s := range strings.Split(*suites, ",") {
		p, ok := suitePkgs[strings.TrimSpace(s)]
		if !ok {
			return exitErr{2, fmt.Sprintf("unknown suite %q (product, ax)", s)}
		}
		pkgs = append(pkgs, p)
	}
	root, err := moduleRoot()
	if err != nil {
		return exitErr{2, err.Error()}
	}
	path := *out
	if path == "" {
		path = filepath.Join(root, "evals", "results", "trials-"+time.Now().UTC().Format("20060102T150405Z")+".jsonl")
	}
	if path, err = filepath.Abs(path); err != nil {
		return exitErr{2, err.Error()}
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return exitErr{2, err.Error()}
	}
	if !*appendOut {
		if err := os.WriteFile(path, nil, 0o644); err != nil {
			return exitErr{2, err.Error()}
		}
	}
	// -count=1: a cached test result would write no receipts.
	cmd := exec.Command("go", append([]string{"test", "-count=1"}, pkgs...)...)
	cmd.Dir = root
	cmd.Stdout, cmd.Stderr = stderr, stderr
	cmd.Env = append(os.Environ(), "SCRY_EVAL_OUT="+path, "SCRY_EVAL_K="+strconv.Itoa(*k))
	if *live {
		cmd.Env = append(cmd.Env, "SCRY_EVAL_LIVE=1")
	}
	fmt.Fprintf(stderr, "scry-trials: go test -count=1 %s (receipts -> %s)\n", strings.Join(pkgs, " "), path)
	testErr := cmd.Run()
	var ee *exec.ExitError
	if testErr != nil && !errors.As(testErr, &ee) {
		return exitErr{2, "go test did not run: " + testErr.Error()}
	}
	if err := report(path, stdout); err != nil {
		return err
	}
	if testErr != nil {
		return exitErr{1, "go test failed: " + testErr.Error()}
	}
	return nil
}

func report(path string, stdout io.Writer) error {
	s, err := trial.ValidateFile(path)
	if err != nil {
		return exitErr{2, fmt.Sprintf("%s: invalid eval-trial/v1 receipts: %v", path, err)}
	}
	fmt.Fprintf(stdout, "%s: %d valid %s rows\n", path, s.Rows, trial.Schema)
	names := make([]string, 0, len(s.Suites))
	for n := range s.Suites {
		names = append(names, n)
	}
	sort.Strings(names)
	fmt.Fprintf(stdout, "%-10s %6s %6s %6s\n", "suite", "cases", "rows", "ok")
	failed := false
	for _, n := range names {
		ss := s.Suites[n]
		fmt.Fprintf(stdout, "%-10s %6d %6d %6d\n", n, len(ss.Cases), ss.Rows, ss.OK)
		for _, f := range ss.Failing {
			fmt.Fprintf(stdout, "  FAIL %s/%s\n", n, f)
			failed = true
		}
	}
	if failed {
		return exitErr{1, "some cases failed"}
	}
	return nil
}

func moduleRoot() (string, error) {
	out, err := exec.Command("go", "env", "GOMOD").Output()
	if err != nil {
		return "", fmt.Errorf("go env GOMOD: %w", err)
	}
	mod := strings.TrimSpace(string(out))
	if mod == "" || mod == os.DevNull {
		return "", errors.New("run scry-trials inside the scry module")
	}
	return filepath.Dir(mod), nil
}

func main() {
	if err := run(os.Args[1:], os.Stdout, os.Stderr); err != nil {
		code := 2
		var e exitErr
		if errors.As(err, &e) {
			code = e.code
		}
		if !errors.Is(err, flag.ErrHelp) {
			fmt.Fprintln(os.Stderr, "scry-trials:", err)
		} else {
			code = 0
		}
		os.Exit(code)
	}
}
