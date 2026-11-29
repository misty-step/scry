package store

import (
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

// Durability: production is WAL with an fsync on every commit; only a test
// binary's throwaway databases skip the fsync (dsn.go).

// pragmas reads the settings one of the store's connections runs with.
func pragmas(t *testing.T, s *Store) (journal string, sync int) {
	t.Helper()
	if err := s.db.QueryRow(`PRAGMA journal_mode`).Scan(&journal); err != nil {
		t.Fatal(err)
	}
	if err := s.db.QueryRow(`PRAGMA synchronous`).Scan(&sync); err != nil {
		t.Fatal(err)
	}
	return journal, sync
}

// The production connection string is pinned, character for character: a
// change to it is a change to durability and must be made here on purpose.
func TestRule_Durability_ProductionDSNIsWALWithFullSync(t *testing.T) {
	want := "file:/data/scry.db?_txlock=immediate&_pragma=busy_timeout(5000)&_pragma=journal_mode(WAL)&_pragma=synchronous(FULL)&_pragma=foreign_keys(1)"
	if got := dsn("/data/scry.db", false); got != want {
		t.Fatalf("production DSN changed:\n got %s\nwant %s", got, want)
	}
	// The test DSN differs in exactly one pragma.
	if got, want := dsn("/data/scry.db", true), strings.Replace(want, "synchronous(FULL)", "synchronous(OFF)", 1); got != want {
		t.Fatalf("test DSN must differ from production only in synchronous:\n got %s\nwant %s", got, want)
	}
}

// Under "go test" a database skips fsync and nothing else: still WAL,
// still foreign keys, on every pooled connection.
func TestFastTests_TestBinaryDatabasesSkipFsyncOnly(t *testing.T) {
	t.Setenv(DurableSQLiteEnv, "")
	if !fastTestSync() {
		t.Fatal("a go test binary should use the fast test settings")
	}
	s, err := Open(filepath.Join(t.TempDir(), "scry.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	if journal, sync := pragmas(t, s); journal != "wal" || sync != 0 {
		t.Fatalf("test database: journal_mode=%s synchronous=%d, want wal and 0 (OFF)", journal, sync)
	}
	var fk int
	if err := s.db.QueryRow(`PRAGMA foreign_keys`).Scan(&fk); err != nil || fk != 1 {
		t.Fatalf("foreign_keys=%d err=%v, want 1", fk, err)
	}
}

// SCRY_TEST_DURABLE_SQLITE=1 runs the suite with production's settings.
func TestFastTests_DurableEnvKeepsProductionSettingsUnderTest(t *testing.T) {
	t.Setenv(DurableSQLiteEnv, "1")
	if fastTestSync() {
		t.Fatal(DurableSQLiteEnv + "=1 should turn the fast test settings off")
	}
	s, err := Open(filepath.Join(t.TempDir(), "scry.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	if journal, sync := pragmas(t, s); journal != "wal" || sync != 2 {
		t.Fatalf("durable test database: journal_mode=%s synchronous=%d, want wal and 2 (FULL)", journal, sync)
	}
}

// A binary from "go build" (every binary Scry deploys) is durable whatever
// its environment says: testing.Testing() is false there, so nothing can
// switch fsync off. This builds a real one and asks SQLite.
func TestRule_Durability_ProductionBinaryKeepsWALAndFullSync(t *testing.T) {
	if _, err := exec.LookPath("go"); err != nil {
		t.Skip("no go toolchain on PATH to build the probe binary")
	}
	dir := t.TempDir()
	bin := filepath.Join(dir, "pragmaprobe")
	build := exec.Command("go", "build", "-o", bin, "./testdata/pragmaprobe")
	build.Env = append(os.Environ(), "CGO_ENABLED=0")
	if out, err := build.CombinedOutput(); err != nil {
		t.Fatalf("go build: %v\n%s", err, out)
	}
	for _, env := range [][]string{
		nil,
		{DurableSQLiteEnv + "=0"},
		{DurableSQLiteEnv + "="},
		{"SCRY_MODE=test", "GO_TEST=1"},
	} {
		cmd := exec.Command(bin, filepath.Join(dir, "probe.db"))
		cmd.Env = append(os.Environ(), env...)
		out, err := cmd.CombinedOutput()
		if err != nil {
			t.Fatalf("probe %v: %v\n%s", env, err, out)
		}
		if got := strings.TrimSpace(string(out)); got != "journal_mode=wal synchronous=2" {
			t.Fatalf("a go build binary with env %v runs %q, want journal_mode=wal synchronous=2 (FULL)", env, got)
		}
	}
}
