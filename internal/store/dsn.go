package store

import (
	"database/sql"
	"os"
	"testing"
)

// Durability is decided in one place.
//
// Production always opens the database in WAL mode with synchronous=FULL:
// every commit is fsynced before it is acknowledged, so an answer, a
// charge or a schedule that Scry said it kept survives a power cut. Nothing
// a deployment can set (no environment variable, flag or config) changes
// that.
//
// The one exception is a Go test binary. Each test opens its own throwaway
// database under t.TempDir(), and nothing in it outlives the test, so the
// fsync after every commit buys nothing and costs nearly all of the
// suite's wall-clock time on an ordinary disk (tens of minutes against
// seconds). There, and only there, the connection asks for
// synchronous=OFF. Everything else stays exactly as in production (WAL,
// immediate transactions, the busy timeout, foreign keys), so locking,
// concurrency and transaction behaviour under test are the real ones.
//
// testing.Testing() is true only in a binary built by "go test"; the
// linker sets it, and a binary from "go build" cannot turn it on. To run
// the suite with production's fsyncs anyway, set
// SCRY_TEST_DURABLE_SQLITE=1.

// DurableSQLiteEnv makes test binaries keep production's synchronous=FULL.
// It has no effect on a production binary, which is always durable.
const DurableSQLiteEnv = "SCRY_TEST_DURABLE_SQLITE"

// fastTestSync reports whether this process is a test binary that may
// skip fsync on its throwaway databases.
func fastTestSync() bool {
	return testing.Testing() && os.Getenv(DurableSQLiteEnv) != "1"
}

// dsn is the connection string for the database at path. fastTest is
// fastTestSync(): false in every production binary.
func dsn(path string, fastTest bool) string {
	sync := "FULL"
	if fastTest {
		sync = "OFF"
	}
	return "file:" + path + "?_txlock=immediate" +
		"&_pragma=busy_timeout(5000)&_pragma=journal_mode(WAL)" +
		"&_pragma=synchronous(" + sync + ")&_pragma=foreign_keys(1)"
}

// prepareTestDB puts a test binary's database into WAL mode before the
// pool opens it, on a connection that never syncs. Production never calls
// it.
//
// It exists because the driver applies a DSN's pragmas in alphabetical
// order: on a new file journal_mode(WAL) runs before synchronous(OFF), and
// converting an empty database to WAL under the default synchronous=FULL
// fsyncs the rollback journal, the directory and the database (four
// fsyncs, measured, for every database a test opens). Here the order is
// the other way round; the journal mode is stored in the file, so the
// pool's own journal_mode(WAL) then has nothing left to do.
func prepareTestDB(path string) error {
	db, err := sql.Open("sqlite", "file:"+path+"?_pragma=busy_timeout(5000)&_pragma=synchronous(OFF)")
	if err != nil {
		return err
	}
	defer db.Close()
	db.SetMaxOpenConns(1)
	_, err = db.Exec(`PRAGMA journal_mode = WAL`)
	return err
}
